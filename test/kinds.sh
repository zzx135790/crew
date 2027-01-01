#!/usr/bin/env bash
# 派工要写任务类型：缺类型、错类型、按默认补齐、偏离要理由、审查换平台、旧数据兼容、报错里的命令能照抄、讨论组的 Codex 档位。cat 代替 agent，只用临时的 tmux 服务。
# 用法：test/kinds.sh；SHOW=1 时把几段实际输出也打出来
set -euo pipefail
CREW="$(cd "$(dirname "$0")/.." && pwd)/bin/crew"
source "$(dirname "${BASH_SOURCE[0]}")/tmux-isolate.sh"
T=$(mktemp -d "${TMPDIR:-/tmp}/crew-kinds.XXXXXX")
S="crew-kinds-$$"
cleanup() { tmux kill-session -t "=$S" 2>/dev/null || true; rm -rf "$T" "$TMUX_TMPDIR" "$TEST_HOME"; }
trap cleanup EXIT
fail() { echo "FAIL: $*"; exit 1; }
export CREW_TEST_CLI=1
git init -q "$T/repo"; git -C "$T/repo" checkout -q -b main
echo a > "$T/repo/f.txt"; git -C "$T/repo" add f.txt; git -C "$T/repo" -c user.name=t -c user.email=t@t commit -qm init
tmux -f /dev/null new-session -d -s "$S" -n coord -c "$T" cat
own_tmux "$S"
P=$(tmux display -p -t "$S:coord" '#{pane_id}')
TMUX_PANE=$P "$CREW" init "$T/crew" --repo "$T/repo" --agent other >/dev/null
export CREW_DIR=$T/crew
sed -i 's/^## 用户硬约束与已否定方案$/&\n无/; s/^## 已作废，不要作为依据$/&\n无/' "$CREW_DIR/PROJECT.md"

card() { "$CREW" new "$1" 测试 >/dev/null; sed -i 's/^## \(目标\|主线对应\|只做\|不做\|完成标准\|停下来问\)$/&\nx/; s/^## 方向$/&\n不涉及/' "$CREW_DIR/tasks/$1.md"; }
get() { node -e 'const s=require(process.argv[1]); console.log(JSON.stringify(process.argv[2].split(".").reduce((x,k)=>x?.[k],s.tasks)??null))' "$CREW_DIR/crew.json" "$1"; }
show() { [[ -z ${SHOW:-} ]] || { echo "\$ crew $*"; cat "$T/o"; echo; }; }
ok() { "$CREW" "$@" > "$T/o" 2>&1 || fail "$* 应放行: $(cat "$T/o")"; show "$@"; }
# no <输出里应有的话> <命令…>：要拒绝，而且什么都不留下
no() {
  local why=$1 before; shift; before=$(cat "$CREW_DIR/crew.json")
  if "$CREW" "$@" > "$T/o" 2>&1; then fail "不应放行 $*"; fi
  show "$@"
  grep -q -- "$why" "$T/o" || fail "$* 缺“$why”: $(cat "$T/o")"
  [[ $(cat "$CREW_DIR/crew.json") == "$before" && ! -e $CREW_DIR/worktrees/$2 && ! -e $CREW_DIR/results/$2.md ]] || fail "$* 被拒后留下了东西"
}
has() { grep -q -- "$1" "$T/o" || fail "输出缺“$1”: $(cat "$T/o")"; }
is() { [[ $(get "$1") == "$2" ]] || fail "$1 应是 $2，实际 $(get "$1")"; }
last() { tail -n 1 <(grep '"type":"spawn"' "$CREW_DIR/log.jsonl"); }

# 1. 缺类型、错类型：列出全部类型和一条能照抄的命令
card A
no '没写 --kind' spawn A claude --gpu 1
for k in talk design idea edit long debug review search chore write proto; do has "^  $k  *"; done
cmd=$(sed -n 's/^  crew \(spawn A .*\)$/\1/p' "$T/o"); [[ $cmd == *'--gpu 1'* ]] || fail "照抄的命令应带上原来的选项: $cmd"
no '没有 coding 这个类型' spawn A claude --kind coding
# shellcheck disable=SC2086
ok $cmd; is A.pick.kind '"edit"'

# 2. 按默认补齐，并说明补了什么
card B; ok spawn B claude --kind edit --readonly
has '补上了 --model sonnet --effort medium'
is B.model '"sonnet"'; is B.effort '"medium"'; is B.pick.off false
card B2; ok spawn B2 agy --kind idea --readonly; is B2.model '"gemini-4-carbon-high"'; is B2.effort null
card B3; ok spawn B3 claude --kind edit --model sonnet --effort medium --readonly; ! grep -q 补上了 "$T/o" || fail "都写了就没有要补的"

