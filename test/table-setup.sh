# 实验总表两份自测共用的准备（被 source，不单独运行）：独立临时目录和 tmux 会话，cat 代替 agent，建卡填报告的小函数。
source "$(dirname "${BASH_SOURCE[0]}")/setup.sh"
setup   # 不登记代码仓库：派工都用 --dir
mkdir "$T/work"
# 实验要挂在一个在做的方向上
research off
"$CREW" direction new 甲 >/dev/null
fill_page F1
"$CREW" decide 可以 --scope 做甲 >/dev/null; "$CREW" direction F1 --start --by U1 >/dev/null
R=$CREW_DIR/results; X=$CREW_DIR/experiments; O=$CREW_DIR/EXPERIMENTS.md

# card <ID> [是不是实验]
card() {
  "$CREW" new "$1" 测试 >/dev/null
  fill_card "$1"; fill_way "$1" F1 猜1
  if [[ -n ${2:-} ]]; then sed -i "s/^## 是不是实验\$/&\n$2/" "$CREW_DIR/tasks/$1.md"; fi
}
go() { "$CREW" spawn "$1" claude --kind edit --dir "$T/work"; }
body() { fill_report "$1" x; fill_result "$1" 结果一; }
# reg <ID> <字段> <值>：填一项登记
reg() { sed -i "s/^- $2：.*\$/- $2：$3/" "$R/$1.md"; }
regall() {
  reg "$1" 问题组 "$2"; reg "$1" 想回答什么 问$1; reg "$1" 对象 '模型=OFT；层=32；L 几=L2；数据=libero；种子数=1'
  reg "$1" 一句话结果 果$1; reg "$1" 能信到哪 单种子; reg "$1" 取代了谁 "${3:-无}"
}
snap() { (cd "$CREW_DIR" && sha256sum EXPERIMENTS.md experiments/*.md); }
