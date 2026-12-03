#!/usr/bin/env bash
# Provision FileFerry's PostgreSQL 18 databases, roles, credentials, and site
# secret on ubuntu-vm (P0.4). Run as root, inside with-deploy-lock; safe to
# rerun (existing passwords and the secret are preserved):
#   with-deploy-lock bash /home/sawyer/github/fileferry/deploy/setup-database.sh
#
# Follows the host's role model for app databases (docs/web-platform.md in
# ubuntu-vm-backup, section 7):
#   fileferry            the site database, owned by a NOLOGIN role
#   fileferry_owner      owns the database and its `app` and `drizzle` schemas
#   fileferry_migration  LOGIN, NOINHERIT; may SET ROLE to the owner (DB_OWNER_ROLE)
#   fileferry_web        LOGIN, NOINHERIT; reads and writes rows in `app` only
#   fileferry_test       LOGIN, CREATEDB; owns fileferry_test and per-run Vitest
#                        clones (fileferry_test_r<pid>_*) for parallel DB tests
#
# Credentials live in root-only 0600 env files under /etc/web-apps/fileferry:
#   web.env        DATABASE_URL for fileferry-web.service
#   migration.env  DATABASE_URL and DB_OWNER_ROLE for deploy/update.sh step 3
#   test.env       FILEFERRY_TEST_DATABASE_URL for deploy/update.sh step 1
#
# Site secret lives in /var/lib/fileferry/secret (0600 root:root), passed to
# fileferry-web.service via LoadCredential=secret. Ciphertext blobs live under
# /var/lib/fileferry/blobs (mode 0700, managed by systemd StateDirectory= and
# excluded from all backups per D-6).
set -euo pipefail

[[ $EUID -eq 0 ]] || { echo "run as root" >&2; exit 1; }

DB=fileferry
TEST_DB=fileferry_test
OWNER=${DB}_owner
WEB=${DB}_web
MIGRATION=${DB}_migration
TESTER=$TEST_DB
ETC=/etc/web-apps/fileferry
STATE=/var/lib/fileferry
HOST=127.0.0.1
PORT=5432

CLUSTER=$(pg_lsclusters --no-header | awk '$2 == "main" { print $1; exit }')
[[ -n $CLUSTER ]] || { echo "no PostgreSQL main cluster" >&2; exit 1; }
HBA=/etc/postgresql/$CLUSTER/main/pg_hba.conf

install -d -m 0700 -o root -g root "$ETC"

password_from() {
	local file=$1 key=$2
	if [[ -f $file ]]; then
		sed -n "s|^$key=postgresql://[^:]*:\\([^@]*\\)@.*|\\1|p" "$file"
	else
		openssl rand -hex 24
	fi
}

WEB_PW=$(password_from "$ETC/web.env" DATABASE_URL)
MIGRATION_PW=$(password_from "$ETC/migration.env" DATABASE_URL)
TEST_PW=$(password_from "$ETC/test.env" FILEFERRY_TEST_DATABASE_URL)
for pw in "$WEB_PW" "$MIGRATION_PW" "$TEST_PW"; do
	[[ $pw =~ ^[0-9a-f]{48}$ ]] || { echo "unexpected password format in $ETC" >&2; exit 1; }
done

export WEB_PW MIGRATION_PW TEST_PW
psql_admin() {
	sudo --preserve-env=WEB_PW,MIGRATION_PW,TEST_PW -u postgres \
		psql -X -q -v ON_ERROR_STOP=1 \
		-v db="$DB" -v test_db="$TEST_DB" -v owner="$OWNER" -v web="$WEB" \
		-v migration="$MIGRATION" -v tester="$TESTER" "$@"
}

psql_admin -d postgres <<'SQL'
\getenv web_pw WEB_PW
\getenv migration_pw MIGRATION_PW
\getenv test_pw TEST_PW
SELECT format('CREATE ROLE %I', r) FROM unnest(ARRAY[:'owner', :'web', :'migration', :'tester']) AS r
    WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = r) \gexec
ALTER ROLE :"owner" NOLOGIN;
ALTER ROLE :"web" LOGIN NOINHERIT CONNECTION LIMIT 12 PASSWORD :'web_pw';
ALTER ROLE :"migration" LOGIN NOINHERIT CONNECTION LIMIT 12 PASSWORD :'migration_pw';
ALTER ROLE :"tester" LOGIN NOINHERIT CREATEDB PASSWORD :'test_pw';
GRANT :"owner" TO :"migration" WITH INHERIT FALSE, SET TRUE;
SELECT format('CREATE DATABASE %I OWNER %I ENCODING %L TEMPLATE template0', :'db', :'owner', 'UTF8')
    WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = :'db') \gexec
