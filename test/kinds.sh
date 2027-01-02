#!/usr/bin/env bash
# 派工时的类型、型号和档位：类型可以不写；写了按表补齐，和表里不同只提醒；接续沿用上次的；旧数据兼容；讨论组的 Codex 档位。
# 还有 --clean：开工包只给任务自己的材料。cat 代替 agent，只用临时的 tmux 服务。
# 用法：test/kinds.sh；SHOW=1 时把几段实际输出也打出来
source "$(dirname "$0")/setup.sh"
setup --repo "$T/repo"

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
hasnt() { ! grep -q -- "$1" "$T/o" || fail "输出不该有“$1”: $(cat "$T/o")"; }
is() { [[ $(get "$1") == "$2" ]] || fail "$1 应是 $2，实际 $(get "$1")"; }
last() { tail -n 1 <(grep '"type":"spawn"' "$CREW_DIR/log.jsonl"); }

# 1. 不写类型就能派：Codex 补固定的型号和档位，别的平台用它自己的默认；写了型号档位照写的来
card A; ok spawn A claude; is A.pick null; is A.model null; is A.effort null; has '型号  Claude'; hasnt '类型  '
card A2; ok spawn A2 codex --readonly; is A2.pick null; is A2.model '"gpt-6.3-astra"'; is A2.effort '"max"'; has '补上了 --model gpt-6.3-astra --effort max'
card A3; ok spawn A3 claude --model opus --effort high --why '用户点名' --readonly; is A3.model '"opus"'; is A3.effort '"high"'; has '理由：用户点名'; hasnt 补上了
last | grep -q '"why":"用户点名"' || fail "理由应记进日志: $(last)"
# 写错类型还是要拦，并列出全部类型
card A4; no '没有 coding 这个类型' spawn A4 claude --kind coding
for k in talk design idea edit long debug review search chore write proto; do has "^  $k  *"; done; has '可以不写 --kind'

# 2. 写了类型：按默认补齐，并说明补了什么
card B; ok spawn B claude --kind edit --readonly
has '补上了 --model sonnet --effort medium'
is B.model '"sonnet"'; is B.effort '"medium"'; is B.pick.off false
card B2; ok spawn B2 agy --kind idea --readonly; is B2.model '"gemini-4-carbon-high"'; is B2.effort null
card B3; ok spawn B3 claude --kind edit --model sonnet --effort medium --readonly; hasnt 补上了

# 3. 和默认不同：照派，只提醒；写了理由就一起记
card C0; ok spawn C0 codex --kind edit --readonly; has '和 edit 的默认 Claude sonnet/medium 不同'; is C0.pick.off true; is C0.pick.why null
card C; no '--why' spawn C codex --kind edit --why ' '
no '--why' spawn C codex --kind edit --why --readonly       # 漏了值，不能把后面的选项当理由
ok spawn C codex --kind edit --why '要逐项
查全' --readonly
has '和 edit 的默认 Claude sonnet/medium 不同：要逐项 查全'
is C.model '"gpt-6.3-astra"'; is C.effort '"max"'; is C.pick.off true; is C.pick.why '"要逐项 查全"'; is C.pick.default '{"agent":"claude","model":"sonnet","effort":"medium"}'
last | grep -q '"kind":"edit".*"model":"gpt-6.3-astra","effort":"max","default":{"agent":"claude","model":"sonnet","effort":"medium"},"off":true,"why":"要逐项 查全"' || fail "日志应有类型、实际、默认和理由: $(last)"
ok status; grep '^B ' "$T/o" | grep -q ' edit ' || fail "status 应有类型"; hasnt '的默认'
ok status C; has '和 edit 的默认 Claude sonnet/medium 不同：要逐项 查全'

# 4. 审查：从任务号认被审的任务，认不出可以用 --of；同一个平台审自己只提醒
card B-rev; ok spawn B-rev codex --kind review --readonly; is B-rev.pick.of '"B"'; is B-rev.effort '"max"'; hasnt 提醒
card B3-rev; ok spawn B3-rev claude --readonly; is B3-rev.pick null; has '提醒：B3 也是 claude 做的'
card C-rev; ok spawn C-rev claude --kind review --readonly; is C-rev.model '"opus"'
card C0-rev; ok spawn C0-rev codex --kind review --readonly; has '提醒：C0 也是 codex 做的'
card R1; no '没有任务 没有这个' spawn R1 codex --kind review --of 没有这个 --readonly
no '只和 --kind review 一起写' spawn R1 claude --kind edit --of B --readonly
ok spawn R1 codex --of B --readonly; is R1.pick.of '"B"'; is R1.pick.kind '"review"'          # 写了 --of 就是审查
card R2; ok spawn R2 codex --kind review --readonly; is R2.pick.default null; is R2.pick.off false; is R2.pick.of null
# 负责人的 L-rev 审的是下级，不是它自己：不从编号猜
card L; ok spawn L claude --kind talk --lead --readonly; is L.effort '"high"'
export CREW_TASK=L; card L-1; ok spawn L-1 codex --kind debug --readonly; card L-rev; card L-1-rev
ok spawn L-rev claude --kind review --readonly; is L-rev.pick.of null; hasnt 提醒
ok spawn L-1-rev claude --kind review --readonly; is L-1-rev.pick.of '"L-1"'
unset CREW_TASK

# 5. 守门者用固定类型，不能换成别的
research off; card G; no '守门者固定是 review' spawn G codex --readonly --judge --kind edit
ok spawn G codex --readonly --judge; is G.pick.kind '"review"'; is G.effort '"max"'

