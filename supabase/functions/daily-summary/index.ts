/**
 * Daily summary Edge Function
 *
 * Called once per day by the GitHub Actions cron (see .github/workflows/daily-summary.yml).
 * For every auth user who has a profile, the daily email switched on
 * (notification_prefs) and at least one session in the last 7 days,
 * it sends a dashboard-style summary email via Resend. After 7+ days without
 * practice it sends a short nudge instead (day 8, then weekly) — never silence.
 *
 * Required Supabase secrets (set via Supabase dashboard → Project Settings → Edge Functions):
 *   RESEND_API_KEY      — from resend.com
 *   SUMMARY_FROM_EMAIL  — e.g. "<Brand> <noreply@yourdomain.com>"
 *   APP_URL             — optional; app root for links (default: the GitHub Pages URL)
 *
 * Every email carries an unsubscribe link (to the app's unsubscribe.html) and
 * List-Unsubscribe / List-Unsubscribe-Post headers (see unsubscribe.ts).
 *
 * Trigger auth: requests must carry header x-cron-secret whose SHA-256 matches
 * public.cron_secrets(name='daily-summary'); otherwise 401. GitHub secret: MIA_EMAIL_CRON_SECRET.
 *
 * Built-in secrets available automatically in every Edge Function:
 *   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { reportDay as toLocalDate, shiftDay, dayLabel, dayStartIso } from './reportDate.ts';
import { CRON_SECRET_HEADER, CRON_SECRET_NAME, isCronAuthorized } from './cronAuth.ts';
import { englishSection, type EnglishRow } from './english.ts';
import { APP_URL_DEFAULT, addFooter, unsubscribeFooter, unsubscribeHeaders, unsubscribePageUrl } from './unsubscribe.ts';

type Gender = 'f' | 'm';
/** Pick the feminine or masculine wording for the learner (default feminine, as in the app). */
const he = (g: Gender, f: string, m: string): string => (g === 'm' ? m : f);

// ─── Hebrew display maps ──────────────────────────────────────────────────────

