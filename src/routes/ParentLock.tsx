import { useEffect, useState, type ReactNode } from 'react';
import {
  confirmParentCode, freshlySignedIn, parentEmail, pinStatus, sendParentCode, setPin, verifyPin,
} from '../lib/parentPin';

/**
 * Lock in front of the parent screen (MiaMath_Platform_Plan.md §3.4).
 *
 *  - PIN set   → ask for it every time the parent screen opens. The server checks it,
 *                and 5 wrong tries lock it for 15 minutes.
 *  - No PIN    → set one, after an email code (so a child cannot set it first).
 *                If this session began with an email code a few minutes ago, that
 *                code counts (the server agrees): Supabase sends one code a minute,
 *                so asking for a second right after sign-in would fail.
 *  - Forgot / locked / server down → email code. A correct code always opens the
 *                screen, so a parent can never be locked out of their own account.
 *
 * Parent-facing text is gender-neutral plural, as on the sign-in screen.
 */

type Step =
  | { s: 'loading' }
  | { s: 'error' }
  | { s: 'pin'; note?: string }
  | { s: 'locked'; until: string }
  | { s: 'askCode'; reason: 'setup' | 'forgot' | 'fallback' }
  | { s: 'enterCode'; reason: 'setup' | 'forgot' | 'fallback' }
  | { s: 'newPin'; first?: string; note?: string }
  | { s: 'open' };

interface Props {
  onBack:   () => void;
  children: ReactNode;
}

const hhmm = (iso: string) =>
  new Date(iso).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });

