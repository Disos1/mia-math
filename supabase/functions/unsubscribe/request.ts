/**
 * Parsing for the unsubscribe Edge Function. Pure, so it can be tested in Vitest.
 *
 * Accepted:
 *   - RFC 8058 one-click: POST ?t=<token>, form body "List-Unsubscribe=One-Click"
 *     (sent by Gmail / Outlook from the List-Unsubscribe-Post header).
 *   - The app's confirm page: POST JSON { t, action: 'unsubscribe' | 'resubscribe' }.
 */

export type Action = 'unsubscribe' | 'resubscribe';
export interface UnsubRequest { token: string; action: Action }

const TOKEN_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isToken(t: unknown): t is string {
  return typeof t === 'string' && TOKEN_RE.test(t);
}

export const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin':  '*',            // the token is the only credential
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type',
};

export function parseUnsubscribe(url: string, contentType: string | null, body: string): UnsubRequest | null {
  const fromUrl = new URL(url).searchParams.get('t');
  if ((contentType ?? '').includes('application/json')) {
    let j: unknown;
    try { j = JSON.parse(body); } catch { return null; }
    if (!j || typeof j !== 'object') return null;
    const o = j as Record<string, unknown>;
    const token  = o.t ?? fromUrl;
    const action = o.action ?? 'unsubscribe';
    if (!isToken(token) || (action !== 'unsubscribe' && action !== 'resubscribe')) return null;
    return { token, action };
  }
  // One-click (form-encoded) or empty body: always "unsubscribe", token from the URL.
  return isToken(fromUrl) ? { token: fromUrl, action: 'unsubscribe' } : null;
}