const SKILL_NAMES: Record<string, string> = {
  ARITH_MULT_6_9:         'לוח הכפל — הטורים הקשים (6–9)',
  ARITH_SUB_REGROUP_ZERO: 'חיסור עם המרה מעבר לאפס',
  ARITH_WORD_2STEP:       'שאלות מילוליות דו-שלביות',
  ARITH_WORD_3STEP:       'שאלות מילוליות תלת-שלביות',
  FRAC_COMPARE_UNIT:      'השוואת שברי יסוד',
  FRAC_OF_QUANTITY:       'שבר מתוך כמות',
  MEAS_TIME_CROSS_HOUR:   'חישוב זמן חולף מעבר לשעה',
  MEAS_UNIT_CONVERT_CM:   'המרה בין מטרים לסנטימטרים',
  MEAS_UNIT_CONVERT_M:    'המרה בין קילומטרים למטרים',
  // Grade 4 — ה.ש.ב.ח.ה ד'. Without these the email printed raw codes
  // ("PLACE_VALUE_TO_MILLION") for everything newer than grade 3. A test in
  // src/lib/emailNames.test.ts keeps this table in step with the app's registry.
  PLACE_VALUE_TO_MILLION: 'מספרים עד מיליון וערך המקום',
  FRAC_PART_WHOLE:        'השבר כחלק משלם',
  FRAC_COMPARE_SAME:      'השוואת שברים',
  NUM_ORDER_LINE:         'סדר בין מספרים וישר המספרים',
  FRAC_COMPLETE_WHOLE:    'הרכבת השלם והשלמה ל-1',
  FRAC_IMPROPER:          'שברים גדולים מ-1 ומספרים מעורבים',
  FRAC_ADD_SUB_SAME:      'חיבור וחיסור שברים במכנים שווים',
  FRAC_MIXED_ADD_SUB:     'חיבור וחיסור מספרים מעורבים',
  FRAC_EQUIVALENT:        'שמות שונים לשבר',
  FRAC_ADD_SUB_DIFF:      'חיבור וחיסור שברים במכנים שונים',
  GEOM_RECT_SQUARE:       'מלבן וריבוע',
  GEOM_TRIANGLES:         'משולשים — צלעות וזוויות',
  GEOM_PERIMETER:         'היקף מצולע',
  GEOM_AREA:              'שטח מלבן',
  GEOM_SYMMETRY:          'סימטרייה שיקופית',
  GEOM_SOLIDS:            'תיבה: פאות, מקצועות ופריסות',
  MEAS_LENGTH_MM:         'מידות אורך: מ"מ, ס"מ ומטר',
  GEOM_PERIMETER_RECT:    'היקף מלבן וריבוע',
  GEOM_AREA_GRID:         'שטח מצולע בסמ"ר (ספירת משבצות)',
  GEOM_AREA_M2:           'שטח במטר רבוע',
  GEOM_PERIM_AREA:        'עוד על היקף ושטח של מלבן',
  GEOM_SYMMETRY_ROT:      'סימטרייה סיבובית',
  GEOM_SURFACE_AREA:      'שטח פנים של תיבה',
  GEOM_BOX_DIAGONALS:     'אלכסונים בתיבה',
  GEOM_VOLUME_CUBES:      'נפח בקוביות',
  GEOM_VOLUME:            'נפח תיבה בסמ"ק',
  GEOM_VOLUME_UNITS:      'יחידות נפח: סמ"ק, ליטר ומ"ק',
  GEOM_SURFACE_VOLUME:    'עוד על שטח פנים ונפח',
  GEOM_WEIGHT_VOLUME:     'הקשר בין משקל לנפח',
  MEAS_CALENDAR:          'לוח השנה וחישובי זמן',
  ARITH_ADD_SUB_LARGE:    'חיסור בתחום המיליון',
  NUM_READ_WRITE:         'קריאה וכתיבה של מספרים עד מיליון',
  NUM_DIGIT_CARDS:        'בניית מספרים מכרטיסי ספרות',
  NUM_COMPARE:            'השוואת מספרים בתחום המיליון',
  NUM_ADD_LARGE:          'חיבור בתחום המיליון',
  NUM_CHANGE_EFFECT:      'שינוי במספרים ושינוי בתוצאה',
  DATA_CHANCE_COMPARE:    'השוואת סיכויים',
  NUM_ADD_SUB_LINK:       'הקשר בין חיבור לחיסור',
  NUM_ORDER_OPS:          'סדר פעולות וסוגריים',
  NUM_WORD_LARGE:         'בעיות מילוליות במספרים גדולים',
  NUM_NEGATIVE:           'מספרים שליליים',
  DATA_DIAGRAMS:          'קריאת דיאגרמות',
  DATA_CHANCE:            'ניתוח סיכויים',
  NUM_GEMATRIA:           'גימטריה',
  MULT_BY_TENS:           'כפל בעשרות, במאות ובאלפים שלמים',
  MULT_DIV_LINK:          'הקשר בין כפל לחילוק',
  ARITH_MULT_VERTICAL:    'כפל דו-ספרתי במאונך',
  DIV_ONE_DIGIT:          'חילוק במחלק חד-ספרתי (בלי שארית)',
  ARITH_DIV_LONG:         'חילוק ארוך (א)',
  NUM_DIVISIBILITY:       'עוד על סימני התחלקות',
  NUM_PRIMES:             'מספרים ראשוניים ופריקים',
  MULT_BY_10_100_1000:    'כפל ב-10, ב-100 וב-1,000',
  DIV_TENS_BY_DIGIT:      'חילוק עשרות ומאות שלמות במספר חד-ספרתי',
  DIV_BY_TENS:            'חילוק בעשרות שלמות ובמאות שלמות',
  NUM_ORDER_OPS_MULT:     'סדר פעולות החשבון עם כפל וחילוק',
  NUM_ZERO_ONE:           'תכונות ה-0 וה-1',
  MULT_TWO_DIGIT:         'כפל בגורם דו-ספרתי',
  MULT_ONE_DIGIT:         'כפל בגורם חד-ספרתי (במאונך)',
  WORD_MULT_DIV:          'בעיות מילוליות בכפל ובחילוק',
  MATH_INSIGHT:           'תובנה מתמטית',
  MULT_VERTICAL_3BY2:     'כפל תלת-ספרתי בדו-ספרתי במאונך',
  MULT_PROPERTIES:        'עוד על כפל — אומדן והשוואת מכפלות',
  NUM_POWERS:             'חזקות',
  DIV_LONG_B:             'חילוק ארוך (ב)',
  NUM_DIV_3_9:            'סימני התחלקות ב-3 וב-9',
  NUM_DIV_6:              'סימני התחלקות ב-6',
  NUM_FACTORISE:          'פירוק לגורמים ראשוניים',
  NUM_ROUNDING:           'עיגול מספרים',
  GEOM_POLYGONS:          'מצולעים ואלכסונים',
  GEOM_PARALLEL_PERP:     'צלעות מקבילות ומאונכות',
};

const STRAND_NAMES: Record<string, string> = {
  ARITH:       'חשבון',
  FRAC:        'שברים',
  PLACE_VALUE: 'ערך מקומי',
  MEAS:        'מדידה',
  GEOM:        'גאומטריה',
  DATA:        'נתונים',
  PROPS:       'תכונות',
};