export function ParentLock({ onBack, children }: Props) {
  const [step, setStep]   = useState<Step>({ s: 'loading' });
  const [value, setValue] = useState('');
  const [busy, setBusy]   = useState(false);
  const [email, setEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const check = async (): Promise<[string | null, Step]> => {
    const [em, st] = await Promise.all([parentEmail(), pinStatus()]);
    if (!st)              return [em, { s: 'error' }];
    if (st.lockedUntil)   return [em, { s: 'locked', until: st.lockedUntil }];
    if (st.hasPin)        return [em, { s: 'pin' }];
    if (await freshlySignedIn()) return [em, { s: 'newPin' }];
    return [em, { s: 'askCode', reason: 'setup' }];
  };

  const load = async () => {
    setStep({ s: 'loading' });
    const [em, next] = await check();
    setEmail(em);
    setStep(next);
  };

  useEffect(() => {
    let live = true;
    void check().then(([em, next]) => { if (live) { setEmail(em); setStep(next); } });
    return () => { live = false; };
  }, []);

  const go = (next: Step) => { setValue(''); setError(null); setStep(next); };

  if (step.s === 'open') return <>{children}</>;

  // ── actions ────────────────────────────────────────────────────────────────

  const submitPin = async (pin: string) => {
    setBusy(true);
    const r = await verifyPin(pin);
    setBusy(false);
    if (r.kind === 'ok')          go({ s: 'open' });
    else if (r.kind === 'wrong')  go({ s: 'pin', note: `קוד שגוי. ${r.triesLeft === 1 ? 'נשאר ניסיון אחד' : `נשארו ${r.triesLeft} ניסיונות`}.` });
    else if (r.kind === 'locked') go({ s: 'locked', until: r.until });
    else                          go({ s: 'error' });
  };

  const sendCode = async (reason: 'setup' | 'forgot' | 'fallback') => {
    if (!email) { setError('לא מצאנו את כתובת המייל של החשבון. התנתקו והתחברו מחדש.'); return; }
    setBusy(true);
    const ok = await sendParentCode(email);
    setBusy(false);
    if (ok) go({ s: 'enterCode', reason });
    else setError('לא הצלחנו לשלוח מייל. חכו דקה ונסו שוב.');
  };

  const submitCode = async (code: string) => {
    if (!email) return;
    setBusy(true);
    const ok = await confirmParentCode(email, code);
    setBusy(false);
    if (ok) go({ s: 'newPin' });
    else setError('קוד שגוי או פג תוקף. נסו שוב.');
  };

  const submitNewPin = async (pin: string, first?: string) => {
    if (!first) { go({ s: 'newPin', first: pin }); return; }
    if (pin !== first) { go({ s: 'newPin', note: 'הקודים לא זהים. נסו שוב.' }); return; }
    setBusy(true);
    const r = await setPin(pin);
    setBusy(false);
    if (r.kind === 'ok')              go({ s: 'open' });
    else if (r.kind === 'too_simple') go({ s: 'newPin', note: 'הקוד פשוט מדי (כמו 1111 או 1234). בחרו קוד אחר.' });
    else if (r.kind === 'needs_code') go({ s: 'askCode', reason: 'setup' });
    // The email code already proved this is the parent: open, and ask again next time.
    else                              go({ s: 'open' });
  };

  // ── view ───────────────────────────────────────────────────────────────────

  const digits = (n: number, onDone: (v: string) => void, label: string) => (
    <form
      onSubmit={e => { e.preventDefault(); if (value.length >= n) onDone(value); }}
      className="w-full max-w-xs flex flex-col gap-3"
    >
      <input
        aria-label={label}
        type="password"
        inputMode="numeric"
        autoComplete="off"
        value={value}
        onChange={e => {
          const v = e.target.value.replace(/[^0-9]/g, '').slice(0, n === 4 ? 4 : 8);
          setValue(v);
          if (n === 4 && v.length === 4 && !busy) onDone(v);
        }}
        className="w-full border-2 border-gray-200 rounded-2xl px-4 py-3 text-2xl text-center
          tracking-[0.5em] font-bold outline-none focus:border-[#C4A7E7]"
        dir="ltr"
        autoFocus
      />
      {n !== 4 && (
        <button type="submit" disabled={busy || value.length < n}
          className="w-full bg-[#C4A7E7] text-white font-bold text-lg rounded-2xl py-3 disabled:opacity-50">
          {busy ? '...' : 'אישור'}
        </button>
      )}
    </form>
  );

  let title = 'מסך הורים';
  let body: ReactNode = null;

  switch (step.s) {
    case 'loading':
      body = <p className="text-gray-400">...בודקים</p>;
      break;

    case 'error':
      body = (
        <>
          <p className="text-gray-500 mb-4">לא הצלחנו לבדוק את קוד ההורים כרגע.</p>
          <button onClick={() => void load()} className="w-full max-w-xs bg-[#C4A7E7] text-white font-bold rounded-2xl py-3 mb-3">נסו שוב</button>
          <button onClick={() => go({ s: 'askCode', reason: 'fallback' })} className="text-sm text-gray-500 underline">כניסה עם קוד מהמייל</button>
        </>
      );
      break;

    case 'pin':
      body = (
        <>
          <p className="text-gray-500 mb-4">הכניסו את קוד ההורים (4 ספרות)</p>
          {digits(4, v => void submitPin(v), 'קוד הורים')}
          {step.note && <p className="text-red-500 text-sm mt-3">{step.note}</p>}
          <button onClick={() => go({ s: 'askCode', reason: 'forgot' })} className="mt-6 text-sm text-gray-500 underline">שכחתי את הקוד</button>
        </>
      );
      break;

    case 'locked':
      body = (
        <>
          <p className="text-gray-500 mb-4">יותר מדי ניסיונות. אפשר לנסות שוב ב-{hhmm(step.until)}, או להיכנס עם קוד מהמייל.</p>
          <button onClick={() => go({ s: 'askCode', reason: 'forgot' })} className="w-full max-w-xs bg-[#C4A7E7] text-white font-bold rounded-2xl py-3">כניסה עם קוד מהמייל</button>
        </>
      );
      break;

    case 'askCode':
      title = step.reason === 'setup' ? 'הגדרת קוד הורים' : 'כניסה עם קוד מהמייל';
      body = (
        <>
          <p className="text-gray-500 mb-4 leading-relaxed">
            {step.reason === 'setup'
              ? 'כדי שרק הורים ייכנסו למסך הזה, נגדיר קוד הורים בן 4 ספרות. קודם נשלח קוד אימות למייל שלכם.'
              : 'נשלח קוד אימות למייל של החשבון, ואחריו תבחרו קוד הורים חדש.'}
          </p>
          {email && <p className="text-sm font-semibold text-[#2D3047] mb-4 break-all" dir="ltr">{email}</p>}
          <button disabled={busy} onClick={() => void sendCode(step.reason)}
            className="w-full max-w-xs bg-[#C4A7E7] text-white font-bold rounded-2xl py-3 disabled:opacity-50">
            {busy ? '...שולח' : 'שלחו לי קוד למייל'}
          </button>
        </>
      );
      break;

    case 'enterCode':
      title = 'קוד מהמייל';
      body = (
        <>
          <p className="text-gray-500 mb-4">שלחנו קוד למייל. הכניסו אותו כאן:</p>
          {digits(6, v => void submitCode(v), 'קוד מהמייל')}
          <button onClick={() => go({ s: 'askCode', reason: step.reason })} className="mt-6 text-sm text-gray-500 underline">שלחו שוב</button>
        </>
      );
      break;

    case 'newPin':
      title = 'קוד הורים חדש';
      body = (
        <>
          <p className="text-gray-500 mb-4">
            {step.first ? 'הקלידו שוב את אותו קוד' : 'בחרו קוד הורים בן 4 ספרות. לא כדאי להקליד אותו כשהילדים רואים.'}
          </p>
          {digits(4, v => void submitNewPin(v, step.first), step.first ? 'אישור קוד הורים' : 'קוד הורים חדש')}
          {step.note && <p className="text-red-500 text-sm mt-3">{step.note}</p>}
        </>
      );
      break;
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-6 text-center fade-in" dir="rtl">
      <div className="text-6xl mb-5">🔐</div>
      <h1 className="text-2xl font-bold text-[#2D3047] mb-3">{title}</h1>
      {body}
      {error && <p className="text-red-500 text-sm mt-3">{error}</p>}
      <button onClick={onBack} className="mt-10 text-sm text-gray-400 underline">חזרה</button>
    </div>
  );
}
