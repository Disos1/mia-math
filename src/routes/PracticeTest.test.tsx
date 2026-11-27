// @vitest-environment jsdom
/**
 * The midterm practice test: what she SEES (no right/wrong while answering),
 * and that every answer is stored as it is given.
 */
/** Synthetic regression scenarios only. Never copy learner records into tests. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import type { Profile, SessionRecord, PracticeAttempt } from '../types';
import { PracticeTest } from './PracticeTest';
import { ModePicker } from './ModePicker';
import { composePracticeTest } from '../lib/exam/practiceTest';
import { MIDTERM_2026, PRACTICE_TEST_CODE, PRACTICE_TEST_SIZE } from '../lib/exam/midterm';
import { ExamReadinessCard } from '../components/parent/ExamReadinessCard';

const PROFILE_ID = 'synthetic-profile';
const profile = {
  profileId: PROFILE_ID, avatarId: 'fox', gender: 'f', displayName: 'דמות לדוגמה',
  onboardingComplete: true, diagnosticCompletedAt: '2024-09-01T00:00:00.000Z',
  diagnosticVersion: 1, sessionsCompleted: 12, createdAt: '2024-04-20T00:00:00.000Z',
} as Profile;

const read = <T,>(key: string, fallback: T): T => {
  const raw = localStorage.getItem(key);
  return raw ? (JSON.parse(raw) as T) : fallback;
};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('mia_profile', JSON.stringify(profile));
  if (!globalThis.crypto?.randomUUID) {
    Object.defineProperty(globalThis, 'crypto', {
      value: { ...globalThis.crypto, randomUUID: () => `id-${Math.random().toString(16).slice(2)}` },
      configurable: true,
    });
  }
});
afterEach(cleanup);

/** Answer whatever is on screen with a wrong-ish answer: "1" on the keypad, or the first option. */
function answer(): void {
  const buttons = screen.getAllByRole('button');
  const text = (b: HTMLElement) => b.textContent?.trim() ?? '';
  const submit = buttons.find(b => text(b) === '✓');
  if (submit) {
    fireEvent.click(buttons.find(b => text(b) === '1')!);
    fireEvent.click(submit);
    return;
  }
  fireEvent.click(buttons[0]);
}

describe('composing a practice test', () => {
  it('has 20 questions in the poster\'s proportions, each with a worked solution', () => {
    for (const seed of ['a', 'b', 'c']) {
      const qs = composePracticeTest(MIDTERM_2026, { seed });
      expect(qs).toHaveLength(PRACTICE_TEST_SIZE);
      for (const topic of MIDTERM_2026.topics) {
        expect(qs.filter(q => q.topic === topic.n).length, `topic ${topic.n}`).toBe(topic.testItems);
      }
      for (const q of qs) expect(q.item.steps?.length, q.item.itemId).toBeGreaterThan(0);
      for (const q of qs) if (q.item.answerMode !== 'keypad') expect(new Set(q.item.options.map(String)).size, q.item.itemId).toBeGreaterThanOrEqual(3);
      expect(new Set(qs.map(q => q.item.itemId)).size).toBe(PRACTICE_TEST_SIZE);
    }
  });

  it('asks different parts of a topic, not one skill three times', () => {
    const qs = composePracticeTest(MIDTERM_2026, { seed: 'x' });
    for (const topic of MIDTERM_2026.topics.filter(t => t.testItems >= 2 && t.skills.length >= 2)) {
      const skills = new Set(qs.filter(q => q.topic === topic.n).map(q => q.item.skillCode));
      expect(skills.size, `topic ${topic.n}`).toBeGreaterThan(1);
    }
  });

  it('gives a second test different questions', () => {
    const a = composePracticeTest(MIDTERM_2026, { seed: 'one' }).map(q => q.item.itemId);
    const b = composePracticeTest(MIDTERM_2026, { seed: 'two' }).map(q => q.item.itemId);
    expect(a.filter(x => b.includes(x)).length).toBeLessThan(5);
  });
});