const ERROR_NAMES: Record<string, string> = {
  ERR_REGROUP_ZERO:       'חיסור מעבר לאפס',
  ERR_MULT_FACT:          'עובדות כפל (6–9)',
  ERR_MULT_FACT_SLOW:     'כפל איטי — חישוב במקום זכירה',
  ERR_FRACTION_BIAS:      'השוואת שברים — הטיית המכנה',
  ERR_FRAC_QUANTITY_BIAS: 'שבר מתוך כמות — כפל במקום חילוק',
  ERR_NUMBER_GRAB:        'חטיפת מספרים בבעיה מילולית',
  ERR_UNIT_MISMATCH:      'חוסר התאמה ביחידות',
  ERR_DIGIT_FOR_VALUE:    'ערך הספרה לפי מקומה',
  ERR_ZERO_PLACEHOLDER:   'אפס כשומר מקום',
  ERR_FIRST_DIGIT_CMP:    'השוואה לפי הספרה הראשונה',
  ERR_PLACE_SHIFT:        'הזזה במקום הספרה',
  ERR_PART_PART:          'חלק מול חלק במקום חלק מהשלם',
  ERR_NUM_DEN_SWAP:       'בלבול בין מונה למכנה',
  ERR_ROUND_TRUNCATE:     'עיגול על ידי מחיקה',
  ERR_DIAGONAL_SIDES:     'ספירת צלעות כאלכסונים',
  ERR_PARALLEL_PERP_SWAP: 'בלבול בין מקבילות למאונכות',
  ERR_ADD_DENOMINATORS:   'חיבור המכנים זה לזה',
  ERR_PERIM_AREA_SWAP:    'בלבול בין היקף לשטח',
  ERR_ORDER_OPS:          'התעלמות מהסוגריים',
  ERR_ZERO_COUNT:         'אפס חסר בכפל בעשרות',
  ERR_MULT_PLACEHOLDER:   'כפל במאונך בלי האפס השומר',
  ERR_REMAINDER_IGNORED:  'שכחת השארית',
  ERR_POWER_AS_PRODUCT:   'חזקה כמכפלה של הבסיס במעריך',
  ERR_CROSS_TERMS:        'כפל עשרות בעשרות ואחדות באחדות בלבד',
  ERR_ZERO_IDENTITY:      'כפל ב-0 כאילו הוא כפל ב-1',
};

// Kitchen-table suggestions for skills the child is stuck on (mirrors the
// parent dashboard's parent.suggest.* locale keys).
const STUCK_SUGGESTIONS: Record<string, string> = {
  ARITH_SUB_REGROUP_ZERO: 'שבו יחד עם דף: 300 − 47. בקשו ממנה לפרוט מאה לעשר עשרות בקול רם, בלי למהר.',
  ARITH_MULT_6_9:         'בדרך לבית הספר: כמה זה 7×8? אם היא סופרת — תנו עוגן: 7×7=49, ועוד 7.',
  ARITH_WORD_2STEP:       'קראו יחד שאלה מילולית ושאלו רק: מה קרה קודם? מה קרה אחר כך? בלי לחשב בכלל.',
  ARITH_WORD_3STEP:       'קראו סיפור חשבוני ובקשו ממנה לספר אותו במילים שלה לפני שפותרים.',
  FRAC_COMPARE_UNIT:      'חתכו פיתה לחצאים ופיתה לרבעים — איזו חתיכה גדולה יותר? למה?',
  FRAC_OF_QUANTITY:       'פזרו 12 קלפים ובקשו רבע מהם. תנו לה לחלק ל-4 ערמות בעצמה.',
  MEAS_UNIT_CONVERT_CM:   'מדדו יחד את הגובה שלה במטר ובס״מ — כמה זה רק בס״מ?',
  MEAS_UNIT_CONVERT_M:    'בנסיעה: עוד 2 ק״מ ו-300 מטר. כמה מטרים זה ביחד?',
  MEAS_TIME_CROSS_HOUR:   'שאלו על השעון: עכשיו 2:40 — מה השעה בעוד חצי שעה?',
};

function skillName(code: string): string  { return SKILL_NAMES[code]  ?? code; }
function strandName(code: string): string { return STRAND_NAMES[code] ?? code; }
function errorName(code: string): string  { return ERROR_NAMES[code]  ?? code; }
// Masculine versions, only where the wording differs.
const STUCK_SUGGESTIONS_M: Record<string, string> = {
  ARITH_SUB_REGROUP_ZERO: 'שבו יחד עם דף: 300 − 47. בקשו ממנו לפרוט מאה לעשר עשרות בקול רם, בלי למהר.',
  ARITH_MULT_6_9:         'בדרך לבית הספר: כמה זה 7×8? אם הוא סופר — תנו עוגן: 7×7=49, ועוד 7.',
  ARITH_WORD_3STEP:       'קראו סיפור חשבוני ובקשו ממנו לספר אותו במילים שלו לפני שפותרים.',
  FRAC_OF_QUANTITY:       'פזרו 12 קלפים ובקשו רבע מהם. תנו לו לחלק ל-4 ערמות בעצמו.',
  MEAS_UNIT_CONVERT_CM:   'מדדו יחד את הגובה שלו במטר ובס״מ — כמה זה רק בס״מ?',
};
function stuckSuggestion(code: string, gender: Gender = 'f'): string {
  if (gender === 'm') {
    return STUCK_SUGGESTIONS_M[code] ?? STUCK_SUGGESTIONS[code]
      ?? 'בקשו ממנו להסביר לכם איך פותרים — ללמד זו הדרך הכי טובה ללמוד.';
  }
  return STUCK_SUGGESTIONS[code] ?? 'בקשו ממנה להסביר לכם איך פותרים — ללמד זו הדרך הכי טובה ללמוד.';
}

