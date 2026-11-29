/**
 * Content added for her grade-4 midterm (מבחן מחצית, 18 Dec 2026).
 *
 * The school's poster lists eight areas. Four had no practice, or only a thin
 * slice of it, when they were mapped against the app on 26 Nov 2026:
 *
 *   • MULT_ONE_DIGIT — 2-digit × 1-digit and 3-digit × 1-digit, in the column.
 *     The book starts at a two-digit factor, so the app never practised these.
 *   • Long order-of-operations exercises — the class board on 16 Nov had
 *     3–4-step expressions with brackets (`2×(34+12:4)-120:6`), while
 *     NUM_ORDER_OPS_MULT only had two-step ones. Added to that skill.
 *   • WORD_MULT_DIV — word problems with × and ÷. The app had only + and −
 *     stories with large numbers.
 *   • MATH_INSIGHT (תובנה מתמטית) — reasoning without full calculation: is an
 *     answer reasonable, what went wrong, which is bigger, which exercise is
 *     equal. The poster gives no examples; this is our reading of the topic.
 *
 * Rules kept: no negative numbers anywhere (the board's `(12-13)×4` was a
 * typo for 13-12); every division is exact; results stay within a million.
 * Division is written ÷ here and DISPLAYED as ":" by MathText.
 * Sentences are hand-written; only the numbers sweep (see word2step.ts).
 */
import type { PracticeItem, WorkedStep } from '../../../types';
import { buildItem, pickFromCombos, type GenerateOpts } from '../shared';

const fmt = (n: number) => n.toLocaleString('en-US');

// ─── MULT_ONE_DIGIT ─────────────────────────────────────────────────────────

const M1 = 'MULT_ONE_DIGIT';

/** Column multiplication with carrying, one rung per place. */
export function columnSteps(a: number, b: number): WorkedStep[] {
  const digits = String(a).split('').map(Number).reverse();   // ones first
  const names = ['אחדות', 'עשרות', 'מאות'];
  const steps: WorkedStep[] = [];
  let carry = 0;
  digits.forEach((d, i) => {
    const v = d * b + carry;
    const isLast = i === digits.length - 1;
    const carryText = carry ? ` + ${carry} (מה שעבר)` : '';
    steps.push({ text: `${names[i]}: ${d} × ${b}${carryText} = ?`, answer: v });
    if (!isLast) {
      const next = Math.floor(v / 10);
      steps.push({
        text: next
          ? `כותבים ${v % 10} ב${names[i]}, ו-${next} עובר ל${names[i + 1]}.`
          : `כותבים ${v % 10} ב${names[i]}. שום דבר לא עובר.`,
      });
      carry = next;
    }
  });
  steps.push({ text: `התוצאה: ${fmt(a)} × ${b} = ?`, answer: a * b });
  return steps;
}

/** The forgotten carry: every column keeps only its ones digit, the leftmost
 *  writes its whole product — 47 × 6 → "24" then "2" → 242 (right: 282). */
function noCarry(a: number, b: number): number {
  return Number(String(a).split('').map(Number)
    .map((d, i) => (i === 0 ? String(d * b) : String((d * b) % 10))).join(''));
}

function* multOneDigit(): Generator<PracticeItem> {
  const seen = new Set<string>();
  const one = (a: number, b: number, difficulty: number) => {
    const id = `G_M1_${a}_${b}`;
    if (seen.has(id)) return null;
    seen.add(id);
    const wrong = noCarry(a, b);
    return buildItem({
      itemId: id, skillCode: M1,
      question: `כמה זה ${fmt(a)} × ${b}?`,
      correct: a * b,
      signature: wrong !== a * b ? wrong : null, signatureCode: null,
      distractors: [], cpaLayer: 'abstract', difficulty, answerMode: 'keypad', rng: () => 0.5,
      steps: columnSteps(a, b),
    });
  };
  // Two digits × one digit.
  for (let a = 12; a <= 99; a += 1) {
    if (a % 10 === 0) continue;
    for (let b = 3; b <= 9; b += 2) {
      const it = one(a, b, 2);
      if (it) yield it;
    }
  }
  // Three digits × one digit, including internal zeros (305 × 7).
  for (let a = 103; a <= 989; a += 7) {
    for (let b = 2; b <= 9; b++) {
      const it = one(a, b, 3);
      if (it) yield it;
    }
  }
}

