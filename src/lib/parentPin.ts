import { supabase } from './supabase';
import { jwtPayload, signedInRecently } from '../../supabase/functions/parent-pin/rules';

/**
 * Client for the parent-pin Edge Function (MiaMath_Platform_Plan.md §3.4).
 * The PIN is checked on the server; this file only calls it and reads replies.
 */

export type PinResult =
  | { kind: 'ok' }
  | { kind: 'wrong'; triesLeft: number }
  | { kind: 'locked'; until: string }
  | { kind: 'needs_code' }      // setting a PIN needs an email code from the last 10 minutes
  | { kind: 'too_simple' }
  | { kind: 'error' };

export interface PinStatus { hasPin: boolean; lockedUntil: string | null }

type Reply = { status: number; data: Record<string, unknown> | null } | null;

async function call(body: Record<string, unknown>): Promise<Reply> {
  try {
    const { data, error } = await supabase.functions.invoke('parent-pin', { body });
    if (!error) return { status: 200, data: (data ?? null) as Record<string, unknown> | null };
    const res = (error as { context?: Response }).context;
    if (res && typeof res.status === 'number') {
      let d: Record<string, unknown> | null = null;
      try { d = await res.json(); } catch { /* not JSON */ }
      return { status: res.status, data: d };
    }
    return null;
  } catch {
    return null;
  }
}

export function interpretVerify(r: Reply): PinResult {
  if (!r) return { kind: 'error' };
  if (r.status === 200 && r.data?.ok === true) return { kind: 'ok' };
  if (r.status === 423 && typeof r.data?.lockedUntil === 'string') return { kind: 'locked', until: r.data.lockedUntil };
  if (r.status === 200 && r.data?.ok === false && typeof r.data.triesLeft === 'number') {
    return { kind: 'wrong', triesLeft: r.data.triesLeft };
  }
  return { kind: 'error' };
}

export function interpretSet(r: Reply): PinResult {
  if (!r) return { kind: 'error' };
  if (r.status === 200 && r.data?.ok === true) return { kind: 'ok' };
  if (r.status === 403 && r.data?.error === 'needs_fresh_code') return { kind: 'needs_code' };
  if (r.status === 400 && r.data?.error === 'too_simple') return { kind: 'too_simple' };
  return { kind: 'error' };
}

export async function pinStatus(): Promise<PinStatus | null> {
  const r = await call({ action: 'status' });
  if (!r || r.status !== 200 || typeof r.data?.hasPin !== 'boolean') return null;
  return { hasPin: r.data.hasPin, lockedUntil: (r.data.lockedUntil as string | null) ?? null };
}

export const verifyPin = async (pin: string) => interpretVerify(await call({ action: 'verify', pin }));
export const setPin    = async (pin: string) => interpretSet(await call({ action: 'set', pin }));

/** The signed-in parent's email, for "we sent a code to …". */
export async function parentEmail(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.email ?? null;
}

/** Seconds of the server's 10-minute window kept back, so the PIN can still be typed twice in time. */
export const FRESH_MARGIN_SECS = 2 * 60;

/**
 * True when this session itself began with an email code a few minutes ago
 * (the JWT's `amr`). The server accepts that sign-in for setting the PIN, so
 * the first-time setup can skip a second code: Supabase allows only one code
 * a minute, and asking again right after sign-in fails. The server still decides.
 */
export function freshFromToken(accessToken: string | undefined, nowSecs: number): boolean {
  if (!accessToken) return false;
  return signedInRecently(jwtPayload(accessToken).amr, nowSecs + FRESH_MARGIN_SECS);
}

export async function freshlySignedIn(): Promise<boolean> {
  const { data } = await supabase.auth.getSession();
  return freshFromToken(data.session?.access_token, Math.floor(Date.now() / 1000));
}

/** Send a sign-in code to the signed-in parent's own address (never creates an account). */
export async function sendParentCode(email: string): Promise<boolean> {
  const { error } = await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
  if (error) console.error('[parentPin] send code:', error.message);
  return !error;
}

/** Check the emailed code. Success re-signs the same parent in with a fresh code. */
export async function confirmParentCode(email: string, code: string): Promise<boolean> {
  const { error } = await supabase.auth.verifyOtp({ email, token: code.replace(/\s/g, ''), type: 'email' });
  if (error) console.error('[parentPin] verify code:', error.message);
  return !error;
}
