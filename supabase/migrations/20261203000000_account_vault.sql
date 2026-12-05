-- =====================================================================
-- ACCOUNT VAULT — schema, RLS, functions
-- Passwords are encrypted in the browser (AES-256-GCM). The database only
-- ever receives ciphertext (password_ct) and a keyed HMAC (password_hmac).
-- =====================================================================

create extension if not exists pg_trgm with schema extensions;

-- ---------- helpers ----------
create or replace function public.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------- profiles ----------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text check (char_length(display_name) <= 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- vault_keys: wrapped (encrypted) key material only ----------
-- The key that unwraps this is derived from the master password in the browser and never stored.
create table public.vault_keys (
  user_id uuid primary key references auth.users(id) on delete cascade,
  kdf text not null default 'PBKDF2-SHA256' check (kdf = 'PBKDF2-SHA256'),
  kdf_iterations int not null check (kdf_iterations >= 310000),
  kdf_salt text not null check (char_length(kdf_salt) between 16 and 64),
  wrapped_key text not null check (char_length(wrapped_key) between 60 and 400),
  recovery_salt text check (char_length(recovery_salt) between 16 and 64),
  recovery_wrapped_key text check (char_length(recovery_wrapped_key) between 60 and 400),
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- user_settings (non-secret preferences) ----------
create table public.user_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  settings jsonb not null default '{}'::jsonb check (pg_column_size(settings) < 32768),
  updated_at timestamptz not null default now()
);

-- ---------- folders ----------
create table public.folders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  parent_id uuid,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  color text not null default 'blue' check (color in ('blue','green','amber','red','violet','pink','cyan','slate')),
  icon text not null default 'folder' check (char_length(icon) <= 32),
  system_key text check (system_key in ('ready','new_stock','sold','reserve','uncategorized')),
  default_status text check (default_status in ('ready','new_stock','sold','reserve','uncategorized')),
  pinned boolean not null default false,
  favorite boolean not null default false,
  sort_order int not null default 0,
  last_accessed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id),
  -- parent must belong to the same user
  foreign key (parent_id, user_id) references public.folders(id, user_id) on delete cascade,
  check (parent_id is null or parent_id <> id)
);
create index folders_user_parent_idx on public.folders (user_id, parent_id);

-- prevent cycles when moving folders
create or replace function public.folders_no_cycle() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.parent_id is not null and exists (
    with recursive up as (
      select f.id, f.parent_id from public.folders f where f.id = new.parent_id
      union all
      select f.id, f.parent_id from public.folders f join up on f.id = up.parent_id
    ) select 1 from up where up.id = new.id
  ) then
    raise exception 'Folder cannot be moved into its own subfolder' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger folders_no_cycle before insert or update of parent_id on public.folders
  for each row execute function public.folders_no_cycle();
create trigger folders_updated before update on public.folders
  for each row execute function public.set_updated_at();

-- ---------- import_batches ----------
create table public.import_batches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 80),
  source text not null check (source in ('paste','file','backup')),
  folder_id uuid,
  total int not null default 0 check (total between 0 and 100000),
  imported int not null default 0,
  skipped int not null default 0,
  status text not null default 'running' check (status in ('running','done','failed')),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (user_id, idempotency_key), -- double-submit protection
  unique (id, user_id)
);

-- simple per-user rate limit on imports (30 batches / minute)
create or replace function public.import_rate_limit() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (select count(*) from public.import_batches b
      where b.user_id = new.user_id and b.created_at > now() - interval '1 minute') >= 30 then
    raise exception 'Rate limit exceeded, try again shortly' using errcode = 'P0429';
  end if;
  return new;
end $$;
create trigger import_rate_limit before insert on public.import_batches
  for each row execute function public.import_rate_limit();

