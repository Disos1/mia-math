/**
 * "Is she ready for the midterm?" — one row per poster topic, coloured by her
 * last first-try answers, plus practice-test scores. Shown until the test day.
 *
 * Built for the parent's question "can she reliably score 100": green needs
 * ≥ 90% AND every part of the topic tried; "ready for 100" needs all eight
 * green AND the last practice test at 19/20 or better. See lib/exam/midterm.ts.
 */
import { useEffect, useMemo, useState } from 'react';
import type { SessionRecord } from '../../types';
import type { AttemptLedger } from '../../lib/masteryTracker';
import { t, type Gender, type LocaleKey } from '../../i18n/t';
import {
  MIDTERM_2026, activeExam, daysUntil, israelDay, practiceTestOpen, topicReadiness, practiceTestResults, readyForHundred,
  type Readiness,
} from '../../lib/exam/midterm';

const COLOR: Record<Readiness, string> = {
  green: '#16A34A', yellow: '#D97706', red: '#DC2626', unknown: '#C9C3B8',
};

const dayMonth = (iso: string) => {
  const [, month, day] = israelDay(iso.length === 10 ? `${iso}T12:00:00Z` : iso).split('-');
  return `${Number(day)}.${Number(month)}`;
};

export function ExamReadinessCard({ ledger, records, gender, now }: {
  ledger:  AttemptLedger;
  records: SessionRecord[];
  gender:  Gender;
  now?:    string;
}) {
  const [liveNow, setLiveNow] = useState(() => new Date().toISOString());
  useEffect(() => {
    if (now !== undefined) return;
    const timer = setInterval(() => setLiveNow(new Date().toISOString()), 30_000);
    return () => clearInterval(timer);
  }, [now]);
  const nowIso = now ?? liveNow;
  const exam = activeExam(nowIso, MIDTERM_2026);
  const topics = useMemo(() => (exam ? topicReadiness(exam, ledger) : []), [exam, ledger]);
  const tests = useMemo(() => practiceTestResults(records), [records]);
  if (!exam) return null;

  const days = daysUntil(exam, nowIso);
  const greens = topics.filter(x => x.status === 'green').length;
  const ready = readyForHundred(topics, tests);
  // Parent-facing, but about the child: verbs follow the child's gender.
  const m = gender === 'm';
  const she = m ? 'הוא' : 'היא', did = m ? 'עשה' : 'עשתה', toHer = m ? 'לו' : 'לה', readyW = m ? 'מוכן' : 'מוכנה';
  const g = { gender };

  return (
    <div className="bg-white card-shadow rounded-3xl p-5" style={{ borderTop: `4px solid ${ready ? '#16A34A' : '#7C3AED'}` }}>
      <div className="text-sm font-bold text-[#2D3047]">
        📝 מוכנות למבחן המחצית · {dayMonth(exam.date)}
        <span className="text-gray-500 font-medium"> · {days === 0 ? 'היום' : `עוד ${days} ימים`}</span>
      </div>

      <div className="flex flex-col gap-2 mt-3">
        {topics.map(r => (
          <div key={r.topic.n} className="flex items-start gap-2">
            <span className="mt-1.5 h-3 w-3 shrink-0 rounded-full" style={{ background: COLOR[r.status] }} />
            <div className="flex-1">
              <div className="flex justify-between gap-2 text-sm">
                <span className="font-semibold text-[#2D3047]">{r.topic.n}. {r.topic.title}</span>
                <span className="text-gray-600 shrink-0" dir="ltr">
                  {r.answered > 0 ? `${r.correct}/${r.answered}` : '—'}
                </span>
              </div>
              {r.notYet.length > 0 && (
                <div className="text-xs text-gray-500 leading-relaxed">
                  עוד לא מספיק תרגול: {r.notYet.map(s => t(`skill.${s}` as LocaleKey, g)).join(' · ')}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="mt-4 rounded-2xl bg-[#F7F3FC] p-3 text-sm text-[#2D3047]">
        <div className="font-semibold mb-1">מבחני ניסיון</div>
        {tests.length === 0 ? (
          <div className="text-gray-600">
            {!practiceTestOpen(exam, nowIso)
              ? `ייפתח ${toHer} במסך הבית ב-${dayMonth(exam.practiceFrom)}.`
              : `פתוח במסך הבית — ${she} עוד לא ${did} מבחן ניסיון.`}
          </div>
        ) : tests.map((r, i) => (
          <div key={r.sessionId} className="flex justify-between">
            <span>מבחן ניסיון {i + 1} · {dayMonth(r.startedAt)}</span>
            <span className="font-bold" dir="ltr">{r.itemsCorrect}/{r.itemsAttempted}</span>
          </div>
        ))}
      </div>

      <div className="mt-3 text-sm font-bold" style={{ color: ready ? '#16A34A' : '#2D3047' }}>
        {ready
          ? `✅ ${readyW} ל-100: כל הנושאים ירוקים, ומבחן הניסיון האחרון 19/20 ומעלה.`
          : `${greens} מתוך ${topics.length} נושאים ירוקים. "${readyW} ל-100" = כל השמונה ירוקים + מבחן ניסיון 19/20 ומעלה.`}
      </div>
      <div className="text-xs text-gray-400 mt-2 leading-relaxed">
        🟢 90% ומעלה · 🟡 70–89% · 🔴 פחות מ-70% · ⚪ עוד אין מספיק תשובות. לפי התשובות הראשונות האחרונות (עד 10) בכל מיומנות של הנושא.
      </div>
    </div>
  );
}
