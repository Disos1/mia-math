import { describe, it, expect } from 'vitest';
import { isSignupRefused } from './authErrors';

describe('isSignupRefused', () => {
  it('recognises the sign-ups-off refusal by code or message', () => {
    expect(isSignupRefused({ code: 'otp_disabled', message: '' })).toBe(true);
    expect(isSignupRefused({ message: 'Signups not allowed for otp' })).toBe(true);
  });
  it('leaves other failures to the generic error', () => {
    expect(isSignupRefused({ code: 'over_email_send_rate_limit', message: 'Email rate limit exceeded' })).toBe(false);
    expect(isSignupRefused({})).toBe(false);
  });
});
