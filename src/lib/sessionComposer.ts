/**
 * Session composer — Opus task.
 *
 * Reads the gap profile + mastery state + mode and produces an ordered
 * SessionPlan. Per the Build Handoff (Phase 4), the target distribution for a
 * steady-state session is:
 *
 *   30%  new material        — the top-priority gap at its CPA start layer
 *   30%  blocked practice    — multiple items on the second-priority gap
 *   20%  spaced retrieval    — fact fluency (mult-fact drills) or a gap revisit
 *   20%  interleaved         — mixed practice on mastered / rule-out strengths
 *
 * First-session adaptation (honours gapProfile.sessionComposerNotes.startWith):
 *
 *   - 1 warm-up item on a known/strength skill → confidence before challenge
 *   - the new-material block is slightly shorter to reduce overwhelm
 *   - only one spaced-retrieval block (fact drills if mult-fact is active)
 *
 * This module is pure: input → plan. All persistence happens elsewhere.
 *
 * Design decisions documented in composerReasoning[] for debugging and
 * parent-dashboard transparency.
 */

import type {
  GapProfile,
  MasteryMap,
  SessionMode,
  SessionPlan,
  SessionPlanItem,
  SessionPhase,
  CPALayer,
  CPAMemory,
  PracticeItem,
} from '../types';
import { getItemPool, SKILLS_WITH_PRACTICE } from './items';
import { masteredSkills, skillsInProgress, probesDue } from './masteryTracker';
import { startLayerFor, isStruggling } from './cpaMemory';
import { skillsAtGrade, isUnlocked, findBlocker, prerequisitesOf, type Grade, SKILL_GRAPH } from './skillGraph';
import {
  curriculumFrontier, teachableHorizon, skillUnitIndex, type ClassPosition,
} from './curriculum/classPosition';

// ─── Targets ──────────────────────────────────────────────────────────────────

/** Approx item counts per mode. Time ≈ 75 s/item, so 15 min ≈ 12 items. */
const TARGET_ITEMS: Record<SessionMode, number | null> = {
  time:     12,
  quantity: 20,
  open:     null, // generator extends on demand
};

/** Initial batch for 'open' mode (composer is re-called when the batch runs out). */
const OPEN_MODE_INITIAL_BATCH = 8;

// ─── Main entry point ─────────────────────────────────────────────────────────

export interface ComposeArgs {
  profileId:          string;
  gapProfile:         GapProfile | null;
  masteryMap:         MasteryMap;
  mode:               SessionMode;
  sessionsCompleted:  number;
  /** Cross-session CPA memory: start layers + struggle escalation flags. */
  cpaMemory?:         CPAMemory;
  /** For determinism in tests; defaults to new Date().toISOString() */
  now?:               string;
  /** For determinism in tests; defaults to Math.random */
  rng?:               () => number;
  /**
   * Cross-session memorization defense — itemIds the learner has recently seen.
   * The generator prefers fresh combos when this is supplied. Defaults to empty.
   */
  recentIds?:         Set<string>;
  /**
   * Curriculum year to teach toward. Defaults to 3, which reproduces the
   * pre-dual-track behaviour exactly — callers opt in to grade 4.
   */
  targetGrade?:       Grade;
  /**
   * Skills she can answer correctly but only slowly (computing, not recalling).
   * Blocks 'fluency' prerequisite edges — a fact she has to work out cannot
   * support an algorithm that calls it dozens of times.
   *
   * NOT YET SUPPLIED BY THE LIVE SESSION. `timeToAnswerMs` is recorded on every
   * attempt and syncs to Supabase, but nothing aggregates it into a per-skill
   * latency verdict yet, so the fluency gate is presently inert in production
   * and exercised only by tests. Wiring it is the next step before vertical
   * multiplication ships: fluent recall of prerequisite facts matters when
   * composing multi-step written algorithms.
   */
  slowSkills?:        ReadonlySet<string>;
  /** Override the adaptive current-grade share (0..1). Test seam. */
  currentGradeShare?: number;
  /**
   * Where her class is in the ה.ש.ב.ח.ה book. When supplied (grade 4), new
   * material follows the BOOK: the class's current unit until she has mastered
   * it, then the next one — pre-teaching, so class becomes her second exposure.
   * Without it the composer falls back to graph order, as before.
   */
  classPosition?:     ClassPosition;
  /**
   * An upcoming school test (midterm, 18 Dec 2026). New material is NOT touched:
   * the class's unit stays her new material, so she keeps up with or runs
   * ahead of the class. The test takes over the repair and review slots:
   *   • repair: two test skills per session, from `repairOrder` (never-tried
   *     first, then weakest), each opening with a worked example if new to her;
   *   • spaced review and interleaving prefer mastered test skills.
   * The working budget splits 50/50 instead of 60–75% current grade, so two
   * repair skills fit beside the class's unit.
   */
  exam?: {
    skills:      readonly string[];
    repairOrder: readonly string[];
    /** Banner reason shown on the repair block. */
    why:         string;
  };
}

/** Share of the working budget for the class's unit while a test is coming. */
export const EXAM_CURRENT_GRADE_SHARE = 0.5;

// ─── Dual-track policy ────────────────────────────────────────────────────────

/**
 * Share of the *working* items (new material + blocked practice) spent on
 * current-grade content, the rest going to prerequisite repair.
 *
 * The research is explicit that no study fixes this number: "there is no
 * high-quality study establishing an exact percentage split… a design
 * recommendation, not an empirically validated constant." So it is a policy
 * knob, logged in composerReasoning, not a law.
 *
 * Starts at 60/40 and moves to 75/25 once every blocking prerequisite is
 * comfortably secure — at that point the repair stream has done its job and
 * should shrink rather than keep eating her session.
 */
