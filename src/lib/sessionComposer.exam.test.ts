/**
 * Midterm prep (18 Dec 2026): the test owns repair and review, never new
 * material. The parent's rule, 27 Nov 2026: "the app should always progress
 * with the material, to be at least with the class or ahead it".
 */
/** Synthetic regression scenarios only. Never copy learner records into tests. */
import { describe, it, expect } from 'vitest';
import type { MasteryMap, MasteryRecord, GapProfile, SessionPlan } from '../types';
import { composeSession } from './sessionComposer';
import { curriculumFrontier, type ClassPosition } from './curriculum/classPosition';
import type { AttemptLedger } from './masteryTracker';
import {
  MIDTERM_2026, examSkills, examRepairOrder, activeExam, topicReadiness, readyForHundred,
  practiceTestOpen, daysUntil, PRACTICE_TEST_CODE,
} from './exam/midterm';

const rec = (s: string, status: string, acc: number, n: number): [string, MasteryRecord] => [s, {
  profileId: 'p', skillCode: s, status, firstAttemptAccuracy: acc, itemCount: n, sessionCount: 4,
  lastPracticedAt: '2024-11-10T12:00:00.000Z', needsRetentionProbe: false, retentionProbeDueAt: null,
} as MasteryRecord];

/** Mastered the early mult/div and geometry, weak in word problems, never seen the new test topics. */
const LEARNER: MasteryMap = Object.fromEntries([
  rec('ARITH_MULT_6_9', 'שליטה', 1, 200), rec('PLACE_VALUE_TO_MILLION', 'שליטה', 0.9, 60),
  rec('MULT_BY_10_100_1000', 'שליטה', 1, 30), rec('MULT_BY_TENS', 'שליטה', 1, 40),
  rec('DIV_TENS_BY_DIGIT', 'שליטה', 0.8, 20), rec('DIV_BY_TENS', 'שליטה', 0.9, 16),
  rec('GEOM_POLYGONS', 'שליטה', 1, 15), rec('GEOM_PARALLEL_PERP', 'שליטה', 0.9, 50),
  rec('NUM_COMPARE', 'שליטה', 0.8, 28), rec('NUM_ORDER_LINE', 'שליטה', 0.8, 37),
  rec('MULT_DIV_LINK', 'בתהליך', 0.6, 30), rec('ARITH_WORD_2STEP', 'בתהליך', 0.5, 40),
  rec('GEOM_TRIANGLES', 'בתהליך', 0.4, 24), rec('FRAC_OF_QUANTITY', 'בתהליך', 0.5, 300),
  rec('NUM_ROUNDING', 'בתהליך', 0.6, 28),
]);

/** A ledger matching the map: n answers at the record's accuracy. */
const ledgerOf = (m: MasteryMap): AttemptLedger => Object.fromEntries(Object.values(m).map(r => {
  const n = Math.min(10, r.itemCount);
  const ok = Math.round(r.firstAttemptAccuracy * n);
  return [r.skillCode, Array.from({ length: n }, (_, i) => ({ c: i < ok, l: 'abstract' as const, d: '2024-11-10' }))];
}));

const POS: ClassPosition = { units: {
  numbers: 'numbers.addition', multdiv: 'multdiv.vertical_a',
  geometry: 'geometry.parallel', fractions: 'not_started' }, source: {} };
const GAP = { version: 1, computedAt: 'x', diagnosticSessionId: 'x', strands: {}, cpaStartLayer: {},
  sessionComposerNotes: { startWith: 'easy_known_skill', firstNewMaterial: 'ARITH_SUB_REGROUP_ZERO', blockedPracticePriority: [] } } as unknown as GapProfile;
const NOW = '2024-11-20T15:00:00.000Z';
const EXAM = {
  skills: examSkills(MIDTERM_2026),
  repairOrder: examRepairOrder(MIDTERM_2026, ledgerOf(LEARNER)),
  why: 'זה יהיה במבחן המחצית',
};

const compose = (k: number, exam?: typeof EXAM): SessionPlan => composeSession({
  profileId: 'p', gapProfile: GAP, masteryMap: LEARNER, mode: 'quantity', sessionsCompleted: k,
  rng: () => 0.5, now: NOW, targetGrade: 4, classPosition: POS, exam,
});
const phase = (s: SessionPlan, ph: string) => s.plannedItems.filter(p => p.sessionPhase === ph);

