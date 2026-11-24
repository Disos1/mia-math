-- 008 — Platform foundation: modules, access, consents, email preferences.
-- MiaMath_Platform_Plan.md §3.3 and §3.5. Additive only: no existing table,
-- column or policy is changed, so Mia's data and flow are untouched.
--
-- Access is keyed to the account (auth.users.id): one child per account for now.
-- Clients may READ their own rows. Entitlements are written only by the
-- service role (later: the payment webhook). Email preferences change only
-- through set_daily_email() or the unsubscribe Edge Function.

-- ─── Products (one row per module) ────────────────────────────────────────────

create table if not exists public.products (
  id          text primary key,                       -- 'math', 'exam:<id>', 'reading'
  kind        text not null check (kind in ('app', 'exam', 'reading')),
  title       text not null,
  is_free     boolean not null default true,          -- false = needs an entitlement
  is_visible  boolean not null default true,          -- false = reserved, not shown
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now()
);

alter table public.products enable row level security;

drop policy if exists "products: signed-in read" on public.products;
create policy "products: signed-in read"
  on public.products for select to authenticated
  using (true);

insert into public.products (id, kind, title, is_free, is_visible, sort_order) values
  ('math',              'app',     'חשבון',                         true, true,  10),
  ('exam:en-jet2-u1',   'exam',    'אנגלית — Jet 2, יחידה 1',       true, true,  20),
  ('exam:sci-body-g4',  'exam',    'מדע — גוף האדם ותנועה',          true, true,  30),
  -- Reserved for future families (Dima, 21 Nov): the name stays "reading".
  ('reading',           'reading', 'קריאה',                         true, false, 40)
on conflict (id) do nothing;

-- ─── Entitlements (who may use which paid module) ─────────────────────────────

create table if not exists public.entitlements (
  user_id     uuid not null references auth.users(id) on delete cascade,
  product_id  text not null references public.products(id) on delete cascade,
  source      text not null check (source in ('free', 'trial', 'paid', 'grant')),
  valid_until timestamptz,                             -- null = no end date
  created_at  timestamptz not null default now(),
  primary key (user_id, product_id, source)
);

alter table public.entitlements enable row level security;

drop policy if exists "entitlements: read own" on public.entitlements;
create policy "entitlements: read own"
  on public.entitlements for select to authenticated
  using (user_id = (select auth.uid()));
-- No insert/update/delete policy: clients can never grant themselves access.

-- ─── Access check ─────────────────────────────────────────────────────────────
-- security invoker: both run under the caller's own RLS (products readable,
-- entitlements own rows only), so they never see another account's data.

create or replace function public.has_access(p_product text)
returns boolean
language sql stable security invoker
set search_path = ''
as $$
  select exists (
           select 1 from public.products p
           where p.id = p_product and p.is_free)
      or exists (
           select 1 from public.entitlements e
           where e.product_id = p_product
             and e.user_id = (select auth.uid())
             and (e.valid_until is null or e.valid_until > now()));
$$;

-- Every visible module with this account's access flag, for the home screen.
create or replace function public.my_products()
returns table (id text, kind text, title text, is_free boolean, has_access boolean)
language sql stable security invoker
set search_path = ''
as $$
  select p.id, p.kind, p.title, p.is_free, public.has_access(p.id)
  from public.products p
  where p.is_visible
  order by p.sort_order, p.id;
$$;

revoke execute on function public.has_access(text) from public, anon;
revoke execute on function public.my_products()   from public, anon;
grant  execute on function public.has_access(text) to authenticated;
grant  execute on function public.my_products()   to authenticated;

-- ─── Consents (terms / privacy acceptance, by version) ────────────────────────

create table if not exists public.consents (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  document    text not null check (document in ('terms', 'privacy')),
  version     text not null,
  accepted_at timestamptz not null default now(),
  unique (user_id, document, version)
);

alter table public.consents enable row level security;

drop policy if exists "consents: read own" on public.consents;
create policy "consents: read own"
  on public.consents for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "consents: add own" on public.consents;
create policy "consents: add own"
  on public.consents for insert to authenticated
  with check (user_id = (select auth.uid()));
-- No update/delete: a consent record is a fact with a timestamp.

-- ─── Email preferences + unsubscribe token ────────────────────────────────────

create table if not exists public.notification_prefs (
  user_id           uuid primary key references auth.users(id) on delete cascade,
  daily_email       boolean not null default true,
  unsubscribe_token uuid not null default gen_random_uuid() unique,
  unsubscribed_at   timestamptz,
  updated_at        timestamptz not null default now()
);

alter table public.notification_prefs enable row level security;

drop policy if exists "notification_prefs: read own" on public.notification_prefs;
create policy "notification_prefs: read own"
  on public.notification_prefs for select to authenticated
  using (user_id = (select auth.uid()));

-- The token must never reach a browser: column-level grants hide it, and
-- clients get no write privilege at all.
revoke all on public.notification_prefs from anon, authenticated;
grant select (user_id, daily_email, unsubscribed_at, updated_at)
  on public.notification_prefs to authenticated;

-- Every existing account starts with the daily email on, as today.
insert into public.notification_prefs (user_id)
  select id from auth.users
on conflict (user_id) do nothing;

-- Parent screen switch (turn the daily email back on, or off).
create or replace function public.set_daily_email(p_on boolean)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare uid uuid := (select auth.uid());
begin
  if uid is null then raise exception 'not signed in'; end if;
  insert into public.notification_prefs (user_id, daily_email, unsubscribed_at, updated_at)
    values (uid, p_on, case when p_on then null else now() end, now())
  on conflict (user_id) do update
    set daily_email     = excluded.daily_email,
        unsubscribed_at = excluded.unsubscribed_at,
        updated_at      = now();
  return p_on;
end;
$$;

revoke execute on function public.set_daily_email(boolean) from public, anon;
grant  execute on function public.set_daily_email(boolean) to authenticated;
