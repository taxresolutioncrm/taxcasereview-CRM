#!/usr/bin/env bash
# Build a scratch Postgres DB from the REAL repo migrations (+ Supabase-shaped stubs). Usage: build-scratch-db.sh DBNAME
set -euo pipefail
DB="${1:?db name}"; cd "$(dirname "$0")/../.."
export PGHOST="${ESIGN_PG_HOST:?}" PGPORT="${ESIGN_PG_PORT:-5432}" PGUSER="${ESIGN_PG_USER:-postgres}"
P="psql -X -q -v ON_ERROR_STOP=1"
$P -d postgres -c "drop database if exists $DB" -c "create database $DB"
$P -d $DB -c "alter database $DB set search_path = \"\$user\", public, extensions"
$P -d $DB -f tests/esign-multi-recipient/harness.sql
sed -n 1,9p supabase/migrations/20260913143000_fix_contract_delivery_state_and_stalwart_route.sql > /tmp/esign_status_constraint.sql
M=supabase/migrations
for f in $M/20260828001500_platform_owner_admin_access.sql $M/20260901_romylabs_office_document_esign_v1.sql $M/20260912153000_docusign_envelope_core.sql /tmp/esign_status_constraint.sql \
  $M/20260914052500_universal_esign_token_history.sql $M/20260914093000_esign_docusign_lifecycle_hardening.sql $M/20260914094500_esign_resend_delivery_state.sql \
  $M/20260914184500_universal_firm_documents.sql $M/20260916174500_taxres_tenant_scoped_universal_esign.sql $M/20260902_romylabs_esign_audit_hardening.sql \
  $M/20261211150000_multi_recipient_esign.sql; do
  $P -d $DB -f "$f" >/dev/null
done
$P -d $DB -f tests/esign-multi-recipient/handler/stubs.sql
$P -d $DB -c "grant all on all tables in schema public to service_role; grant all on all sequences in schema public to service_role"
$P -d $DB -c "insert into public.romylabs_office_registry(product_key,external_office_id,firm_name) values('romylabs','pinnacle','Pinnacle Tax Solutions')"
echo "built $DB"
