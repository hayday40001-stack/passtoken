\set ON_ERROR_STOP on
\set QUIET on
-- two users; trigger creates default folders
insert into auth.users values ('11111111-1111-1111-1111-111111111111','a@test'), ('22222222-2222-2222-2222-222222222222','b@test');

create or replace function pg_temp.assert(cond boolean, msg text) returns void language plpgsql as $$
begin if not cond then raise exception 'ASSERT FAILED: %', msg; end if; raise notice 'PASS: %', msg; end $$;

select pg_temp.assert((select count(*) from public.folders) = 10, 'default folders created for each new user');

-- ===== user A =====
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.assert((select count(*) from public.folders) = 5, 'A sees only own 5 folders');

insert into public.accounts (login_id, password_ct, password_hmac, folder_id, seq_no)
select '0' || (68700000000 + g)::text, repeat('Q', 60), md5(g::text) || md5(g::text), (select id from public.folders where system_key='ready'), g::text
from generate_series(1, 300) g;
select pg_temp.assert((select count(*) from public.accounts where login_id like '0%') = 300, 'A inserted 300 accounts, leading zero kept');

-- keyset pagination returns all rows exactly once
do $$
declare cur_key text; cur_id uuid; n int := 0; got int; r record; seen int;
begin
  loop
    got := 0;
    for r in select * from public.query_accounts(jsonb_build_object('limit', 70, 'sort', 'created_at', 'dir', 'desc', 'cursor_key', cur_key, 'cursor_id', cur_id)) loop
      got := got + 1; cur_key := r.sort_key; cur_id := r.id;
    end loop;
    n := n + got;
    exit when got < 70;
  end loop;
  if n <> 300 then raise exception 'pagination returned % rows', n; end if;
  -- login_id ascending pagination
  n := 0; cur_key := null; cur_id := null;
  loop
    got := 0;
    for r in select * from public.query_accounts(jsonb_build_object('limit', 40, 'sort', 'login_id', 'dir', 'asc', 'cursor_key', cur_key, 'cursor_id', cur_id)) loop
      got := got + 1; cur_key := r.sort_key; cur_id := r.id;
    end loop;
    n := n + got; exit when got < 40;
  end loop;
  if n <> 300 then raise exception 'login_id pagination returned % rows', n; end if;
  raise notice 'PASS: keyset pagination (created_at desc, login_id asc) covers all rows';
end $$;

select pg_temp.assert((select count(*) from public.query_accounts('{"search":"6870000001","limit":1000}')) = 10, 'partial search');
select pg_temp.assert((select count(*) from public.query_accounts('{"search":"068700000010","exact":true}')) = 1, 'exact search');
select pg_temp.assert((select count(*) from public.query_accounts('{"search":"%","limit":1000}')) = 0, 'LIKE wildcards are escaped');
select pg_temp.assert((select count(*) from public.query_accounts('{"search":"x'' or 1=1 --"}')) = 0, 'search is injection-safe');
select pg_temp.assert(public.count_accounts('{"multi_ids":["068700000001","068700000002","nope"]}') = 2, 'multi-ID search');
select pg_temp.assert(public.count_accounts('{"search":"พร้อมขาย"}') = 300, 'search by folder name');

-- tags
select public.set_account_tags(array(select id from public.accounts order by seq_no::int limit 5), array['vip','batch1'], null);
select pg_temp.assert(public.count_accounts('{"tags":["vip"]}') = 5, 'bulk add tags + tag filter');
select public.set_account_tags(array(select id from public.accounts order by seq_no::int limit 2), null, array['VIP']);
select pg_temp.assert(public.count_accounts('{"tags":["vip"]}') = 3, 'bulk remove tags (case-insensitive)');

-- duplicates, status, stats
insert into public.accounts (login_id, password_ct, password_hmac) values ('068700000001', repeat('Q', 60), repeat('a', 64));
select pg_temp.assert(public.count_accounts('{"duplicates":true}') = 2, 'duplicate filter');
update public.accounts set status = 'sold' where seq_no = '1';
select pg_temp.assert((select sold_at is not null from public.accounts where seq_no = '1'), 'sold_at auto-set');
select pg_temp.assert((public.vault_stats()->>'duplicates')::int = 1 and (public.vault_stats()->>'total')::int = 301, 'vault_stats');
select pg_temp.assert((select count(*) from public.daily_counts(7)) = 7, 'daily_counts series');

