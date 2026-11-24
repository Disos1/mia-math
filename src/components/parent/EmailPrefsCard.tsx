import { useEffect, useState } from 'react';
import { supabase, SUPABASE_CONFIGURED } from '../../lib/supabase';

/**
 * Daily summary email on/off (MiaMath_Platform_Plan.md §3.5). The same switch
 * the email's unsubscribe link turns off; it is turned back on here.
 */
export function EmailPrefsCard() {
  const [on, setOn]     = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!SUPABASE_CONFIGURED) return;
    supabase.from('notification_prefs').select('daily_email').maybeSingle()
      .then(({ data, error }) => {
        if (error) { console.error('[EmailPrefs] read:', error.message); setFailed(true); return; }
        setOn(data ? data.daily_email : true);   // no row yet = default on
      });
  }, []);

  if (!SUPABASE_CONFIGURED) return null;

  const toggle = async () => {
    if (on === null) return;
    setBusy(true);
    const { data, error } = await supabase.rpc('set_daily_email', { p_on: !on });
    setBusy(false);
    if (error) { console.error('[EmailPrefs] set:', error.message); setFailed(true); return; }
    setFailed(false);
    setOn(Boolean(data));
  };

  return (
    <div className="bg-white card-shadow rounded-3xl p-5 flex items-center justify-between gap-4">
      <div>
        <div className="text-sm font-bold text-[#2D3047]">📧 סיכום יומי במייל</div>
        <div className="text-xs text-gray-500 mt-1">
          {on === null ? (failed ? 'לא הצלחנו לטעון את ההגדרה' : '...') : on ? 'נשלח כל ערב' : 'כבוי'}
        </div>
        {failed && on !== null && <div className="text-xs text-red-500 mt-1">השינוי לא נשמר. נסו שוב.</div>}
      </div>
      <button
        role="switch"
        aria-checked={on === true}
        aria-label="סיכום יומי במייל"
        disabled={busy || on === null}
        onClick={() => void toggle()}
        className={`w-14 h-8 rounded-full transition-colors relative disabled:opacity-50 ${on ? 'bg-[#7C3AED]' : 'bg-gray-300'}`}
      >
        <span className={`absolute top-1 w-6 h-6 bg-white rounded-full transition-all ${on ? 'right-1' : 'right-7'}`} />
      </button>
    </div>
  );
}