// ─── 7-day strip (table-based for email-client compatibility) ─────────────────

function buildDayStrip(sessions: any[], reportDate: string): string {

  const byDate = new Map<string, { answered: number; correct: number; hasPartial: boolean; hasComplete: boolean }>();
  for (const s of sessions) {
    const ts  = s.completed_at ?? s.started_at;
    const day = toLocalDate(ts);
    const cur = byDate.get(day) ?? { answered: 0, correct: 0, hasPartial: false, hasComplete: false };
    byDate.set(day, {
      answered:    cur.answered    + (s.items_answered ?? 0),
      correct:     cur.correct     + (s.items_correct  ?? 0),
      hasPartial:  cur.hasPartial  || !s.completed_at,
      hasComplete: cur.hasComplete || !!s.completed_at,
    });
  }

  const cells = Array.from({ length: 7 }, (_, i) => {
    const dateStr = shiftDay(reportDate, -(6 - i));
    const dayName = dayLabel(dateStr, true).replace(/[׳']/g, '');
    const data    = byDate.get(dateStr);

    if (!data || data.answered === 0) {
      return `<td style="width:14%;text-align:center;vertical-align:top;padding:0 2px;">
        <div style="background:#F9F8F6;border-radius:8px;padding:8px 4px;">
          <div style="font-size:11px;font-weight:600;color:#9CA3AF;margin-bottom:4px;">${dayName}</div>
          <div style="font-size:16px;color:#D1D5DB;line-height:1;">·</div>
        </div>
      </td>`;
    }

    const acc      = Math.round(data.correct / data.answered * 100);
    const accColor = acc >= 80 ? '#16A34A' : acc >= 60 ? '#D97706' : '#DC2626';
    const bg       = data.hasComplete ? '#F3EEFF' : '#FFF9EF';
    const lblColor = data.hasComplete ? '#7C3AED'  : '#D97706';

    return `<td style="width:14%;text-align:center;vertical-align:top;padding:0 2px;">
      <div style="background:${bg};border-radius:8px;padding:8px 4px;">
        <div style="font-size:11px;font-weight:600;color:${lblColor};margin-bottom:4px;">${dayName}</div>
        <div style="font-size:16px;font-weight:bold;color:#2D3047;line-height:1;margin-bottom:2px;">${data.answered}</div>
        <div style="font-size:11px;font-weight:600;color:${accColor};line-height:1;">${acc}%</div>
        ${data.hasPartial && !data.hasComplete ? '<div style="font-size:9px;color:#D97706;margin-top:2px;">(חלקי)</div>' : ''}
      </div>
    </td>`;
  });

  return `<table width="100%" cellspacing="0" cellpadding="0" border="0">
    <tr>${cells.join('')}</tr>
  </table>`;
}

// ─── Email builder ────────────────────────────────────────────────────────────

export function buildEmail(
  childName:      string,
  sessions7d:     any[],
  sessionsToday:  any[],
  masteryRecords: any[],
  gapProfile:     any | null,
  prevWeekPct:    number | null,
  weekAttempts:   Array<{ skill_code: string; correct: boolean }> = [],
  reportDate:     string = toLocalDate(new Date()),
  englishRow:     EnglishRow | null = null,
  gender:         Gender = 'f',
  appUrl:         string = APP_URL_DEFAULT,
): { subject: string; html: string } {

  // This week's first answers per topic — what she actually did, not the
  // long-run window alone.
  const week = new Map<string, { n: number; ok: number }>();
  for (const a of weekAttempts) {
    const w = week.get(a.skill_code) ?? { n: 0, ok: 0 };
    w.n++; if (a.correct) w.ok++;
    week.set(a.skill_code, w);
  }
  const masteryOf = new Map(masteryRecords.map(r => [r.skill_code, r]));
  // Preserve the existing aggregation interval, but name its exact dates.
  const reportStart = shiftDay(reportDate, -7);

  const total7d    = sessions7d.reduce((s, r) => s + (r.items_answered ?? 0), 0);
  const correct7d  = sessions7d.reduce((s, r) => s + (r.items_correct  ?? 0), 0);
  const accuracy7d = total7d > 0 ? Math.round(correct7d / total7d * 100) : null;
  const todayCount = sessionsToday.length;
  const todayItems = sessionsToday.reduce((s, r) => s + (r.items_answered ?? 0), 0);

  const masteredCount   = masteryRecords.filter(r => r.status === 'שליטה').length;
  const inProgressCount = masteryRecords.filter(r => r.status === 'בתהליך').length;

  // Week-over-week trend on first-attempt accuracy
  const trendLine =
    accuracy7d === null || prevWeekPct === null ? '' :
    accuracy7d - prevWeekPct >= 3 ? `<span style="color:#16A34A;font-weight:bold;">↑ שיפור לעומת התקופה הקודמת (${prevWeekPct}%)</span>` :
    prevWeekPct - accuracy7d >= 3 ? `<span style="color:#DC2626;font-weight:bold;">↓ ירידה לעומת התקופה הקודמת (${prevWeekPct}%)</span>` :
                                    `<span style="color:#6B7280;font-weight:bold;">→ יציב לעומת התקופה הקודמת (${prevWeekPct}%)</span>`;

  // Stuck skills: low long-run accuracy AND still struggling this week.
  // A long-run window alone can keep an improving topic red for weeks.
  // Require recent evidence of difficulty and report newly mastered topics.
  const stuckSkills = masteryRecords.filter(r => {
    const w = week.get(r.skill_code);
    return r.status === 'בתהליך' && (r.item_count ?? 0) >= 10 && (r.first_attempt_accuracy ?? 1) < 0.55
        && w !== undefined && w.n >= 5 && w.ok / w.n < 0.6;
  });

  const weekSkills = [...week.entries()]
    .filter(([, w]) => w.n >= 3)
    .sort(([, a], [, b]) => b.n - a.n)
    .slice(0, 8);

  const subject = todayCount > 0
    ? `✅ ${childName} ${he(gender, 'תרגלה', 'תרגל')} ב-${reportDate} — סיכום יומי`
    : `📊 סיכום ל-${reportDate} — ${childName}`;

  const accColor7d = accuracy7d === null ? '#6B7280'
    : accuracy7d >= 80 ? '#16A34A'
    : accuracy7d >= 60 ? '#D97706'
    : '#DC2626';

  // ── Today section ──────────────────────────────────────────────────────────
  const todaySection = todayCount > 0 ? `
    <div style="background:#F0FDF4;border-radius:12px;padding:14px;margin-bottom:14px;">
      <strong style="color:#166534;">✅ בתאריך ${reportDate}:</strong>&nbsp;
      ${todayCount} מפגש${todayCount > 1 ? 'ים' : ''},&nbsp;${todayItems} שאלות
    </div>` : `
    <div style="background:#FEF9C3;border-radius:12px;padding:14px;margin-bottom:14px;">
      לא נרשם תרגול בתאריך ${reportDate} עד הפקת הדוח
    </div>`;

  // ── Stuck-skill alert + kitchen-table suggestion ────────────────────────────
  const stuckHtml = stuckSkills.length > 0 ? `
    <div style="background:#FEF2F2;border-right:4px solid #DC2626;border-radius:12px;padding:14px;margin-bottom:16px;">
      <div style="font-size:13px;color:#DC2626;font-weight:bold;margin-bottom:8px;">🔴 דורש תשומת לב</div>
      ${stuckSkills.map(r => `
        <div style="margin-bottom:10px;">
          <div style="font-size:14px;font-weight:600;color:#2D3047;">
            ${skillName(r.skill_code)} — בתקופת הדוח: ${week.get(r.skill_code)!.ok} מתוך ${week.get(r.skill_code)!.n} (${Math.round(week.get(r.skill_code)!.ok / week.get(r.skill_code)!.n * 100)}%)
          </div>
          <div style="font-size:12px;color:#6B7280;margin-top:3px;">
            מדד השליטה השמור, בתרגול מספרי ללא המחשה: ${Math.round(r.first_attempt_accuracy * 100)}%
          </div>
          <div style="font-size:13px;color:#6B7280;margin-top:3px;">💡 ${stuckSuggestion(r.skill_code, gender)}</div>
        </div>`).join('')}
    </div>` : '';

  // ── This week, per topic ───────────────────────────────────────────────────
  const activeSkillsHtml = weekSkills.length > 0 ? `
    <div style="margin-bottom:16px;">
      <div style="font-size:13px;color:#6B7280;margin-bottom:8px;font-weight:600;">בתקופת הדוח לפי נושא (תשובה ראשונה)</div>
      <p style="font-size:12px;color:#6B7280;line-height:1.5;">הספירה כוללת את כל סוגי התרגול: מוחשי, חזותי ומספרי ללא המחשה. מדד השליטה השמור מחושב בנפרד, מעד 10 התשובות הראשונות האחרונות בתרגול מספרי ללא המחשה, גם מתאריכים קודמים לתקופה. סטטוס השליטה אינו נקבע רק מהציון בתקופה זו.</p>
      ${weekSkills.map(([code, w]) => {
        const record = masteryOf.get(code);
        const mastered = record?.status === 'שליטה';
        const masteryPct = record?.first_attempt_accuracy != null && Number.isFinite(Number(record.first_attempt_accuracy))
          ? Math.round(Number(record.first_attempt_accuracy) * 100) : null;
        return `<div style="display:flex;justify-content:space-between;align-items:center;padding:7px 0;border-bottom:1px solid #F3F4F6;">
          <span style="font-size:14px;color:#2D3047;">${mastered ? '✅' : '🌱'} ${skillName(code)}</span>
          <span style="font-size:12px;color:${mastered ? '#16A34A' : '#9CA3AF'};">בתקופה: ${w.ok} מתוך ${w.n}${mastered ? ` · סטטוס שמור: שליטה${masteryPct !== null ? ` (מדד שליטה ${masteryPct}%)` : ''}` : ''}</span>
        </div>`;
      }).join('')}
    </div>` : '';

  // ── Strand status section (from diagnostic gap profile) ────────────────────
  let strandHtml = '';
  if (gapProfile?.strands) {
    const entries = (Object.entries(gapProfile.strands) as [string, any][])
      .sort(([, a], [, b]) => (a?.priority ?? 99) - (b?.priority ?? 99));

    if (entries.length > 0) {
      strandHtml = `
        <div style="margin-bottom:16px;">
          <div style="font-size:13px;color:#6B7280;margin-bottom:8px;font-weight:600;">מצב לפי נושא</div>
          ${entries.map(([code, strand]) => {
            const isGap = strand?.status === 'בתהליך';
            const errors: string[] = (strand?.activeErrors ?? []).map((e: string) => errorName(e));
            return `<div style="margin-bottom:8px;padding:10px 12px;background:${isGap ? '#FFF7ED' : '#F0FDF4'};border-radius:10px;">
              <div style="display:flex;align-items:center;gap:6px;">
                <span>${isGap ? '🌱' : '✅'}</span>
                <span style="font-weight:bold;font-size:14px;color:#2D3047;">${strandName(code)}</span>
                <span style="font-size:12px;color:#9CA3AF;margin-right:auto;">${strand?.status ?? ''}</span>
              </div>
              ${errors.length > 0 ? `<div style="margin-top:5px;padding-right:22px;">
                ${errors.map(e => `<div style="font-size:12px;color:#D97706;">· ${e}</div>`).join('')}
              </div>` : ''}
            </div>`;
          }).join('')}
        </div>`;
    }
  }

  const html = `<!DOCTYPE html>
<html dir="rtl" lang="he">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body dir="rtl" style="font-family:Arial,sans-serif;background:#F8F4ED;margin:0;padding:24px;direction:rtl;text-align:right;">
<div dir="rtl" style="max-width:480px;margin:0 auto;background:white;border-radius:20px;padding:28px;box-shadow:0 2px 8px rgba(0,0,0,0.08);direction:rtl;text-align:right;">

  <h2 style="margin:0 0 4px;color:#2D3047;">📚 סיכום — ${childName}</h2>
  <p style="color:#9CA3AF;margin:0 0 20px;font-size:14px;">${dayLabel(reportDate)} · לפי שעון ישראל</p>

  ${todaySection}

  ${englishSection(englishRow, reportDate)}

  <p style="font-size:12px;color:#6B7280;">נתוני התקופה: ${reportStart} עד ${reportDate}, כולל.</p>

  ${stuckHtml}

  ${trendLine ? `<div style="font-size:13px;margin-bottom:14px;">${trendLine}</div>` : ''}

  <!-- 7-day activity strip -->
  <div style="margin-bottom:16px;">
    <div style="font-size:13px;color:#6B7280;margin-bottom:8px;font-weight:600;">פעילות יומית: ${shiftDay(reportDate, -6)} עד ${reportDate}</div>
    ${buildDayStrip(sessions7d, reportDate)}
    <div style="font-size:11px;color:#9CA3AF;margin-top:4px;text-align:right;">שאלות / דיוק</div>
  </div>

  <!-- Aggregate stats -->
  <div style="display:flex;gap:8px;margin-bottom:16px;">
    <div style="flex:1;background:#F3F4F6;border-radius:10px;padding:10px;text-align:center;">
      <div style="font-size:22px;font-weight:bold;color:#2D3047;">${sessions7d.length}</div>
      <div style="font-size:11px;color:#6B7280;">מפגשים</div>
    </div>
    <div style="flex:1;background:#F3F4F6;border-radius:10px;padding:10px;text-align:center;">
      <div style="font-size:22px;font-weight:bold;color:#2D3047;">${total7d}</div>
      <div style="font-size:11px;color:#6B7280;">שאלות</div>
    </div>
    <div style="flex:1;background:#F3F4F6;border-radius:10px;padding:10px;text-align:center;">
      <div style="font-size:22px;font-weight:bold;color:${accColor7d};">${accuracy7d !== null ? `${accuracy7d}%` : '—'}</div>
      <div style="font-size:11px;color:#6B7280;">דיוק</div>
    </div>
  </div>

  <!-- Mastered / in progress -->
  <div style="display:flex;gap:8px;margin-bottom:16px;">
    <div style="flex:1;background:#DCFCE7;border-radius:10px;padding:12px;text-align:center;">
      <div style="font-size:22px;font-weight:bold;color:#166534;">✅ ${masteredCount}</div>
      <div style="font-size:11px;color:#15803D;">מיומנויות עם סטטוס שליטה שמור</div>
    </div>
    <div style="flex:1;background:#FEF3C7;border-radius:10px;padding:12px;text-align:center;">
      <div style="font-size:22px;font-weight:bold;color:#92400E;">🌱 ${inProgressCount}</div>
      <div style="font-size:11px;color:#B45309;">בתהליך למידה</div>
    </div>
  </div>

  ${activeSkillsHtml}
  ${strandHtml}

  <div style="text-align:center;padding-top:16px;border-top:1px solid #F3F4F6;">
    <a href="${appUrl}"
       style="display:inline-block;background:#C4A7E7;color:white;text-decoration:none;
              border-radius:12px;padding:10px 24px;font-weight:bold;font-size:15px;">
      פתח דאשבורד הורים
    </a>
  </div>

</div>
</body>
</html>`;

  return { subject, html };
}

// ─── No-practice nudge ────────────────────────────────────────────────────────

export function buildNudgeEmail(
  childName: string, daysSince: number, lastDay: string,
  gender: Gender = 'f', appUrl: string = APP_URL_DEFAULT,
): { subject: string; html: string } {
  const lastHe = dayLabel(lastDay);
  const subject = `💤 ${childName} ${he(gender, 'לא תרגלה', 'לא תרגל')} ${daysSince} ימים`;
  const html = `<!DOCTYPE html>
<html dir="rtl" lang="he"><head><meta charset="UTF-8"></head>
<body dir="rtl" style="font-family:Arial,sans-serif;background:#F8F4ED;margin:0;padding:24px;direction:rtl;text-align:right;">
<div dir="rtl" style="max-width:480px;margin:0 auto;background:white;border-radius:20px;padding:28px;direction:rtl;text-align:right;">
  <h2 style="margin:0 0 8px;color:#2D3047;">💤 ${daysSince} ימים בלי תרגול</h2>
  <p style="color:#6B7280;margin:0 0 18px;font-size:14px;">התרגול האחרון של ${childName} היה ב-${lastHe}.</p>
  <div style="background:#F3EEFF;border-radius:12px;padding:14px;margin-bottom:14px;font-size:14px;color:#2D3047;line-height:1.6;">
    💡 <strong>הצעה:</strong> 10 דקות רגע לפני שיעורי הבית. האפליקציה מתרגלת את מה שלומדים עכשיו בכיתה
    (ה.ש.ב.ח.ה ד׳), וברגע ש${he(gender, 'היא שולטת', 'הוא שולט')} בנושא — ${he(gender, 'ממשיכה', 'ממשיך')} הלאה בלי לחכות לכיתה.
  </div>
  <div style="background:#FEF9C3;border-radius:12px;padding:14px;margin-bottom:18px;font-size:13px;color:#2D3047;line-height:1.6;">
    📚 כדאי לעדכן במסך ההורים איפה הכיתה בספר — לפי החוברות ${he(gender, 'שלה', 'שלו')}.
  </div>
  <div style="text-align:center;">
    <a href="${appUrl}"
       style="display:inline-block;background:#C4A7E7;color:white;text-decoration:none;border-radius:12px;padding:10px 24px;font-weight:bold;font-size:15px;">
      פתח את האפליקציה
    </a>
  </div>
</div></body></html>`;
  return { subject, html };
}

// ─── Main handler ─────────────────────────────────────────────────────────────

Deno.serve(async (req) => {
  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const serviceKey  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const resendKey   = Deno.env.get('RESEND_API_KEY');
  const fromEmail   = Deno.env.get('SUMMARY_FROM_EMAIL') ?? 'onboarding@resend.dev';
  const appUrl      = Deno.env.get('APP_URL') ?? APP_URL_DEFAULT;

  const db = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // Only the scheduled job may trigger emails: require the shared secret
  // (x-cron-secret) whose SHA-256 is stored in public.cron_secrets. Fail closed.
  const { data: secretRow, error: secretErr } = await db
    .from('cron_secrets')
    .select('secret_sha256')
    .eq('name', CRON_SECRET_NAME)
    .maybeSingle();
  if (secretErr) return new Response('Auth check unavailable', { status: 500 });
  if (!(await isCronAuthorized(req.headers.get(CRON_SECRET_HEADER), secretRow?.secret_sha256))) {
    return new Response('Unauthorized', { status: 401 });
  }

  // ?dry_run=1 confirms the secret end to end without sending any email.
  if (new URL(req.url).searchParams.get('dry_run') === '1') {
    return new Response(JSON.stringify({ authorized: true, dryRun: true }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (!resendKey) {
    return new Response('RESEND_API_KEY not set', { status: 500 });
  }

  // Page through every account (one call returns 50 by default).
  const users: Array<{ id: string; email?: string }> = [];
  for (let page = 1; ; page++) {
    const { data, error: usersErr } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (usersErr) return new Response(usersErr.message, { status: 500 });
    users.push(...data.users);
    if (data.users.length < 1000) break;
  }

  // Freeze the report date once; no mixed dates if processing crosses midnight.
  const today = toLocalDate(new Date());
  const sevenAgo = shiftDay(today, -7);
  const sent: string[] = [];

  for (const user of users) {
    if (!user.email) continue;

    const { data: profile } = await db
      .from('profiles')
      .select('profile_id, display_name, gender, gap_profile_json')
      .eq('auth_user_id', user.id)
      .maybeSingle();

    if (!profile) continue;

    // Email preference + unsubscribe token (row created on first use).
    await db.from('notification_prefs')
      .upsert({ user_id: user.id }, { onConflict: 'user_id', ignoreDuplicates: true });
    const { data: prefs } = await db
      .from('notification_prefs')
      .select('daily_email, unsubscribe_token')
      .eq('user_id', user.id)
      .maybeSingle();
    if (!prefs || !prefs.daily_email) continue;        // unsubscribed (or unknown): send nothing
    const gender: Gender = profile.gender === 'm' ? 'm' : 'f';
    const footer  = unsubscribeFooter(unsubscribePageUrl(appUrl, prefs.unsubscribe_token));
    const headers = unsubscribeHeaders(supabaseUrl, prefs.unsubscribe_token);

    // Use started_at for the 14-day window so partial sessions are included
    // and the previous week is available for the trend line.
    const fourteenAgo = shiftDay(today, -14);
    const { data: sessions14d } = await db
      .from('session_records')
      .select('items_answered, items_correct, completed_at, started_at')
      .eq('profile_id', profile.profile_id)
      .gte('started_at', dayStartIso(fourteenAgo));

    const all14      = (sessions14d ?? []).filter(s => (s.items_answered ?? 0) > 0);
    const countable  = all14.filter(s => toLocalDate(s.started_at) >= sevenAgo);
    const prevWeek   = all14.filter(s => toLocalDate(s.started_at) <  sevenAgo);
    const prevTotal  = prevWeek.reduce((s, r) => s + (r.items_answered ?? 0), 0);
    const prevOk     = prevWeek.reduce((s, r) => s + (r.items_correct  ?? 0), 0);
    const prevWeekPct = prevTotal > 0 ? Math.round(prevOk / prevTotal * 100) : null;
    if (countable.length === 0) {
      // No practice for 7+ days. This used to `continue` — so the email went
      // silent exactly when an inactivity signal was needed.
      // Nudge on day 8, then weekly — never
      // daily, which would be spam.
      const { data: lastRow } = await db
        .from('session_records')
        .select('started_at')
        .eq('profile_id', profile.profile_id)
        .gt('items_answered', 0)
        .order('started_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!lastRow) continue;                       // never practised — nothing to nudge about
      const lastDay   = toLocalDate(lastRow.started_at);
      const daysSince = Math.round(
        (new Date(today).getTime() - new Date(lastDay).getTime()) / (24 * 60 * 60 * 1000));
      if (!(daysSince === 8 || (daysSince > 8 && daysSince % 7 === 0))) continue;

      const nudge = buildNudgeEmail(profile.display_name, daysSince, lastDay, gender, appUrl);
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: fromEmail, to: user.email, subject: nudge.subject,
                                html: addFooter(nudge.html, footer), headers }),
      });
      if (res.ok) sent.push(user.email);
      else console.error('[summary] Resend error (nudge):', await res.text());
      continue;
    }

    const sessionsToday = countable.filter(
      s => toLocalDate(s.completed_at ?? s.started_at) === today
    );

    const { data: masteryRecords } = await db
      .from('mastery_records')
      .select('skill_code, status, first_attempt_accuracy, item_count, last_practiced_at')
      .eq('profile_id', profile.profile_id);

    const { data: weekAttempts } = await db
      .from('session_attempts')
      .select('skill_code, correct')
      .eq('profile_id', profile.profile_id)
      .eq('first_attempt', true)
      .gte('created_at', dayStartIso(sevenAgo))
      .limit(2000);

    // Latest English exam-prep summary (Mia English app), if one is recent.
    const { data: englishRow } = await db
      .from('english_reports')
      .select('report_day, summary')
      .eq('profile_id', profile.profile_id)
      .gte('report_day', shiftDay(today, -3))
      .lte('report_day', today)
      .order('report_day', { ascending: false })
      .limit(1)
      .maybeSingle();

    const { subject, html } = buildEmail(
      profile.display_name,
      countable,
      sessionsToday,
      masteryRecords ?? [],
      profile.gap_profile_json,
      prevWeekPct,
      weekAttempts ?? [],
      today,
      englishRow ?? null,
      gender,
      appUrl,
    );

    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${resendKey}`,
        'Content-Type':  'application/json',
      },
      body: JSON.stringify({ from: fromEmail, to: user.email, subject, html: addFooter(html, footer), headers }),
    });

    if (res.ok) sent.push(user.email);
    else console.error('[summary] Resend error:', await res.text());
  }

  return new Response(JSON.stringify({ sent }), {
    headers: { 'Content-Type': 'application/json' },
  });
});