-- soft delete / trash / purge
update public.accounts set deleted_at = now() - interval '31 days' where seq_no in ('2','3');
update public.accounts set deleted_at = now() where seq_no = '4';
select pg_temp.assert(public.count_accounts('{"scope":"trash"}') = 3, 'trash scope');
select pg_temp.assert(public.purge_expired_trash() = 2, 'purge only >30 day old trash');

-- folders: cycle prevention, subfolders
insert into public.folders (id, name) values ('aaaaaaaa-0000-0000-0000-000000000001', 'Parent');
insert into public.folders (id, name, parent_id) values ('aaaaaaaa-0000-0000-0000-000000000002', 'Child', 'aaaaaaaa-0000-0000-0000-000000000001');
do $$ begin
  update public.folders set parent_id = 'aaaaaaaa-0000-0000-0000-000000000002' where id = 'aaaaaaaa-0000-0000-0000-000000000001';
  raise exception 'cycle allowed';
exception when check_violation then raise notice 'PASS: folder cycle rejected'; end $$;

-- activity log cannot hold passwords and cannot be modified
do $$ begin
  insert into public.activity_logs (action, entity_type, details) values ('update', 'account', '{"password":"x"}');
  raise exception 'password in log allowed';
exception when check_violation then raise notice 'PASS: password key rejected in activity log'; end $$;
insert into public.activity_logs (action, entity_type, details) values ('create', 'account', '{"login_id":"1"}');
do $$ begin
  update public.activity_logs set action = 'delete';
  raise exception 'log update allowed';
exception when insufficient_privilege then raise notice 'PASS: activity log is immutable for users'; end $$;

-- idempotent import batches
insert into public.import_batches (idempotency_key, source) values ('key-12345678', 'paste');
do $$ begin
  insert into public.import_batches (idempotency_key, source) values ('key-12345678', 'paste');
  raise exception 'double submit allowed';
exception when unique_violation then raise notice 'PASS: duplicate import batch blocked'; end $$;

-- ===== user B: isolation =====
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select pg_temp.assert((select count(*) from public.accounts) = 0, 'B cannot read A accounts');
select pg_temp.assert(public.count_accounts('{}') = 0, 'B count via RPC is 0');
select pg_temp.assert((select count(*) from public.activity_logs) = 0, 'B cannot read A activity');
update public.accounts set login_id = 'hacked';
delete from public.accounts;
do $$ begin
  insert into public.accounts (user_id, login_id, password_ct, password_hmac)
  values ('11111111-1111-1111-1111-111111111111', 'x', repeat('Q', 60), repeat('a', 64));
  raise exception 'B wrote into A';
exception when insufficient_privilege then raise notice 'PASS: B cannot insert rows owned by A'; end $$;
do $$ begin
  -- B tries to put an account into A's folder
  insert into public.accounts (login_id, password_ct, password_hmac, folder_id)
  values ('x', repeat('Q', 60), repeat('a', 64), (select id from public.folders limit 1));
  insert into public.accounts (login_id, password_ct, password_hmac, folder_id)
  values ('y', repeat('Q', 60), repeat('a', 64), 'aaaaaaaa-0000-0000-0000-000000000001');
  raise exception 'B referenced A folder';
exception when foreign_key_violation then raise notice 'PASS: B cannot reference A folder'; end $$;
delete from public.accounts where login_id = 'x';
do $$ begin
  perform public.set_account_tags(array(select '00000000-0000-0000-0000-000000000000'::uuid), array['x'], null);
end $$;

-- ===== anon =====
reset role;
set role anon;
do $$ begin
  perform count(*) from public.accounts;
  raise exception 'anon could read';
exception when insufficient_privilege then raise notice 'PASS: anon has no table access'; end $$;
reset role;
select pg_temp.assert((select count(*) from public.accounts where login_id = 'hacked') = 0, 'A data untouched by B');
select pg_temp.assert((select count(*) from public.accounts where user_id = '11111111-1111-1111-1111-111111111111') = 299, 'A still has its rows');
\echo ALL DB TESTS PASSED