# 6. 接续沿用上次的选择；换平台就重新补；打回、重写开工包照常
ok reopen C 再查一处; ok rebrief C; is C.pick.kind '"edit"'
ok close C; ok spawn C codex --readonly; is C.effort '"max"'; is C.pick.why '"要逐项 查全"'; is C.starts 2; has 沿用上次的选择
ok close C; ok spawn C claude --readonly; is C.model '"sonnet"'; is C.pick.off false; is C.pick.why null
ok close A3; ok spawn A3 claude --readonly; is A3.model '"opus"'; is A3.effort '"high"'; is A3.pick null
# 旧 crew.json 没有这些字段
ok close B
node -e 'const f=process.argv[1],s=require(f); for (const t of Object.values(s.tasks)) { delete t.pick; } Object.assign(s.tasks.B,{model:null,effort:null}); require("fs").writeFileSync(f, JSON.stringify(s))' "$CREW_DIR/crew.json"
ok status; ok status C; hasnt '的默认'; ok reopen C 旧任务; ok rebrief C; ok rotate C; ok rotate C --cancel R1
ok spawn B claude --readonly; is B.model null; is B.pick null
ok close B; ok spawn B claude --readonly --kind edit; is B.model '"sonnet"'

# 7. 讨论组：Codex 成员没写的型号和档位补成表里的，明写的照写，别的平台不动
topic() { "$CREW" new "$1" 议题 --discuss >/dev/null; fill_topic "$1"; }
topic D1; ok discuss D1 --members codex,claude,agy
has '补上了 gpt-6.3-astra/max'; is D1-A.model '"gpt-6.3-astra"'; is D1-A.effort '"max"'
is D1-B.model null; is D1-B.effort null; is D1-C.model null; is D1-C.effort null
grep '"type":"discuss"' "$CREW_DIR/log.jsonl" | grep -q 'D1-A=codex gpt-6.3-astra/max' || fail "日志应记实际的型号和档位"
topic D2; ok discuss D2 --members codex/high,codex:别的型号,codex:gpt-6.3-astra/ultra
has '补上了 gpt-6.3-astra；'; has '补上了 max；'; is D2-A.model '"gpt-6.3-astra"'; is D2-A.effort '"high"'; is D2-B.model '"别的型号"'; is D2-B.effort '"max"'; is D2-C.effort '"ultra"'
topic D3; ok discuss D3 --members codex:gpt-6.3-astra/max,claude:opus/high; hasnt 补上了

# 8. --clean：工作目录在项目和协作目录之外的新空目录；开工包只有任务卡、必读、技能、禁止事项和交付
sed -i 's/^## 用户硬约束.*/&\n- 只有项目页知道的约束/' "$CREW_DIR/PROJECT.md"; echo 材料 > "$T/given.txt"
card N; sed -i "s|^## 必读（可选）\$|&\n$T/given.txt|" "$CREW_DIR/tasks/N.md"
no '--readonly' spawn N claude --clean --readonly; no '--lead' spawn N claude --clean --lead
no '不能用 --clean' spawn N claude --clean --judge
ok spawn N claude --clean; has '不是文件系统隔离'; has '要守的写进任务卡'; is N.clean true; is N.mode '"clean"'; is N.branch null
w=$(get N.workdir | tr -d '"'); [[ $w == "$XDG_CACHE_HOME"/crew/clean/*-N && -d $w && -z $(ls -A "$w") ]] || fail "应是项目外的空目录: $w"
b=$CREW_DIR/tasks/N.brief.md
grep -q 只有项目页知道的约束 "$b" && fail "没给它看的约束不该进开工包"; grep -q PROJECT.md "$b" && fail "不该让它读项目页"; grep -q DECISIONS.md "$b" && fail "不该给它账本"
for x in "tasks/N.md" "$T/given.txt" '只用下面“材料”里列的' '列出你实际读过的材料' '不 push' "$w" "results/N.md"; do grep -qF -- "$x" "$b" || fail "开工包缺 $x: $(cat "$b")"; done
ok status; echo 新内容 >> "$CREW_DIR/PROJECT.md"; sed -i 's/^## 目标$/&\n改过的目标/' "$CREW_DIR/PROJECT.md"; ok status N; hasnt 开工后改过   # 没给它看项目页，改了与它无关
echo 补一句 >> "$CREW_DIR/tasks/N.md"; ok status N; has 开工后改过
fill_report N 独立结论; CREW_TASK=N ok done; ok reopen N 补一处; grep -q PROJECT.md "$b" && fail "打回重写的开工包还是只给材料"; fill_report N 独立结论; CREW_TASK=N ok done; ok close N
echo 草稿 > "$w/a.txt"; ok spawn N claude; is N.clean true; is N.workdir "\"$w\""; [[ -s $w/a.txt ]] || fail "接续应保留草稿"
ok rotate N; ok rotate N --cancel R2
card N2; mkdir -p "${w%-N}-N2"; echo x > "${w%-N}-N2/old"; no '不是空目录' spawn N2 claude --clean
ok spawn N2 claude --clean --dir "$T/repo"; is N2.workdir "\"$T/repo\""   # 自己放好材料的目录
ok close C; "$CREW" spawn C claude --clean > "$T/o" 2>&1 && fail "普通任务不能改成 clean"; has '已经按普通方式做过'; [[ $(get C.state) == '"closed"' ]] || fail "拒绝后 C 应仍是已关闭"
echo "kinds: 全部通过"
