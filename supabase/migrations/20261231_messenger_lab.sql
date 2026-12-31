-- Messenger Lab, phase 1: the list.
--
-- A portal client connects the places they know people (Google, a phone's
-- contact file, any spreadsheet) and gets one merged list to sort. Spec:
-- docs/MESSENGER-LAB.md.
--
-- Separation between customers is enforced HERE, not just in the routes:
--   1. RLS is on and there are no policies for anon or authenticated, so a
--      browser session can read or write nothing directly. Every read and write
--      goes through /api/portal/messenger/*, which takes client_id from the token.
--   2. Every child row carries client_id and references its parent through a
--      composite (client_id, id) key, so a row can never point at another
--      customer's person, import or connection, whatever the code does.
--
-- The people on these lists never signed up with us. Keep the minimum: no
-- message text, no raw files. source_records.fields holds only the normalized
-- contact fields we use.

create table if not exists public.messenger_settings (
  client_id        uuid primary key references public.portal_clients(id) on delete cascade,
  -- Switched on by PodLab staff per client (the add-on question is still open).
  enabled          boolean not null default false,
  enabled_by       text,
  enabled_at       timestamptz,
  -- The goal (step 1 of the customer's flow). Drives the fit ranking.
  goal_ask         text,          -- what they're asking for: referrals, podcast guests, bookings
  ideal_person     text,          -- who the ideal person is, in their words
  area             text,          -- city or area
  -- Jaxon Q3 default: staff can open this list only when the customer turns
  -- this on, and every staff read is written to messenger_audit.
  staff_access     boolean not null default false,
  staff_access_at  timestamptz,
  updated_at       timestamptz not null default now()
);

create table if not exists public.messenger_connections (
  id               uuid primary key default gen_random_uuid(),
  client_id        uuid not null references public.portal_clients(id) on delete cascade,
  provider         text not null check (provider in ('google')),
  status           text not null default 'active' check (status in ('active', 'error', 'disconnected')),
  account_email    text,
  scopes           text[] not null default '{}',
  -- AES-256-GCM, key in MESSENGER_TOKEN_KEY. Never stored or logged in plain text.
  token_ciphertext text,
  sync_tokens      jsonb not null default '{}'::jsonb,   -- per-endpoint People API sync tokens
  last_sync_at     timestamptz,
  error            text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (client_id, id),
  unique (client_id, provider, account_email)
);

create table if not exists public.messenger_imports (
  id               uuid primary key default gen_random_uuid(),
  client_id        uuid not null references public.portal_clients(id) on delete cascade,
  source           text not null check (source in ('csv', 'vcf', 'google', 'linkedin')),
  connection_id    uuid,
  label            text,          -- file name, or "Google sync"
  status           text not null default 'running' check (status in ('running', 'done', 'failed', 'deleted')),
  rows_read        integer not null default 0,
  added            integer not null default 0,
  merged           integer not null default 0,
  skipped          integer not null default 0,
  error            text,
  created_by       text,
  created_at       timestamptz not null default now(),
  finished_at      timestamptz,
  unique (client_id, id),
  foreign key (client_id, connection_id) references public.messenger_connections (client_id, id) on delete set null (connection_id)
);
create index if not exists messenger_imports_client_idx on public.messenger_imports (client_id, created_at desc);

create table if not exists public.messenger_people (
  id               uuid primary key default gen_random_uuid(),
  client_id        uuid not null references public.portal_clients(id) on delete cascade,
  display_name     text not null,
  first_name       text,
  last_name        text,
  company          text,
  title            text,
  city             text,
  region           text,
  phones           text[] not null default '{}',   -- E.164
  emails           text[] not null default '{}',   -- lowercase
  profile_links    text[] not null default '{}',
  sources          text[] not null default '{}',   -- 'google', 'vcf', 'csv', 'linkedin'
  -- What the customer told us. Kept apart from fit, on purpose.
  closeness        text check (closeness in ('close', 'know', 'barely')),
  flags            text[] not null default '{}',   -- family, client, team, friend
  tags             text[] not null default '{}',
  last_contact_at  date,
  -- The system's suggestion, always with a reason.
  suggested_group  text not null default 'review' check (suggested_group in ('warm', 'cold', 'review', 'dnc')),
  suggested_reason text not null default '',
  fit_score        smallint not null default 0 check (fit_score between 0 and 100),
  fit_reason       text not null default '',
  -- The customer's choice. Null means not sorted yet.
  sort_group       text check (sort_group in ('warm', 'cold', 'review', 'dnc')),
  sorted_by        text,
  sorted_at        timestamptz,
  -- Fields the customer edited by hand; a later sync never overwrites them.
  edited_fields    text[] not null default '{}',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (client_id, id)
);
create index if not exists messenger_people_client_idx on public.messenger_people (client_id, display_name);
create index if not exists messenger_people_queue_idx on public.messenger_people (client_id, sort_group, fit_score desc);

-- One row per phone or email per person: the merge index. Not unique on value,
-- because a front desk or a family line can belong to two people on purpose.
create table if not exists public.messenger_identifiers (
  client_id        uuid not null,
  person_id        uuid not null,
  kind             text not null check (kind in ('phone', 'email')),
  value            text not null,
  primary key (client_id, kind, value, person_id),
  foreign key (client_id, person_id) references public.messenger_people (client_id, id) on delete cascade
);
create index if not exists messenger_identifiers_person_idx on public.messenger_identifiers (client_id, person_id);

-- The original contact from each source, linked to a person, so a merge can be
-- undone and a disconnected source can take back exactly what it brought.
-- external_key is a hash of the normalized contact (or the provider's own id):
-- the unique key is what makes importing the same file twice add nobody.
create table if not exists public.messenger_source_records (
  id               uuid primary key default gen_random_uuid(),
  client_id        uuid not null,
  person_id        uuid not null,
  import_id        uuid,
  connection_id    uuid,
  source           text not null,
  external_key     text not null,
  fields           jsonb not null,
  created_at       timestamptz not null default now(),
  unique (client_id, source, external_key),
  foreign key (client_id, person_id) references public.messenger_people (client_id, id) on delete cascade,
  foreign key (client_id, import_id) references public.messenger_imports (client_id, id) on delete set null (import_id),
  foreign key (client_id, connection_id) references public.messenger_connections (client_id, id) on delete set null (connection_id)
);
create index if not exists messenger_source_records_person_idx on public.messenger_source_records (client_id, person_id);
create index if not exists messenger_source_records_import_idx on public.messenger_source_records (client_id, import_id);

-- Name-only matches and shared numbers: never merged automatically.
create table if not exists public.messenger_merge_suggestions (
  id               uuid primary key default gen_random_uuid(),
  client_id        uuid not null,
  person_a         uuid not null,
  person_b         uuid not null,
  reason           text not null,
  status           text not null default 'pending' check (status in ('pending', 'merged', 'dismissed')),
  decided_by       text,
  decided_at       timestamptz,
  created_at       timestamptz not null default now(),
  check (person_a <> person_b),
  unique (client_id, person_a, person_b),
  constraint messenger_suggestions_a_fkey foreign key (client_id, person_a) references public.messenger_people (client_id, id) on delete cascade,
  constraint messenger_suggestions_b_fkey foreign key (client_id, person_b) references public.messenger_people (client_id, id) on delete cascade
);

-- Do not contact. Checked when grouping now, and before every send in phase 2.
create table if not exists public.messenger_suppressions (
  client_id        uuid not null references public.portal_clients(id) on delete cascade,
  kind             text not null check (kind in ('phone', 'email')),
  value            text not null,
  reason           text not null default 'customer',
  created_at       timestamptz not null default now(),
  primary key (client_id, kind, value)
);

-- Who did what: imports, sorting, merges, staff reads (rule 10, Jaxon Q3).
create table if not exists public.messenger_audit (
  id               bigint generated always as identity primary key,
  client_id        uuid not null references public.portal_clients(id) on delete cascade,
  actor            text not null,
  action           text not null,
  detail           jsonb not null default '{}'::jsonb,
  at               timestamptz not null default now()
);
create index if not exists messenger_audit_client_idx on public.messenger_audit (client_id, at desc);

-- Lock every table to the server.
do $$
declare t text;
begin
  foreach t in array array[
    'settings','connections','imports','people','identifiers','source_records',
    'merge_suggestions','suppressions','audit'
  ]
  loop
    execute format('alter table public.messenger_%I enable row level security', t);
    execute format('revoke all on public.messenger_%I from anon, authenticated', t);
    execute format('grant all on public.messenger_%I to service_role', t);
  end loop;
end $$;
grant usage, select on all sequences in schema public to service_role;

notify pgrst, 'reload schema';