export const CURRENT_GRADE_SHARE_INITIAL = 0.6;
export const CURRENT_GRADE_SHARE_SECURE  = 0.75;
/** Window accuracy at which a prerequisite counts as "secure enough to ease off". */
export const PREREQ_SECURE_ACCURACY = 0.85;

function adaptiveCurrentGradeShare(
  masteryMap: MasteryMap, prereqSkills: string[],
): number {
  if (prereqSkills.length === 0) return 1;
  const allSecure = prereqSkills.every(
    s => (masteryMap[s]?.firstAttemptAccuracy ?? 0) >= PREREQ_SECURE_ACCURACY,
  );
  return allSecure ? CURRENT_GRADE_SHARE_SECURE : CURRENT_GRADE_SHARE_INITIAL;
}

/** A prerequisite that is holding back a specific current-grade skill. */
interface Blocker {
  skill: string;
  /** Hebrew rationale from the graph edge — the tools-for-today framing. */
  why:   string;
  /** The current-grade skill it unblocks. */
  forSkill: string;
}

/**
 * Split the curriculum into what she should be learning now and what is stopping
 * her, using the prerequisite graph rather than the (static) diagnostic profile.
 *
 * Only skills that actually have a generator are returned: selecting a declared
 * but unbuilt skill would silently shrink the session to nothing.
 */
function selectTracks(args: {
  targetGrade: Grade;
  masteryMap:  MasteryMap;
  masteredSet: Set<string>;
  slowSkills:  ReadonlySet<string>;
}): { currentGrade: string[]; blockers: Blocker[] } {
  const { targetGrade, masteryMap, masteredSet, slowSkills } = args;
  const buildable = (s: string) => SKILLS_WITH_PRACTICE.includes(s);

  const candidates = skillsAtGrade(targetGrade).filter(s => !masteredSet.has(s));

  const currentGrade = candidates
    .filter(s => isUnlocked(s, masteryMap, slowSkills))
    .filter(buildable);

  // For everything still locked, find the one thing to fix first. Depth is
  // capped at 1 so a single session never drags her multiple layers down.
  const blockers: Blocker[] = [];
  const seen = new Set<string>();
  for (const s of candidates) {
    if (isUnlocked(s, masteryMap, slowSkills)) continue;
    const b = findBlocker(s, masteryMap, { slowSkills, maxDepth: 1 });
    if (b.depth === 0 || !b.via) continue;
    if (seen.has(b.skill) || !buildable(b.skill)) continue;
    // A blocker that is ITSELF unlocked current-grade content is not repair —
    // it is simply the next thing at her grade to learn, and belongs in the
    // current-grade stream. Counting it as a prerequisite would spend the whole
    // working budget on one skill and leave no real repair happening.
    if (currentGrade.includes(b.skill)) continue;
    seen.add(b.skill);
    blockers.push({ skill: b.skill, why: b.via.why, forSkill: s });
  }

  return { currentGrade, blockers };
}

/** A mastered skill becomes due for spaced review after this many days unseen. */
const SPACING_MIN_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Below this accuracy, a skill she has really practised counts as failing. */
const REPAIR_WEAK_ACCURACY = 0.8;
/** Enough attempts that the accuracy means something. */
const REPAIR_MIN_ITEMS     = 10;

