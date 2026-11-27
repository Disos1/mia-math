/**
 * The grade-4 midterm (מבחן מחצית, שכבה ד') on 18 Dec 2026, and how ready she is.
 *
 * Source: the school's topic poster (8 areas), sent by the parent on 26 Nov 2026.
 * Plan approved by the parent on 27 Nov 2026 (Mia_Math_Grade4_Plan.md, v3.5):
 *
 *   • The app keeps moving with the class or ahead of it — new material is
 *     unchanged. ("the app should always progress with the material, to be at
 *     least with the class or ahead it", 27 Nov.) Exam prep lives in the REPAIR
 *     and REVIEW slots: until the test they draw only from the test topics,
 *     weakest first.
 *   • Two practice tests (מבחן ניסיון): 20 questions in the poster's
 *     proportions, no hints while answering, mistakes walked through after.
 *   • Readiness per topic from her last first-try answers; the parent screen
 *     shows it.
 *
 * Everything here switches itself off after the test day.
 */
import type { AttemptLedger } from '../masteryTracker';
import type { SessionRecord } from '../../types';

export interface ExamTopic {
  /** Number on the poster. */
  n:      number;
  title:  string;
  /** App skills that practise it. All have generators. */
  skills: string[];
  /** Questions per practice test. Sums to PRACTICE_TEST_SIZE. */
  testItems: number;
}

export interface Exam {
  id:    string;
  /** Test day, YYYY-MM-DD (Israel). */
  date:  string;
  title: string;
  topics: ExamTopic[];
  /** From this day (YYYY-MM-DD) the practice test is offered on her home screen. */
  practiceFrom: string;
}

export const MIDTERM_2026: Exam = {
  id: 'midterm-2026-12',
  date: '2026-12-18',
  title: 'מבחן מחצית',
  practiceFrom: '2026-12-04',
  topics: [
    { n: 1, title: 'מספרים בתחום המיליון', testItems: 3,
      skills: ['PLACE_VALUE_TO_MILLION', 'NUM_READ_WRITE', 'NUM_DIGIT_CARDS', 'NUM_COMPARE', 'NUM_ORDER_LINE'] },
    { n: 2, title: 'חיבור וחיסור בתחום המיליון', testItems: 3,
      skills: ['NUM_ADD_LARGE', 'ARITH_ADD_SUB_LARGE', 'ARITH_SUB_REGROUP_ZERO'] },
    { n: 3, title: 'כפל וחילוק בעשרות, מאות ואלפים שלמים', testItems: 2,
      skills: ['MULT_BY_10_100_1000', 'MULT_BY_TENS', 'DIV_TENS_BY_DIGIT', 'DIV_BY_TENS'] },
    { n: 4, title: 'כפל מספרים', testItems: 3,
      skills: ['MULT_ONE_DIGIT', 'MULT_TWO_DIGIT', 'ARITH_MULT_VERTICAL', 'MULT_VERTICAL_3BY2'] },
    { n: 5, title: 'שאלות מילוליות', testItems: 3,
      skills: ['WORD_MULT_DIV', 'NUM_WORD_LARGE', 'ARITH_WORD_2STEP', 'ARITH_WORD_3STEP'] },
    { n: 6, title: 'סדר פעולות חשבון', testItems: 3,
      skills: ['NUM_ORDER_OPS_MULT', 'NUM_ORDER_OPS'] },
    { n: 7, title: 'גאומטריה: אלכסונים, ישרים מקבילים ומאונכים', testItems: 2,
      skills: ['GEOM_POLYGONS', 'GEOM_PARALLEL_PERP'] },
    { n: 8, title: 'תובנה מתמטית', testItems: 1,
      skills: ['MATH_INSIGHT', 'NUM_CHANGE_EFFECT'] },
  ],
};

export const PRACTICE_TEST_SIZE = 20;
/** Marks a practice test in session records (no schema change needed). */
export const PRACTICE_TEST_CODE = 'MIDTERM_PRACTICE_TEST';

/** Israel calendar day of an instant. */
export function israelDay(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date(iso));
}

/** The exam she is preparing for, or null once its day is over. */
export function activeExam(nowIso: string, exam: Exam = MIDTERM_2026): Exam | null {
  return israelDay(nowIso) <= exam.date ? exam : null;
}

export function examSkills(exam: Exam): string[] {
  return [...new Set(exam.topics.flatMap(t => t.skills))];
}

