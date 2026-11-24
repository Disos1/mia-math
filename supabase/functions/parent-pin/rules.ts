/**
 * Parent PIN rules (MiaMath_Platform_Plan.md §3.4). Pure, so Vitest can test them.
 *
 *  - 4 digits. Repeated (1111) and straight runs (1234, 9876) are refused:
 *    those are the first guesses a child makes.
 *  - 5 wrong tries lock the PIN for 15 minutes. "Forgot PIN" (email code)
 *    always works and clears the lock.
 *  - Setting or changing the PIN needs an email code entered in the last
 *    10 minutes, so a child on a signed-in tablet cannot set one first.
 */

export const PIN_LENGTH       = 4;
export const MAX_TRIES        = 5;
export const LOCK_MINUTES     = 15;
export const FRESH_CODE_SECS  = 10 * 60;
export const PBKDF2_ITERATIONS = 100_000;

export type PinProblem = 'format' | 'too_simple';

export function pinProblem(pin: unknown): PinProblem | null {
  if (typeof pin !== 'string' || !/^\d{4}$/.test(pin)) return 'format';
  const d = [...pin].map(Number);
  if (d.every(x => x === d[0])) return 'too_simple';
  const step = d[1] - d[0];
  if ((step === 1 || step === -1) && d.every((x, i) => i === 0 || x - d[i - 1] === step)) return 'too_simple';
  return null;
}

/**
 * True when the session's sign-in by email code (Supabase JWT `amr`) happened
 * within FRESH_CODE_SECS. Token refreshes keep the original sign-in time.
 */
export function signedInRecently(amr: unknown, nowSecs: number): boolean {
  if (!Array.isArray(amr)) return false;
  return amr.some(e =>
    e && typeof e === 'object'
    && ['otp', 'magiclink'].includes((e as { method?: string }).method ?? '')
    && typeof (e as { timestamp?: unknown }).timestamp === 'number'
    && nowSecs - (e as { timestamp: number }).timestamp <= FRESH_CODE_SECS
    && nowSecs - (e as { timestamp: number }).timestamp >= -60);   // small clock skew
}

export function isLocked(lockedUntil: string | null | undefined, now: Date): boolean {
  return !!lockedUntil && new Date(lockedUntil).getTime() > now.getTime();
}

/** State after a wrong PIN: count it, and lock (and restart the count) on the 5th. */
export function afterWrongPin(failedCount: number, now: Date): { failed_count: number; locked_until: string | null } {
  const n = failedCount + 1;
  if (n >= MAX_TRIES) {
    return { failed_count: 0, locked_until: new Date(now.getTime() + LOCK_MINUTES * 60_000).toISOString() };
  }
  return { failed_count: n, locked_until: null };
}

export function triesLeft(failedCount: number): number {
  return Math.max(0, MAX_TRIES - failedCount);
}

/** Read the (already verified) JWT's payload. Returns {} on anything malformed. */
export function jwtPayload(jwt: string): Record<string, unknown> {
  try {
    const part = jwt.split('.')[1];
    const b64  = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=');
    return JSON.parse(atob(b64));
  } catch {
    return {};
  }
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const toB64   = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const fromB64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

export function newSalt(): string {
  return toB64(crypto.getRandomValues(new Uint8Array(16)));
}

export async function hashPin(pin: string, saltB64: string, iterations: number): Promise<string> {
  const key  = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: fromB64(saltB64), iterations }, key, 256);
  return toB64(new Uint8Array(bits));
}
