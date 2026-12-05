#!/usr/bin/env bash
# Spins up a throwaway Postgres, applies Supabase stubs + migration, runs RLS/function tests.
set -euo pipefail
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}
DIR=$(mktemp -d)
PORT=${PORT:-54329}
RUNAS=""
if [ "$(id -u)" = "0" ]; then chown -R postgres "$DIR"; RUNAS="sudo -u postgres"; fi
$RUNAS "$PGBIN/initdb" -D "$DIR/data" -U postgres -A trust >/dev/null
$RUNAS "$PGBIN/pg_ctl" -D "$DIR/data" -o "-p $PORT -k $DIR" -l "$DIR/log" start -w >/dev/null
trap '$RUNAS "$PGBIN/pg_ctl" -D "$DIR/data" stop -m fast >/dev/null; rm -rf "$DIR"' EXIT
PSQL="psql -h $DIR -p $PORT -U postgres -v ON_ERROR_STOP=1 -q"
$PSQL -c "create database vault_test" >/dev/null
$PSQL -d vault_test -f tests/db/supabase_stubs.sql >/dev/null
$PSQL -d vault_test -f supabase/migrations/*.sql >/dev/null
$PSQL -tA -d vault_test -f tests/db/rls_test.sql 2>&1 | sed "s/^psql:.*NOTICE:  //" | grep -v "^$"
echo "--- 100k-row benchmark ---"
$PSQL -tA -d vault_test -f tests/db/perf.sql 2>&1 | grep -v "^$"
