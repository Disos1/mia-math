// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const signInWithOtp = vi.fn();
vi.mock('../lib/supabase', () => ({
  supabase: { auth: { signInWithOtp: (...a: unknown[]) => signInWithOtp(...a), verifyOtp: vi.fn() } },
}));

import { SignIn } from './SignIn';

afterEach(() => { cleanup(); signInWithOtp.mockReset(); });

function submit(email: string) {
  render(<SignIn />);
  fireEvent.change(screen.getByPlaceholderText('your@email.com'), { target: { value: email } });
  fireEvent.submit(screen.getByPlaceholderText('your@email.com').closest('form')!);
}

describe('SignIn while sign-up is invite-only', () => {
  it('never asks Supabase to create a new account', async () => {
    signInWithOtp.mockResolvedValue({ error: null });
    submit('parent@example.com');
    await waitFor(() => expect(signInWithOtp).toHaveBeenCalled());
    expect(signInWithOtp.mock.calls[0][0].options.shouldCreateUser).toBe(false);
  });

  it('tells an unknown email that joining is by invitation', async () => {
    signInWithOtp.mockResolvedValue({ error: { code: 'otp_disabled', message: 'Signups not allowed for otp' } });
    submit('stranger@example.com');
    expect(await screen.findByText(/בהזמנה בלבד/)).toBeTruthy();
  });

  it('keeps the generic message for other failures', async () => {
    signInWithOtp.mockResolvedValue({ error: { code: 'over_email_send_rate_limit', message: 'rate limit' } });
    submit('parent@example.com');
    expect(await screen.findByText('לא הצלחנו לשלוח אמייל. נסו שוב.')).toBeTruthy();
  });
});
