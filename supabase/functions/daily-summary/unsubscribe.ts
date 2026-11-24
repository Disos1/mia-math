/**
 * Unsubscribe link, one-click header and footer for the daily email
 * (MiaMath_Platform_Plan.md §3.5; Israel Communications Law §30A).
 *
 * Two routes, both keyed by the account's random notification_prefs token:
 *   - the visible link opens a static page in the app (unsubscribe.html) that
 *     asks the parent to confirm. Mail scanners pre-open links, so a plain
 *     visit must never unsubscribe anyone.
 *   - List-Unsubscribe-Post (RFC 8058) lets Gmail/Outlook show their own
 *     "Unsubscribe" button, which POSTs straight to the Edge Function.
 */

export const APP_URL_DEFAULT = 'https://disos1.github.io/mia-math/';

export function unsubscribePageUrl(appUrl: string, token: string): string {
  const base = appUrl.endsWith('/') ? appUrl : appUrl + '/';
  return `${base}unsubscribe.html?t=${encodeURIComponent(token)}`;
}

export function oneClickUrl(supabaseUrl: string, token: string): string {
  return `${supabaseUrl.replace(/\/$/, '')}/functions/v1/unsubscribe?t=${encodeURIComponent(token)}`;
}

export function unsubscribeHeaders(supabaseUrl: string, token: string): Record<string, string> {
  return {
    'List-Unsubscribe':      `<${oneClickUrl(supabaseUrl, token)}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  };
}

export function unsubscribeFooter(pageUrl: string): string {
  return `
<div dir="rtl" style="max-width:520px;margin:14px auto 0;text-align:center;font-size:12px;color:#9CA3AF;line-height:1.6;">
  קיבלתם את המייל כי הסיכום היומי פעיל בחשבון שלכם.<br>
  <a href="${pageUrl}" style="color:#6B7280;">להפסקת הסיכום היומי</a>
  · אפשר להפעיל שוב במסך ההורים.
</div>`;
}

/** Put the footer just before </body>, or at the end if there is none. */
export function addFooter(html: string, footer: string): string {
  const at = html.lastIndexOf('</body>');
  return at === -1 ? html + footer : html.slice(0, at) + footer + '\n' + html.slice(at);
}