-- ---------- accounts ----------
create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  folder_id uuid,
  seq_no text check (char_length(seq_no) <= 32),
  login_id text not null check (char_length(login_id) between 1 and 512), -- string, never numeric
  password_ct text not null check (char_length(password_ct) between 40 and 8192),
  password_hmac text not null check (password_hmac ~ '^[0-9a-f]{64}$'),
  enc_version smallint not null default 1,
  title text not null default '' check (char_length(title) <= 200),
  status text not null default 'uncategorized' check (status in ('ready','new_stock','sold','reserve','uncategorized')),
  tag_names text[] not null default '{}', -- denormalised cache of account_tags for fast filtering
  notes text not null default '' check (char_length(notes) <= 5000),
  price numeric(12,2) check (price >= 0),
  favorite boolean not null default false,
  sold_at timestamptz,
  import_batch_id uuid references public.import_batches(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (id, user_id),
  foreign key (folder_id, user_id) references public.folders(id, user_id) on delete set null (folder_id)
);
create index accounts_live_created_idx on public.accounts (user_id, created_at desc, id desc) where deleted_at is null;
create index accounts_live_updated_idx on public.accounts (user_id, updated_at desc, id desc) where deleted_at is null;
create index accounts_folder_idx on public.accounts (user_id, folder_id, created_at desc, id desc) where deleted_at is null;
create index accounts_login_idx on public.accounts (user_id, login_id);
create index accounts_status_idx on public.accounts (user_id, status) where deleted_at is null;
create index accounts_trash_idx on public.accounts (user_id, deleted_at) where deleted_at is not null;
create index accounts_login_trgm on public.accounts using gin (login_id extensions.gin_trgm_ops);
create index accounts_title_trgm on public.accounts using gin (title extensions.gin_trgm_ops);
create index accounts_notes_trgm on public.accounts using gin (notes extensions.gin_trgm_ops);
create index accounts_tags_gin on public.accounts using gin (tag_names);

create or replace function public.accounts_before_write() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then new.updated_at := now(); end if;
  if new.status = 'sold' and new.sold_at is null then new.sold_at := now(); end if;
  return new;
end $$;
create trigger accounts_before_write before insert or update on public.accounts
  for each row execute function public.accounts_before_write();

-- ---------- tags ----------
create table public.tags (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40),
  color text not null default 'blue',
  created_at timestamptz not null default now(),
  unique (id, user_id)
);
create unique index tags_user_name_uq on public.tags (user_id, lower(name));

create table public.account_tags (
  account_id uuid not null,
  tag_id uuid not null,
  user_id uuid not null default auth.uid(),
  primary key (account_id, tag_id),
  foreign key (account_id, user_id) references public.accounts(id, user_id) on delete cascade,
  foreign key (tag_id, user_id) references public.tags(id, user_id) on delete cascade
);
create index account_tags_tag_idx on public.account_tags (tag_id);

-- keep accounts.tag_names in sync
create or replace function public.sync_tag_names() returns trigger
language plpgsql set search_path = '' as $$
declare acc uuid := coalesce(new.account_id, old.account_id);
begin
  update public.accounts a set tag_names = coalesce((
    select array_agg(t.name order by t.name) from public.account_tags at join public.tags t on t.id = at.tag_id
    where at.account_id = acc), '{}')
  where a.id = acc;
  return null;
end $$;
create trigger account_tags_sync after insert or delete on public.account_tags
  for each row execute function public.sync_tag_names();

-- ---------- activity_logs (append-only, never contains passwords) ----------
create table public.activity_logs (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  action text not null check (action in ('create','update','move','status','delete','restore','purge','export','import',
    'folder_create','folder_update','folder_delete','backup','restore_backup','copy')),
  entity_type text not null check (entity_type in ('account','folder','vault')),
  entity_id uuid,
  count int not null default 1,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  check (pg_column_size(details) < 8192),
  check (not (details ?| array['password','pass','password_ct','secret']))
);
create index activity_user_time_idx on public.activity_logs (user_id, created_at desc);
create index activity_entity_idx on public.activity_logs (user_id, entity_id, created_at desc);

-- =====================================================================
-- Row Level Security — every table, owner-only
-- =====================================================================
alter table public.profiles enable row level security;
alter table public.vault_keys enable row level security;
alter table public.user_settings enable row level security;
alter table public.folders enable row level security;
alter table public.import_batches enable row level security;
alter table public.accounts enable row level security;
alter table public.tags enable row level security;
alter table public.account_tags enable row level security;
alter table public.activity_logs enable row level security;

create policy profiles_owner on public.profiles for all to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