// ─── Order of operations — long expressions ─────────────────────────────────

type Tok = number | '+' | '−' | '×' | '÷' | '(' | ')';

function tokenize(expr: string): Tok[] {
  const out: Tok[] = [];
  const re = /\d+|[+−×÷()]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(expr)) !== null) {
    out.push(/\d/.test(m[0]) ? Number(m[0]) : (m[0] as Tok));
  }
  return out;
}

const apply = (l: number, op: Tok, r: number): number | null => {
  switch (op) {
    case '+': return l + r;
    case '−': return l - r >= 0 ? l - r : null;
    case '×': return l * r;
    case '÷': return r !== 0 && l % r === 0 ? l / r : null;
    default:  return null;
  }
};

/**
 * Evaluate with the school's order — brackets, then × and ÷ in the order they
 * are written, then + and −. Every operation is recorded as a step. Returns
 * null if any step goes negative or divides with a remainder.
 */
export function evaluateWithSteps(expr: string): { value: number; steps: Array<[number, Tok, number, number]> } | null {
  const toks = tokenize(expr);
  let i = 0;
  const steps: Array<[number, Tok, number, number]> = [];
  let bad = false;
  const op = (l: number, o: Tok, r: number) => {
    const v = apply(l, o, r);
    if (v === null) { bad = true; return 0; }
    steps.push([l, o, r, v]);
    return v;
  };
  const factor = (): number => {
    const t = toks[i++];
    if (t === '(') { const v = sum(); i++; return v; }
    return t as number;
  };
  const product = (): number => {
    let v = factor();
    while (toks[i] === '×' || toks[i] === '÷') { const o = toks[i++]; v = op(v, o, factor()); }
    return v;
  };
  const sum = (): number => {
    let v = product();
    while (toks[i] === '+' || toks[i] === '−') { const o = toks[i++]; v = op(v, o, product()); }
    return v;
  };
  const value = sum();
  return bad ? null : { value, steps };
}

/** The classic slip: brackets respected, everything else strictly in writing order. */
export function leftToRight(expr: string): number | null {
  const toks = tokenize(expr);
  let i = 0;
  const run = (): number | null => {
    let v: number | null = null;
    let pending: Tok | null = null;
    while (i < toks.length && toks[i] !== ')') {
      const t = toks[i++];
      let val: number | null;
      if (t === '(') { val = run(); i++; }
      else if (typeof t === 'number') val = t;
      else { pending = t; continue; }
      if (val === null) return null;
      v = v === null ? val : apply(v, pending!, val);
      if (v === null) return null;
    }
    return v;
  };
  return run();
}

const OM = 'NUM_ORDER_OPS_MULT';

/** Shapes taken from the class board, 16 Nov 2026 (numbers swept). */
const SHAPES: Array<(p: number[]) => string> = [
  // 2×(34+12:4)-120:6
  ([a, b, c, d, e, f]) => `${a} × (${b} + ${c * d} ÷ ${d}) − ${e * f} ÷ ${f}`,
  // 160:4×2+120:2×4
  ([a, b, c, d, e, f]) => `${a * b} ÷ ${b} × ${c} + ${d * e} ÷ ${e} × ${f}`,
  // (2×4)+12×2
  ([a, b, c, d]) => `(${a} × ${b}) + ${c} × ${d}`,
  // 35:5+3×2
  ([a, b, c, d]) => `${a * b} ÷ ${b} + ${c} × ${d}`,
  // 35-(12:4)×5
  ([a, b, c, d]) => `${a * 10 + b * c} − (${b * d} ÷ ${d}) × ${c}`,
  // (30+15:3):7
  ([a, b, c, d]) => `(${a * d * c - b} + ${b * c} ÷ ${c}) ÷ ${d}`,
  // 3+5×(9-1)
  ([a, b, c, d]) => `${a} + ${b} × (${c + d} − ${d})`,
  // 16-(4+1×8):3
  ([a, b, c, d, e]) => `${a * 10 + e} − (${b} + ${c} × ${d}) ÷ ${e}`,
  // (13-12)×4+64:8, the board's typo corrected
  ([a, b, c, d, e]) => `(${a + b} − ${b}) × ${c} + ${d * e} ÷ ${e}`,
];

