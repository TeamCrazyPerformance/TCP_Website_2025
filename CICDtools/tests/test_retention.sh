#!/usr/bin/env bash
set -Eeuo pipefail
root="$(mktemp -d)"
trap 'rm -rf -- "$root"' EXIT
export CICD_BACKUP_ROOT_OVERRIDE="$root/backups" CICD_PROJECT_ROOT_OVERRIDE="$root" CICD_NO_SUDO=1
source "$(dirname "$0")/../utils/backup_utils.sh"
mkdir -p "$root"/{api/uploads,api/json,logs,backups/other,backups/.tmp.partial}
touch "$root"/logs/{keep.log,execution_2020-01-01.log,execution_2026-01-01.log}
touch -d '35 days ago' "$root"/logs/{keep.log,execution_2020-01-01.log}
cicd_rotate_execution_logs "$root/logs"
[[ -f "$root/logs/keep.log" && -f "$root/logs/execution_2026-01-01.log" && ! -e "$root/logs/execution_2020-01-01.log" ]]
cicd_check_backup_capacity
if CICD_BACKUP_RESERVE_MB=999999999 cicd_check_backup_capacity >/dev/null 2>&1; then exit 1; fi
for index in {01..12}; do
  dir="$CICD_BACKUP_ROOT/202612${index}_000000_test"
  mkdir "$dir"
  printf 'format_version=2\npipeline_mysql=NOT_PRESENT\n' >"$dir/metadata"
  printf 'data' | gzip >"$dir/postgres.sql.gz"
  tar -czf "$dir/files.tar.gz" -C "$root" logs
  (cd "$dir" && sha256sum metadata postgres.sql.gz files.tar.gz >SHA256SUMS)
done
first="$CICD_BACKUP_ROOT/20261201_000000_test"
second="$CICD_BACKUP_ROOT/20261202_000000_test"
touch -d '35 days ago' "$first"
cp "$dir/metadata" "$root/saved"
echo invalid >>"$dir/metadata"
if cicd_backup_retention >/dev/null 2>&1; then exit 1; fi
[[ -d "$first" ]]
cp "$root/saved" "$dir/metadata"
cicd_backup_retention
[[ ! -e "$first" && -d "$second" ]]
dd if=/dev/zero of="$second/files.tar.gz" bs=1024 count=1100 status=none
CICD_BACKUP_MAX_MB=1 cicd_backup_retention
[[ ! -e "$second" && -d "$CICD_BACKUP_ROOT/other" && -d "$CICD_BACKUP_ROOT/.tmp.partial" ]]
[[ "$(cicd_backup_sets | wc -l)" -eq 10 ]]
echo 'PASS: log rotation, backup capacity, verification, age, budget and minimum'

# Check that preview has no side effects and cannot run a prune implicitly.
export PATH="$root:$PATH" MOCK_TRACE="$root/trace" PRIVATE_QA_ENV_FILE_OVERRIDE="$root/qa.env"
printf 'COMPOSE_PROJECT_NAME=test-project\n' >"$root/.env"
printf 'TEST=1\n' >"$root/qa.env"
cat >"$root/docker" <<'MOCK'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$MOCK_TRACE"
MOCK
chmod +x "$root/docker"
maintenance="$(dirname "$0")/../storage_maintenance.sh"
bash "$maintenance"
bash "$maintenance" --private-qa preview
bash "$maintenance" --images
bash "$maintenance" --builder
grep -q 'api node dist/maintenance/cleanup-uploads.js' "$MOCK_TRACE"
grep -q -- '--project-name tcp-private-qa .*exec -T tech-article-pipeline python' "$MOCK_TRACE"
grep -q 'label=com.docker.compose.project=test-project' "$MOCK_TRACE"
if grep -Eq -- '--apply|prune' "$MOCK_TRACE"; then exit 1; fi
if bash "$maintenance" --apply preview >/dev/null 2>&1; then exit 1; fi
echo 'PASS: maintenance preview and isolated private QA routing'