do $$
declare t text;
begin
  foreach t in array array['vault_keys','user_settings','folders','import_batches','accounts','tags','account_tags'] loop
    execute format('create policy %I on public.%I for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t || '_owner', t);
  end loop;
end $$;

-- activity log: insert + read only (no update/delete => tamper resistant for the user role)
create policy activity_select on public.activity_logs for select to authenticated using (user_id = (select auth.uid()));
create policy activity_insert on public.activity_logs for insert to authenticated with check (user_id = (select auth.uid()));

revoke all on all tables in schema public from anon;
grant select, insert, update, delete on public.profiles, public.vault_keys, public.user_settings, public.folders,
  public.import_batches, public.accounts, public.tags, public.account_tags to authenticated;
grant select, insert on public.activity_logs to authenticated;

-- =====================================================================
-- Functions (SECURITY INVOKER => RLS applies)
-- =====================================================================

-- Default folders for new users
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id) values (new.id) on conflict do nothing;
  insert into public.user_settings (user_id) values (new.id) on conflict do nothing;
  insert into public.folders (user_id, name, color, icon, system_key, default_status, sort_order) values
    (new.id, 'พร้อมขาย', 'green', 'shopping-bag', 'ready', 'ready', 1),
    (new.id, 'สต็อกใหม่', 'blue', 'inbox', 'new_stock', 'new_stock', 2),
    (new.id, 'ขายแล้ว', 'slate', 'archive', 'sold', 'sold', 3),
    (new.id, 'สำรอง', 'amber', 'shield', 'reserve', 'reserve', 4),
    (new.id, 'ยังไม่จัดหมวดหมู่', 'violet', 'box', 'uncategorized', 'uncategorized', 5);
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Shared WHERE builder for query/count (all values are bound as parameters: no SQL injection)
create or replace function public._accounts_where(p jsonb) returns text
language plpgsql immutable set search_path = '' as $$
declare w text := 'a.user_id = (select auth.uid())';
begin
  if coalesce(p->>'scope','all') = 'trash' then w := w || ' and a.deleted_at is not null';
  else w := w || ' and a.deleted_at is null'; end if;
  if p->>'scope' = 'folder' then
    if p->>'folder_id' is null then w := w || ' and a.folder_id is null';
    else w := w || ' and a.folder_id = ($1->>''folder_id'')::uuid'; end if;
  end if;
  if jsonb_array_length(coalesce(p->'status','[]')) > 0 then
    w := w || ' and a.status in (select jsonb_array_elements_text($1->''status''))'; end if;
  if jsonb_array_length(coalesce(p->'tags','[]')) > 0 then
    w := w || ' and a.tag_names @> array(select jsonb_array_elements_text($1->''tags''))'; end if;
  if (p->>'favorite')::boolean is true then w := w || ' and a.favorite'; end if;
  if jsonb_array_length(coalesce(p->'multi_ids','[]')) > 0 then
    w := w || ' and a.login_id in (select jsonb_array_elements_text($1->''multi_ids''))'; end if;
  if (p->>'duplicates')::boolean is true then
    w := w || ' and a.login_id in (select d.login_id from public.accounts d where d.user_id = (select auth.uid()) and d.deleted_at is null group by d.login_id having count(*) > 1)';
  end if;
  if p->>'date_field' in ('created_at','updated_at','sold_at') then
    if p->>'from' is not null then w := w || format(' and a.%I >= ($1->>''from'')::timestamptz', p->>'date_field'); end if;
    if p->>'to' is not null then w := w || format(' and a.%I <= ($1->>''to'')::timestamptz', p->>'date_field'); end if;
  end if;
  if coalesce(btrim(p->>'search'),'') <> '' then
    if (p->>'exact')::boolean is true then
      w := w || ' and (a.login_id = btrim($1->>''search'') or a.title = btrim($1->>''search'') or a.seq_no = btrim($1->>''search'')'
             || ' or a.notes = btrim($1->>''search'') or btrim($1->>''search'') = any(a.tag_names)'
             || ' or a.folder_id in (select f.id from public.folders f where f.user_id = (select auth.uid()) and f.name = btrim($1->>''search'')))';
    else
      w := w || ' and (a.login_id ilike $2 or a.title ilike $2 or a.notes ilike $2 or a.seq_no = btrim($1->>''search'')'
             || ' or exists (select 1 from unnest(a.tag_names) tn where tn ilike $2)'
             || ' or a.folder_id in (select f.id from public.folders f where f.user_id = (select auth.uid()) and f.name ilike $2))';
    end if;
  end if;
  return w;