export function composeSession(args: ComposeArgs): SessionPlan {
  const rng       = args.rng       ?? Math.random;
  const recentIds = args.recentIds ?? new Set<string>();
  const cpaMemory = args.cpaMemory ?? {};
  const now       = args.now       ?? new Date().toISOString();
  const reasoning: string[] = [];
  const targetItems =
    args.mode === 'open'
      ? OPEN_MODE_INITIAL_BATCH
      : TARGET_ITEMS[args.mode]!;

  const isFirstSession = args.sessionsCompleted === 0;
  reasoning.push(
    isFirstSession
      ? `First session after diagnostic — easing in with warm-up + limited new material`
      : `Session #${args.sessionsCompleted + 1} — steady-state 30/30/20/20 composition`
  );

  const plan: SessionPlanItem[] = [];

  // ── Skill selection ─────────────────────────────────────────────────────────

  const gap            = args.gapProfile;

  // The gap profile is a snapshot from the diagnostic and never updates as the learner
  // masters skills. The mastery map IS live, so we cross-check it here and drop
  // anything she's already mastered from the gap-driven blocks (new material,
  // blocked practice, dedicated retrieval). Mastered skills still resurface in
  // light interleaving for retention — but they no longer dominate the session.
  const masteredSet    = new Set(masteredSkills(args.masteryMap));
  const isActive       = (s: string | null | undefined): s is string => !!s && !masteredSet.has(s);

  const gapsOrderedRaw = gap?.sessionComposerNotes.blockedPracticePriority ?? [];
  const gapsOrdered    = gapsOrderedRaw.filter(isActive);
  // Fall back to any in-progress (non-mastered) skill if every diagnostic gap
  // is now mastered, so the session always has fresh material to work on.
  const focusPool      = [...new Set([
    ...gapsOrdered,
    ...skillsInProgress(args.masteryMap).filter(s => !masteredSet.has(s)),
  ])];

  // ── Dual-track selection ────────────────────────────────────────────────────
  //
  // The diagnostic gap profile is a static snapshot and knows nothing about
  // grade 4, so on its own it can never schedule current-grade work: the skill
  // simply never appears in any pool. The graph supplies that half.
  //
  // targetGrade 3 leaves every pool exactly as it was, so this is additive.

  const targetGrade = args.targetGrade ?? 3;
  const slowSkills  = args.slowSkills  ?? new Set<string>();

  const tracks = targetGrade > 3
    ? selectTracks({ targetGrade, masteryMap: args.masteryMap, masteredSet, slowSkills })
    : { currentGrade: [] as string[], blockers: [] as Blocker[] };

  // ── Book alignment (ה.ש.ב.ח.ה ד') ──────────────────────────────────────────
  //
  // With a class position, the BOOK decides what is new: per strand, the unit
  // the class is on until she has it, then the next — never more than two units
  // ahead. Strands are rotated by session so numbers, fractions and geometry
  // all move forward across a week, as they do in class.
  const frontier = targetGrade > 3 && args.classPosition
    ? curriculumFrontier(args.classPosition, args.masteryMap, slowSkills)
    : null;

  const rotate = <T,>(xs: T[], k: number): T[] =>
    xs.length ? [...xs.slice(k % xs.length), ...xs.slice(0, k % xs.length)] : xs;

  const bookTargets = frontier
    ? [0, 1, 2].flatMap(tier => rotate(
        // Catching up (negative) ranks with the class: both are this week's job.
        frontier.targets.filter(t => Math.max(0, Math.min(t.aheadBy, 2)) === tier),
        args.sessionsCompleted))
    : [];
  const currentGrade = frontier
    ? [...new Set(bookTargets.map(t => t.skill))]
    : tracks.currentGrade;
  const aheadSkills  = new Set(bookTargets.filter(t => t.aheadBy > 0).map(t => t.skill));
  const strandOf     = new Map(bookTargets.map(t => [t.skill, t.strand] as const));

  // Units the class has already passed that she has not mastered are repair,
  // not new material — a gap behind the class must never stop her keeping up
  // with this week's lesson. They carry an honest reason for the banner.
  const behindGaps: Blocker[] = (frontier?.behind ?? []).map(g => ({
    skill:    g.skill,
    why:      `זה נלמד בכיתה בנושא "${g.unit.title}" — בואי נחזק את זה`,
    forSkill: bookTargets.find(t => t.strand === g.strand)?.skill ?? '',
  }));

  // Weak skills the class is about to reach: repair them BEFORE the lesson.
  const upcomingGaps: Blocker[] = (frontier?.upcoming ?? []).map(g => ({
    skill:    g.skill,
    why:      `בקרוב זה יגיע בכיתה ("${g.unit.title}") — בואי נגיע מוכנות`,
    forSkill: g.skill,
  }));

  // Repair order: graph blockers (gate upcoming grade-level work), weak skills
  // the class is about to need, gaps behind the class, then her other open gaps.
  // Repair order is by URGENCY, not by where a skill happens to sit in the graph.
  // With the whole book built, graph blockers alone number in the dozens, and
  // ordering by them pushed fraction-of-a-quantity — 30% after 323 questions —
  // out of the rotation entirely. What she is actually failing comes first.
  //
  //   0  fluency blocker: a fact computed instead of recalled breaks every
  //      written algorithm built on top of it, and new material cannot fix it
  //   1  practised and failing: worst accuracy first
  //   2  everything else (graph blockers, units the class has passed)
  const slow = args.slowSkills ?? new Set<string>();
  const examSet = new Set(args.exam?.skills ?? []);
  const urgency = (skill: string): number => {
    if (slow.has(skill)) return 0;
    const r = args.masteryMap[skill];
    if (r && r.itemCount >= REPAIR_MIN_ITEMS && r.firstAttemptAccuracy < REPAIR_WEAK_ACCURACY) return 1;
    return 2;
  };
  const byUrgency = (a: string, b: string): number => {
    const d = urgency(a) - urgency(b);
    if (d !== 0) return d;
    if (urgency(a) === 1) {   // weakest first within the failing tier
      return (args.masteryMap[a]?.firstAttemptAccuracy ?? 1)
           - (args.masteryMap[b]?.firstAttemptAccuracy ?? 1);
    }
    return 0;
  };
  const allBlockers   = [...tracks.blockers, ...upcomingGaps, ...behindGaps]
    .sort((a, b) => byUrgency(a.skill, b.skill));
  // Nothing from later in the book may be practised yet — not as new material
  // and not as repair. The blocker search runs over every grade-4 skill in the
  // graph, so without this a child in week 2 was given division with a
  // remainder and divisibility rules (spring units) as "repair", for topics she
  // had never been taught. Skills outside the book (grade-3 catch-up) are
  // always allowed: repair below grade level is the point.
  const horizon = frontier && args.classPosition
    ? teachableHorizon(args.classPosition, args.masteryMap, slowSkills)
    : null;
  const pastHorizon = (skill: string): boolean => {
    if (!horizon) return false;
    // Catch-up below her grade is always allowed, wherever the grade-4 book
    // happens to revisit it. Fraction-of-a-quantity is a grade-3 skill sitting
    // in a November unit: she has practised it for 330 questions and sits at
    // 30%, and the horizon must not shield it from repair.
    if ((SKILL_GRAPH[skill]?.grade ?? 99) < targetGrade) return false;
    // The school says these are taught by the test day; the test decides.
    if (examSet.has(skill)) return false;
    const at = skillUnitIndex(skill);
    return at !== null && at.index > horizon[at.strand];
  };

  const blockerSkills = allBlockers.map(b => b.skill);
  // Exam repair: test skills, weakest first, that are not today's new material.
  const examRepair    = (args.exam?.repairOrder ?? [])
    .filter(s => SKILLS_WITH_PRACTICE.includes(s) && !currentGrade.includes(s));
  // The urgency order applies to the WHOLE pool, not just the graph blockers:
  // her open gaps from the diagnostic join after dozens of blockers, and with
  // the fractions book not started in class, fraction-of-a-quantity (grade 3,
  // 30%) arrives only that way — unsorted, it never reached a session.
  const prereqPool    = [...new Set([...blockerSkills, ...focusPool])]
    .filter(s => !currentGrade.includes(s))
    .filter(s => !pastHorizon(s))
    .sort(byUrgency);
  const whyFor        = new Map(allBlockers.map(b => [b.skill, b] as const));

  // The share adapts on the prerequisites actually being worked, not just the
  // graph blockers — her open earlier-grade gaps count too.
  const activePrereqs = prereqPool;
  const currentShare  = args.currentGradeShare
    ?? (targetGrade > 3
      ? (examRepair.length > 0 ? EXAM_CURRENT_GRADE_SHARE : adaptiveCurrentGradeShare(args.masteryMap, activePrereqs))
      : 0);

  if (targetGrade > 3) {
    reasoning.push(
      `Dual-track (grade ${targetGrade}${frontier ? ', book-aligned' : ''}): current-grade=[${currentGrade.join(',') || '—'}] ` +
      `ahead=[${[...aheadSkills].join(',') || '—'}] ` +
      `blocked-by=[${allBlockers.map(b => `${b.skill}→${b.forSkill}`).join(',') || '—'}] ` +
      `share=${Math.round(currentShare * 100)}%`,
    );
  }

  const firstNew       = gap?.sessionComposerNotes.firstNewMaterial;
  // New material is current-grade work when any is unlocked; otherwise the
  // session is honestly all repair, which is the right answer when she is not
  // ready for her grade's content yet.
  // Book-aligned: the two new-material slots walk round the books in pairs —
  // (numbers, mult/div), (mult/div, geometry), (geometry, numbers) — so each
  // book moves forward in two sessions of every three. Taking the first slot
  // from the with-the-class tier every time can monopolize sessions with one
  // book while another waits.
  // A fixed book order to rotate over (currentGrade is already rotated per tier;
  // rotating that again cancelled out).
  const bookOrder      = [...currentGrade].sort((a, b) =>
    (strandOf.get(a) ?? '').localeCompare(strandOf.get(b) ?? ''));
  const ring           = frontier ? rotate(bookOrder, args.sessionsCompleted) : currentGrade;
  const firstGap       = ring[0]
    ?? (isActive(firstNew) ? firstNew : null) ?? focusPool[0] ?? null;
  const secondNew      = frontier
    ? ring.find(s => s !== firstGap && strandOf.get(s) !== strandOf.get(firstGap ?? '')) ?? null
    : null;
  const examRepairPicks = examRepair.filter(s => s !== firstGap && s !== secondNew).slice(0, 2);
  const secondGap      = prereqPool.find(s => s !== firstGap) ?? examRepair.find(s => s !== firstGap) ?? null;
  const thirdGap       = prereqPool.find(s => s !== firstGap && s !== secondGap) ?? null;
  const hasMultFactGap =
    !masteredSet.has('ARITH_MULT_6_9') &&
    (gap?.strands.ARITH?.activeErrors?.some(e => e === 'ERR_MULT_FACT' || e === 'ERR_MULT_FACT_SLOW')
      ?? false);

  // Strengths = skills explicitly confirmed OR mastered, excluding any current gap
  const strengthsFromMastery = masteredSkills(args.masteryMap);
  const strengthsFromGap     = gap
    ? Object.values(gap.strands)
        .filter(s => s?.status === 'שליטה')
        .flatMap(() => [])   // strand status doesn't list skill codes — use mastery-map
    : [];
  void strengthsFromGap; // reserved for future strand→skill expansion

  // Fallback strengths: practice skills in the mastery map that aren't active gaps
  const gapSet       = new Set(gapsOrdered);
  const inProgressNG = skillsInProgress(args.masteryMap).filter(s => !gapSet.has(s));
  const strengthPool = [...new Set([...strengthsFromMastery, ...inProgressNG])];

  reasoning.push(
    `Top gap: ${firstGap ?? '(none)'}; second: ${secondGap ?? '(none)'}; ` +
    `mult-fact gap: ${hasMultFactGap}; strength pool: ${strengthPool.length}`
  );

  // ── Block sizes ─────────────────────────────────────────────────────────────
  //
  // For non-open modes we aim at the target; for open we emit an initial batch
  // that the composer extends later.

  const masteredPool = masteredSkills(args.masteryMap);
  const examMastered = masteredPool.filter(s => examSet.has(s));
  const dueProbes    = probesDue(args.masteryMap, now).filter(s => !args.exam || examSet.has(s));
  // Spaced retrieval is for what has had time to fade. A mastered skill seen in
  // the last few days is not due — reviewing it again is repetition, not
  // spacing. Repeatedly selecting a recently mastered skill crowds out work
  // that is genuinely due for spaced retrieval.
  const dueSpacedAll = masteredPool.filter(s => !dueProbes.includes(s)
    && Date.parse(now) - Date.parse(args.masteryMap[s]?.lastPracticedAt ?? '1970-01-01') >= SPACING_MIN_DAYS * DAY_MS);
  // Before a test, review what is on it: mastered test skills that are due.
  const dueSpacedExam = dueSpacedAll.filter(s => examSet.has(s));
  const dueSpaced = args.exam ? dueSpacedExam : dueSpacedAll;
  // Times tables underlie test topics 3–6, so a fact gap keeps its retrieval
  // slot in exam mode too.
  const factRetrieval = hasMultFactGap;

  const sizes = computeBlockSizes(targetItems, {
    isFirstSession,
    hasGap:       firstGap !== null,
    hasSecondGap: secondGap !== null,
    hasMultFact:  factRetrieval,
    hasStrength:  strengthPool.length > 0,
    hasMastered:  (args.exam ? examMastered : masteredPool).length > 0 || dueProbes.length > 0,
    hasDueRetrieval: dueProbes.length > 0 || dueSpaced.length > 0,
  });

  // Re-balance the two working blocks to hit the current-grade share. The
  // working budget (new material + blocked practice) is what the ratio governs;
  // retrieval and interleaving are retention and belong to neither track.
  if (targetGrade > 3 && currentGrade.length > 0) {
    const working = sizes.newMaterial + sizes.blocked;
    if (working > 0) {
      const wantCurrent = Math.max(1, Math.round(working * currentShare));
      // Only spend on prerequisites if there is something real to repair.
      const wantPrereq  = prereqPool.length > 0 || examRepair.length > 0 ? working - wantCurrent : 0;
      sizes.newMaterial = working - wantPrereq;
      sizes.blocked     = wantPrereq;
      reasoning.push(
        `Working budget ${working} split ${sizes.newMaterial} current-grade / ${sizes.blocked} prerequisite`,
      );
    }
  }
  // A due exam probe needs at most two items. If no other exam skill is due,
  // return the unused retrieval budget to the class unit.
  if (args.exam && dueSpaced.length === 0 && !factRetrieval) {
    const probeItems = Math.min(sizes.retrieval, dueProbes.slice(0, 2).length * 2);
    sizes.newMaterial += sizes.retrieval - probeItems;
    sizes.retrieval = probeItems;
  }
  // If every exam repair is secure or already covered as new material, give
  // those working items back to the class unit instead of using unrelated gaps.
  if (args.exam && examRepairPicks.length === 0) {
    sizes.newMaterial += sizes.blocked;
    sizes.blocked = 0;
  }
  reasoning.push(
    `Block sizes: warmup=${sizes.warmup}, new=${sizes.newMaterial}, blocked=${sizes.blocked}, ` +
    `retrieval=${sizes.retrieval}, interleaved=${sizes.interleaved}; probes due: ${dueProbes.join(',') || '(none)'}`
  );

  // ── Emit the plan ──────────────────────────────────────────────────────────
  //
  // usedIds is threaded through every pick call so no item ever appears twice
  // in the same session regardless of which blocks overlap on the same skill.

  const usedIds = new Set<string>();

  // Start layer per skill: cross-session CPA memory wins over the (static)
  // diagnostic snapshot, so yesterday's drop to pictorial survives to today.
  const layerFor = (skill: string): CPALayer =>
    startLayerFor(cpaMemory, skill, gap?.cpaStartLayer[skill]);

  // Struggling skills open with a worked example (teach first, then practise)
  // at the easiest difficulty — the escalation path for the stuck-skill case.
  const markWorkedExample = (block: SessionPlanItem[], skill: string): void => {
    if (block.length > 0 && isStruggling(cpaMemory, skill)) {
      block[0] = { ...block[0], isWorkedExample: true };
      reasoning.push(`${skill} is struggling — leading its block with a worked example`);
    }
  };

  // 1. Warm-up
  if (sizes.warmup > 0 && strengthPool.length > 0) {
    const warmSkill = pickRandom(strengthPool, rng);
    plan.push(...pickItems(warmSkill, 'abstract', sizes.warmup, 'warmup', plan.length, rng, usedIds, recentIds));
  } else if (sizes.warmup > 0 && firstGap) {
    // No strength pool yet — warm up on an easy variant of top gap
    plan.push(...pickItems(firstGap, 'abstract', sizes.warmup, 'warmup', plan.length, rng, usedIds, recentIds, {
      preferDifficulty: 1,
    }));
    reasoning.push('No strength pool — warming up on easiest variant of top gap instead');
  }

  /** Tag a block with its track, and carry the graph's rationale for prereqs. */
  const tag = (block: SessionPlanItem[], skill: string): SessionPlanItem[] => {
    if (targetGrade <= 3) return block;
    // Current-grade membership wins: a skill at her grade is grade-level work,
    // whatever else it happens to unlock.
    if (currentGrade.includes(skill)) {
      const ahead = aheadSkills.has(skill);
      return block.map(p => ({ ...p, track: 'current_grade' as const, ...(ahead ? { ahead: true } : {}) }));
    }
    const b = whyFor.get(skill);
    return block.map(p => ({
      ...p,
      track: 'prerequisite' as const,
      ...(b ? { prereqWhy: b.why, prereqFor: b.forSkill } : {}),
    }));
  };

  // A skill she has never practised opens with a worked example: she watches it
  // solved, then practises. Pre-teaching material she has not met in class yet
  // must never arrive as a cold quiz. (Needs steps to walk through.)
  const markFirstEncounter = (block: SessionPlanItem[], skill: string): void => {
    const never = (args.masteryMap[skill]?.itemCount ?? 0) === 0;
    if (never && block.length > 1 && (block[0].item.steps?.length ?? 0) > 0 && !block[0].isWorkedExample) {
      block[0] = { ...block[0], isWorkedExample: true };
      reasoning.push(`${skill} is new to her — leading with a worked example`);
    }
  };

  // 2. New material — split across two strands when the book offers two.
  if (sizes.newMaterial > 0 && firstGap) {
    const firstCount = secondNew ? Math.ceil(sizes.newMaterial / 2) : sizes.newMaterial;
    for (const [skill, count] of [[firstGap, firstCount], [secondNew, sizes.newMaterial - firstCount]] as const) {
      if (!skill || count <= 0) continue;
      const struggling = isStruggling(cpaMemory, skill);
      const block = pickItems(skill, layerFor(skill), count, 'new_material', plan.length, rng, usedIds, recentIds,
        struggling ? { preferDifficulty: 1 } : {});
      markWorkedExample(block, skill);
      markFirstEncounter(block, skill);
      plan.push(...tag(block, skill));
    }
  }

  // 3. Blocked practice — in a dual-track session this is the prerequisite
  //    stream: the specific thing standing between her and today's grade-level
  //    work, presented as equipment for it rather than as going backwards.
  if (sizes.blocked > 0 && examRepairPicks.length > 0) {
    // Two test skills per session: the first pair of the exam order (one she
    // has hardly tried, one she gets wrong). The order is rebuilt from her
    // answers at the start of every session, so what she just practised
    // steps back and the next comes forward.
    const picks = examRepairPicks;
    reasoning.push(`Exam repair: [${picks.join(',')}]`);
    const first = Math.ceil(sizes.blocked / picks.length);
    picks.forEach((skill, i) => {
      const count = i === 0 ? first : sizes.blocked - first;
      if (count <= 0) return;
      const struggling = isStruggling(cpaMemory, skill);
      const block = pickItems(skill, layerFor(skill), count, 'blocked_practice', plan.length, rng, usedIds, recentIds,
        struggling ? { preferDifficulty: 1 } : {});
      markWorkedExample(block, skill);
      // Never seen in the app: watch it solved first, then practise.
      const never = (args.masteryMap[skill]?.itemCount ?? 0) === 0;
      if (never && block.length > 1 && (block[0].item.steps?.length ?? 0) > 0 && !block[0].isWorkedExample) {
        block[0] = { ...block[0], isWorkedExample: true };
      }
      plan.push(...block.map(p => ({ ...p, track: 'prerequisite' as const, prereqWhy: args.exam!.why })));
    });
  } else if (sizes.blocked > 0 && !args.exam) {
    // Must differ from the new-material skill, or the "two tracks" collapse into
    // one skill filling the whole session.
    // Book-aligned: rotate over the four most urgent repairs (graph blockers,
    // weak-and-coming-soon, behind the class) so one skill cannot hog the slot
    // while the others decay. Without a book position the original rule stands:
    // the graph blocker comes first, always — a slow fact that blocks long
    // multiplication must reach the repair stream, not wait its turn.
    const candidates = prereqPool.filter(s => s !== firstGap && s !== secondNew);
    // Book-aligned: alternate what she is failing with topics the class has
    // passed that she has not mastered. Rotating over the four most urgent
    // alone meant four weak grade-3 skills held every slot, and a passed topic
    // never practised in the app could never come up.
    const bookGaps = new Set(behindGaps.map(b => b.skill));
    const failing  = candidates.filter(s => urgency(s) <= 1);
    const passed   = candidates.filter(s => urgency(s) > 1 && bookGaps.has(s));
    const others   = candidates.filter(s => !failing.includes(s) && !passed.includes(s));
    const mixed: string[] = [];
    for (let i = 0; i < Math.max(failing.length, passed.length); i++) {
      if (failing[i]) mixed.push(failing[i]);
      if (passed[i])  mixed.push(passed[i]);
    }
    // What this week's lessons are built on comes first, alternating with the
    // rest. Since the class's current topic is always open,
    // division by whole tens can be her new material while dividing tens by a
    // digit and multiplying by whole tens, which it rests on, are still weak —
    // those must come round within days, not wait behind every other gap.
    const feeding: string[] = [];
    const walk = (skill: string, depth: number) => {
      for (const p of prerequisitesOf(skill)) {
        if (candidates.includes(p.skill) && !feeding.includes(p.skill)) feeding.push(p.skill);
        if (depth < 2) walk(p.skill, depth + 1);
      }
    };
    for (const t of frontier?.targets ?? []) walk(t.skill, 1);
    const rest = [...mixed, ...others].filter(s => !feeding.includes(s));
    const ordered: string[] = [];
    for (let i = 0; i < Math.max(feeding.length, rest.length); i++) {
      if (feeding[i]) ordered.push(feeding[i]);
      if (rest[i])    ordered.push(rest[i]);
    }
    const window = ordered.slice(0, 6);
    const dualTrackPick = targetGrade > 3
      ? (frontier ? rotate(window, args.sessionsCompleted)[0] : candidates[0])
      : undefined;
    const blockedSkill = dualTrackPick ?? secondGap ?? firstGap;
    if (blockedSkill) {
      const struggling = isStruggling(cpaMemory, blockedSkill);
      const block = pickItems(blockedSkill, layerFor(blockedSkill), sizes.blocked, 'blocked_practice', plan.length, rng, usedIds, recentIds,
        struggling ? { preferDifficulty: 1 } : {});
      if (blockedSkill !== firstGap) markWorkedExample(block, blockedSkill);
      plan.push(...tag(block, blockedSkill));
    }
  }

  // 4. Spaced retrieval — retention probes first (7/30-day checks on mastered
  //    skills), then genuine spacing: the mastered skill practised longest ago.
  if (sizes.retrieval > 0) {
    let retrievalBudget = sizes.retrieval;

    for (const probeSkill of dueProbes.slice(0, 2)) {
      if (retrievalBudget <= 0) break;
      const probeCount = Math.min(2, retrievalBudget);
      const probeItems = pickItems(probeSkill, 'abstract', probeCount, 'spaced_retrieval', plan.length, rng, usedIds, recentIds)
        .map(p => ({ ...p, isRetentionProbe: true }));
      plan.push(...probeItems);
      retrievalBudget -= probeItems.length;
      if (probeItems.length > 0) reasoning.push(`Retention probe: ${probeSkill} (${probeItems.length} items)`);
    }

    if (retrievalBudget > 0) {
      const spacedSkill = [...dueSpaced]
        .sort((a, b) =>
          (args.masteryMap[a]?.lastPracticedAt ?? '').localeCompare(args.masteryMap[b]?.lastPracticedAt ?? ''))[0]
          ?? (factRetrieval ? 'ARITH_MULT_6_9' : args.exam ? dueProbes[0] : (thirdGap ?? firstGap));
      if (spacedSkill) {
        plan.push(...pickItems(spacedSkill, 'abstract', retrievalBudget, 'spaced_retrieval', plan.length, rng, usedIds, recentIds));
      }
    }
  }

  // 5. Interleaved — mastered skills ONLY (mixing in a skill she hasn't secured
  //    forces strategy-selection before strategy-application exists; the audit
  //    found the old fallback served her hardest gap here). No mastered skills →
  //    the budget flows back into blocked practice on the top gap.
  if (sizes.interleaved > 0) {
    // Rotated per session so every mastered test topic comes round, not just
    // the first four in the list.
    const mixPool = args.exam ? rotate(examMastered, args.sessionsCompleted * 2) : masteredPool;
    if (mixPool.length > 0) {
      plan.push(...pickInterleaved(mixPool, sizes.interleaved, plan.length, rng, usedIds, recentIds));
    } else {
      const fallback = args.exam ? examRepairPicks[0] ?? args.exam.skills.find(s => SKILLS_WITH_PRACTICE.includes(s)) : firstGap;
      if (fallback) {
        plan.push(...pickItems(fallback, layerFor(fallback), sizes.interleaved, 'blocked_practice', plan.length, rng, usedIds, recentIds));
        reasoning.push('No mastered skills yet — interleaved budget reallocated to blocked practice');
      }
    }
  }

  // ── Primary skill for end-of-session summary ───────────────────────────────
  //
  // Choose the skill that appeared most in the plan, excluding warm-up.

  const primarySkillCode = pickPrimarySkill(plan) ?? firstGap ?? strengthPool[0] ?? 'ARITH_SUB_REGROUP_ZERO';

  return {
    sessionId:        crypto.randomUUID(),
    profileId:        args.profileId,
    mode:             args.mode,
    plannedItems:     plan,
    targetItems:      args.mode === 'open' ? null : targetItems,
    primarySkillCode,
    startedAt:        new Date().toISOString(),
    composerReasoning: reasoning,
  };
}

