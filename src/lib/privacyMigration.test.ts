import { describe, it, expect, vi } from 'vitest';
import { validateLearningBackup, importVerifiedBackup, assertMigrationReady, runGuardedImport, MIGRATION_JOURNAL } from './privacyMigration';
function store(failAt = Infinity) {
  const map = new Map<string, string>(); let writes = 0;
  return { map, get length() { return map.size; }, key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { if (++writes === failAt) throw Error('quota'); map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); } };
}
const identity = { userId: 'owner', profileId: 'p' };
const destination = 'https://new.example';
function backup(extra: Record<string, string> = {}) {
  return JSON.stringify({ format: 'mia-math-learning-backup', version: 1, origin: 'https://disos1.github.io', device: 'phone', exportedAt: '2026-11-09T00:00:00Z', invalidJsonKeys: [], entries: {
    mia_profile: JSON.stringify({ profileId: 'p', avatarId: 'fox', gender: 'f', displayName: 'Synthetic', onboardingComplete: true, sessionsCompleted: 12, createdAt: '2024-01-01T00:00:00Z' }),
    mia_auth_owner: 'owner', 'mia_mastery::p': '{}', 'mia_ledger::p': '{}', 'mia_sessions::p': '[]', 'mia_attempts::p': '[]', 'mia_mastered_hw::p': '9', 'mia_live_session::p': '{}', 'mia_cpa_memory::p': '{}', 'mia_class_position::p': '{}', 'mia_math::recent_items::p': '[]', ...extra,
  } });
}
describe('privacy migration preparation gate', () => {
  it('preserves every raw record and original file, without touching auth tokens', () => {
    const s = store(); s.map.set('sb-auth-token', 'destination-session'); const raw = backup();
    importVerifiedBackup(raw, identity, destination, s);
    for (const [k, v] of Object.entries(validateLearningBackup(raw).entries)) expect(s.getItem(k)).toBe(v);
    expect(s.getItem('sb-auth-token')).toBe('destination-session');
    expect(JSON.parse(s.getItem(MIGRATION_JOURNAL)!).rawBackup).toBe(raw);
    expect(assertMigrationReady(s, identity, destination).device).toBe('phone');
  });
  it('rejects a wrong owner/profile before any write', () => {
    for (const id of [{ userId: 'other', profileId: 'p' }, { userId: 'owner', profileId: 'other' }]) {
      const s = store(); expect(() => importVerifiedBackup(backup(), id, destination, s)).toThrow(); expect(s.length).toBe(0);
    }
  });
  it('does not overwrite destination learning data, original origin, or insecure origins', () => {
    const s = store(); s.map.set('mia_profile', 'existing');
    expect(() => importVerifiedBackup(backup(), identity, destination, s)).toThrow(); expect(s.getItem('mia_profile')).toBe('existing');
    for (const origin of ['https://disos1.github.io', 'https://disos1.github.io/', 'https://DISOS1.github.io', 'https://new.example/path', 'http://new.example']) expect(() => importVerifiedBackup(backup(), identity, origin, store())).toThrow();
  });
  it('rejects credentials, wrong-origin, malformed records and object pollution', () => {
    for (const raw of [backup({ 'sb-auth-token': 'secret' }), backup({ 'mia_mastery::p': '{broken' }), backup().replace('https://disos1.github.io', 'https://other.example'), backup({ 'mia_mastery::p': '{"__proto__":{"x":1}}' }), backup({ 'mia_mastered_hw::p': '-1' })]) expect(() => validateLearningBackup(raw)).toThrow();
  });
  it('blocks startup after quota failure at every write and retains original journal', () => {
    for (let i = 1; i <= 13; i++) {
      const s = store(i); expect(() => importVerifiedBackup(backup(), identity, destination, s)).toThrow();
      expect(() => assertMigrationReady(s, identity, destination)).toThrow();
      if (i > 1) expect(JSON.parse(s.getItem(MIGRATION_JOURNAL)!).rawBackup).toBe(backup());
    }
  });
  it('blocks replay and changed state before hydration', () => {
    const s = store(); importVerifiedBackup(backup(), identity, destination, s);
    expect(() => importVerifiedBackup(backup(), identity, destination, s)).toThrow();
    s.map.set('mia_mastery::extra', '{}'); expect(() => assertMigrationReady(s, identity, destination)).toThrow();
    s.map.delete('mia_mastery::extra');
    s.map.set('mia_mastered_hw::p', '0'); expect(() => assertMigrationReady(s, identity, destination)).toThrow();
  });
  it('verifies identity first; review callback only runs after successful import', async () => {
    const s = store(); const order: string[] = [];
    await runGuardedImport({ raw: backup(), targetOrigin: destination, storage: s,
      readAuthenticatedIdentity: async () => { expect(s.length).toBe(0); order.push('identity'); return identity; },
      onVerified: async () => { assertMigrationReady(s, identity, destination); order.push('review'); } });
    expect(order).toEqual(['identity', 'review']);
  });
  it('never calls review/hydration for wrong identity or failed reads/imports', async () => {
    const onVerified = vi.fn(async () => {});
    for (const read of [async () => ({ userId: 'wrong', profileId: 'p' }), async (): Promise<typeof identity> => { throw Error('offline'); }]) {
      await expect(runGuardedImport({ raw: backup(), targetOrigin: destination, storage: store(), readAuthenticatedIdentity: read, onVerified })).rejects.toThrow();
    }
    expect(onVerified).not.toHaveBeenCalled();
  });
});
