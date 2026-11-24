import { describe, it, expect } from 'vitest';
import {
  pinProblem, signedInRecently, afterWrongPin, isLocked, triesLeft, jwtPayload,
  hashPin, newSalt, timingSafeEqual, MAX_TRIES,
} from '../../supabase/functions/parent-pin/rules';
import source from '../../supabase/functions/parent-pin/index.ts?raw';

describe('parent PIN rules', () => {
  it('accepts an ordinary 4-digit PIN and refuses the first guesses', () => {
    expect(pinProblem('2580')).toBeNull();
    expect(pinProblem('1357')).toBeNull();
    for (const p of ['1111', '0000', '1234', '6789', '4321', '9876']) expect(pinProblem(p)).toBe('too_simple');
    for (const p of ['123', '12345', 'abcd', 1234, null]) expect(pinProblem(p)).toBe('format');
  });

  it('needs an email-code sign-in from the last 10 minutes to set a PIN', () => {
    const now = 1_800_000_000;
    expect(signedInRecently([{ method: 'otp', timestamp: now - 60 }], now)).toBe(true);
    expect(signedInRecently([{ method: 'otp', timestamp: now - 601 }], now)).toBe(false);
    expect(signedInRecently([{ method: 'password', timestamp: now }], now)).toBe(false);
    expect(signedInRecently(undefined, now)).toBe(false);
  });

  it('locks for 15 minutes on the 5th wrong try, then restarts the count', () => {
    const now = new Date('2026-11-24T18:00:00Z');
    let failed = 0;
    for (let i = 1; i < MAX_TRIES; i++) {
      const s = afterWrongPin(failed, now);
      expect(s.locked_until).toBeNull();
      failed = s.failed_count;
    }
    expect(triesLeft(failed)).toBe(1);
    const locked = afterWrongPin(failed, now);
    expect(locked.failed_count).toBe(0);
    expect(locked.locked_until).toBe('2026-11-24T18:15:00.000Z');
    expect(isLocked(locked.locked_until, now)).toBe(true);
    expect(isLocked(locked.locked_until, new Date('2026-11-24T18:15:01Z'))).toBe(false);
  });

  it('hashes with a per-PIN salt and compares in constant time', async () => {
    const salt = newSalt();
    const a = await hashPin('2580', salt, 1000);
    expect(await hashPin('2580', salt, 1000)).toBe(a);
    expect(await hashPin('2581', salt, 1000)).not.toBe(a);
    expect(await hashPin('2580', newSalt(), 1000)).not.toBe(a);
    expect(timingSafeEqual(a, a)).toBe(true);
    expect(timingSafeEqual(a, a.slice(1))).toBe(false);
  });

  it('reads the JWT payload and survives garbage', () => {
    const payload = btoa(JSON.stringify({ sub: 'x', amr: [] })).replace(/=+$/, '');
    expect(jwtPayload(`h.${payload}.s`).sub).toBe('x');
    expect(jwtPayload('not-a-jwt')).toEqual({});
  });

  it('checks the lock before the PIN, and the fresh code before setting', () => {
    const verify = source.indexOf("case 'verify'");
    expect(source.indexOf('isLocked(row.locked_until, now)) return', verify)).toBeLessThan(source.indexOf('hashPin(body.pin', verify));
    const set = source.indexOf("case 'set'");
    expect(source.indexOf('needs_fresh_code', set)).toBeLessThan(source.indexOf('.upsert(', set));
  });
});
