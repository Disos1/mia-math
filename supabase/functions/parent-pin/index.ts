/**
 * parent-pin — the lock on the parent screen (MiaMath_Platform_Plan.md §3.4).
 *
 * POST JSON, with the signed-in parent's session (Authorization: Bearer <jwt>):
 *   { action: 'status' }            → { hasPin, lockedUntil }
 *   { action: 'verify', pin }       → { ok } | { ok:false, triesLeft } | 423 { lockedUntil }
 *   { action: 'set',    pin }       → { ok }  — only within 10 min of an email-code sign-in
 *
 * The hash lives in public.parent_pins, which only the service role can touch.
 * Deployed with verify_jwt = true; the user is also re-checked with getUser().
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  PBKDF2_ITERATIONS, afterWrongPin, hashPin, isLocked, jwtPayload, newSalt,
  pinProblem, signedInRecently, timingSafeEqual, triesLeft,
} from './rules.ts';

const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin':  '*',     // auth is the bearer token, not the origin
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST')    return json({ error: 'method_not_allowed' }, 405);

  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!jwt) return json({ error: 'unauthorized' }, 401);

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: { user }, error: userErr } = await db.auth.getUser(jwt);
  if (userErr || !user) return json({ error: 'unauthorized' }, 401);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: 'bad_request' }, 400); }

  const { data: row, error: rowErr } = await db
    .from('parent_pins')
    .select('pin_hash, salt, iterations, failed_count, locked_until')
    .eq('user_id', user.id)
    .maybeSingle();
  if (rowErr) return json({ error: 'unavailable' }, 500);

  const now = new Date();

  switch (body.action) {
    case 'status':
      return json({ hasPin: !!row, lockedUntil: row && isLocked(row.locked_until, now) ? row.locked_until : null });

    case 'verify': {
      if (!row) return json({ error: 'no_pin' }, 409);
      if (isLocked(row.locked_until, now)) return json({ ok: false, lockedUntil: row.locked_until }, 423);
      if (typeof body.pin !== 'string' || !/^\d{4}$/.test(body.pin)) return json({ error: 'bad_request' }, 400);

      const hash = await hashPin(body.pin, row.salt, row.iterations);
      if (timingSafeEqual(hash, row.pin_hash)) {
        if (row.failed_count !== 0) {
          await db.from('parent_pins').update({ failed_count: 0, locked_until: null }).eq('user_id', user.id);
        }
        return json({ ok: true });
      }
      const next = afterWrongPin(row.failed_count, now);
      await db.from('parent_pins').update(next).eq('user_id', user.id);
      if (next.locked_until) return json({ ok: false, lockedUntil: next.locked_until }, 423);
      return json({ ok: false, triesLeft: triesLeft(next.failed_count) });
    }

    case 'set': {
      if (!signedInRecently(jwtPayload(jwt).amr, Math.floor(now.getTime() / 1000))) {
        return json({ error: 'needs_fresh_code' }, 403);
      }
      const problem = pinProblem(body.pin);
      if (problem) return json({ error: problem }, 400);
      const salt = newSalt();
      const pin_hash = await hashPin(body.pin as string, salt, PBKDF2_ITERATIONS);
      const { error } = await db.from('parent_pins').upsert({
        user_id: user.id, pin_hash, salt, iterations: PBKDF2_ITERATIONS,
        failed_count: 0, locked_until: null, updated_at: now.toISOString(),
      });
      if (error) return json({ error: 'unavailable' }, 500);
      return json({ ok: true });
    }

    default:
      return json({ error: 'bad_request' }, 400);
  }
});
