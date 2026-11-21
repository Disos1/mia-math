/** Supabase refuses an OTP for an unknown email when sign-ups are off. */
export function isSignupRefused(err: { message?: string; code?: string }): boolean {
  return err.code === 'otp_disabled' || /signups? not allowed/i.test(err.message ?? '');
}