describe('taking the practice test', () => {
  it('shows no right/wrong while she answers, and stores each answer at once', async () => {
    render(<PracticeTest profile={profile} onDone={vi.fn()} />);
    fireEvent.click(screen.getByText('מתחילה!'));
    answer();
    await waitFor(() => expect(read<PracticeAttempt[]>(`mia_attempts::${PROFILE_ID}`, [])).toHaveLength(1));
    // Nothing like "✗" or the correct answer flashes during the test.
    expect(document.body.textContent).not.toMatch(/✗|התשובה הנכונה/);
    const recs = read<SessionRecord[]>(`mia_sessions::${PROFILE_ID}`, []);
    expect(recs[0].primarySkillCode).toBe(PRACTICE_TEST_CODE);
    expect(recs[0].itemsAttempted).toBe(1);
    expect(recs[0].completedAt).toBeNull();
  });

  it('ends with a score and walks through the mistakes', async () => {
    render(<PracticeTest profile={profile} onDone={vi.fn()} />);
    fireEvent.click(screen.getByText('מתחילה!'));
    for (let i = 0; i < PRACTICE_TEST_SIZE; i++) {
      await waitFor(() => expect(read<PracticeAttempt[]>(`mia_attempts::${PROFILE_ID}`, []).length).toBe(i));
      answer();
      await new Promise(r => setTimeout(r, 400));
    }
    await waitFor(() => expect(screen.getByText(/ענית נכון על|מושלם/)).toBeTruthy());
    const recs = read<SessionRecord[]>(`mia_sessions::${PROFILE_ID}`, []);
    expect(recs[0].itemsAttempted).toBe(PRACTICE_TEST_SIZE);
    expect(recs[0].completedAt).not.toBeNull();
    const review = screen.queryByText(/בואי נעבור על הטעויות/);
    if (review) {
      fireEvent.click(review);
      expect(screen.getByText(/פותרים יחד — טעות 1/)).toBeTruthy();
    }
  }, 30_000);
});

describe('the home screen', () => {
  it('counts down to the test, and offers the practice test only from 4 Dec', () => {
    const pick = vi.fn();
    const { unmount } = render(<ModePicker onPick={pick} onParent={vi.fn()} onTrophyRoom={vi.fn()}
      onPracticeTest={vi.fn()} now="2026-11-28T08:00:00.000Z" />);
    expect(screen.getByText(/עוד 20 ימים למבחן המחצית/)).toBeTruthy();
    expect(screen.queryByText(/מבחן ניסיון/)).toBeNull();
    unmount();
    render(<ModePicker onPick={pick} onParent={vi.fn()} onTrophyRoom={vi.fn()}
      onPracticeTest={vi.fn()} now="2026-12-05T08:00:00.000Z" />);
    expect(screen.getByText(/מבחן ניסיון/)).toBeTruthy();
  });

  it('shows nothing about the test after the test day', () => {
    render(<ModePicker onPick={vi.fn()} onParent={vi.fn()} onTrophyRoom={vi.fn()}
      onPracticeTest={vi.fn()} now="2026-12-20T08:00:00.000Z" />);
    expect(screen.queryByText(/מבחן/)).toBeNull();
  });
});

describe('the parent readiness card', () => {
  it('lists all eight topics with their colours and what is not practised yet', () => {
    const full = (ok: number) => Array.from({ length: 10 }, (_, i) => ({ c: i < ok, l: 'abstract' as const, d: '2026-11-30' }));
    render(<ExamReadinessCard gender="f" now="2026-11-30T08:00:00.000Z" records={[]}
      ledger={{ GEOM_POLYGONS: full(10), GEOM_PARALLEL_PERP: full(9) }} />);
    for (const t of MIDTERM_2026.topics) expect(screen.getByText(new RegExp(`${t.n}\\. `))).toBeTruthy();
    expect(screen.getByText('19/20')).toBeTruthy();                   // geometry pooled
    expect(screen.getAllByText(/עוד לא מספיק תרגול/).length).toBe(7);
    expect(screen.getByText(/ייפתח לה במסך הבית/)).toBeTruthy();
    expect(screen.getByText(/1 מתוך 8 נושאים ירוקים/)).toBeTruthy();
  });

  it('disappears after the test', () => {
    const { container } = render(<ExamReadinessCard gender="f" now="2026-12-19T08:00:00.000Z" records={[]} ledger={{}} />);
    expect(container.textContent).toBe('');
  });
});
