#!/usr/bin/env bash
# 用外层 HOME 放置两个唯一标记，确认公共 shell 自测入口在首次 crew 调用前已切到私有 HOME。
set -euo pipefail
PKG=$(cd "$(dirname "$0")/.." && pwd)
OUTER=$(mktemp -d /tmp/crew-home-outer.XXXXXX)
trap 'rm -rf "$OUTER"' EXIT
mkdir -p "$OUTER/.claude" "$OUTER/.codex/sessions"
printf '%s\n' '{"hooks":{"UserPromptSubmit":[{"hooks":[{"type":"command","command":"T9_OUTER_CLAUDE_CANARY"}]}]}}' > "$OUTER/.claude/settings.json"

HOME="$OUTER" bash -c '
set -euo pipefail
PKG=$1
OUTER=$2
source "$PKG/test/setup.sh"
[[ "$HOME" != "$OUTER" && "$CLAUDE_CONFIG_DIR" == "$HOME/.claude" && "$CODEX_HOME" == "$HOME/.codex" ]]
setup --repo "$T/repo"
[[ -s $T/init.out ]] || fail "没有 crew init 的输出"
if grep -q T9_OUTER_CLAUDE_CANARY "$T/init.out"; then
  echo "FAIL: crew init 读到了外层 Claude canary" >&2
  exit 1
fi
card T9-home
"$PKG/bin/crew" spawn T9-home codex --kind debug --readonly >/dev/null
started=$(node -e "const s=require(process.argv[1]); process.stdout.write(s.tasks[\"T9-home\"].spawnedAt)" "$CREW_DIR/crew.json")
day=$(node -e "const d=new Date(process.argv[1]); process.stdout.write([d.getFullYear(), String(d.getMonth()+1).padStart(2,\"0\"), String(d.getDate()).padStart(2,\"0\")].join(\"/\"))" "$started")
mkdir -p "$OUTER/.codex/sessions/$day"
printf "{\"payload\":{\"id\":\"T9_OUTER_CODEX_CANARY\",\"timestamp\":\"%s\",\"cwd\":\"%s\"}}\\n" "$started" "$T/repo" > "$OUTER/.codex/sessions/$day/rollout-T9-canary.jsonl"
out=$("$PKG/bin/crew" close T9-home)
if grep -q T9_OUTER_CODEX_CANARY <<<"$out"; then
  echo "FAIL: crew close 读到了外层 Codex canary" >&2
  exit 1
fi
echo "home isolate: 全部通过"
' _ "$PKG" "$OUTER"