function* orderOpsLong(): Generator<PracticeItem> {
  const seen = new Set<string>();
  const vals = [2, 3, 4, 5, 6, 7, 8, 9];
  for (const [si, shape] of SHAPES.entries()) {
    let made = 0;
    // A deterministic walk over parameter tuples: varied, finite, no listing.
    for (let k = 0; k < 4000 && made < 90; k++) {
      const p = [0, 1, 2, 3, 4, 5].map(j => vals[(k * (j * 3 + 1) + j * j + Math.floor(k / (j + 2))) % vals.length]);
      const expr = shape(p);
      if (seen.has(expr)) continue;
      const ev = evaluateWithSteps(expr);
      if (!ev || ev.value > 2_000 || ev.steps.length < 3) continue;
      seen.add(expr);
      made++;
      const naive = leftToRight(expr);
      const sig = naive !== null && naive !== ev.value ? naive : null;
      const steps: WorkedStep[] = [
        { text: 'סדר הפעולות: קודם מה שבסוגריים, אחר כך כפל וחילוק לפי הסדר שבו הם כתובים, ובסוף חיבור וחיסור.' },
        ...ev.steps.map(([l, o, r, v]) => ({ text: `${fmt(l)} ${o} ${fmt(r)} = ?`, answer: v })),
      ];
      yield buildItem({
        itemId: `G_OM_LONG_${si}_${expr.replace(/\D+/g, '_')}`, skillCode: OM,
        question: `כמה זה ${expr}?`,
        correct: ev.value,
        signature: sig, signatureCode: sig !== null ? 'ERR_ORDER_OPS' : null,
        distractors: [], cpaLayer: 'abstract', difficulty: ev.steps.length >= 4 ? 4 : 3,
        answerMode: 'keypad', rng: () => 0.5,
        steps,
      });
    }
  }
}

// ─── WORD_MULT_DIV ──────────────────────────────────────────────────────────

const WM = 'WORD_MULT_DIV';

interface WordTemplate {
  id:    string;
  /** Parameter sweep: every tuple yields one story. */
  sweep: () => Generator<number[]>;
  ask:   (p: number[]) => string;
  solve: (p: number[]) => number;
  /** The wrong story: the other operation on the same two numbers. */
  grab:  (p: number[]) => number | null;
  steps: (p: number[]) => WorkedStep[];
}

function* range2(a0: number, a1: number, as: number, b0: number, b1: number, bs: number): Generator<number[]> {
  for (let a = a0; a <= a1; a += as) for (let b = b0; b <= b1; b += bs) yield [a, b];
}

