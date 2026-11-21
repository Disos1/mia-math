import { useState } from 'react';
import { validateLearningBackup, type LearningBackup } from '../lib/privacyMigration';

/** Read-only preflight. Deliberately not mounted in App or allowed to initialize
 * auth/sync. Selecting a backup must never start hydration or mutate learning data.
 * Actual import/reconciliation remains a separate release gate. */
export function PrivacyMigrationReview() {
  const [backup, setBackup] = useState<LearningBackup | null>(null);
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);

  async function readFile(file?: File) {
    setBackup(null); setError('');
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      setError('הקובץ גדול מדי. שמרו את המקור לבדיקה.'); return;
    }
    setReading(true);
    try { setBackup(validateLearningBackup(await file.text())); }
    catch { setError('לא ניתן לאמת את הגיבוי. שמרו את הקובץ המקורי; לא שונה דבר.'); }
    finally { setReading(false); }
  }

  return <main dir="rtl" className="max-w-xl mx-auto p-6 space-y-5">
    <h1 className="text-2xl font-bold">בדיקת גיבוי לפני מעבר</h1>
    <p>בחרו את הגיבוי שנשמר בכרום במכשיר הזה. הבדיקה נעשית כאן בלבד: המידע אינו נשלח ואינו משנה את ההתקדמות.</p>
    <label className="block">קובץ גיבוי
      <input aria-label="קובץ גיבוי" type="file" accept=".json,application/json" disabled={reading}
        onChange={event => { void readFile(event.target.files?.[0]); }} />
    </label>
    <div role="status" aria-live="polite">
      {reading && <p>בודק את הקובץ…</p>}
      {error && <p>{error}</p>}
      {backup && <>
        <p>מבנה הגיבוי תקין. מקור: {backup.device === 'phone' ? 'טלפון' : 'טאבלט'}.</p>
        <p>נשמרו {Object.keys(backup.entries).length} רשומות אחסון. אלו אינן מספר השאלות או המפגשים.</p>
        <p>זו בדיקה בלבד. ההעברה טרם בוצעה. יש לאמת את החשבון ולהשוות לנתוני הענן לפני הפעלת התרגול באתר החדש.</p>
      </>}
    </div>
    <p>אל תמחקו נתוני גלישה ואל תסירו את האתר הישן. שמרו בנפרד את הגיבויים מהטלפון ומהטאבלט.</p>
  </main>;
}
