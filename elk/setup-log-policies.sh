#!/usr/bin/env bash
set -euo pipefail

# The HTTP endpoint can return 200 with unavailable primary shards.
health=$(curl -fsS --max-time 40 -u "elastic:$ELASTIC_PASSWORD" \
  'http://elasticsearch:9200/_cluster/health?wait_for_status=yellow&timeout=30s&filter_path=status')
if ! grep -Eq '"status"[[:space:]]*:[[:space:]]*"(yellow|green)"' <<<"$health"; then
  echo "Primary shards are unavailable. Check Elasticsearch before installing log policies." >&2
  exit 1
fi

put() {
  # Buffer the small JSON body so curl can replay it on a retry.
  local body
  body=$(cat)
  curl -fsS --max-time 45 --retry 2 --retry-connrefused --retry-delay 2 \
    -u "elastic:$ELASTIC_PASSWORD" -H 'Content-Type: application/json' \
    -X PUT "http://elasticsearch:9200/$1" --data-binary "$body" >/dev/null
}

# These templates match only new project indices. Never adopt historical indices implicitly.
install_policy() {
  local name="$1" age="$2" patterns="$3"
  put "_ilm/policy/$name" <<JSON
{"policy":{"phases":{"delete":{"min_age":"$age","actions":{"delete":{}}}}}}
JSON
  put "_index_template/$name" <<JSON
{
  "index_patterns":$patterns,
  "priority":250,
  "template":{
    "settings":{"index.lifecycle.name":"$name","number_of_shards":1,"number_of_replicas":0},
    "mappings":{"properties":{"@timestamp":{"type":"date"}}}
  }
}
JSON
}

install_policy tcp-log-general 14d '["docker-logs-tcp-*","nestjs-logs-tcp-general-*"]'
install_policy tcp-log-error 30d '["nestjs-logs-tcp-error-*"]'
