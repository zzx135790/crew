#!/usr/bin/env bash
# 并行跑全部命令行自测：每一项用自己的临时目录和 tmux 会话，互不影响。有一项失败就返回非零并打印它的输出。
# CREW_TEST_LAYOUT=single test/run.sh：同样的各项，换成旧项目的存法（全在一份 crew.json 里）再跑一遍
set -uo pipefail
D="$(cd "$(dirname "$0")" && pwd)"
source "$D/test-home.sh"
unset TMUX TMUX_PANE TMUX_TMPDIR
L=$(mktemp -d "${TMPDIR:-/tmp}/crew-run.XXXXXX")
trap 'rm -rf "$L" "$TEST_HOME"' EXIT
names=(); pids=()
start() { local n=$1; shift; timeout 300 "$@" > "$L/$n" 2>&1 & names+=("$n"); pids+=($!); }
parts=$("$D/mechanics.sh" --list); [[ -n $parts ]] || { echo "mechanics.sh 没列出任何一段"; exit 1; }
for p in $parts; do start "mechanics-$p" "$D/mechanics.sh" "$p"; done
start table "$D/table.sh"
start kinds "$D/kinds.sh"
start home-isolate "$D/home-isolate.sh"
start coord-handoff node "$D/coord-handoff.mjs"
for p in ask gate wake judge repair switch; do start "rotation-$p" node "$D/rotation-probe.mjs" "$p"; done
start phases node "$D/phases.mjs"
start mail node "$D/mail.mjs"
start ledger node "$D/ledger-cli.mjs"
start machine node "$D/machine.mjs"
start method node "$D/method.mjs"
start core-only node "$D/core-only.mjs"
start grants node "$D/grants.mjs"
for p in init rest; do start "aftermath-$p" node "$D/aftermath.mjs" "$p"; done
for c in done ask reply decide close new spawn discuss; do start "crash-$c" node "$D/crash.mjs" "$c"; done
for i in 1 2 3 4 5 6 7; do start "table-faults-$i" "$D/table-faults.sh" "$i"; done
bad=0
for i in "${!pids[@]}"; do
  if wait "${pids[$i]}"; then tail -n 1 "$L/${names[$i]}"; else bad=1; echo "失败：${names[$i]}"; cat "$L/${names[$i]}"; fi
done
exit $bad
