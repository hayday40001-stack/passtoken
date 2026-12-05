\set ON_ERROR_STOP on
\timing off
insert into auth.users values ('33333333-3333-3333-3333-333333333333','perf@test');
insert into public.accounts (user_id, login_id, password_ct, password_hmac, folder_id, seq_no, created_at)
select '33333333-3333-3333-3333-333333333333', (68700000000 + g)::text, repeat('Q', 60), md5(g::text) || md5(g::text),
  (select id from public.folders where user_id = '33333333-3333-3333-3333-333333333333' order by sort_order offset (g % 5) limit 1),
  g::text, now() - (g || ' seconds')::interval
from generate_series(1, 100000) g;
analyze public.accounts;
set role authenticated;
set request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
create temp table t(label text, ms numeric);
do $$
declare t0 timestamptz; k text; i uuid; r record;
begin
  t0 := clock_timestamp(); perform * from public.query_accounts('{"limit":200}');
  insert into t values ('first page (created_at desc, 200 rows)', extract(epoch from clock_timestamp() - t0) * 1000);
  for r in select * from public.query_accounts('{"limit":200}') loop k := r.sort_key; i := r.id; end loop;
  t0 := clock_timestamp(); perform * from public.query_accounts(jsonb_build_object('limit',200,'cursor_key',k,'cursor_id',i));
  insert into t values ('next page via keyset cursor', extract(epoch from clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp(); perform * from public.query_accounts('{"limit":200,"search":"687000999"}');
  insert into t values ('partial search (trigram)', extract(epoch from clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp(); perform public.count_accounts('{}');
  insert into t values ('count all', extract(epoch from clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp(); perform public.vault_stats();
  insert into t values ('dashboard stats', extract(epoch from clock_timestamp() - t0) * 1000);
end $$;
select label || ': ' || round(ms, 1) || ' ms' from t;
