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
source "$PKG/test/tmux-isolate.sh"
[[ "$HOME" != "$OUTER" && "$CLAUDE_CONFIG_DIR" == "$HOME/.claude" && "$CODEX_HOME" == "$HOME/.codex" ]]
T=$(mktemp -d /tmp/crew-home-case.XXXXXX)
S=crew-home-$$
cleanup() { tmux kill-session -t "=$S" 2>/dev/null || true; rm -rf "$T" "$TMUX_TMPDIR" "$TEST_HOME"; }
trap cleanup EXIT
mkdir -p "$T/repo"
git -C "$T/repo" init -q
git -C "$T/repo" checkout -q -b main
echo a > "$T/repo/f.txt"
git -C "$T/repo" add f.txt
git -C "$T/repo" -c user.name=t -c user.email=t@t commit -qm init
tmux -f /dev/null new-session -d -s "$S" -n coord -c "$T" cat
own_tmux "$S"
P=$(tmux display -p -t "$S:coord" "#{pane_id}")
export CREW_TEST_CLI=1
out=$(TMUX_PANE=$P "$PKG/bin/crew" init "$T/crew" --repo "$T/repo" --base main --agent other)
if grep -q T9_OUTER_CLAUDE_CANARY <<<"$out"; then
  echo "FAIL: crew init 读到了外层 Claude canary" >&2
  exit 1
fi
export CREW_DIR=$T/crew
sed -i "s/^## 用户硬约束与已否定方案$/&\n无/; s/^## 已作废，不要作为依据$/&\n无/" "$CREW_DIR/PROJECT.md"
"$PKG/bin/crew" new T9-home test >/dev/null
sed -i "s/^## \(目标\|主线对应\|只做\|不做\|完成标准\|停下来问\)$/&\n测试/; s/^## 方向$/&\n不涉及/" "$CREW_DIR/tasks/T9-home.md"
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
