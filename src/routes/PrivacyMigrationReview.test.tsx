// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PrivacyMigrationReview } from './PrivacyMigrationReview';
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
describe('read-only migration preflight', () => {
  it('does not read or write browser storage or connect to the network on mount', () => {
    const get = vi.spyOn(Storage.prototype, 'getItem');
    const set = vi.spyOn(Storage.prototype, 'setItem');
    const fetch = vi.spyOn(globalThis, 'fetch');
    render(<PrivacyMigrationReview />);
    expect(get).not.toHaveBeenCalled(); expect(set).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });
  it('rejects malformed data without touching browser storage', async () => {
    const set = vi.spyOn(Storage.prototype, 'setItem');
    render(<PrivacyMigrationReview />);
    fireEvent.change(screen.getByLabelText('קובץ גיבוי'), { target: { files: [{ size: 2, text: async () => '{}' }] } });
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('לא ניתן לאמת'));
    expect(set).not.toHaveBeenCalled();
  });
  it('refuses oversized files before reading them', () => {
    render(<PrivacyMigrationReview />); const text = vi.fn();
    fireEvent.change(screen.getByLabelText('קובץ גיבוי'), { target: { files: [{ size: 9 * 1024 * 1024, text }] } });
    expect(screen.getByRole('status').textContent).toContain('גדול מדי'); expect(text).not.toHaveBeenCalled();
  });
});