# 3. 偏离默认：没理由拒绝，有理由照派并记下来
card C
no 'edit 的默认是 Claude sonnet/medium' spawn C codex --kind edit
has 'crew spawn C claude --kind edit$'
placeholder=$(sed -n 's/.*--why "\(.*\)".*/\1/p' "$T/o" | head -n 1); [[ -n $placeholder ]] || fail "应给出带 --why 的写法"
no 'edit 的默认是' spawn C claude --kind edit --effort high
no '--why' spawn C codex --kind edit --why ' '
no '--why' spawn C codex --kind edit --why --readonly
no '--why' spawn C codex --kind edit --why "$placeholder"
ok spawn C codex --kind edit --why '要逐项
查全' --readonly
has '偏离默认 Claude sonnet/medium'; has '要逐项 查全'
is C.model '"gpt-6.3-astra"'; is C.effort '"max"'; is C.pick.off true; is C.pick.why '"要逐项 查全"'; is C.pick.default '{"agent":"claude","model":"sonnet","effort":"medium"}'
last | grep -q '"kind":"edit".*"model":"gpt-6.3-astra","effort":"max","default":{"agent":"claude","model":"sonnet","effort":"medium"},"off":true,"why":"要逐项 查全"' || fail "日志应有类型、实际、默认和理由: $(last)"
ok status; grep '^B ' "$T/o" | grep -q ' edit ' || fail "status 应有类型"; grep '^B ' "$T/o" | grep -q 偏离 && fail "没偏离不标"
grep '^C ' "$T/o" | grep -q 'edit（偏离）' || fail "status 应标出偏离"; has '偏离默认 Claude sonnet/medium：要逐项 查全'

# 4. 审查换平台：从任务号认，认不出用 --of，没有被审任务写理由
card B-rev; no 'review 的默认是 Codex max' spawn B-rev claude --kind review --readonly
ok spawn B-rev codex --kind review --readonly; is B-rev.pick.of '"B"'; is B-rev.effort '"max"'
card C-rev; no 'review 的默认是 Claude opus/high' spawn C-rev codex --kind review --readonly
ok spawn C-rev claude --kind review --readonly; is C-rev.model '"opus"'
card R1; no '--of' spawn R1 codex --kind review --readonly
no '没有任务 没有这个' spawn R1 codex --kind review --of 没有这个 --readonly
no '只有 review' spawn R1 claude --kind edit --of B --readonly
ok spawn R1 codex --kind review --of B --readonly; is R1.pick.of '"B"'
card R2; ok spawn R2 codex --kind review --why 审一份外来文档 --readonly; is R2.pick.default null; is R2.pick.off false

# 负责人的 L-rev 审的是下级，不是它自己：要写 --of
card L; ok spawn L claude --kind talk --lead --readonly; is L.effort '"high"'
export CREW_TASK=L; card L-1; ok spawn L-1 codex --kind debug --readonly; card L-rev; card L-1-rev
no '认不出 L-rev 审的是哪个任务' spawn L-rev claude --kind review --readonly
ok spawn L-rev claude --kind review --of L-1 --readonly; ok spawn L-1-rev claude --kind review --readonly; is L-1-rev.pick.of '"L-1"'
unset CREW_TASK

# 5. 守门者用固定类型，不用另写
card G; ok spawn G codex --readonly --judge; is G.pick.kind '"review"'; is G.effort '"max"'