const WORD: WordTemplate[] = [
  {
    id: 'hall',
    sweep: () => range2(12, 48, 3, 11, 35, 4),
    ask: ([r, s]) => `באולם ${r} שורות, ובכל שורה ${s} כיסאות. כמה כיסאות יש באולם?`,
    solve: ([r, s]) => r * s, grab: ([r, s]) => r + s,
    steps: ([r, s]) => [{ text: `${r} שורות, ובכל אחת ${s} — אותו מספר בכל שורה, אז כופלים.` }, { text: `${r} × ${s} = ?`, answer: r * s }],
  },
  {
    id: 'tickets',
    sweep: () => range2(13, 95, 6, 3, 9, 1),
    ask: ([p, n]) => `כרטיס להצגה עולה ${p} ש"ח. כמה ישלמו ${n} חברות?`,
    solve: ([p, n]) => p * n, grab: ([p, n]) => p + n,
    steps: ([p, n]) => [{ text: `כל אחת משלמת ${p}, ויש ${n} — כופלים.` }, { text: `${p} × ${n} = ?`, answer: p * n }],
  },
  {
    id: 'bike',
    sweep: () => range2(105, 480, 25, 2, 9, 1),
    ask: ([p, n]) => `אופניים עולים ${p} ש"ח. בית ספר קנה ${n} אופניים. כמה שילם?`,
    solve: ([p, n]) => p * n, grab: ([p, n]) => p + n,
    steps: ([p, n]) => [{ text: `${n} פעמים ${p} — כופלים.` }, { text: `${p} × ${n} = ?`, answer: p * n }],
  },
  {
    id: 'pencils',
    sweep: () => (function* () { for (const k of [10, 20, 30, 40, 50, 60, 100, 200]) for (let q = 3; q <= 40; q += 3) yield [k * q, k]; })(),
    ask: ([n, k]) => `במפעל ארזו ${fmt(n)} עפרונות בקופסאות, ${k} עפרונות בכל קופסה. כמה קופסאות מילאו?`,
    solve: ([n, k]) => n / k, grab: ([n, k]) => n - k,
    steps: ([n, k]) => [{ text: `מחלקים את כל העפרונות לקבוצות של ${k} — חילוק.` }, { text: `${fmt(n)} ÷ ${k} = ?`, answer: n / k }],
  },
  {
    id: 'buses',
    sweep: () => (function* () { for (const k of [40, 50, 60]) for (let q = 3; q <= 12; q++) yield [k * q, k]; })(),
    ask: ([n, k]) => `לטיול יוצאים ${n} תלמידים. בכל אוטובוס ${k} מקומות, וכל האוטובוסים מלאים. כמה אוטובוסים יש?`,
    solve: ([n, k]) => n / k, grab: ([n, k]) => n - k,
    steps: ([n, k]) => [{ text: `כמה פעמים ${k} נכנס ב-${n}? חילוק.` }, { text: `${n} ÷ ${k} = ?`, answer: n / k }],
  },
  {
    id: 'share',
    sweep: () => (function* () { for (let d = 3; d <= 9; d++) for (let q = 12; q <= 90; q += 7) yield [d * q, d]; })(),
    ask: ([n, d]) => `${d} חברות חילקו ביניהן בשווה ${n} מדבקות. כמה מדבקות קיבלה כל אחת?`,
    solve: ([n, d]) => n / d, grab: ([n, d]) => n * d,
    steps: ([n, d]) => [{ text: `חלוקה שווה בין ${d} — חילוק.` }, { text: `${n} ÷ ${d} = ?`, answer: n / d }],
  },
  {
    id: 'times_more',
    sweep: () => range2(120, 950, 65, 2, 9, 1),
    ask: ([a, k]) => `באוטובוס נסעו ${a} נוסעים ביום, וברכבת פי ${k} יותר. כמה נוסעים נסעו ברכבת?`,
    solve: ([a, k]) => a * k, grab: ([a, k]) => a + k,
    steps: ([a, k]) => [{ text: `"פי ${k} יותר" — כופלים ב-${k}, לא מוסיפים ${k}.` }, { text: `${a} × ${k} = ?`, answer: a * k }],
  },
  // Two steps.
  {
    id: 'crates_sold',
    sweep: () => (function* () { for (let b = 12; b <= 36; b += 4) for (const k of [12, 15, 20, 24]) for (const s of [35, 70, 105]) yield [b, k, s]; })(),
    ask: ([b, k, s]) => `בחנות ${b} ארגזים, ובכל ארגז ${k} בקבוקים. מכרו ${s} בקבוקים. כמה בקבוקים נשארו?`,
    solve: ([b, k, s]) => b * k - s, grab: ([b, k, s]) => b * k + s,
    steps: ([b, k, s]) => [
      { text: `קודם: כמה בקבוקים היו? ${b} × ${k} = ?`, answer: b * k },
      { text: `מכרו ${s}, אז מחסרים: ${b * k} − ${s} = ?`, answer: b * k - s },
    ],
  },
  {
    id: 'change',
    sweep: () => (function* () { for (let n = 3; n <= 9; n++) for (let p = 12; p <= 48; p += 6) for (const bill of [200, 500]) if (n * p < bill) yield [n, p, bill]; })(),
    ask: ([n, p, bill]) => `נועה קנתה ${n} מחברות, כל אחת ב-${p} ש"ח, ושילמה בשטר של ${bill} ש"ח. כמה עודף קיבלה?`,
    solve: ([n, p, bill]) => bill - n * p, grab: ([, p, bill]) => bill - p,
    steps: ([n, p, bill]) => [
      { text: `קודם: כמה עלו כל המחברות? ${n} × ${p} = ?`, answer: n * p },
      { text: `העודף: ${bill} − ${n * p} = ?`, answer: bill - n * p },
    ],
  },
  {
    id: 'shelves',
    sweep: () => (function* () { for (let k = 3; k <= 8; k++) for (let q = 15; q <= 60; q += 9) for (const e of [4, 7, 12]) yield [k * q, k, e]; })(),
    ask: ([n, k, e]) => `בספרייה ${n} ספרים חדשים. סידרו אותם בשווה על ${k} מדפים, ואחר כך הוסיפו לכל מדף עוד ${e} ספרים. כמה ספרים יש עכשיו על כל מדף?`,
    solve: ([n, k, e]) => n / k + e, grab: ([n, , e]) => n + e,
    steps: ([n, k, e]) => [
      { text: `קודם: כמה ספרים על כל מדף? ${n} ÷ ${k} = ?`, answer: n / k },
      { text: `ועוד ${e}: ${n / k} + ${e} = ?`, answer: n / k + e },
    ],
  },
  {
    id: 'two_classes',
    sweep: () => (function* () { for (let a = 21; a <= 35; a += 2) for (let b = 22; b <= 36; b += 3) for (const p of [15, 25, 40]) yield [a, b, p]; })(),
    ask: ([a, b, p]) => `בכיתה אחת ${a} תלמידים ובכיתה שנייה ${b}. כל תלמיד משלם ${p} ש"ח לטיול. כמה ישלמו שתי הכיתות יחד?`,
    solve: ([a, b, p]) => (a + b) * p, grab: ([a, b, p]) => a + b * p,
    steps: ([a, b, p]) => [
      { text: `קודם: כמה תלמידים יחד? ${a} + ${b} = ?`, answer: a + b },
      { text: `כל אחד משלם ${p}: ${a + b} × ${p} = ?`, answer: (a + b) * p },
    ],
  },
];

