/** Offline migration preparation. Not wired into app startup yet.
 * Never call normal app hydration until this gate has returned successfully.
 * Backups are sensitive learner data; none of these helpers send them anywhere.
 */
export const MIGRATION_JOURNAL = 'mia_privacy_migration_v1';
export const ORIGINAL_ORIGIN = 'https://disos1.github.io';
const MAX_BACKUP_BYTES = 8 * 1024 * 1024;
type Store = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>;
export interface LearningBackup {
  format: 'mia-math-learning-backup'; version: 1; origin: string;
  device: 'phone' | 'tablet'; exportedAt: string;
  entries: Record<string, string>; invalidJsonKeys: string[];
}
interface VerifiedIdentity { userId: string; profileId: string }
interface Journal {
  state: 'prepared' | 'complete' | 'failed';
  rawBackup: string;
  identity: VerifiedIdentity;
  targetOrigin: string;
}
const record = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
export function isLearningStorageKey(key: string): boolean {
  return key === 'mia_profile' || key === 'mia_auth_owner' ||
    /^mia_(?:mastery|ledger|sessions|attempts|mastered_hw|live_session|cpa_memory|class_position)::[^:]+$/.test(key) ||
    /^mia_math::recent_items::[^:]+$/.test(key);
}
function rejectPoisonKeys(value: unknown, depth = 0): void {
  if (depth > 40) throw new Error('Backup nesting exceeds safety limit.');
  if (typeof value !== 'object' || value === null) return;
  for (const [key, child] of Object.entries(value)) {
    if (['__proto__', 'prototype', 'constructor'].includes(key)) throw new Error('Unsafe object key.');
    rejectPoisonKeys(child, depth + 1);
  }
}
/** Parse only. Never writes to storage or initializes auth/sync. */
export function validateLearningBackup(raw: string): LearningBackup {
  if (new TextEncoder().encode(raw).length > MAX_BACKUP_BYTES) throw new Error('Backup exceeds size limit.');
  const b: unknown = JSON.parse(raw);
  rejectPoisonKeys(b);
  if (!record(b) || b.format !== 'mia-math-learning-backup' || b.version !== 1 ||
      b.origin !== ORIGINAL_ORIGIN || !['phone', 'tablet'].includes(String(b.device)) ||
      typeof b.exportedAt !== 'string' || !Number.isFinite(Date.parse(b.exportedAt)) ||
      !record(b.entries) || !Array.isArray(b.invalidJsonKeys) || b.invalidJsonKeys.length > 0) {
    throw new Error('Unsupported, malformed, or wrong-origin backup. Keep the original file.');
  }
  for (const [key, rawValue] of Object.entries(b.entries)) {
    if (!isLearningStorageKey(key) || typeof rawValue !== 'string') throw new Error('Unexpected storage key or value.');
    if (key === 'mia_auth_owner') continue;
    const value: unknown = JSON.parse(rawValue);
    rejectPoisonKeys(value);
    if (key === 'mia_profile') {
      if (!record(value) || typeof value.profileId !== 'string' || !value.profileId ||
          typeof value.displayName !== 'string' || typeof value.onboardingComplete !== 'boolean' ||
          typeof value.sessionsCompleted !== 'number' || !Number.isInteger(value.sessionsCompleted) || value.sessionsCompleted < 0 ||
          !['f', 'm'].includes(String(value.gender)) ||
          !['fox', 'cat', 'unicorn', 'dragon', 'owl', 'whale'].includes(String(value.avatarId)) ||
          typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt))) {
        throw new Error('Malformed profile; manual review required.');
      }
    } else if (/^mia_(?:sessions|attempts)::/.test(key) || key.startsWith('mia_math::recent_items::')) {
      if (!Array.isArray(value)) throw new Error('Expected list record.');
    } else if (key.startsWith('mia_mastered_hw::')) {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) throw new Error('Invalid badge high-water.');
    } else if (!record(value)) {
      throw new Error('Expected object record.');
    }
  }
  if (!b.entries.mia_profile || typeof b.entries.mia_auth_owner !== 'string' || !b.entries.mia_auth_owner) {
    throw new Error('Missing profile or original owner; do not guess ownership.');
  }
  return b as unknown as LearningBackup;
}
function profileIdOf(backup: LearningBackup): string {
  return (JSON.parse(backup.entries.mia_profile) as { profileId: string }).profileId;
}
function appEntries(storage: Store): Record<string, string> {
  const entries: Record<string, string> = {};
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key && isLearningStorageKey(key)) {
      const value = storage.getItem(key);
      if (value !== null) entries[key] = value;
    }
  }
  return entries;
}
function assertIdentity(backup: LearningBackup, identity: VerifiedIdentity): void {
  if (!identity.userId || backup.entries.mia_auth_owner !== identity.userId ||
      !identity.profileId || profileIdOf(backup) !== identity.profileId) {
    throw new Error('Authenticated owner/profile does not match backup.');
  }
}
/** Destination must be a new HTTPS origin with no learning records. No overwrite,
 * no cross-device union, no silently mixing profiles. The full raw backup remains
 * in the journal, even after success, independently of later cloud hydration.
 * The caller must keep all other app tabs closed: localStorage has no transaction
 * or cross-tab compare-and-swap. Concurrent access fails checks but cannot be
 * made transactionally safe here.
 */
