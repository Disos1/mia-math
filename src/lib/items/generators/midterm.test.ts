/** Synthetic parameter sweeps only. No learner records or external services. */
import { describe, it, expect } from 'vitest';
import { generateMathInsight } from './midterm';
import { makeRng } from '../rng';

// Ask for the whole pool, not a random sample capped below its size.
const items = generateMathInsight({ count: Infinity, recentIds: new Set(), rng: makeRng(42) });
const missing = items.filter(it => it.itemId.startsWith('G_MI_DIGIT_'));
const zero = items.filter(it => it.itemId.startsWith('G_MI_ZERO_'));
const num = (s: string) => Number(s.replace(/,/g, ''));
const calculate = (a: number, op: string, b: number): number => {
  switch (op) {
    case '+': return a + b;
    case '−': return a - b;
    case '×': return a * b;
    case '÷': return a / b;
    default: throw new Error(`Unexpected operator: ${op}`);
  }
};

describe('the entire MATH_INSIGHT pool', () => {
  it('has worked steps and valid answer modes/options for every item', () => {
    expect(items.length).toBeGreaterThan(0);
    expect(new Set(items.map(it => it.itemId)).size).toBe(items.length);
    for (const item of items) {
      expect(item.steps?.length, item.itemId).toBeGreaterThan(0);
      for (const step of item.steps!) expect(step.text.trim().length, item.itemId).toBeGreaterThan(0);
      if (item.answerMode === 'keypad') {
        expect(typeof item.correct, item.itemId).toBe('number');
        expect(Number.isFinite(item.correct), item.itemId).toBe(true);
      } else {
        expect(item.answerMode, item.itemId).toBe('choice');
        expect(new Set(item.options.map(String)).size, item.itemId).toBeGreaterThanOrEqual(3);
        expect(item.options.filter(o => String(o) === String(item.correct)), item.itemId).toHaveLength(1);
      }
    }
  });

  it('contains no negative numbers in text, options, answers or worked steps', () => {
    for (const item of items) {
      const texts = [item.question, ...item.options.map(String), String(item.correct),
        ...(item.signature === null ? [] : [String(item.signature)]), ...item.steps!.map(s => s.text)];
      for (const raw of texts) {
        const text = item.itemId.startsWith('G_MI_DIGIT_') ? raw.replace('_', String(item.correct)) : raw;
        // Remove binary subtraction and Hebrew prefix hyphens before looking for unary minus.
        const literals = text.replace(/\d[\d,]*\s*[−-]\s*(?=\d)/g, '').replace(/[א-ת]-/g, '');
        expect(literals, `${item.itemId}: ${raw}`).not.toMatch(/[−-]\s*\d/);
        // Positive operands can still produce a negative result; check those differences too.
        for (const m of text.matchAll(/(\d[\d,]*)\s+−\s+(\d[\d,]*)/g)) {
          expect(num(m[1]) - num(m[2]), `${item.itemId}: ${raw}`).toBeGreaterThanOrEqual(0);
        }
        expect(text, item.itemId).not.toMatch(/\d\s*:\s*\d/);
      }
      for (const step of item.steps!) if (step.answer !== undefined) {
        expect(Number.isInteger(step.answer), item.itemId).toBe(true);
        expect(step.answer, item.itemId).toBeGreaterThanOrEqual(0);
      }
    }
  });
});

describe('the two new insight kinds', () => {
  it('provides at least 150 distinct questions per kind', () => {
    for (const pool of [missing, zero]) {
      expect(new Set(pool.map(it => it.itemId)).size).toBeGreaterThanOrEqual(150);
      expect(new Set(pool.map(it => it.question)).size).toBe(pool.length);
    }
  });

  it('gives each missing-digit equation exactly one valid digit, within grade-4 ranges', () => {
    const operators = new Set<string>();
    const lengths = new Set<number>();
    const answers = new Set<number>();
    for (const item of missing) {
      const m = item.question.match(/([\d,_]+) ([+−×]) ([\d,]+) = ([\d,]+)/);
      expect(m, item.itemId).not.toBeNull();
      const [, masked, op, bText, resultText] = m!;
      expect(masked.match(/_/g), item.itemId).toHaveLength(1);
      const b = num(bText), result = num(resultText);
      const valid = Array.from({ length: 10 }, (_, digit) => digit)
        .filter(digit => calculate(num(masked.replace('_', String(digit))), op, b) === result);
      expect(valid, item.itemId).toEqual([item.correct]);
      const a = num(masked.replace('_', String(item.correct)));
      expect(a, item.itemId).toBeGreaterThan(0);
      expect(result, item.itemId).toBeGreaterThanOrEqual(0);
      expect(Math.max(a, b, result), item.itemId).toBeLessThanOrEqual(999_999);
      if (op === '×') {
        expect(a, item.itemId).toBeGreaterThanOrEqual(10);
        expect(a, item.itemId).toBeLessThanOrEqual(999);
        expect(b, item.itemId).toBeGreaterThanOrEqual(1);
        expect(b, item.itemId).toBeLessThanOrEqual(9);
      }
      operators.add(op);
      lengths.add(String(a).length);
      answers.add(Number(item.correct));
    }
    expect(operators).toEqual(new Set(['+', '−', '×']));
    expect(lengths).toContain(6);
    expect(answers).toEqual(new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]));
  });

  it('captures exactly the forgotten-zero slip and walks through both correct partial products', () => {
    for (const item of zero) {
      const m = item.question.match(/(\d+) × (\d+).*?([\d,]+) \+ ([\d,]+) = ([\d,]+)/);
      expect(m, item.itemId).not.toBeNull();
      const [a, b, first, unshifted, wrong] = m!.slice(1).map(num);
      expect(a, item.itemId).toBeGreaterThanOrEqual(10);
      expect(a, item.itemId).toBeLessThanOrEqual(99);
      expect(b, item.itemId).toBeGreaterThanOrEqual(10);
      expect(b, item.itemId).toBeLessThanOrEqual(99);
      expect(first, item.itemId).toBe(a * (b % 10));
      expect(unshifted, item.itemId).toBe(a * Math.floor(b / 10));
      expect(wrong, item.itemId).toBe(first + unshifted);
      expect(item.signature, item.itemId).toBe(wrong);
      expect(item.signatureCode, item.itemId).toBe('ERR_MULT_PLACEHOLDER');
      expect(item.options, item.itemId).toContain(wrong);
      expect(item.correct, item.itemId).toBe(a * b);
      expect(item.correct, item.itemId).not.toBe(wrong);
      expect(item.steps!.map(s => s.answer), item.itemId).toEqual([first, unshifted * 10, a * b]);
    }
  });

  it('uses numeric, correct partial answers and ends on the requested answer', () => {
    for (const item of [...missing, ...zero]) {
      expect(item.answerMode, item.itemId).toBe('keypad');
      expect(item.cpaLayer, item.itemId).toBe('abstract');
      expect(item.difficulty, item.itemId).toBe(3);
      expect(item.steps!.length, item.itemId).toBeGreaterThanOrEqual(2);
      for (const step of item.steps!) {
        expect(typeof step.answer, item.itemId).toBe('number');
        const m = step.text.match(/([\d,]+) ([+−×÷]) ([\d,]+) = \?/);
        if (m) expect(step.answer, `${item.itemId}: ${step.text}`).toBe(calculate(num(m[1]), m[2], num(m[3])));
      }
      expect(item.steps!.at(-1)!.answer, item.itemId).toBe(item.correct);
    }
  });
});