function* wordMultDiv(): Generator<PracticeItem> {
  for (const t of WORD) {
    for (const p of t.sweep()) {
      const answer = t.solve(p);
      if (!Number.isInteger(answer) || answer <= 0 || answer > 999_999) continue;
      const g = t.grab(p);
      const sig = g !== null && g > 0 && g !== answer && Number.isInteger(g) ? g : null;
      yield buildItem({
        itemId: `G_WM_${t.id}_${p.join('_')}`, skillCode: WM,
        question: t.ask(p),
        correct: answer,
        signature: sig, signatureCode: sig !== null ? 'ERR_NUMBER_GRAB' : null,
        distractors: [], cpaLayer: 'abstract',
        difficulty: t.steps(p).filter(s => s.answer !== undefined).length >= 2 ? 3 : 2,
        answerMode: 'keypad', rng: () => 0.5,
        steps: t.steps(p),
      });
    }
  }
}

// ─── MATH_INSIGHT ───────────────────────────────────────────────────────────

const MI = 'MATH_INSIGHT';

/** Hide one digit of the first operand; inverse operations recover it in two rungs. */
function* missingDigitItems(a: number, b: number, op: '+' | '−' | '×'): Generator<PracticeItem> {
  const solve = (n: number) => op === '+' ? n + b : op === '−' ? n - b : n * b;
  const result = solve(a);
  const tag = op === '+' ? 'add' : op === '−' ? 'sub' : 'mult';
  const places = ['אחדות', 'עשרות', 'מאות', 'אלפים', 'עשרות אלפים', 'מאות אלפים'];
  const inverse = op === '+' ? '−' : op === '−' ? '+' : '÷';
  const explanation = op === '+' ? 'מהסכום מחסרים את המחובר הידוע'
    : op === '−' ? 'להפרש מוסיפים את המספר שחיסרנו'
    : 'את המכפלה מחלקים בגורם הידוע';

  for (let pos = 0; pos < String(a).length; pos++) {
    // Keep the same thousands grouping as every other exercise, even at the blank.
    let index = 0;
    const masked = fmt(a).replace(/\d/g, digit => index++ === pos ? '_' : digit);
    const valid: number[] = [];
    for (let digit = 0; digit <= 9; digit++) {
      const candidate = Number(masked.replace('_', String(digit)).replace(/,/g, ''));
      if (solve(candidate) === result) valid.push(digit);
    }
    // Check the actual displayed equation, not just the original hidden digit.
    if (valid.length !== 1) continue;
    yield buildItem({
      itemId: `G_MI_DIGIT_${tag}_${a}_${b}_${pos}`, skillCode: MI,
      question: `בתרגיל בטור ${masked} ${op} ${fmt(b)} = ${fmt(result)} חסרה ספרה אחת. מהי הספרה החסרה?`,
      correct: valid[0], signature: null, signatureCode: null,
      distractors: [], cpaLayer: 'abstract', difficulty: 3, answerMode: 'keypad', rng: () => 0.5,
      steps: [
        { text: `קודם מוצאים את המספר השלם: ${explanation}. ${fmt(result)} ${inverse} ${fmt(b)} = ?`, answer: a },
        { text: `המספר השלם הוא ${fmt(a)}. איזו ספרה נמצאת במקום ה${places[String(a).length - pos - 1]}?`, answer: valid[0] },
      ],
    });
  }
}

