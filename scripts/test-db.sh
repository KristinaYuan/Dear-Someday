#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
workspace="$(mktemp -d)"
trap 'pg_ctl -D "$workspace/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$workspace"' EXIT
initdb -D "$workspace/data" -A trust --encoding=UTF8 --no-locale >/dev/null
pg_ctl -D "$workspace/data" -o "-h '' -k $workspace" -l "$workspace/postgres.log" start >/dev/null
export PGHOST="$workspace" PGDATABASE=postgres
psql -X -v ON_ERROR_STOP=1 -q <<'SQL'
create role anon;
create role authenticated;
create role service_role;
SQL
migrate() {
  psql -X -v ON_ERROR_STOP=1 -q -f "$root/scripts/test-db-bootstrap.sql"
  for migration in "$root"/supabase/migrations/*.sql; do
    psql -X -v ON_ERROR_STOP=1 -q -f "$migration"
  done
}
migrate
psql -X -v ON_ERROR_STOP=1 -q -f "$root/scripts/test-db.sql"

account='10000000-0000-0000-0000-000000000001'
request() {
  psql -XqAt -v ON_ERROR_STOP=1 -c "set role authenticated; set request.jwt.claim.sub='$account'; select $1"
}
id="$(request "public.someday_api('create')->>'id'")"
request "public.someday_api('save', jsonb_build_object('id','$id','version',1,
  'body','{\"type\":\"doc\",\"content\":[{\"type\":\"paragraph\",\"content\":[{\"type\":\"text\",\"text\":\"Concurrent letter\"}]}]}'::jsonb,
  'schedule','{\"kind\":\"after\",\"amount\":2,\"unit\":\"days\",\"zone\":\"UTC\"}'::jsonb))->>'state'" >/dev/null
seal="public.someday_api('seal',jsonb_build_object('id','$id','version',2,'immediate',true))->>'serial'"
request "$seal" > "$workspace/seal-a" & seal_a=$!
request "$seal" > "$workspace/seal-b" & seal_b=$!
wait "$seal_a" "$seal_b"
cmp "$workspace/seal-a" "$workspace/seal-b"
test "$(cat "$workspace/seal-a")" = '#0007'
psql -Xq -v ON_ERROR_STOP=1 -c "update someday.schedules set unlock_at=clock_timestamp()-interval '1 second' where capsule_id='$id'"
opening="public.someday_api('open',jsonb_build_object('id','$id'))->>'openedAt'"
request "$opening" > "$workspace/open-a" & open_a=$!
request "$opening" > "$workspace/open-b" & open_b=$!
wait "$open_a" "$open_b"
cmp "$workspace/open-a" "$workspace/open-b"
test -s "$workspace/open-a"
echo "Concurrent seal and open checks passed."

createdb someday_restore
PGDATABASE=someday_restore migrate
PYTHONDONTWRITEBYTECODE=1 python3 "$root/scripts/test-restore.py" "$workspace"