// ─── Block sizing ────────────────────────────────────────────────────────────

interface SizingContext {
  isFirstSession: boolean;
  hasGap:         boolean;
  hasSecondGap:   boolean;
  hasMultFact:    boolean;
  hasStrength:    boolean;
  /** Mastered skills (or due probes) exist — the only valid interleaved pool. */
  hasMastered:    boolean;
  /** A retention probe or a mastered skill unseen for SPACING_MIN_DAYS. Omitted = assume yes. */
  hasDueRetrieval?: boolean;
}

interface BlockSizes {
  warmup:       number;
  newMaterial:  number;
  blocked:      number;
  retrieval:    number;
  interleaved:  number;
}

/**
 * Convert the 30/30/20/20 target into concrete integer counts for this session.
 *
 * First session tilts more heavily toward warm-up and new material; steady-state
 * sessions hit the handoff ratio exactly.
 *
 * If a category has no available skill (e.g., no second gap) its budget flows
 * to the remaining categories in priority order.
 */
function computeBlockSizes(target: number, ctx: SizingContext): BlockSizes {
  // Start with the ratios, then adjust.
  let warmup      = ctx.isFirstSession && ctx.hasStrength ? 1 : 0;
  const budget    = target - warmup;

  let newMaterial = ctx.isFirstSession
    ? Math.max(1, Math.round(budget * 0.40))  // first session: more new material
    : Math.round(budget * 0.30);

  let blocked     = ctx.hasSecondGap ? Math.round(budget * 0.30)
                                     : 0;

  let retrieval   = ctx.hasMultFact ? Math.round(budget * 0.20)
                                    : ctx.isFirstSession ? 0
                                    : Math.round(budget * 0.20);

  let interleaved = ctx.hasMastered ? Math.round(budget * 0.20)
                                    : 0;

  // Reconcile rounding: sum back to budget
  let sum = newMaterial + blocked + retrieval + interleaved;
  let diff = budget - sum;

  // Distribute leftover (positive or negative) with priority: new > blocked > retrieval > interleaved
  const bag = { newMaterial, blocked, retrieval, interleaved };
  const knobs: Array<keyof typeof bag> = ['newMaterial', 'blocked', 'retrieval', 'interleaved'];
  while (diff !== 0) {
    let moved = false;
    for (const k of knobs) {
      if (diff > 0) {
        bag[k]++; diff--; moved = true;
      } else if (bag[k] > 0) {
        bag[k]--; diff++; moved = true;
      }
      if (diff === 0) break;
    }
    if (!moved) break; // target already 0 — prevent infinite loop
  }
  ({ newMaterial, blocked, retrieval, interleaved } = bag);

  // Nothing due for spaced review (and no fact drill): that time is better spent
  // moving forward. The 6–9 drill keeps its slot — fluency is the exception.
  if (ctx.hasDueRetrieval === false && !ctx.hasMultFact) {
    newMaterial += retrieval;
    retrieval = 0;
  }

  // If neither gap nor strength exist (fresh profile with no diagnostic),
  // everything collapses into newMaterial using any available items.
  if (!ctx.hasGap && !ctx.hasStrength) {
    return { warmup: 0, newMaterial: target, blocked: 0, retrieval: 0, interleaved: 0 };
  }

  return { warmup, newMaterial, blocked, retrieval, interleaved };
}

