# 被各自测 source，不单独运行：先隔离 tmux 和 HOME，再给出临时目录 $T、会话名 $S、被测命令 $CREW 和共用的小函数。
# 只要一个项目的自测接着调用 setup：临时仓库 $T/repo、协调窗格 $P（cat 代替 agent）、协作目录 $CREW_DIR。
set -euo pipefail
PKG=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
CREW=$PKG/bin/crew
source "$PKG/test/tmux-isolate.sh"
export CREW_TEST_CLI=1
T=$(mktemp -d "${TMPDIR:-/tmp}/crew-test.XXXXXX")
S=crew-test-$$
cleanup() { for s in "$S" "$S-b"; do tmux kill-session -t "=$s" 2>/dev/null || true; done; rm -rf "$T" "$TMUX_TMPDIR" "$TEST_HOME"; }
trap cleanup EXIT
fail() { echo "FAIL: $*"; exit 1; }

# new_repo <目录>：main 分支上一个提交
new_repo() {
  git init -q "$1"; git -C "$1" checkout -q -b main
  echo a > "$1/f.txt"; git -C "$1" add f.txt
  git -C "$1" -c user.name=t -c user.email=t@t commit -qm init
}
# open_coord <会话名> <目录>：开协调窗口，窗格号放进 P
open_coord() {
  tmux -f /dev/null new-session -d -s "$1" -n coord -c "$2" cat
  own_tmux "$1"
  P=$(tmux display -p -t "$1:coord" '#{pane_id}')
}
# setup [crew init 的其他参数]：要登记仓库就写 --repo "$T/repo"，不写就是没有代码仓库的项目
setup() {
  new_repo "$T/repo"; open_coord "$S" "$T"
  TMUX_PANE=$P "$CREW" init "$T/crew" --agent other "$@" > "$T/init.out"
  export CREW_DIR=$T/crew
  [[ ${CREW_TEST_LAYOUT:-} != single ]] || "$CREW" store join >/dev/null  # 旧项目的存法：全在一份 crew.json 里
  fill_project
}
# research [本轮卡强制不强制 on|off]：启用研究扩展，项目页写好两个主线待答问题。旧项目升级上来就是强制的，默认照它
research() {
  "$CREW" method crew-research > /dev/null
  [[ ${1:-on} == off ]] || "$CREW" round --require on > /dev/null
  sed -i 's/^## 主线待答问题$/&\n- 问1：哪种读出能用（U3）\n  - 现在知道：第一种能跑\n- 问2：换个物体还行不行/' "$CREW_DIR/PROJECT.md"
}

# 看状态、改状态走 lib/store.mjs：了结的记录可能不在 crew.json 里。sget <表达式> 打印 JSON；sedit <改 s 的语句> [参数…]
sget() { node "$PKG/test/state.mjs" get "$CREW_DIR" "$1"; }
sedit() { node "$PKG/test/state.mjs" edit "$CREW_DIR" "$@"; }

# 填模板里的必填小节。模板的小节改名时只改这里
# fill_project [硬约束]
fill_project() { sed -i "s/^## 用户硬约束与已否定方案\$/&\n${1:-无}/; s/^## 已作废，不要作为依据\$/&\n无/" "$CREW_DIR/PROJECT.md"; }
# fill_card <ID> [内容]：方向填“不涉及”；要挂方向的再用 fill_way <ID> <方向> <猜测>
fill_card() { sed -i "s/^## \(目标\|范围与边界\|完成标准\)\$/&\n${2:-x}/; s/^## 方向\$/&\n不涉及/" "$CREW_DIR/tasks/$1.md"; }
fill_way() { sed -i "/^不涉及\$/d; s/^- 方向：\$/&$2/; s/^- 猜测：\$/&$3/; s/^- 结果一：\$/&有 → 做甲/; s/^- 结果二：\$/&没有 → 做乙/" "$CREW_DIR/tasks/$1.md"; }
# fill_topic <ID> [议题]：讨论题
fill_topic() { sed -i "s/^## 议题\$/&\n${2:-x}/; s/^## 要产出\$/&\nx/" "$CREW_DIR/tasks/$1.md"; }
fill_report() { sed -i "s/^## \(结论\|证据与产物\|未完成项\)\$/&\n$2/" "$CREW_DIR/results/$1.md"; }
# fill_result <ID> [看到的是] [那个数]：报告里的“方向结果”
fill_result() { sed -i "s/^- 看到的是：\$/&${2:-没答案}/; s/^- 那个数：\$/&${3:-没动}/" "$CREW_DIR/results/$1.md"; }
# fill_page <方向> [猜测]
fill_page() { sed -i "s/^## \(怪事\|要弄明白什么\|盯的数\|和别的方向不同在哪\)\$/&\n有内容/; s/^## 现在猜的原因\$/&\n${2:-- 猜1：在背}/" "$CREW_DIR/directions/$1.md"; }
# as <ID> <crew 参数>：像在它的窗口里那样带上任务号和实例编号。重新启动过的任务不带编号会被拒绝
as() { local id=$1; shift; CREW_INSTANCE=$(sget "tasks['$id'].instance" | tr -d '"') CREW_TASK=$id "$CREW" "$@"; }
card() { "$CREW" new "$1" 测试 >/dev/null; fill_card "$1"; }