function* mathInsight(): Generator<PracticeItem> {
  // (a) Is this answer reasonable? Estimate, don't compute.
  for (let a = 23; a <= 98; a += 5) {
    for (let b = 12; b <= 48; b += 6) {
      const p = a * b;
      for (const [claimed, verdict, tag] of [
        [p * 10, 'לא — גדולה מדי', 'big'],
        [Math.round(p / 10), 'לא — קטנה מדי', 'small'],
        [p, 'כן, סבירה', 'ok'],
      ] as const) {
        const ra = Math.round(a / 10) * 10, rb = Math.round(b / 10) * 10;
        yield buildItem({
          itemId: `G_MI_EST_${a}_${b}_${tag}`, skillCode: MI,
          question: `דני חישב: ${a} × ${b} = ${fmt(claimed)}. בלי לחשב בדיוק — האם התשובה סבירה?`,
          correct: verdict, signature: null, signatureCode: null,
          distractors: ['לא — גדולה מדי', 'לא — קטנה מדי', 'כן, סבירה'].filter(x => x !== verdict),
          exactOptions: true, cpaLayer: 'abstract', difficulty: 3, rng: () => 0.5,
          steps: [
            { text: `מעגלים: ${a} בערך ${ra}, ו-${b} בערך ${rb}.` },
            { text: `${ra} × ${rb} = ${fmt(ra * rb)} — אז התוצאה צריכה להיות בערך ${fmt(ra * rb)}.` },
            { text: `התשובה: ${verdict}.` },
          ],
        });
      }
    }
  }

  // (b) What went wrong? An order-of-operations slip, a fact slip, or nothing.
  for (let a = 4; a <= 40; a += 3) {
    for (let b = 2; b <= 9; b++) {
      for (let c = 3; c <= 9; c += 2) {
        const right = a + b * c, slip = (a + b) * c;
        for (const [shown, verdict, tag] of [
          [slip, 'חישב לפי הסדר משמאל לימין, בלי סדר הפעולות', 'order'],
          [right, 'אין טעות', 'none'],
          [right + 10, 'טעה בחישוב', 'calc'],
        ] as const) {
          yield buildItem({
            itemId: `G_MI_ERR_${a}_${b}_${c}_${tag}`, skillCode: MI,
            question: `יואב פתר: ${a} + ${b} × ${c} = ${shown}. מה נכון?`,
            correct: verdict, signature: null, signatureCode: null,
            distractors: ['חישב לפי הסדר משמאל לימין, בלי סדר הפעולות', 'אין טעות', 'טעה בחישוב'].filter(x => x !== verdict),
            exactOptions: true, cpaLayer: 'abstract', difficulty: 3, rng: () => 0.5,
            steps: [
              { text: `כפל לפני חיבור: ${b} × ${c} = ${b * c}, ואז ${a} + ${b * c} = ${right}.` },
              { text: tag === 'order'
                  ? `${shown} יוצא אם מחברים קודם ${a} + ${b} — זו טעות בסדר הפעולות.`
                  : tag === 'none' ? 'התשובה שלו נכונה.' : `${shown} לא יוצא בשום סדר — טעות חישוב.` },
            ],
          });
        }
      }
    }
  }

  // (c) Which is bigger — without computing? A change to one part of the exercise.
  for (let x = 12_400; x <= 96_000; x += 7_300) {
    for (const y of [1_250, 3_480, 5_075, 8_320]) {
      for (const k of [10, 100, 1_000]) {
        for (const [op, kind] of [['+', 'add'], ['−', 'sub']] as const) {
          const e1 = `${fmt(x)} ${op} ${fmt(y)}`, e2 = `${fmt(x)} ${op} ${fmt(y + k)}`;
          const bigger = kind === 'add' ? e2 : e1;
          yield buildItem({
            itemId: `G_MI_CMP_${kind}_${x}_${y}_${k}`, skillCode: MI,
            question: `בלי לחשב: איזה תרגיל תוצאתו גדולה יותר — ${e1} או ${e2}?`,
            correct: bigger, signature: bigger === e1 ? e2 : e1, signatureCode: null,
            distractors: ['התוצאות שוות'], exactOptions: true,
            cpaLayer: 'abstract', difficulty: 3, rng: () => 0.5,
            steps: [
              { text: `המספר הראשון זהה. בתרגיל השני ${kind === 'add' ? 'מוסיפים' : 'מחסרים'} ${fmt(k)} יותר.` },
              { text: kind === 'add' ? 'מוסיפים יותר — התוצאה גדולה יותר.' : 'מחסרים יותר — התוצאה קטנה יותר.' },
            ],
          });
        }
      }
    }
  }

  // (d) Which exercise is equal — split a factor, don't compute.
  for (const [x, y] of [[25, 4], [5, 2], [50, 2], [20, 5], [125, 8], [4, 25]] as const) {
    for (let k = 3; k <= 19; k++) {
      const n = y * k;
      yield buildItem({
        itemId: `G_MI_EQ_${x}_${n}`, skillCode: MI,
        question: `בלי לחשב: איזה תרגיל שווה ל-${x} × ${n}?`,
        correct: `${x} × ${y} × ${k}`,
        signature: `${x} × ${y} + ${k}`, signatureCode: null,
        distractors: [`${x} + ${y} × ${k}`], exactOptions: true,
        cpaLayer: 'abstract', difficulty: 3, rng: () => 0.5,
        steps: [
          { text: `${n} = ${y} × ${k}.` },
          { text: `אז ${x} × ${n} = ${x} × ${y} × ${k} — וזה קל: ${x} × ${y} = ${x * y}.` },
        ],
      });
    }
  }

  // (e) Close to which number? The size of a product before computing it.
  for (let a = 198; a <= 902; a += 41) {
    for (let b = 3; b <= 9; b++) {
      const r = Math.round(a / 100) * 100 * b;
      yield buildItem({
        itemId: `G_MI_SIZE_${a}_${b}`, skillCode: MI,
        question: `התוצאה של ${a} × ${b} קרובה ל־`,
        correct: fmt(r), signature: fmt(r / 10), signatureCode: null,
        distractors: [fmt(r * 10)], exactOptions: true,
        cpaLayer: 'abstract', difficulty: 2, rng: () => 0.5,
        steps: [
          { text: `${a} בערך ${Math.round(a / 100) * 100}.` },
          { text: `${Math.round(a / 100) * 100} × ${b} = ${fmt(r)}.` },
        ],
      });
    }
  }

  // (f) Missing digit: addition/subtraction through six digits, and 2–3 × 1 digits.
  for (let a = 107; a <= 987; a += 40) {
    const b = 23 + (a - 107) / 4;
    for (const offset of [0, 12_000, 345_000]) {
      yield* missingDigitItems(a + offset, b, '+');
      yield* missingDigitItems(a + offset, b, '−');
    }
  }
  for (const [start, end, step] of [[12, 98, 7], [103, 999, 41]]) {
    for (let a = start; a <= end; a += step) {
      for (let b = 2; b <= 9; b += 3) yield* missingDigitItems(a, b, '×');
    }
  }

  // (g) Find the mistake: the tens row was written without its place-holder zero.
  for (let a = 12; a <= 98; a += 2) {
    for (let b = 12; b <= 96; b += 7) {
      const ones = b % 10, tens = Math.floor(b / 10);
      // A round multiplier (40) has a zero first row: not a real 2×2 column exercise.
      if (ones === 0) continue;
      const first = a * ones, unshifted = a * tens, second = unshifted * 10;
      const wrong = first + unshifted;
      yield buildItem({
        itemId: `G_MI_ZERO_${a}_${b}`, skillCode: MI,
        question: `דני פתר בטור ${a} × ${b}. הוא כתב את שתי המכפלות החלקיות וחיבר: ${fmt(first)} + ${fmt(unshifted)} = ${fmt(wrong)}. מה התוצאה הנכונה?`,
        correct: a * b, signature: wrong, signatureCode: 'ERR_MULT_PLACEHOLDER',
        distractors: [], cpaLayer: 'abstract', difficulty: 3, answerMode: 'keypad', rng: () => 0.5,
        steps: [
          { text: `בשורה הראשונה כופלים באחדות: ${a} × ${ones} = ?`, answer: first },
          { text: `בשורה השנייה כופלים בעשרות. ${tens} עשרות הן ${tens * 10}, ולכן צריך אפס שומר מקום: ${a} × ${tens * 10} = ?`, answer: second },
          { text: `מחברים את שתי המכפלות החלקיות: ${fmt(first)} + ${fmt(second)} = ?`, answer: a * b },
        ],
      });
    }
  }
}

// ─── Public API ──────────────────────────────────────────────────────────────

const take = (gen: Generator<PracticeItem>, opts: GenerateOpts) => pickFromCombos([...gen], opts);

export const generateMultOneDigit = (o: GenerateOpts) => take(multOneDigit(), o);
export const generateWordMultDiv  = (o: GenerateOpts) => take(wordMultDiv(), o);
export const generateMathInsight  = (o: GenerateOpts) => take(mathInsight(), o);
/** Long expressions, merged into NUM_ORDER_OPS_MULT's own pool. */
export const orderOpsLongItems    = (): PracticeItem[] => [...orderOpsLong()];
