import { describe, expect, it } from 'vitest';
import { isLocked, type ProductAccess } from './access';

const math = (hasAccess: boolean): ProductAccess =>
  ({ id: 'math', kind: 'app', title: 'חשבון', isFree: hasAccess, hasAccess });

describe('isLocked (fail open)', () => {
  it('locks only on an explicit no from the server', () => {
    expect(isLocked([math(false)], 'math')).toBe(true);
    expect(isLocked([math(true)], 'math')).toBe(false);
  });
  it('never locks when access is unknown (offline, error, dev)', () => {
    expect(isLocked(null, 'math')).toBe(false);
  });
  it('never locks a module the server did not list', () => {
    expect(isLocked([math(true)], 'exam:en-jet2-u1')).toBe(false);
  });
});
