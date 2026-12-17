#!/usr/bin/env bash
set -Eeuo pipefail
root="$(mktemp -d)"
trap 'rm -rf -- "$root"' EXIT
script="$(dirname "$0")/../../elk/setup-log-policies.sh"
export ELASTIC_PASSWORD=test PATH="$root:$PATH" MOCK_DIR="$root"
cat >"$root/curl" <<'MOCK'
#!/usr/bin/env bash
set -eu
if [[ "$*" == *"_cluster/health"* ]]; then
  printf '{"status":"%s"}' "$MOCK_HEALTH"
  exit 0
fi
[[ "$*" == *"-X PUT "* ]] || exit 1
while [[ "$1" != PUT ]]; do shift; done
target=${2#http://elasticsearch:9200/}
printf '%s\n' "$target" >>"$MOCK_DIR/requests"
printf '%s' "$4" >"$MOCK_DIR/${target//\//_}.json"
MOCK
chmod +x "$root/curl"
if MOCK_HEALTH=red bash "$script" 2>/dev/null; then exit 1; fi
[[ ! -e "$root/requests" ]]
for status in yellow green; do
  MOCK_HEALTH="$status" bash "$script"
done
python3 - "$root" <<'PY'
import sys, json
from pathlib import Path
root = Path(sys.argv[1])
assert len((root / "requests").read_text().splitlines()) == 8
for group, age, patterns in [
    ("general", "14d", ["docker-logs-tcp-*", "nestjs-logs-tcp-general-*"]),
    ("error", "30d", ["nestjs-logs-tcp-error-*"]),
]:
    name = "tcp-log-" + group
    policy = json.loads((root / ("_ilm_policy_" + name + ".json")).read_text())
    phases = policy["policy"]["phases"]
    assert phases == {"delete": {"min_age": age, "actions": {"delete": {}}}}
    template = json.loads((root / ("_index_template_" + name + ".json")).read_text())
    assert template["index_patterns"] == patterns
    settings = template["template"]["settings"]
    assert settings["index.lifecycle.name"] == name
    assert settings["number_of_replicas"] == 0
print("PASS: cluster status gate and new daily index policies")
PY
