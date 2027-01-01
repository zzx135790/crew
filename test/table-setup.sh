# 实验总表两份自测共用的准备（被 source，不单独运行）：独立临时目录和 tmux 会话，cat 代替 agent，建卡填报告的小函数。
set -euo pipefail
CREW="$(cd "$(dirname "$0")/.." && pwd)/bin/crew"
source "$(dirname "${BASH_SOURCE[0]}")/tmux-isolate.sh"
T=$(mktemp -d "${TMPDIR:-/tmp}/crew-table.XXXXXX")
S="crew-table-$$"
cleanup() { tmux kill-session -t "$S" 2>/dev/null || true; rm -rf "$T" "$TMUX_TMPDIR" "$TEST_HOME"; }
trap cleanup EXIT
fail() { echo "FAIL: $*"; exit 1; }
export CREW_TEST_CLI=1
unset CREW_TASK CREW_DIR CREW_INSTANCE CLAUDE_CODE_SESSION_ID CODEX_THREAD_ID ANTIGRAVITY_CONVERSATION_ID

mkdir "$T/work"
tmux -f /dev/null new-session -d -s "$S" -n coord -c "$T" cat
own_tmux "$S"
P=$(tmux display -p -t "$S:coord" '#{pane_id}')
TMUX_PANE=$P "$CREW" init "$T/crew" --agent other >/dev/null
export CREW_DIR=$T/crew
sed -i 's/^## 用户硬约束与已否定方案$/&\n无/; s/^## 已作废，不要作为依据$/&\n无/' "$CREW_DIR/PROJECT.md"
# 实验要挂在一个在做的方向上
"$CREW" direction new 甲 >/dev/null
sed -i 's/^## \(怪事\|要弄明白什么\|盯的数\|和别的方向不同在哪\)$/&\n有内容/; s/^## 现在猜的原因$/&\n- 猜1：在背/' "$CREW_DIR/directions/F1.md"
"$CREW" decide 可以 --scope 做甲 >/dev/null; "$CREW" direction F1 --start --by U1 >/dev/null
R=$CREW_DIR/results; X=$CREW_DIR/experiments; O=$CREW_DIR/EXPERIMENTS.md

# card <ID> [是不是实验]
card() {
  "$CREW" new "$1" 测试 >/dev/null
  sed -i 's/^## \(目标\|主线对应\|只做\|不做\|完成标准\|停下来问\)$/&\nx/; s/^- 方向：$/&F1/; s/^- 猜测：$/&猜1/; s/^- 结果一：$/&有 → 做甲/; s/^- 结果二：$/&没有 → 做乙/' "$CREW_DIR/tasks/$1.md"
  if [[ -n ${2:-} ]]; then sed -i "s/^## 是不是实验\$/&\n$2/" "$CREW_DIR/tasks/$1.md"; fi
}
go() { "$CREW" spawn "$1" claude --kind edit --dir "$T/work"; }
body() { sed -i 's/^## \(结论\|覆盖与未覆盖\|改动位置\|证据\|决定归属\|自查\)$/&\nx/; s/^- 看到的是：$/&结果一/; s/^- 那个数：$/&没动/' "$R/$1.md"; }
# reg <ID> <字段> <值>：填一项登记
reg() { sed -i "s/^- $2：.*\$/- $2：$3/" "$R/$1.md"; }
regall() {
  reg "$1" 问题组 "$2"; reg "$1" 想回答什么 问$1; reg "$1" 对象 '模型=OFT；层=32；L 几=L2；数据=libero；种子数=1'
  reg "$1" 一句话结果 果$1; reg "$1" 能信到哪 单种子; reg "$1" 取代了谁 "${3:-无}"
}
snap() { (cd "$CREW_DIR" && sha256sum EXPERIMENTS.md experiments/*.md); }