// ─── Item selection primitives ────────────────────────────────────────────────

/**
 * Pick up to `count` items for a skill, preferring:
 *   1. exact CPA layer match
 *   2. any layer (fall-through when desired layer has no fresh items)
 *   3. varied difficulties
 *
 * `usedIds` is a session-wide set that is mutated in-place: every item this
 * function emits is added to it so subsequent calls never repeat.
 */
function pickItems(
  skillCode:    string,
  desiredLayer: CPALayer,
  count:        number,
  phase:        SessionPhase,
  startPosition: number,
  rng:          () => number,
  usedIds:      Set<string>,
  recentIds:    Set<string>,
  opts: { preferDifficulty?: number } = {},
): SessionPlanItem[] {
  const pool = getItemPool(skillCode, { recentIds, rng });
  if (pool.length === 0 || count === 0) return [];

  // Filter out items already used anywhere in this session
  const fresh      = pool.filter(it => !usedIds.has(it.itemId));
  const exactLayer = fresh.filter(it => it.cpaLayer === desiredLayer);
  let candidates   = exactLayer.length > 0 ? exactLayer : fresh;

  if (candidates.length === 0) return [];  // pool exhausted for this session

  if (opts.preferDifficulty !== undefined) {
    const pref = opts.preferDifficulty;
    candidates = [...candidates].sort(
      (a, b) => Math.abs(a.difficulty - pref) - Math.abs(b.difficulty - pref),
    );
  } else {
    candidates = shuffle(candidates, rng);
  }

  const chosen = candidates.slice(0, count);
  for (const it of chosen) usedIds.add(it.itemId);   // mark used

  return chosen.map((item, i) => ({
    item,
    sessionPhase: phase,
    position:     startPosition + i,
  }));
}

