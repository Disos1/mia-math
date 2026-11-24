/**
 * unsubscribe — turns the daily email off (or back on) for the account that
 * owns a notification_prefs.unsubscribe_token. No sign-in: the random token in
 * the email is the credential. Deployed with verify_jwt = false.
 *
 * GET never changes anything (mail scanners pre-open links); the visible link in
 * the email goes to the app's unsubscribe.html, which asks first and then POSTs.
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { CORS, parseUnsubscribe } from './request.ts';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status, headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST')    return json({ ok: false, error: 'method_not_allowed' }, 405);

  const body   = (await req.text()).slice(0, 2000);
  const parsed = parseUnsubscribe(req.url, req.headers.get('content-type'), body);
  if (!parsed) return json({ ok: false, error: 'bad_request' }, 400);

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const on  = parsed.action === 'resubscribe';
  const now = new Date().toISOString();
  const { data, error } = await db
    .from('notification_prefs')
    .update({ daily_email: on, unsubscribed_at: on ? null : now, updated_at: now })
    .eq('unsubscribe_token', parsed.token)
    .select('user_id');

  if (error) {
    console.error('[unsubscribe] update failed:', error.message);
    return json({ ok: false, error: 'unavailable' }, 500);
  }
  if (!data || data.length === 0) return json({ ok: false, error: 'not_found' }, 404);
  return json({ ok: true, dailyEmail: on });
});
