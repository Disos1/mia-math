/**
 * מבחן ניסיון — practice midterm (approved plan, 27 Nov 2026).
 *
 * 20 questions across the 8 poster topics. While she answers: no hints, no
 * right/wrong colours, no step ladder — as on paper. After: her score per topic,
 * then every mistake solved TOGETHER with the step ladder (she types each
 * partial result herself).
 *
 * Every answer is real evidence: it is written immediately (an interrupted test
 * keeps what she answered) and feeds mastery and the readiness card, so the
 * topics she missed rise to the top of the next sessions' exam repair.
 * The session record is marked PRACTICE_TEST_CODE — no schema change.
 */
import { useMemo, useRef, useState } from 'react';
import type { Profile, PracticeAttempt, MasteryMap, SessionPlanItem } from '../types';
import type { AttemptLedger } from '../lib/masteryTracker';
import { t } from '../i18n/t';
import { MathText } from '../components/primitives/MathText';
import { PracticeItemView, StepLadder } from './Session';
import { applyAttemptToMastery } from '../lib/masteryTracker';
import {
  loadMasteryMap, saveMasteryMap, loadLedger, saveLedger, appendAttempts,
  upsertSessionRecord, MIN_ITEMS_FOR_SESSION_COUNT,
} from '../lib/sessionStore';
import { loadRecentItemIds, appendRecentItemIds } from '../lib/items/recentItems';
import { updateProfile } from '../lib/profile';
import { MIDTERM_2026, PRACTICE_TEST_CODE } from '../lib/exam/midterm';
import { composePracticeTest, type TestQuestion } from '../lib/exam/practiceTest';

interface Props {
  profile:    Profile;
  onDone:     () => void;
}

type Stage = 'intro' | 'running' | 'results' | 'review';

