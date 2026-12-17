#!/usr/bin/env bash
set -Eeuo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/utils/runtime.sh"
compose=cicd_compose
docker_cmd=cicd_docker
if [[ "${1:-}" == --private-qa ]]; then
  shift
  source "$SCRIPT_DIR/PrivateQuickDeploy/_common.sh"
  private_qa_require_commands
  compose=private_qa_compose
  docker_cmd=private_qa_docker
fi
(( $# <= 1 )) || { log_error "Expected one maintenance action."; exit 2; }
case "${1:-preview}" in
  --apply|--prune-images|--prune-builder) setup_logging "storage_maintenance" ;;
esac

# Preview by default. Separate opt-in because the builder is shared across projects.
case "${1:-preview}" in
  preview|--apply)
    args=()
    [[ "${1:-}" != --apply ]] || args+=(--apply)
    "$compose" exec -T api node dist/maintenance/cleanup-uploads.js "${args[@]}"
    "$compose" exec -T tech-article-pipeline python -m tech_article_pipeline.persistence.retention "${args[@]}"
    ;;
  --images|--prune-images)
    if [[ "$compose" == private_qa_compose ]]; then
      project="$PRIVATE_QA_PROJECT_NAME"
    else
      project="$(cicd_env_get "$CICD_PROJECT_ROOT/.env" COMPOSE_PROJECT_NAME)"
    fi
    [[ "$project" =~ ^[a-z0-9][a-z0-9_-]*$ ]] || { log_error "Invalid Compose project name"; exit 1; }
    filter="label=com.docker.compose.project=$project"
    "$docker_cmd" image ls --filter "$filter" --filter dangling=true
    if [[ "$1" == --prune-images ]]; then
      "$docker_cmd" image prune -f --filter "$filter" --filter "until=168h"
    fi
    ;;
  --builder|--prune-builder)
    "$docker_cmd" system df
    if [[ "$1" == --prune-builder ]]; then
      log_warn "Cleaning unused build cache on this Docker daemon across all projects."
      "$docker_cmd" builder prune -f --filter "until=168h" --keep-storage 2GB
    fi
    ;;
  *)
    log_error "Usage: $0 [--private-qa] [preview|--apply|--images|--prune-images|--builder|--prune-builder]"
    exit 2
    ;;
esac
