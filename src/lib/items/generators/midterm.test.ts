/** Synthetic parameter sweeps only. No learner records or external services. */
import { describe, it, expect } from 'vitest';
import { generateMathInsight, generateMultOneDigit, generateWordMultDiv, orderOpsLongItems } from './midterm';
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
  it('grades every reasoning choice against the displayed arithmetic', () => {
    for (const item of items) {
      if (item.itemId.startsWith('G_MI_EST_')) {
        const [, a, b, shown] = item.question.match(/(\d+) × (\d+) = ([\d,]+)/)!;
        const actual = Number(a) * Number(b);
        const verdict = num(shown) === actual ? 'כן, סבירה'
          : num(shown) > actual ? 'לא — גדולה מדי' : 'לא — קטנה מדי';
        expect(item.correct, item.itemId).toBe(verdict);
      } else if (item.itemId.startsWith('G_MI_ERR_')) {
        const [, a, b, c, shown] = item.question.match(/(\d+) \+ (\d+) × (\d+) = (\d+)/)!;
        const right = Number(a) + Number(b) * Number(c);
        const slip = (Number(a) + Number(b)) * Number(c);
        const verdict = Number(shown) === right ? 'אין טעות'
          : Number(shown) === slip ? 'חישב לפי הסדר משמאל לימין, בלי סדר הפעולות' : 'טעה בחישוב';
        expect(item.correct, item.itemId).toBe(verdict);
      } else if (item.itemId.startsWith('G_MI_CMP_')) {
        const m = item.question.match(/([\d,]+) ([+−]) ([\d,]+) או ([\d,]+) ([+−]) ([\d,]+)/)!;
        const left = calculate(num(m[1]), m[2], num(m[3]));
        const right = calculate(num(m[4]), m[5], num(m[6]));
        expect(item.correct, item.itemId).toBe(left > right
          ? `${m[1]} ${m[2]} ${m[3]}` : `${m[4]} ${m[5]} ${m[6]}`);
      } else if (item.itemId.startsWith('G_MI_EQ_')) {
        const [, x, n] = item.question.match(/ל-(\d+) × (\d+)/)!;
        const target = Number(x) * Number(n);
        const equal = item.options.filter(o => {
          const factors = String(o).split(' × ').map(Number);
          return factors.reduce((a, b) => a * b, 1) === target;
        });
        expect(equal, item.itemId).toEqual([item.correct]);
      } else if (item.itemId.startsWith('G_MI_SIZE_')) {
        const [, a, b] = item.question.match(/(\d+) × (\d+)/)!;
        const product = Number(a) * Number(b);
        const distances = item.options.map(o => Math.abs(num(String(o)) - product));
        expect(distances.indexOf(Math.min(...distances)), item.itemId).toBe(item.options.indexOf(item.correct));
      }
    }
  });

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

describe('the other new midterm item pools', () => {
  const opts = { count: Infinity, recentIds: new Set<string>(), rng: makeRng(17) };
  const oneDigit = generateMultOneDigit(opts);
  const words = generateWordMultDiv(opts);
  const order = orderOpsLongItems();

  it('has distinct choices, one correct option, and nonnegative worked answers', () => {
    for (const pool of [oneDigit, words, order]) {
      expect(pool.length).toBeGreaterThan(100);
      expect(new Set(pool.map(i => i.itemId)).size).toBe(pool.length);
      for (const item of pool) {
        expect(Number.isInteger(item.correct), item.itemId).toBe(true);
        expect(Number(item.correct), item.itemId).toBeGreaterThanOrEqual(0);
        expect(item.options.filter(o => String(o) === String(item.correct)), item.itemId).toHaveLength(1);
        expect(new Set(item.options.map(String)).size, item.itemId).toBe(item.options.length);
        expect(item.steps?.at(-1)?.answer, item.itemId).toBe(item.correct);
        for (const step of item.steps ?? []) if (step.answer !== undefined) {
          expect(Number.isInteger(step.answer), item.itemId).toBe(true);
          expect(step.answer, item.itemId).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });

  it('solves every one-digit column and every long expression correctly, with exact divisions', () => {
    for (const item of oneDigit) {
      const [, a, b] = item.itemId.match(/^G_M1_(\d+)_(\d+)$/)!;
      expect(item.correct, item.itemId).toBe(Number(a) * Number(b));
    }
    for (const item of order) {
      const expression = item.question.slice('כמה זה '.length, -1);
      const js = expression.replaceAll('×', '*').replaceAll('÷', '/').replaceAll('−', '-');
      expect(js, item.itemId).toMatch(/^[\d\s()+*/-]+$/);
      // The generated expression is arithmetic only; JavaScript supplies an
      // independent precedence check against the generator's step evaluator.
      expect(item.correct, item.itemId).toBe(Function(`return (${js})`)());
      for (const step of item.steps ?? []) {
        const m = step.text.match(/^([\d,]+) ([+−×÷]) ([\d,]+) = \?$/);
        if (!m) continue;
        const a = num(m[1]), b = num(m[3]);
        if (m[2] === '÷') expect(a % b, item.itemId).toBe(0);
        expect(step.answer, `${item.itemId}: ${step.text}`).toBe(calculate(a, m[2], b));
      }
    }
  });

  it('matches the numbers in every word story and its worked solution', () => {
    const names = ['hall', 'tickets', 'bike', 'pencils', 'buses', 'share', 'times_more',
      'crates_sold', 'change', 'shelves', 'two_classes'];
    for (const item of words) {
      const name = names.find(n => item.itemId.startsWith(`G_WM_${n}_`))!;
      expect(name, item.itemId).toBeDefined();
      const p = item.itemId.slice(`G_WM_${name}_`.length).split('_').map(Number);
      const expected: Record<string, () => number> = {
        hall: () => p[0] * p[1], tickets: () => p[0] * p[1], bike: () => p[0] * p[1],
        pencils: () => p[0] / p[1], buses: () => p[0] / p[1], share: () => p[0] / p[1],
        times_more: () => p[0] * p[1], crates_sold: () => p[0] * p[1] - p[2],
        change: () => p[2] - p[0] * p[1], shelves: () => p[0] / p[1] + p[2],
        two_classes: () => (p[0] + p[1]) * p[2],
      };
      expect(item.correct, item.itemId).toBe(expected[name]());
      for (const n of p) expect(item.question, item.itemId).toMatch(new RegExp(`(?:${n}|${n.toLocaleString('en-US')})`));
      for (const step of item.steps ?? []) {
        const m = step.text.match(/([\d,]+) ([+−×÷]) ([\d,]+) = \?/);
        if (!m) continue;
        const a = num(m[1]), b = num(m[3]);
        if (m[2] === '÷') expect(a % b, item.itemId).toBe(0);
        expect(step.answer, `${item.itemId}: ${step.text}`).toBe(calculate(a, m[2], b));
      }
    }
  });
});