/**
 * Pick `count` items from a pool of skills, alternating skills.
 * Respects the session-wide `usedIds` set and mutates it.
 */
function pickInterleaved(
  skillPool:     string[],
  count:         number,
  startPosition: number,
  rng:           () => number,
  usedIds:       Set<string>,
  recentIds:     Set<string>,
): SessionPlanItem[] {
  if (skillPool.length === 0 || count === 0) return [];
  const out: SessionPlanItem[] = [];
  for (let i = 0; i < count; i++) {
    const skill = skillPool[i % skillPool.length];
    const pool  = getItemPool(skill, { recentIds, rng })
                    .filter(it => !usedIds.has(it.itemId));
    if (pool.length === 0) continue;
    const item  = pool[Math.floor(rng() * pool.length)];
    usedIds.add(item.itemId);
    out.push({
      item,
      sessionPhase: 'interleaved',
      position:     startPosition + out.length,
    });
  }
  return out;
}

/** Which skill occupies the biggest share of the plan (ignoring warm-up)? */
function pickPrimarySkill(plan: SessionPlanItem[]): string | null {
  const counts = new Map<string, number>();
  for (const p of plan) {
    if (p.sessionPhase === 'warmup') continue;
    counts.set(p.item.skillCode, (counts.get(p.item.skillCode) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [skill, c] of counts) {
    if (c > bestCount) { best = skill; bestCount = c; }
  }
  return best;
}

// ─── Utilities ───────────────────────────────────────────────────────────────

function pickRandom<T>(arr: T[], rng: () => number): T {
  return arr[Math.floor(rng() * arr.length)];
}

function shuffle<T>(arr: T[], rng: () => number): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// ─── Runtime layer swap — Phase 3 ────────────────────────────────────────────
//
// Called by the session runner when the CPA state transitions mid-session and
// we want the next scheduled item to match the new layer. Returns the first
// fresh variant of `skillCode` at `desiredLayer`, or null if none exists.
//
// The caller is responsible for (a) adding the returned itemId to its usedIds
// set and (b) replacing the scheduled plan item in place. Callers must NOT
// mutate the returned PracticeItem.
export function pickVariantAtLayer(
  skillCode:    string,
  desiredLayer: CPALayer,
  usedIds:      Set<string>,
  rng: () => number = Math.random,
  recentIds:    Set<string> = new Set(),
): PracticeItem | null {
  const pool = getItemPool(skillCode, { recentIds, rng });
  const candidates = pool.filter(
    it => it.cpaLayer === desiredLayer && !usedIds.has(it.itemId),
  );
  if (candidates.length === 0) return null;
  return candidates[Math.floor(rng() * candidates.length)];
}

// ─── Open-mode extension ─────────────────────────────────────────────────────
//
// When the session is in 'open' mode and the plan runs out, call this to
// generate more items. Keeps interleaving the in-progress skills with
// occasional retrieval on mastered ones.

export function extendOpenPlan(args: {
  gapProfile:  GapProfile | null;
  masteryMap:  MasteryMap;
  rng?:        () => number;
  extraCount?: number;
  recentIds?:  Set<string>;
}): SessionPlanItem[] {
  const rng         = args.rng       ?? Math.random;
  const recentIds   = args.recentIds ?? new Set<string>();
  const n           = args.extraCount ?? OPEN_MODE_INITIAL_BATCH;
  const gapsOrdered = args.gapProfile?.sessionComposerNotes.blockedPracticePriority ?? [];
  const strengthPool = [...masteredSkills(args.masteryMap)];

  const usedIds = new Set<string>();
  const plan: SessionPlanItem[] = [];
  for (let i = 0; i < n; i++) {
    // Round-robin: gap, gap, strength, gap, gap, strength…
    const useStrength = (i % 3 === 2) && strengthPool.length > 0;
    const skill = useStrength
      ? strengthPool[i % strengthPool.length]
      : gapsOrdered[i % Math.max(1, gapsOrdered.length)];
    if (!skill) continue;
    const pool = getItemPool(skill, { recentIds, rng })
                   .filter(it => !usedIds.has(it.itemId));
    if (pool.length === 0) continue;
    const item = pool[Math.floor(rng() * pool.length)];
    usedIds.add(item.itemId);
    plan.push({
      item,
      sessionPhase: useStrength ? 'interleaved' : 'blocked_practice',
      position:     i,
    });
  }
  return plan;
}