export function daysUntil(exam: Exam, nowIso: string): number {
  const a = Date.parse(`${israelDay(nowIso)}T00:00:00Z`);
  const b = Date.parse(`${exam.date}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

export function practiceTestOpen(exam: Exam, nowIso: string): boolean {
  const d = israelDay(nowIso);
  return d >= exam.practiceFrom && d <= exam.date;
}

// ─── Readiness ───────────────────────────────────────────────────────────────

export type Readiness = 'green' | 'yellow' | 'red' | 'unknown';

export interface TopicReadiness {
  topic:    ExamTopic;
  answered: number;
  correct:  number;
  status:   Readiness;
  /** Skills of the topic with fewer than MIN_PER_SKILL answers. */
  notYet:   string[];
}

/** Pooled answers needed before a topic gets a colour. */
export const MIN_TOPIC_ANSWERS = 8;
/** A topic cannot be green while one of its skills has fewer answers than this. */
export const MIN_PER_SKILL = 3;

/**
 * Per topic: her last first-try answers (the mastery window — last 10 abstract
 * first attempts per skill) pooled over the topic's skills.
 *   green  ≥ 90%      yellow 70–89%      red < 70%
 *   unknown — fewer than 8 answers in all.
 * Green also needs every skill of the topic tried at least 3 times: a topic is
 * not ready because one easy part of it is.
 */
export function topicReadiness(exam: Exam, ledger: AttemptLedger): TopicReadiness[] {
  return exam.topics.map(topic => {
    let answered = 0, correct = 0;
    const notYet: string[] = [];
    for (const s of topic.skills) {
      const w = ledger[s] ?? [];
      answered += w.length;
      correct  += w.filter(e => e.c).length;
      if (w.length < MIN_PER_SKILL) notYet.push(s);
    }
    let status: Readiness;
    if (answered < MIN_TOPIC_ANSWERS) status = 'unknown';
    else {
      const acc = correct / answered;
      status = acc >= 0.9 ? 'green' : acc >= 0.7 ? 'yellow' : 'red';
      if (status === 'green' && notYet.length > 0) status = 'yellow';
    }
    return { topic, answered, correct, status, notYet };
  });
}

/** Completed practice tests, oldest first. */
export function practiceTestResults(records: SessionRecord[]): SessionRecord[] {
  return records
    .filter(r => r.primarySkillCode === PRACTICE_TEST_CODE && r.completedAt && r.itemsAttempted > 0)
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

/** "Ready for 100": every topic green and the last practice test 19/20 or better. */
export function readyForHundred(topics: TopicReadiness[], tests: SessionRecord[]): boolean {
  const last = tests[tests.length - 1];
  return topics.every(t => t.status === 'green')
    && !!last && last.itemsAttempted >= PRACTICE_TEST_SIZE && last.itemsCorrect >= PRACTICE_TEST_SIZE - 1;
}

/**
 * Repair order for the exam. Two lists, alternated, so each session's pair is
 * one thing she has hardly tried and one thing she gets wrong:
 *   • untried — fewer than 3 answers, spread round-robin across the poster's
 *     topics, least-evidence topic first, so the first sessions touch order
 *     of operations, insight, one-digit multiplication… rather than three
 *     skills of topic 1;
 *   • weak — tried, weakest first.
 * Skills at ≥ 90% on a full window are left to spaced review.
 */
export function examRepairOrder(exam: Exam, ledger: AttemptLedger): string[] {
  const w = (s: string) => ledger[s] ?? [];
  const acc = (s: string) => w(s).filter(e => e.c).length / Math.max(1, w(s).length);
  const done = (s: string) => w(s).length >= 10 && acc(s) >= 0.9;

  // Topics with the least evidence first: a topic she has never been asked
  // about outranks a fourth skill of a topic she has worked on.
  const evidence = (t: ExamTopic) => t.skills.reduce((n, s) => n + w(s).length, 0);
  const byTopic = [...exam.topics]
    .sort((a, b) => evidence(a) - evidence(b))
    .map(t => t.skills.filter(s => !done(s) && w(s).length < MIN_PER_SKILL));
  const untried: string[] = [];
  for (let i = 0; byTopic.some(l => l.length > i); i++) {
    for (const l of byTopic) if (l[i] && !untried.includes(l[i])) untried.push(l[i]);
  }
  const weak = examSkills(exam)
    .filter(s => !done(s) && w(s).length >= MIN_PER_SKILL)
    .sort((a, b) => acc(a) - acc(b));

  const out: string[] = [];
  for (let i = 0; i < Math.max(untried.length, weak.length); i++) {
    if (untried[i]) out.push(untried[i]);
    if (weak[i])    out.push(weak[i]);
  }
  return out;
}
