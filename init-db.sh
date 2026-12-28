#!/bin/sh
# Creates one database per service and applies its single authoritative schema.sql.
# Runs automatically on first start of the Postgres container (mounted in
# /docker-entrypoint-initdb.d) and can also be run by hand:
#   PGHOST=localhost PGPORT=5432 POSTGRES_USER=cravemart POSTGRES_PASSWORD=... ./init-db.sh

set -eu

PGUSER="${PGUSER:-${POSTGRES_USER:-cravemart}}"
if [ -n "${PGPASSWORD:-${POSTGRES_PASSWORD:-}}" ]; then
  export PGPASSWORD="${PGPASSWORD:-${POSTGRES_PASSWORD:-}}"
fi

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PREFIX="${DB_NAME_PREFIX:-cravemart}"
SERVICES="identity catalog inventory order procurement payment platform epos"

psql_exec() {
  _target_db="$1"
  shift
  if [ -n "${PGHOST:-}" ]; then
    psql -h "$PGHOST" -p "${PGPORT:-5432}" -U "$PGUSER" -d "$_target_db" -v ON_ERROR_STOP=1 "$@"
  else
    psql -U "$PGUSER" -d "$_target_db" -v ON_ERROR_STOP=1 "$@"
  fi
}

for svc in $SERVICES; do
  db="${PREFIX}_${svc}"

  schema=""
  if [ -f "/schemas/${svc}-service-schema.sql" ]; then
    schema="/schemas/${svc}-service-schema.sql"
  elif [ -f "${SCRIPT_DIR}/${svc}-service/database/schema.sql" ]; then
    schema="${SCRIPT_DIR}/${svc}-service/database/schema.sql"
  else
    echo "ERROR: schema file not found for ${svc}-service" >&2
    exit 1
  fi

  exists="$(psql_exec postgres -tAc "SELECT 1 FROM pg_database WHERE datname = '${db}'")"
  if [ "$exists" != "1" ]; then
    echo "Creating database ${db}"
    psql_exec postgres -c "CREATE DATABASE \"${db}\""
  else
    echo "Database ${db} already exists"
  fi

  echo "Applying schema for ${svc}-service to ${db}"
  psql_exec "$db" -f "$schema"
done

echo "All CraveMart databases are ready."