end $$;

create or replace function public._like_pattern(p jsonb) returns text
language sql immutable set search_path = '' as $$
  select '%' || replace(replace(replace(coalesce(btrim(p->>'search'),''), '\', '\\'), '%', '\%'), '_', '\_') || '%'
$$;

-- Keyset-paginated listing (no password_ct returned). Timestamp sorts use the indexes directly.
create or replace function public.query_accounts(p jsonb)
returns table (id uuid, folder_id uuid, seq_no text, login_id text, title text, status text, tag_names text[], notes text,
  price numeric, favorite boolean, sold_at timestamptz, created_at timestamptz, updated_at timestamptz, deleted_at timestamptz,
  password_hmac text, import_batch_id uuid, sort_key text)
language plpgsql stable security invoker set search_path = '' as $$
declare
  sort text := coalesce(p->>'sort', 'created_at');
  dir text := case when p->>'dir' = 'asc' then 'asc' else 'desc' end;
  op text := case when p->>'dir' = 'asc' then '>' else '<' end;
  lim int := least(greatest(coalesce((p->>'limit')::int, 100), 1), 1000);
  ts_fmt constant text := '''YYYY-MM-DD"T"HH24:MI:SS.US"Z"''';
  order_expr text;
  key_out text;
  cursor_val text;
  sql text;
begin
  case sort
    when 'created_at' then order_expr := 'a.created_at'; key_out := format('to_char(a.created_at at time zone ''UTC'', %s)', ts_fmt); cursor_val := '($1->>''cursor_key'')::timestamptz';
    when 'updated_at' then order_expr := 'a.updated_at'; key_out := format('to_char(a.updated_at at time zone ''UTC'', %s)', ts_fmt); cursor_val := '($1->>''cursor_key'')::timestamptz';
    when 'sold_at' then order_expr := 'coalesce(a.sold_at, ''epoch''::timestamptz)'; key_out := format('to_char(coalesce(a.sold_at, ''epoch''::timestamptz) at time zone ''UTC'', %s)', ts_fmt); cursor_val := '($1->>''cursor_key'')::timestamptz';
    when 'login_id' then order_expr := 'a.login_id collate "C"'; key_out := 'a.login_id'; cursor_val := '(($1->>''cursor_key'') collate "C")';
    when 'title' then order_expr := 'a.title collate "C"'; key_out := 'a.title'; cursor_val := '(($1->>''cursor_key'') collate "C")';
    when 'seq_no' then order_expr := 'lpad(coalesce(a.seq_no, ''''), 32, ''0'') collate "C"'; key_out := 'lpad(coalesce(a.seq_no, ''''), 32, ''0'')'; cursor_val := '(($1->>''cursor_key'') collate "C")';
    else raise exception 'invalid sort field';
  end case;
  sql := 'select a.id, a.folder_id, a.seq_no, a.login_id, a.title, a.status, a.tag_names, a.notes, a.price, a.favorite, a.sold_at,'
      || ' a.created_at, a.updated_at, a.deleted_at, a.password_hmac, a.import_batch_id, ' || key_out || ' as sort_key'
      || ' from public.accounts a where ' || public._accounts_where(p);
  if p->>'cursor_key' is not null and p->>'cursor_id' is not null then
    sql := sql || format(' and (%s, a.id) %s (%s, ($1->>''cursor_id'')::uuid)', order_expr, op, cursor_val);
  end if;
  sql := sql || format(' order by %s %s, a.id %s limit %s', order_expr, dir, dir, lim);
  return query execute sql using p, public._like_pattern(p);
end $$;

create or replace function public.count_accounts(p jsonb) returns bigint
language plpgsql stable security invoker set search_path = '' as $$
declare n bigint;
begin
  execute 'select count(*) from public.accounts a where ' || public._accounts_where(p) into n using p, public._like_pattern(p);
  return n;
end $$;

-- ids only (select-all across pages for bulk actions)
create or replace function public.query_account_ids(p jsonb) returns setof uuid
language plpgsql stable security invoker set search_path = '' as $$
begin
  return query execute 'select a.id from public.accounts a where ' || public._accounts_where(p) || ' limit 100000'
    using p, public._like_pattern(p);
end $$;

create or replace function public.vault_stats(p_tz text default 'Asia/Bangkok') returns jsonb
language sql stable security invoker set search_path = '' as $$
  with live as (select * from public.accounts where user_id = (select auth.uid()) and deleted_at is null)
  select jsonb_build_object(
    'total', (select count(*) from live),
    'ready', (select count(*) from live where status = 'ready'),
    'new_stock', (select count(*) from live where status = 'new_stock'),
    'sold', (select count(*) from live where status = 'sold'),
    'reserve', (select count(*) from live where status = 'reserve'),
    'uncategorized', (select count(*) from live where status = 'uncategorized'),
    'folders', (select count(*) from public.folders where user_id = (select auth.uid())),
    'added_today', (select count(*) from live where created_at >= (date_trunc('day', now() at time zone p_tz) at time zone p_tz)),
    'added_week', (select count(*) from live where created_at >= (date_trunc('week', now() at time zone p_tz) at time zone p_tz)),
    'duplicates', (select count(*) - count(distinct login_id) from live),
    'trash', (select count(*) from public.accounts where user_id = (select auth.uid()) and deleted_at is not null)
  )
$$;

create or replace function public.daily_counts(p_days int default 30, p_tz text default 'Asia/Bangkok')
returns table (day date, count bigint)
language sql stable security invoker set search_path = '' as $$
  select d::date, count(a.id)
  from generate_series((now() at time zone p_tz)::date - (least(p_days, 366) - 1), (now() at time zone p_tz)::date, interval '1 day') d
  left join public.accounts a on a.user_id = (select auth.uid()) and a.deleted_at is null
    and (a.created_at at time zone p_tz)::date = d::date
  group by d order by d
$$;

create or replace function public.folder_counts() returns table (folder_id uuid, count bigint)
language sql stable security invoker set search_path = '' as $$
  select a.folder_id, count(*) from public.accounts a
  where a.user_id = (select auth.uid()) and a.deleted_at is null group by a.folder_id
$$;

-- Add/remove tags on many accounts at once
create or replace function public.set_account_tags(p_ids uuid[], p_add text[], p_remove text[]) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.tags (user_id, name)
    select (select auth.uid()), btrim(n) from unnest(coalesce(p_add, '{}')) n where btrim(n) <> ''
    on conflict (user_id, lower(name)) do nothing;
  insert into public.account_tags (account_id, tag_id, user_id)
    select a.id, t.id, (select auth.uid()) from public.accounts a
    join public.tags t on t.user_id = (select auth.uid()) and lower(t.name) in (select lower(btrim(x)) from unnest(coalesce(p_add,'{}')) x)
    where a.id = any(p_ids) and a.user_id = (select auth.uid())
    on conflict do nothing;
  delete from public.account_tags at using public.tags t
    where at.tag_id = t.id and at.account_id = any(p_ids) and at.user_id = (select auth.uid())
      and lower(t.name) in (select lower(btrim(x)) from unnest(coalesce(p_remove,'{}')) x);
end $$;

-- Permanently delete trash older than 30 days (called by the client; schedule with pg_cron optionally)
create or replace function public.purge_expired_trash() returns int
language sql security invoker set search_path = '' as $$
  with d as (delete from public.accounts where user_id = (select auth.uid()) and deleted_at < now() - interval '30 days' returning 1)
  select count(*)::int from d
$$;

revoke execute on all functions in schema public from anon, public;
grant execute on function public.query_accounts(jsonb), public.count_accounts(jsonb), public.query_account_ids(jsonb),
  public.vault_stats(text), public.daily_counts(int, text), public.folder_counts(),
  public.set_account_tags(uuid[], text[], text[]), public.purge_expired_trash() to authenticated;
grant execute on function public._accounts_where(jsonb), public._like_pattern(jsonb) to authenticated;