# 6. 已有任务不加新要求：接续沿用上次的选择；打回、重写开工包照常
ok reopen C 再查一处; ok rebrief C; is C.pick.kind '"edit"'
ok close C; ok spawn C codex --readonly; is C.effort '"max"'; is C.pick.why '"要逐项 查全"'; is C.starts 2
ok close C; ok spawn C claude --readonly; is C.model '"sonnet"'; is C.pick.off false
ok close C; ok spawn C codex --readonly; is C.pick.off true; is C.pick.why null; has '没写理由'
# 旧 crew.json 没有这些字段
ok close B
node -e 'const f=process.argv[1],s=require(f); for (const t of Object.values(s.tasks)) { delete t.pick; } Object.assign(s.tasks.B,{model:null,effort:null}); require("fs").writeFileSync(f, JSON.stringify(s))' "$CREW_DIR/crew.json"
ok status; grep '^C ' "$T/o" | grep -q 偏离 && fail "旧任务不标"
ok reopen C 旧任务; ok rebrief C; ok rotate C; ok rotate C --cancel R1
ok spawn B claude --readonly; is B.model null; is B.pick null; ! grep -q '^  类型' "$T/o" || fail "旧任务接续不多话"
ok close B; ok spawn B claude --readonly --kind edit; is B.model '"sonnet"'
# 7. 报错里给的命令照抄就能跑：交给 shell 真的执行一次，参数里有空格和引号也不走样
# copy <第几条> [把占位理由换成什么]：取上一条报错里的命令，原样交给 bash
copy() {
  local cmd; cmd=$(grep '^  crew spawn ' "$T/o" | sed -n "$1p" | sed 's/^  crew //'); [[ -n $cmd ]] || fail "没有第 $1 条命令: $(cat "$T/o")"
  [[ -z ${2:-} ]] || cmd=${cmd/"$placeholder"/$2}
  bash -c "\"\$CREW_UNDER_TEST\" $cmd" > "$T/o" 2>&1 || fail "照抄跑不通: crew $cmd: $(cat "$T/o")"; show "$cmd"
}
export CREW_UNDER_TEST=$CREW
odd="$T/有 空格 it's \"x\" \$HOME"; mkdir "$odd"; oddjson=$(node -p 'JSON.stringify(process.argv[1])' "$odd")
card Q1; no '没写 --kind' spawn Q1 claude --dir "$odd"; copy 1; is Q1.workdir "$oddjson"; is Q1.pick.kind '"edit"'
card Q2; no 'edit 的默认是' spawn Q2 codex --kind edit --dir "$odd"; copy 1; is Q2.workdir "$oddjson"; is Q2.agent '"claude"'
card Q3; no 'edit 的默认是' spawn Q3 codex --kind edit --model "my 'odd' model" --dir "$odd"; copy 2 '要 两遍'
is Q3.workdir "$oddjson"; is Q3.model "\"my 'odd' model\""; is Q3.effort '"max"'; is Q3.pick.why '"要 两遍"'

# 8. 漏写类型但写了 --of：按审查建议，平台看被审的任务，--of 不丢
card V1; no '没写 --kind' spawn V1 codex --of Q1 --readonly; has 'crew spawn V1 codex --kind review --of Q1 --readonly$'; copy 1; is V1.pick.of '"Q1"'; is V1.pick.off false
card V2; no '没有 coding 这个类型' spawn V2 codex --kind coding --of Q3 --readonly; has 'crew spawn V2 claude --kind review --of Q3 --readonly$'; copy 1; is V2.model '"opus"'
card V3; no '没有任务 没有这个' spawn V3 codex --of 没有这个 --readonly; ! grep -q 照抄 "$T/o" || fail "被审任务不存在时不该给命令"

# 9. 守门者固定算 review，不能换成别的类型
ok close G; card G2
no '守门者固定是 review' spawn G2 codex --readonly --judge --kind edit --why 试试
no '守门者固定是 review' spawn G2 codex --readonly --judge --kind coding
ok spawn G2 codex --readonly --judge --kind review; is G2.pick.kind '"review"'

# 10. 讨论组：Codex 成员没写的型号和档位补成表里的，明写的照写，别的平台不动
topic() { "$CREW" new "$1" 议题 --discuss >/dev/null; sed -i 's/^## \(议题\|主线对应\|要产出\)$/&\nx/' "$CREW_DIR/tasks/$1.md"; }
topic D1; ok discuss D1 --members codex,claude,agy
has '补上了 gpt-6.3-astra/max'; is D1-A.model '"gpt-6.3-astra"'; is D1-A.effort '"max"'
is D1-B.model null; is D1-B.effort null; is D1-C.model null; is D1-C.effort null
grep '"type":"discuss"' "$CREW_DIR/log.jsonl" | grep -q 'D1-A=codex gpt-6.3-astra/max' || fail "日志应记实际的型号和档位"
topic D2; ok discuss D2 --members codex/high,codex:别的型号,codex:gpt-6.3-astra/ultra
has '补上了 gpt-6.3-astra；'; has '补上了 max；'; is D2-A.model '"gpt-6.3-astra"'; is D2-A.effort '"high"'; is D2-B.model '"别的型号"'; is D2-B.effort '"max"'; is D2-C.effort '"ultra"'
topic D3; ok discuss D3 --members codex:gpt-6.3-astra/max,claude:opus/high; ! grep -q 补上了 "$T/o" || fail "都写了就没有要补的"
echo "kinds: 全部通过"