describe('exam mode keeps her with the class', () => {
  it('gives exactly the same new material with and without the exam', () => {
    for (const k of [10, 11, 12]) {
      const skills = (s: SessionPlan) => [...new Set(phase(s, 'new_material').map(p => p.item.skillCode))].sort();
      expect(skills(compose(k, EXAM))).toEqual(skills(compose(k)));
    }
  });

  it('new material is the class unit or ahead of it in every book', () => {
    const f = curriculumFrontier(POS, LEARNER);
    for (const t of f.targets) expect(t.aheadBy, t.strand).toBeGreaterThanOrEqual(0);
    const fresh = new Set([10, 11, 12].flatMap(k => phase(compose(k, EXAM), 'new_material').map(p => p.item.skillCode)));
    expect(fresh.size).toBeGreaterThan(0);
    for (const s of fresh) expect(f.targets.map(t => t.skill)).toContain(s);
  });
});

describe('exam mode owns repair and review', () => {
  const week = [10, 11, 12, 13].map(k => compose(k, EXAM));

  it('repairs only test topics — triangles and fractions wait until after the 18th', () => {
    const test = new Set(examSkills(MIDTERM_2026));
    for (const s of week) {
      for (const p of phase(s, 'blocked_practice')) expect(test.has(p.item.skillCode), p.item.skillCode).toBe(true);
    }
  });

  it('works on two test skills per session', () => {
    for (const s of week) expect(new Set(phase(s, 'blocked_practice').map(p => p.item.skillCode)).size).toBe(2);
  });

  it('brings in something she has never tried, and shows it solved first', () => {
    const blocked = phase(week[0], 'blocked_practice');
    const fresh = blocked.filter(p => LEARNER[p.item.skillCode] === undefined);
    expect(fresh.length).toBeGreaterThan(0);
    expect(fresh[0].isWorkedExample).toBe(true);
  });

  it('tells her why, on the block banner', () => {
    for (const p of phase(week[0], 'blocked_practice')) expect(p.prereqWhy).toBe(EXAM.why);
  });

  it('reviews mastered test topics, not other mastered skills', () => {
    const test = new Set(examSkills(MIDTERM_2026));
    for (const s of week) {
      for (const p of [...phase(s, 'interleaved'), ...phase(s, 'spaced_retrieval')]) {
        expect(test.has(p.item.skillCode), p.item.skillCode).toBe(true);
      }
    }
  });

  it('leaves a test skill she already gets right to review, not repair', () => {
    expect(EXAM.repairOrder).not.toContain('MULT_BY_10_100_1000');   // 10/10
    expect(EXAM.repairOrder).toContain('DIV_TENS_BY_DIGIT');         // 8/10 — not 100 yet
  });

  it('reaches every test topic within two weeks of normal practice', () => {
    // Each session, the two repaired skills gain 5 answers at 80% — as if she practised.
    const ledger = ledgerOf(LEARNER);
    const touched = new Set<number>();
    for (let k = 10; k < 18; k++) {
      const exam = { ...EXAM, repairOrder: examRepairOrder(MIDTERM_2026, ledger) };
      const s = compose(k, exam);
      for (const skill of new Set(phase(s, 'blocked_practice').map(p => p.item.skillCode))) {
        ledger[skill] = [...(ledger[skill] ?? []), ...Array.from({ length: 5 }, (_, i) => ({ c: i < 4, l: 'abstract' as const, d: '2024-11-20' }))].slice(-10);
        for (const t of MIDTERM_2026.topics) if (t.skills.includes(skill)) touched.add(t.n);
      }
      // New material and review count too: the class's units and her mastered topics are on the test.
      for (const p of [...phase(s, 'new_material'), ...phase(s, 'interleaved'), ...phase(s, 'spaced_retrieval')]) for (const t of MIDTERM_2026.topics) if (t.skills.includes(p.item.skillCode)) touched.add(t.n);
    }
    expect([...touched].sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('pairs something new to her with something she gets wrong', () => {
    const order = EXAM.repairOrder;
    expect(LEARNER[order[0]]).toBeUndefined();
    expect(LEARNER[order[1]]?.firstAttemptAccuracy).toBeLessThan(0.9);
  });

  it('without the exam, repair is unchanged (it may pick non-test skills)', () => {
    const plain = [10, 11, 12, 13, 14, 15].map(k => compose(k));
    const repaired = new Set(plain.flatMap(s => phase(s, 'blocked_practice').map(p => p.item.skillCode)));
    expect([...repaired].some(s => !examSkills(MIDTERM_2026).includes(s))).toBe(true);
  });

  it('keeps non-exam retention probes out of the review slots', () => {
    const map = { ...LEARNER, ARITH_MULT_6_9: {
      ...LEARNER.ARITH_MULT_6_9, needsRetentionProbe: true,
      retentionProbeDueAt: '2024-11-01T00:00:00.000Z',
    } };
    const plan = composeSession({
      profileId: 'p', gapProfile: GAP, masteryMap: map, mode: 'quantity', sessionsCompleted: 10,
      rng: () => 0.5, now: NOW, targetGrade: 4, classPosition: POS, exam: EXAM,
    });
    const examSet = new Set(EXAM.skills);
    for (const p of [...phase(plan, 'spaced_retrieval'), ...phase(plan, 'interleaved')]) {
      expect(examSet.has(p.item.skillCode), p.item.skillCode).toBe(true);
    }
  });

  it('does not fill spare exam retrieval slots from unrelated gaps', () => {
    const map: MasteryMap = Object.fromEntries(Object.entries(LEARNER).map(([s, r]) => [s, {
      ...r, lastPracticedAt: NOW,
      needsRetentionProbe: s === 'GEOM_POLYGONS',
      retentionProbeDueAt: s === 'GEOM_POLYGONS' ? '2024-11-01T00:00:00.000Z' : null,
    }]));
    const plan = composeSession({
      profileId: 'p', gapProfile: GAP, masteryMap: map, mode: 'quantity', sessionsCompleted: 10,
      rng: () => 0.5, now: NOW, targetGrade: 4, classPosition: POS, exam: EXAM,
    });
    for (const p of phase(plan, 'spaced_retrieval')) expect(EXAM.skills).toContain(p.item.skillCode);
    expect(plan.plannedItems.length).toBe(plan.targetItems);
  });

  it('does not spend blocked slots on non-exam skills when all exam skills are secure', () => {
    const map = { ...LEARNER, ...Object.fromEntries(EXAM.skills.map(s => rec(s, 'שליטה', 1, 30))) };
    const plan = composeSession({
      profileId: 'p', gapProfile: GAP, masteryMap: map, mode: 'quantity', sessionsCompleted: 10,
      rng: () => 0.5, now: NOW, targetGrade: 4, classPosition: POS,
      exam: { ...EXAM, repairOrder: [] },
    });
    const examSet = new Set(EXAM.skills);
    for (const p of phase(plan, 'blocked_practice')) expect(examSet.has(p.item.skillCode), p.item.skillCode).toBe(true);
    expect(phase(plan, 'new_material').length).toBeGreaterThan(0);
    expect(plan.plannedItems.length).toBe(plan.targetItems);
  });

  it('composes a full session from an empty mastery map and ledger', () => {
    const exam = { ...EXAM, repairOrder: examRepairOrder(MIDTERM_2026, {}) };
    const plan = composeSession({
      profileId: 'p', gapProfile: GAP, masteryMap: {}, mode: 'quantity', sessionsCompleted: 0,
      rng: () => 0.5, now: NOW, targetGrade: 4, classPosition: POS, exam,
    });
    expect(plan.plannedItems.length).toBe(plan.targetItems);
    expect(phase(plan, 'new_material').length).toBeGreaterThan(0);
    for (const p of phase(plan, 'blocked_practice')) expect(exam.skills).toContain(p.item.skillCode);
  });

  it('does not lose blocked slots when the only repair skill is already new material', () => {
    const current = phase(compose(10), 'new_material')[0].item.skillCode;
    const plan = compose(10, { ...EXAM, repairOrder: [current] });
    expect(plan.plannedItems.length).toBe(plan.targetItems);
    for (const p of phase(plan, 'blocked_practice')) expect(EXAM.skills).toContain(p.item.skillCode);
  });
});

describe('the exam calendar', () => {
  it('is active through the test day in Israel time, then switches itself off', () => {
    expect(activeExam('2026-11-27T10:00:00.000Z')).not.toBeNull();
    expect(activeExam('2026-12-18T21:30:00.000Z')).not.toBeNull();   // 23:30 on the 18th
    expect(activeExam('2026-12-18T22:30:00.000Z')).toBeNull();       // 00:30 on the 19th
  });

  it('offers the practice test from Friday 4 Dec to the test day', () => {
    expect(practiceTestOpen(MIDTERM_2026, '2026-12-03T12:00:00.000Z')).toBe(false);
    expect(practiceTestOpen(MIDTERM_2026, '2026-12-04T06:00:00.000Z')).toBe(true);
    expect(practiceTestOpen(MIDTERM_2026, '2026-12-19T06:00:00.000Z')).toBe(false);
  });

  it('counts days to the test', () => {
    expect(daysUntil(MIDTERM_2026, '2026-11-27T10:00:00.000Z')).toBe(21);
  });

  it('gives every poster topic practice, and a 20-question test in its proportions', () => {
    expect(MIDTERM_2026.topics.map(t => t.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(MIDTERM_2026.topics.reduce((a, t) => a + t.testItems, 0)).toBe(20);
  });
});

describe('readiness', () => {
  const full = (ok: number, n = 10) => Array.from({ length: n }, (_, i) => ({ c: i < ok, l: 'abstract' as const, d: '2026-12-01' }));

  it('is unknown until there is evidence, and never green with an untried part', () => {
    const r = topicReadiness(MIDTERM_2026, { GEOM_POLYGONS: full(10) });
    expect(r[6].status).toBe('yellow');            // polygons 10/10, parallel untried
    expect(r[6].notYet).toEqual(['GEOM_PARALLEL_PERP']);
    expect(r[0].status).toBe('unknown');
  });

  it('colours by pooled first-try answers', () => {
    const r = topicReadiness(MIDTERM_2026, { GEOM_POLYGONS: full(10), GEOM_PARALLEL_PERP: full(9) });
    expect(r[6].status).toBe('green');
    const w = topicReadiness(MIDTERM_2026, { GEOM_POLYGONS: full(6), GEOM_PARALLEL_PERP: full(6) });
    expect(w[6].status).toBe('red');
  });

  it('calls her ready for 100 only with every topic green and a 19/20 practice test', () => {
    const ledger: AttemptLedger = Object.fromEntries(examSkills(MIDTERM_2026).map(s => [s, full(10)]));
    const topics = topicReadiness(MIDTERM_2026, ledger);
    const test = (c: number) => [{ sessionId: 's', profileId: 'p', mode: 'quantity' as const, startedAt: 'x', completedAt: 'y',
      itemsAttempted: 20, itemsCorrect: c, primarySkillCode: PRACTICE_TEST_CODE }];
    expect(readyForHundred(topics, test(19))).toBe(true);
    expect(readyForHundred(topics, test(17))).toBe(false);
    expect(readyForHundred(topics, [])).toBe(false);
  });
});

describe('exam mode keeps times-table practice', () => {
  it('with no review due, a times-table gap still gets the retrieval slot: topics 3–6 rest on it', () => {
    // Everything practised yesterday: no spaced review is due.
    const rest: MasteryMap = Object.fromEntries(Object.entries(LEARNER)
      .filter(([s]) => s !== 'ARITH_MULT_6_9')
      .map(([s, r]) => [s, { ...r, lastPracticedAt: '2024-11-19T12:00:00.000Z' }]));
    const gap = { ...GAP, strands: { ARITH: { status: 'בתהליך', activeErrors: ['ERR_MULT_FACT'] } } } as unknown as GapProfile;
    const plan = composeSession({
      profileId: 'p', gapProfile: gap, masteryMap: rest, mode: 'quantity', sessionsCompleted: 10,
      rng: () => 0.5, now: NOW, targetGrade: 4, classPosition: POS, exam: EXAM,
    });
    expect(phase(plan, 'spaced_retrieval').some(p => p.item.skillCode === 'ARITH_MULT_6_9')).toBe(true);
  });
});
