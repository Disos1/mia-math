-- 009 — Parent screen PIN (MiaMath_Platform_Plan.md §3.4). Additive only.
--
-- One PIN per account, stored as a salted PBKDF2-SHA256 hash. Only the
-- parent-pin Edge Function (service role) reads or writes this table:
-- RLS is on with no policies and clients have no privileges, so a browser can
-- never read a hash or reset its own lockout.

create table if not exists public.parent_pins (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  pin_hash     text not null,                 -- base64 PBKDF2-SHA256 output
  salt         text not null,                 -- base64, 16 random bytes
  iterations   integer not null,
  failed_count integer not null default 0,    -- wrong tries since the last success
  locked_until timestamptz,                   -- set after 5 wrong tries
  updated_at   timestamptz not null default now()
);

alter table public.parent_pins enable row level security;
revoke all on public.parent_pins from anon, authenticated;