export function PracticeTest({ profile, onDone }: Props) {
  const g = { gender: profile.gender };
  const [stage, setStage] = useState<Stage>('intro');
  const sessionId = useMemo(() => crypto.randomUUID(), []);
  const startedAt = useMemo(() => new Date().toISOString(), []);
  const questions = useMemo<TestQuestion[]>(
    () => composePracticeTest(MIDTERM_2026, { seed: sessionId, recentIds: loadRecentItemIds(profile.profileId) }),
    [sessionId, profile.profileId],
  );

  const [index, setIndex] = useState(0);
  type Answer = { q: TestQuestion; answer: string | number; correct: boolean };
  /** The ref is the source of truth for writing; the state is what renders. */
  const answersRef = useRef<Answer[]>([]);
  const answeredIndexRef = useRef(-1);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const masteryRef = useRef<MasteryMap>(loadMasteryMap(profile.profileId));
  const ledgerRef  = useRef<AttemptLedger>(loadLedger(profile.profileId));
  const countedRef = useRef(false);
  const seenSkills = useRef(new Set<string>());
  const [reviewAt, setReviewAt] = useState(0);
  const [ladderOpen, setLadderOpen] = useState(false);

  const record = (completed: boolean) => {
    const a = answersRef.current;
    upsertSessionRecord(profile.profileId, {
      sessionId, profileId: profile.profileId, mode: 'quantity', startedAt,
      completedAt: completed ? new Date().toISOString() : null,
      itemsAttempted: a.length, itemsCorrect: a.filter(x => x.correct).length,
      primarySkillCode: PRACTICE_TEST_CODE,
    });
    if (!countedRef.current && a.length >= MIN_ITEMS_FOR_SESSION_COUNT) {
      countedRef.current = true;
      try { updateProfile({ sessionsCompleted: profile.sessionsCompleted + 1 }); } catch { /* profile reset */ }
    }
  };

  const onAnswer = (answer: string | number, timeToAnswerMs: number) => {
    // React has not necessarily rendered the locked item when a second tap arrives.
    if (answeredIndexRef.current === index) return;
    answeredIndexRef.current = index;
    const q = questions[index];
    const correct = answer === q.item.correct;
    const attempt: PracticeAttempt = {
      id: crypto.randomUUID(), profileId: profile.profileId, sessionId,
      itemId: q.item.itemId, skillCode: q.item.skillCode,
      // Stored as mixed practice: the database accepts these phases only.
      sessionPhase: 'interleaved', cpaLayer: 'abstract',
      answer, correct, firstAttempt: true,
      signatureHit: !correct && q.item.signatureCode && answer === q.item.signature ? q.item.signatureCode : null,
      timeToAnswerMs, sequenceNumber: index, createdAt: new Date().toISOString(),
    };
    const isNew = !seenSkills.current.has(q.item.skillCode);
    seenSkills.current.add(q.item.skillCode);
    const next = applyAttemptToMastery({
      profileId: profile.profileId, attempt,
      masteryMap: masteryRef.current, ledger: ledgerRef.current, isNewSessionForSkill: isNew,
    });
    masteryRef.current = next.masteryMap;
    ledgerRef.current  = next.ledger;
    answersRef.current = [...answersRef.current, { q, answer, correct }];
    setAnswers(answersRef.current);

    // Written now: an interrupted test keeps every answer she gave.
    appendAttempts(profile.profileId, [attempt]);
    appendRecentItemIds(profile.profileId, [q.item.itemId]);
    saveMasteryMap(profile.profileId, masteryRef.current);
    saveLedger(profile.profileId, ledgerRef.current);
    const last = index + 1 >= questions.length;
    record(last);

    // A short beat so the chosen answer registers, then the next question.
    setTimeout(() => {
      if (last) setStage('results');
      else setIndex(i => i + 1);
    }, 350);
  };

  const mistakes = answers.filter(a => !a.correct);

  // ── Intro ──────────────────────────────────────────────────────────────────
  if (stage === 'intro') {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 fade-in" dir="rtl">
        <div className="bg-white card-shadow rounded-3xl p-8 max-w-md w-full text-center flex flex-col gap-5">
          <div className="text-5xl">📝</div>
          <h2 className="text-3xl font-bold">{t('exam.intro_title', g)}</h2>
          <p className="text-lg text-gray-600 leading-relaxed">{t('exam.intro_body', g)}</p>
          <button onClick={() => setStage('running')}
            className="btn-shadow bg-[#7C3AED] text-white rounded-2xl py-4 text-2xl font-bold">
            {t('exam.start', g)}
          </button>
          <button onClick={onDone} className="text-gray-500 underline">{t('exam.back', g)}</button>
        </div>
      </div>
    );
  }

  // ── Questions ──────────────────────────────────────────────────────────────
  if (stage === 'running') {
    const q = questions[index];
    const planItem: SessionPlanItem = { item: q.item, sessionPhase: 'warmup', position: index };
    return (
      <PracticeItemView
        key={index}
        planItem={planItem}
        isBlockStart={false}
        index={index}
        total={questions.length}
        mode="quantity"
        combo={0}
        feedback={null}
        isRetry={false}
        reveal={false}
        onAnswer={onAnswer}
      />
    );
  }

  // ── Results ────────────────────────────────────────────────────────────────
  if (stage === 'results') {
    const a = answers;
    const correct = a.filter(x => x.correct).length;
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 fade-in" dir="rtl">
        <div className="bg-white card-shadow rounded-3xl p-8 max-w-md w-full flex flex-col gap-4">
          <div className="text-center text-5xl">{correct === a.length ? '🏆' : '📝'}</div>
          <div className="text-center text-2xl font-bold">
            {correct === a.length ? t('exam.perfect', g) : t('exam.score', { ...g, correct, total: a.length })}
          </div>
          <div className="flex flex-col gap-1 text-base">
            {MIDTERM_2026.topics.map(topic => {
              const mine = a.filter(x => x.q.topic === topic.n);
              if (mine.length === 0) return null;
              const ok = mine.filter(x => x.correct).length;
              return (
                <div key={topic.n} className="flex justify-between gap-3">
                  <span>{topic.title}</span>
                  <span className="font-bold" dir="ltr">{ok === mine.length ? '✅' : `${ok}/${mine.length}`}</span>
                </div>
              );
            })}
          </div>
          {mistakes.length > 0 ? (
            <button onClick={() => { setReviewAt(0); setStage('review'); }}
              className="btn-shadow bg-[#7C3AED] text-white rounded-2xl py-4 text-xl font-bold mt-2">
              {t('exam.review_cta', { ...g, count: mistakes.length })}
            </button>
          ) : (
            <button onClick={onDone} className="btn-shadow bg-[#7C3AED] text-white rounded-2xl py-4 text-xl font-bold mt-2">
              {t('exam.done', g)}
            </button>
          )}
        </div>
      </div>
    );
  }

  // ── Review: solve each mistake together ────────────────────────────────────
  const m = mistakes[reviewAt];
  if (!m) return null;   // unreachable: review opens only with mistakes
  const nextMistake = () => {
    setLadderOpen(false);
    if (reviewAt + 1 >= mistakes.length) onDone();
    else setReviewAt(r => r + 1);
  };
  if (ladderOpen) {
    return <StepLadder key={`ladder-${reviewAt}`} item={m.q.item} gender={profile.gender} onDone={nextMistake} />;
  }
  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-6 fade-in" dir="rtl">
      <div className="bg-white card-shadow rounded-3xl p-6 max-w-md w-full flex flex-col gap-4">
        <div className="text-sm text-gray-500 text-center">
          {t('exam.review_title', { ...g, current: reviewAt + 1, total: mistakes.length })}
        </div>
        <div className="text-2xl leading-relaxed font-medium"><MathText>{m.q.item.question}</MathText></div>
        <div className="text-lg text-[#DC2626]"><MathText>{t('exam.your_answer', { ...g, answer: String(m.answer) })}</MathText></div>
        {(m.q.item.steps?.length ?? 0) > 0 ? (
          <button onClick={() => setLadderOpen(true)}
            className="btn-shadow bg-[#7C3AED] text-white rounded-2xl py-4 text-xl font-bold">
            {t('exam.solve_together', g)}
          </button>
        ) : (
          <>
            <div className="text-lg text-[#16A34A] font-bold"><MathText>{t('exam.right_answer', { ...g, answer: String(m.q.item.correct) })}</MathText></div>
            <button onClick={nextMistake} className="btn-shadow bg-[#7C3AED] text-white rounded-2xl py-4 text-xl font-bold">
              {t('exam.next', g)}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
