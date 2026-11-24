import { describe, it, expect, vi } from 'vitest';
vi.mock('./supabase', () => ({ supabase: {} }));
import { interpretSet, interpretVerify } from './parentPin';

describe('reading parent-pin replies', () => {
  it('verify', () => {
    expect(interpretVerify({ status: 200, data: { ok: true } })).toEqual({ kind: 'ok' });
    expect(interpretVerify({ status: 200, data: { ok: false, triesLeft: 3 } })).toEqual({ kind: 'wrong', triesLeft: 3 });
    expect(interpretVerify({ status: 423, data: { ok: false, lockedUntil: 'T' } })).toEqual({ kind: 'locked', until: 'T' });
    expect(interpretVerify(null)).toEqual({ kind: 'error' });
    expect(interpretVerify({ status: 500, data: null })).toEqual({ kind: 'error' });
  });
  it('set', () => {
    expect(interpretSet({ status: 200, data: { ok: true } })).toEqual({ kind: 'ok' });
    expect(interpretSet({ status: 403, data: { error: 'needs_fresh_code' } })).toEqual({ kind: 'needs_code' });
    expect(interpretSet({ status: 400, data: { error: 'too_simple' } })).toEqual({ kind: 'too_simple' });
    expect(interpretSet({ status: 401, data: { error: 'unauthorized' } })).toEqual({ kind: 'error' });
  });
});
