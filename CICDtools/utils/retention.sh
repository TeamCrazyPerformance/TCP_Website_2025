#!/usr/bin/env bash
# Called under the backup writer lock. Exclude temporary sets and unrelated files.
cicd_backup_sets() {
  local dir
  for dir in "$CICD_BACKUP_ROOT"/*; do
    [[ -d "$dir" && ! -L "$dir" ]] || continue
    [[ "${dir##*/}" =~ ^[0-9]{8}_[0-9]{6}_[A-Za-z0-9._-]+$ ]] || continue
    [[ -s "$dir/SHA256SUMS" && -s "$dir/postgres.sql.gz" && -s "$dir/files.tar.gz" ]] || continue
    grep -qx 'format_version=2' "$dir/metadata" 2>/dev/null || continue
    printf '%s\n' "$dir"
  done | LC_ALL=C sort
}

cicd_backup_retention() {
  local budget="${CICD_BACKUP_MAX_MB:-10240}" total=0 dir size index verified=0 keep
  local -a sets sizes
  [[ "$budget" =~ ^[1-9][0-9]{0,8}$ ]] || { log_error "Invalid CICD_BACKUP_MAX_MB"; return 1; }
  mapfile -t sets < <(cicd_backup_sets)
  for dir in "${sets[@]}"; do
    size="$(du -sk -- "$dir" | cut -f1)"
    sizes+=("$size")
    total=$((total + size))
  done
  for (( index=0; index<${#sets[@]}-10; index++ )); do
    dir="${sets[$index]}"
    if (( total <= budget * 1024 )) && [[ -z "$(find "$dir" -maxdepth 0 -mtime +31 -print -quit)" ]]; then
      continue
    fi
    # A corrupt or incomplete recent copy must not displace a working backup.
    if (( ! verified )); then
      for keep in "${sets[@]: -10}"; do
        cicd_verify_backup_set "$keep" >/dev/null || { log_error "Retention stopped: backup verification failed."; return 1; }
      done
      verified=1
    fi
    [[ -z "$(find "$dir" -mindepth 1 -maxdepth 1 \( ! -type f -o \
      ! \( -name metadata -o -name SHA256SUMS -o -name postgres.sql.gz -o \
      -name pipeline-mysql.sql.gz -o -name files.tar.gz \) \) -print -quit)" ]] || continue
    log_info "Expiring backup ${dir##*/}"
    rm -f -- "$dir"/{metadata,SHA256SUMS,postgres.sql.gz,pipeline-mysql.sql.gz,files.tar.gz}
    rmdir -- "$dir"
    total=$((total - sizes[index]))
  done
  if (( total > budget * 1024 )); then
    log_warn "Backup budget exceeded. Protected sets retained."
  fi
}

cicd_check_backup_capacity() {
  local reserve="${CICD_BACKUP_RESERVE_MB:-1024}" free previous estimate assets
  [[ "$reserve" =~ ^[1-9][0-9]{0,8}$ ]] || { log_error "Invalid CICD_BACKUP_RESERVE_MB"; return 1; }
  free="$(df -Pk "$CICD_BACKUP_ROOT" | awk 'NR==2 {print $4}')"
  previous="$(cicd_latest_backup_set || true)"
  assets="$(cicd_as_root du -sk -- "$CICD_PROJECT_ROOT"/{api/uploads,api/json,logs} | awk '{n+=$1} END {print n+0}')"
  estimate="$assets"
  if [[ -n "$previous" ]]; then
    # Allow for dump growth and poorly compressible uploads.
    estimate=$((assets + $(du -sk -- "$CICD_BACKUP_ROOT/$previous" | cut -f1) * 2))
  fi
  if (( free < estimate + reserve * 1024 )); then
    log_error "Insufficient backup space (KiB available=$free, estimated=$estimate, reserve MiB=$reserve)."
    return 1
  fi
}
