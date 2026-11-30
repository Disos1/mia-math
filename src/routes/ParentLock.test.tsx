// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const m = vi.hoisted(() => ({
  pinStatus: vi.fn(), verifyPin: vi.fn(), setPin: vi.fn(),
  parentEmail: vi.fn(), sendParentCode: vi.fn(), confirmParentCode: vi.fn(),
  freshlySignedIn: vi.fn(),
}));
vi.mock('../lib/parentPin', () => m);

import { ParentLock } from './ParentLock';

afterEach(() => { cleanup(); Object.values(m).forEach(f => f.mockReset()); });

const SECRET = 'parent screen content';
function mount({ fresh = false } = {}) {
  m.parentEmail.mockResolvedValue('parent@example.com');
  m.freshlySignedIn.mockResolvedValue(fresh);
  render(<ParentLock onBack={() => {}}><div>{SECRET}</div></ParentLock>);
}
const type = (label: string, v: string) => fireEvent.change(screen.getByLabelText(label), { target: { value: v } });

describe('ParentLock', () => {
  it('opens the parent screen only after the right PIN', async () => {
    m.pinStatus.mockResolvedValue({ hasPin: true, lockedUntil: null });
    m.verifyPin.mockResolvedValue({ kind: 'ok' });
    mount();
    await screen.findByLabelText('קוד הורים');
    expect(screen.queryByText(SECRET)).toBeNull();
    type('קוד הורים', '2580');
    expect(await screen.findByText(SECRET)).toBeTruthy();
    expect(m.verifyPin).toHaveBeenCalledWith('2580');
  });

  it('stays locked on a wrong PIN and says how many tries are left', async () => {
    m.pinStatus.mockResolvedValue({ hasPin: true, lockedUntil: null });
    m.verifyPin.mockResolvedValue({ kind: 'wrong', triesLeft: 3 });
    mount();
    type(await screen.findByLabelText('קוד הורים').then(() => 'קוד הורים'), '1357');
    expect(await screen.findByText(/נשארו 3 ניסיונות/)).toBeTruthy();
    expect(screen.queryByText(SECRET)).toBeNull();
  });

  it('shows the lockout and offers the email code instead of the PIN', async () => {
    m.pinStatus.mockResolvedValue({ hasPin: true, lockedUntil: '2099-01-01T10:00:00Z' });
    mount();
    expect(await screen.findByText(/יותר מדי ניסיונות/)).toBeTruthy();
    expect(screen.queryByLabelText('קוד הורים')).toBeNull();
  });

  it('first visit: email code, then the new PIN twice', async () => {
    m.pinStatus.mockResolvedValue({ hasPin: false, lockedUntil: null });
    m.sendParentCode.mockResolvedValue(true);
    m.confirmParentCode.mockResolvedValue(true);
    m.setPin.mockResolvedValue({ kind: 'ok' });
    mount();
    fireEvent.click(await screen.findByText('שלחו לי קוד למייל'));
    expect(m.sendParentCode).toHaveBeenCalledWith('parent@example.com');
    type(await screen.findByLabelText('קוד מהמייל').then(() => 'קוד מהמייל'), '123456');
    fireEvent.click(screen.getByText('אישור'));
    type(await screen.findByLabelText('קוד הורים חדש').then(() => 'קוד הורים חדש'), '2580');
    type(await screen.findByLabelText('אישור קוד הורים').then(() => 'אישור קוד הורים'), '2580');
    expect(await screen.findByText(SECRET)).toBeTruthy();
    expect(m.setPin).toHaveBeenCalledWith('2580');
  });

  it('refuses a mismatched confirmation without saving', async () => {
    m.pinStatus.mockResolvedValue({ hasPin: false, lockedUntil: null });
    m.sendParentCode.mockResolvedValue(true);
    m.confirmParentCode.mockResolvedValue(true);
    mount();
    fireEvent.click(await screen.findByText('שלחו לי קוד למייל'));
    type(await screen.findByLabelText('קוד מהמייל').then(() => 'קוד מהמייל'), '123456');
    fireEvent.click(screen.getByText('אישור'));
    type(await screen.findByLabelText('קוד הורים חדש').then(() => 'קוד הורים חדש'), '2580');
    type(await screen.findByLabelText('אישור קוד הורים').then(() => 'אישור קוד הורים'), '2581');
    expect(await screen.findByText(/הקודים לא זהים/)).toBeTruthy();
    expect(m.setPin).not.toHaveBeenCalled();
  });

  it('a correct email code always lets the parent in, even if the PIN server is down', async () => {
    m.pinStatus.mockResolvedValue(null);
    m.sendParentCode.mockResolvedValue(true);
    m.confirmParentCode.mockResolvedValue(true);
    m.setPin.mockResolvedValue({ kind: 'error' });
    mount();
    fireEvent.click(await screen.findByText('כניסה עם קוד מהמייל'));
    fireEvent.click(await screen.findByText('שלחו לי קוד למייל'));
    type(await screen.findByLabelText('קוד מהמייל').then(() => 'קוד מהמייל'), '123456');
    fireEvent.click(screen.getByText('אישור'));
    type(await screen.findByLabelText('קוד הורים חדש').then(() => 'קוד הורים חדש'), '2580');
    type(await screen.findByLabelText('אישור קוד הורים').then(() => 'אישור קוד הורים'), '2580');
    expect(await screen.findByText(SECRET)).toBeTruthy();
  });

  it('a wrong email code does not open anything', async () => {
    m.pinStatus.mockResolvedValue({ hasPin: true, lockedUntil: null });
    m.sendParentCode.mockResolvedValue(true);
    m.confirmParentCode.mockResolvedValue(false);
    mount();
    fireEvent.click(await screen.findByText('שכחתי את הקוד'));
    fireEvent.click(await screen.findByText('שלחו לי קוד למייל'));
    type(await screen.findByLabelText('קוד מהמייל').then(() => 'קוד מהמייל'), '999999');
    fireEvent.click(screen.getByText('אישור'));
    expect(await screen.findByText(/קוד שגוי או פג תוקף/)).toBeTruthy();
    expect(screen.queryByText(SECRET)).toBeNull();
    expect(m.setPin).not.toHaveBeenCalled();
  });

  it('first visit right after an email-code sign-in: straight to the new PIN, no second code', async () => {
    m.pinStatus.mockResolvedValue({ hasPin: false, lockedUntil: null });
    m.setPin.mockResolvedValue({ kind: 'ok' });
    mount({ fresh: true });
    type(await screen.findByLabelText('קוד הורים חדש').then(() => 'קוד הורים חדש'), '2580');
    type(await screen.findByLabelText('אישור קוד הורים').then(() => 'אישור קוד הורים'), '2580');
    expect(await screen.findByText(SECRET)).toBeTruthy();
    expect(m.sendParentCode).not.toHaveBeenCalled();
    expect(m.setPin).toHaveBeenCalledWith('2580');
  });

  it('if the server says the sign-in is too old after all, it asks for an email code', async () => {
    m.pinStatus.mockResolvedValue({ hasPin: false, lockedUntil: null });
    m.setPin.mockResolvedValue({ kind: 'needs_code' });
    mount({ fresh: true });
    type(await screen.findByLabelText('קוד הורים חדש').then(() => 'קוד הורים חדש'), '2580');
    type(await screen.findByLabelText('אישור קוד הורים').then(() => 'אישור קוד הורים'), '2580');
    expect(await screen.findByText('שלחו לי קוד למייל')).toBeTruthy();
    expect(screen.queryByText(SECRET)).toBeNull();
  });

  it('a PIN already set is still asked for, and "forgot" still needs an email code, even right after sign-in', async () => {
    m.pinStatus.mockResolvedValue({ hasPin: true, lockedUntil: null });
    mount({ fresh: true });
    await screen.findByLabelText('קוד הורים');
    fireEvent.click(screen.getByText('שכחתי את הקוד'));
    expect(await screen.findByText('שלחו לי קוד למייל')).toBeTruthy();
    expect(screen.queryByLabelText('קוד הורים חדש')).toBeNull();
  });

  it('a failed send says to wait a minute', async () => {
    m.pinStatus.mockResolvedValue({ hasPin: false, lockedUntil: null });
    m.sendParentCode.mockResolvedValue(false);
    mount();
    fireEvent.click(await screen.findByText('שלחו לי קוד למייל'));
    expect(await screen.findByText(/חכו דקה ונסו שוב/)).toBeTruthy();
  });
});
