/** Synthetic seeds only. No learner records or external services. */
import { describe, it, expect } from 'vitest';
import { composePracticeTest } from './practiceTest';
import { MIDTERM_2026, PRACTICE_TEST_SIZE } from './midterm';

describe('topic 8 in practice tests', () => {
  it('selects an eligible question across many seeds, including both new insight kinds', () => {
    const selected = new Set<string>();
    const recentIds = new Set<string>();
    for (let seed = 0; seed < 64; seed++) {
      const questions = composePracticeTest(MIDTERM_2026, { seed: `insight-${seed}`, recentIds });
      expect(questions, `seed ${seed}`).toHaveLength(PRACTICE_TEST_SIZE);
      const topic8 = questions.filter(q => q.topic === 8);
      expect(topic8, `seed ${seed}`).toHaveLength(1);
      const item = topic8[0].item;
      expect(MIDTERM_2026.topics[7].skills).toContain(item.skillCode);
      expect(item.cpaLayer).toBe('abstract');
      expect(item.steps!.length).toBeGreaterThan(0);
      if (item.answerMode !== 'keypad') expect(new Set(item.options.map(String)).size).toBeGreaterThanOrEqual(3);
      selected.add(item.itemId);
      for (const q of questions) recentIds.add(q.item.itemId);
    }
    expect([...selected].some(id => id.startsWith('G_MI_DIGIT_'))).toBe(true);
    expect([...selected].some(id => id.startsWith('G_MI_ZERO_'))).toBe(true);
  }, 30_000);
});