SELECT format('CREATE DATABASE %I OWNER %I ENCODING %L TEMPLATE template0', :'test_db', :'tester', 'UTF8')
    WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = :'test_db') \gexec
REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db" TO :"web", :"migration";
REVOKE ALL ON DATABASE :"test_db" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"test_db" TO :"tester";
ALTER ROLE :"web" IN DATABASE :"db" SET search_path = app, pg_catalog;
ALTER ROLE :"migration" IN DATABASE :"db" SET search_path = app, pg_catalog;
ALTER ROLE :"owner" IN DATABASE :"db" SET search_path = app, pg_catalog;
ALTER ROLE :"web" SET idle_in_transaction_session_timeout = '30s';
ALTER ROLE :"web" SET statement_timeout = '30s';
ALTER ROLE :"migration" SET idle_in_transaction_session_timeout = '30s';
SQL

psql_admin -d "$DB" <<'SQL'
CREATE SCHEMA IF NOT EXISTS app AUTHORIZATION :"owner";
CREATE SCHEMA IF NOT EXISTS drizzle AUTHORIZATION :"owner";
REVOKE ALL ON SCHEMA drizzle FROM PUBLIC;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO :"web";
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner" IN SCHEMA app
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO :"web";
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner" IN SCHEMA app
    GRANT USAGE, SELECT ON SEQUENCES TO :"web";
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA app TO :"web";
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA app TO :"web";
SQL

# Insert SCRAM-SHA-256 pg_hba.conf rules before the final reject lines.
add_hba() {
	local line="host    $1    $2    $HOST/32    scram-sha-256"
	awk -v db="$1" -v user="$2" '$1 == "host" && $2 == db && $3 == user { found = 1 } END { exit !found }' \
		"$HBA" && return
	if (( ! HBA_CHANGED )); then
		HBA_BACKUP=/root/pg_hba.conf.before-fileferry-$(date -u +%Y%m%dT%H%M%SZ)
		cp -p "$HBA" "$HBA_BACKUP"
	fi
	local reject
	reject=$(grep -nE '^host[[:space:]]+all[[:space:]]+all[[:space:]]+0\.0\.0\.0/0[[:space:]]+reject' "$HBA" | head -1 | cut -d: -f1)
	if [[ -n $reject ]]; then
		sed -i "${reject}i $line" "$HBA"
	else
		echo "$line" >> "$HBA"
	fi
	HBA_CHANGED=1
}
HBA_CHANGED=0
HBA_BACKUP=
add_hba "$DB" "$WEB"
add_hba "$DB" "$MIGRATION"
add_hba "$TEST_DB" "$TESTER"
add_hba "/^${TEST_DB}_r[0-9]+_" "$TESTER"
if (( HBA_CHANGED )); then
	errors=$(runuser -u postgres -- psql -X -Atc "SELECT count(*) FROM pg_hba_file_rules WHERE error IS NOT NULL")
	if [[ $errors != 0 ]]; then
		cp -p "$HBA_BACKUP" "$HBA"
		echo "pg_hba.conf had errors; restored the previous file" >&2
		exit 1
	fi
	systemctl reload "postgresql@$CLUSTER-main"
	echo "pg_hba.conf: added FileFerry rules (previous file in $HBA_BACKUP)"
fi

write_env() {
	local file=$1 content=$2
	umask 077
	printf '%s\n' "$content" > "$file.tmp"
	chown root:root "$file.tmp"
	chmod 0600 "$file.tmp"
	mv -f "$file.tmp" "$file"
}
write_env "$ETC/web.env" "DATABASE_URL=postgresql://$WEB:$WEB_PW@$HOST:$PORT/$DB"
write_env "$ETC/migration.env" "DATABASE_URL=postgresql://$MIGRATION:$MIGRATION_PW@$HOST:$PORT/$DB
DB_OWNER_ROLE=$OWNER"
write_env "$ETC/test.env" "FILEFERRY_TEST_DATABASE_URL=postgresql://$TESTER:$TEST_PW@$HOST:$PORT/$TEST_DB"

# /var/lib/fileferry holds the root-only secret (0600) and the systemd-managed
# blobs state directory symlink (StateDirectory=fileferry/blobs, mode 0700).
# 0711 lets the dynamic fileferry-web user traverse into blobs without listing
# the parent directory or reading secret.
install -d -m 0711 -o root -g root "$STATE"
if [[ ! -s $STATE/secret ]]; then
	(umask 077 && openssl rand -hex 32 > "$STATE/secret.tmp")
	chown root:root "$STATE/secret.tmp"
	chmod 0600 "$STATE/secret.tmp"
	mv -f "$STATE/secret.tmp" "$STATE/secret"
	echo "created site secret in $STATE/secret"
fi

echo "PostgreSQL $CLUSTER: $DB and $TEST_DB are ready; credentials are in $ETC"
