#!/usr/bin/env bash
# 并行跑全部命令行自测：每一项用自己的临时目录和 tmux 会话，互不影响。有一项失败就返回非零并打印它的输出。
set -uo pipefail
D="$(cd "$(dirname "$0")" && pwd)"
source "$D/test-home.sh"
unset TMUX TMUX_PANE TMUX_TMPDIR
L=$(mktemp -d "${TMPDIR:-/tmp}/crew-run.XXXXXX")
trap 'rm -rf "$L" "$TEST_HOME"' EXIT
names=(); pids=()
start() { local n=$1; shift; timeout 300 "$@" > "$L/$n" 2>&1 & names+=("$n"); pids+=($!); }
for p in basic discuss question subdiscuss levels numbers grants archive direction direction2 direction3 direction4 rules roles coord coordgate names send; do start "mechanics-$p" "$D/mechanics.sh" "$p"; done
start table "$D/table.sh"
start kinds "$D/kinds.sh"
start home-isolate "$D/home-isolate.sh"
start wake node "$D/rotation-probe.mjs" --check-wake
start judge node "$D/rotation-probe.mjs" --check-judge
start repair node "$D/rotation-probe.mjs" --check-repair
start switch node "$D/rotation-probe.mjs" --check-switch
start gate node "$D/rotation-probe.mjs" --check-gate
start pending node "$D/rotation-probe.mjs" --check-ask
for i in 1 2 3 4 5 6; do start "table-faults-$i" "$D/table-faults.sh" "$i"; done
bad=0
for i in "${!pids[@]}"; do
  if wait "${pids[$i]}"; then tail -n 1 "$L/${names[$i]}"; else bad=1; echo "失败：${names[$i]}"; cat "$L/${names[$i]}"; fi
done
exit $bad