export function importVerifiedBackup(
  raw: string, identity: VerifiedIdentity, targetOrigin: string, storage: Store,
): void {
  const backup = validateLearningBackup(raw);
  assertIdentity(backup, identity);
  const destination = new URL(targetOrigin);
  if (targetOrigin !== destination.origin || destination.origin === backup.origin || destination.protocol !== 'https:') {
    throw new Error('Import requires a different HTTPS origin.');
  }
  if (storage.getItem(MIGRATION_JOURNAL) !== null || Object.keys(appEntries(storage)).length > 0) {
    throw new Error('Destination contains learning/migration data. Preserve it; manual review required.');
  }
  const journal: Journal = { state: 'prepared', rawBackup: raw, identity, targetOrigin };
  // If quota is exhausted here, no learning key has been touched.
  storage.setItem(MIGRATION_JOURNAL, JSON.stringify(journal));
  if (storage.getItem(MIGRATION_JOURNAL) !== JSON.stringify(journal)) throw new Error('Journal verification failed.');
  try {
    if (Object.keys(appEntries(storage)).length > 0) throw new Error('Destination changed during import.');
    for (const [key, value] of Object.entries(backup.entries)) {
      if (storage.getItem(key) !== null) throw new Error('Concurrent learning data detected.');
      storage.setItem(key, value);
      if (storage.getItem(key) !== value) throw new Error('Storage verification failed.');
    }
    const actual = appEntries(storage);
    if (Object.keys(actual).length !== Object.keys(backup.entries).length ||
        Object.entries(backup.entries).some(([k, v]) => actual[k] !== v)) {
      throw new Error('Imported snapshot verification failed.');
    }
    storage.setItem(MIGRATION_JOURNAL, JSON.stringify({ ...journal, state: 'complete' }));
  } catch (error) {
    // Keep partial writes and original journal for recovery. Never remove a key
    // another tab could have changed; never automatically retry over partial state.
    try { storage.setItem(MIGRATION_JOURNAL, JSON.stringify({ ...journal, state: 'failed' })); } catch { /* prepared journal still blocks startup */ }
    throw error;
  }
  assertMigrationReady(storage, identity, targetOrigin);
}
/** One-time verification immediately after import, before any hydration/practice.
 * NOT a recurring startup check: legitimate practice changes the imported records.
 * Integration still requires an explicit reviewed/released lifecycle state and a
 * separate recurring identity guard. Do not wire this preparation API as-is.
 */
export function assertMigrationReady(storage: Store, identity: VerifiedIdentity, targetOrigin: string): LearningBackup {
  const rawJournal = storage.getItem(MIGRATION_JOURNAL);
  if (!rawJournal) throw new Error('Migration has not been verified.');
  const j: unknown = JSON.parse(rawJournal);
  if (!record(j) || j.state !== 'complete' || j.targetOrigin !== targetOrigin || typeof j.rawBackup !== 'string') {
    throw new Error('Incomplete migration; normal hydration must remain blocked.');
  }
  const backup = validateLearningBackup(j.rawBackup);
  assertIdentity(backup, identity);
  const actual = appEntries(storage);
  if (Object.keys(actual).length !== Object.keys(backup.entries).length ||
      Object.entries(backup.entries).some(([key, value]) => actual[key] !== value)) {
    throw new Error('Imported state changed before verification.');
  }
  return backup;
}
/** All network work before import must be read-only identity verification.
 * onVerified is a REVIEW callback, not permission to run existing destructive
 * hydration. Resolve cloud/local conflicts first; the original is retained.
 */
export async function runGuardedImport(args: {
  raw: string; targetOrigin: string; storage: Store;
  readAuthenticatedIdentity: () => Promise<VerifiedIdentity>;
  onVerified: (backup: LearningBackup) => Promise<void>;
}): Promise<void> {
  validateLearningBackup(args.raw);
  const identity = await args.readAuthenticatedIdentity();
  importVerifiedBackup(args.raw, identity, args.targetOrigin, args.storage);
  const verified = assertMigrationReady(args.storage, identity, args.targetOrigin);
  await args.onVerified(verified);
}
