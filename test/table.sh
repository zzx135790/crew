#!/usr/bin/env bash
# 实验总表自测（用 cat 代替真实 agent，不消耗额度）。
# 覆盖：没有总表时什么都不加 / 任务卡标是不是实验 / done 查缺项 / close 写进分页 / 旧行标取代 / crew table 重复生成逐字节相同 / 出错不影响关闭。
set -euo pipefail
CREW="$(cd "$(dirname "$0")/.." && pwd)/bin/crew"
T=$(mktemp -d "${TMPDIR:-/tmp}/crew-table.XXXXXX")
S="crew-table-$$"
cleanup() { tmux kill-session -t "$S" 2>/dev/null || true; rm -rf "$T"; }
trap cleanup EXIT
fail() { echo "FAIL: $*"; exit 1; }
export CREW_TEST_CLI=1
unset CREW_TASK CREW_DIR

mkdir "$T/work"
tmux new-session -d -s "$S" -n coord -c "$T" cat
P=$(tmux display -p -t "$S:coord" '#{pane_id}')
TMUX_PANE=$P "$CREW" init "$T/crew" --agent other >/dev/null
export CREW_DIR=$T/crew
sed -i 's/^## 用户硬约束与已否定方案$/&\n无/; s/^## 已作废，不要作为依据$/&\n无/' "$CREW_DIR/PROJECT.md"
R=$CREW_DIR/results; X=$CREW_DIR/experiments; O=$CREW_DIR/EXPERIMENTS.md

# card <ID> [是不是实验]
card() {
  "$CREW" new "$1" 测试 >/dev/null
  sed -i 's/^## \(目标\|主线对应\|只做\|不做\|完成标准\|停下来问\)$/&\nx/' "$CREW_DIR/tasks/$1.md"
  if [[ -n ${2:-} ]]; then sed -i "s/^## 是不是实验\$/&\n$2/" "$CREW_DIR/tasks/$1.md"; fi
}
go() { "$CREW" spawn "$1" claude --dir "$T/work"; }
body() { sed -i 's/^## \(结论\|覆盖与未覆盖\|改动位置\|证据\|决定归属\|自查\)$/&\nx/' "$R/$1.md"; }
# reg <ID> <字段> <值>：填一项登记
reg() { sed -i "s/^- $2：.*\$/- $2：$3/" "$R/$1.md"; }
regall() {
  reg "$1" 问题组 "$2"; reg "$1" 想回答什么 问$1; reg "$1" 对象 '模型=OFT；层=32；L 几=L2；数据=libero；种子数=1'
  reg "$1" 一句话结果 果$1; reg "$1" 能信到哪 单种子; reg "$1" 取代了谁 "${3:-无}"
}
snap() { (cd "$CREW_DIR" && sha256sum EXPERIMENTS.md experiments/*.md); }

# 1. 没有总表：卡、报告、开工包、关闭都不提总表，crew table 说明怎么启用
card T1
go T1 >/dev/null
grep -q '是不是实验' "$CREW_DIR/tasks/T1.md" && fail "没有总表时任务卡不应多一节"
grep -q '实验' "$R/T1.md" && fail "没有总表时报告不应有登记"
grep -q '总表' "$CREW_DIR/tasks/T1.brief.md" && fail "没有总表时开工包不应提总表"
out=$("$CREW" table 2>&1) && fail "没有总表时 crew table 应拒绝"
grep -q '没有实验总表' <<<"$out" || fail "crew table 提示: $out"
body T1; CREW_TASK=T1 "$CREW" done >/dev/null
"$CREW" close T1 | grep -q '总表' && fail "没有总表时关闭不应提总表"
[[ ! -e $X && ! -e $O ]] || fail "没有总表时不应建文件"

# 2. 建总表后：卡要写是不是实验；旧卡只提醒
mkdir "$X"
printf '# 总表\n\n| 层 | VLA |\n|---|---|\n| L1 | T76 |\n' > "$O"
printf '# VLA\n\n人工说明\n\n| 任务 | 结果 | 能信到哪 |\n|---|---|---|\n| T76、T77 | 旧甲 | 审过 |\n| T7 | 旧乙，见 T76 | 审过 |\n' > "$X/VLA.md"
cp "$X/VLA.md" "$T/VLA.old"; cp "$O" "$T/O.old"
"$CREW" spawn T1 claude --dir "$T/work" | grep -q '没有“## 是不是实验”一节' || fail "旧卡应提醒"
"$CREW" close T1 | grep -q '没写清是不是实验' || fail "旧卡关闭时应提醒"
card T2
out=$(go T2 2>&1) && fail "没写是不是实验应拒绝"
grep -q '任务卡还没写：是不是实验' <<<"$out" || fail "提示: $out"
sed -i 's/^## 是不是实验$/&\n看情况/' "$CREW_DIR/tasks/T2.md"
out=$(go T2 2>&1) && fail "认不出的写法应拒绝"
sed -i 's/^看情况$/不是/' "$CREW_DIR/tasks/T2.md"
go T2 >/dev/null || fail "非实验任务应能派发"
grep -q "先查实验总表 $O" "$CREW_DIR/tasks/T2.brief.md" || fail "开工包应有先查总表一行"
grep -q '实验登记' "$CREW_DIR/tasks/T2.brief.md" "$R/T2.md" && fail "非实验任务不应提登记"
body T2; CREW_TASK=T2 "$CREW" done >/dev/null || fail "非实验任务交付不受影响"
"$CREW" close T2 | grep -q '总表' && fail "非实验任务关闭不应提总表"

# 3. 实验任务：缺项不让交付，说清缺哪项
card T3 是; go T3 >/dev/null
grep -q '本任务是实验' "$CREW_DIR/tasks/T3.brief.md" || fail "开工包应写明要填登记"
[[ $(grep -n '^## ' "$R/T3.md" | head -1) == *实验登记 ]] || fail "登记应在报告开头"
grep -q '现有 VLA。' "$R/T3.md" || fail "登记应列出现有问题组"
body T3
out=$(CREW_TASK=T3 "$CREW" done 2>&1) && fail "登记没填应拒绝"
grep -q '缺：问题组、想回答什么、一句话结果、能信到哪、取代了谁' <<<"$out" || fail "缺项提示: $out"
regall T3 选位置题 'T76（只 L3 那组）'
reg T3 对象 '模型=OFT；层=32；L 几=L2；数据=libero；种子数='
out=$(CREW_TASK=T3 "$CREW" done 2>&1) && fail "对象缺种子数、组不存在应拒绝"
grep -q '“对象”里缺：种子数' <<<"$out" && grep -q '没有“选位置题”这个问题组。现有：VLA' <<<"$out" || fail "提示: $out"
regall T3 VLA T999
out=$(CREW_TASK=T3 "$CREW" done 2>&1) && fail "取代不存在的任务应拒绝"
regall T3 VLA 'T76（只 L3 那组）'
CREW_TASK=T3 "$CREW" done >/dev/null || fail "填齐应通过"
cmp -s "$X/VLA.md" "$T/VLA.old" || fail "交付时不应写总表，关闭才写"

# 4. 关闭写进分页，旧行标出；重复生成逐字节相同，删了程序块也能恢复；人工旧行一行不少
"$CREW" close T3 | grep -q '已写进实验总表 experiments/VLA.md；取代 T76' || fail "关闭提示"
grep -q '^| T3 | 问T3 | 模型=OFT；层=32；L 几=L2；数据=libero；种子数=1 | 果T3 | 单种子 | T76（只 L3 那组） | results/T3.md |$' "$X/VLA.md" || fail "分页里的行: $(cat "$X/VLA.md")"
grep -q '^| T76、T77 【crew：T76 已被 T3 取代：只 L3 那组】 | 旧甲 | 审过 |$' "$X/VLA.md" || fail "旧行应标出"
grep -q '^| T7 | 旧乙，见 T76 | 审过 |$' "$X/VLA.md" || fail "别的旧行不应动"
grep -q '^- \[VLA\](experiments/VLA.md)：T3$' "$O" || fail "总览应列出新实验: $(cat "$O")"
same_old() { sed 's/ 【crew：[^】]*】//g' "$X/VLA.md" | head -n "$(wc -l < "$T/VLA.old")" | cmp - "$T/VLA.old" && head -n "$(wc -l < "$T/O.old")" "$O" | cmp - "$T/O.old"; }
same_old || fail "去掉标记后人工内容应逐字节不变"
snap > "$T/s1"
"$CREW" table | grep -q '没有变化' || fail "第一次重新生成应没有变化"
sed -i '/^| T3 /d' "$X/VLA.md"; "$CREW" table >/dev/null; snap > "$T/s2"
"$CREW" table >/dev/null; snap > "$T/s3"
cmp "$T/s1" "$T/s2" && cmp "$T/s2" "$T/s3" || fail "重新生成应逐字节相同"

# 5. 新开问题组；没交付就关闭：登记齐就写进去并标明，不齐就说清并在 status 一直提醒
card T4 是; go T4 >/dev/null; regall T4 '新开：重扫 换位' T3
"$CREW" close T4 | grep -q 'experiments/重扫换位.md（新建的问题组' || fail "新开问题组"
grep -q '\*\*未交付就关闭。\*\*单种子' "$X/重扫换位.md" || fail "应标明未交付"
grep -q '^| T3 【crew：T3 已被 T4 取代】 |' "$X/VLA.md" || fail "程序写的旧行也应标出"
card T5 是; go T5 >/dev/null
"$CREW" close T5 | grep -q '没写进实验总表：T5：缺' || fail "登记不齐时关闭应说清"
"$CREW" status | grep -q '提醒：已关闭的实验没写进总表，T5：缺' || fail "status 应一直提醒"
out=$("$CREW" table) && fail "有写不进的实验时 crew table 应返回非零"
regall T5 重扫换位; "$CREW" table >/dev/null || fail "补好报告后重新生成"
grep -q '^| T5 ' "$X/重扫换位.md" || fail "补登后应写进分页"
"$CREW" status | grep -q '没写进总表' && fail "补好后不应再提醒"

# 6. 重做：进行中保留原行；关闭后更新成新结果
go T3 >/dev/null; reg T3 一句话结果 ''
snap > "$T/s4"; "$CREW" table | grep -q 'T3 的报告现在读不出登记' || fail "应说明保留原行"
snap | cmp - "$T/s4" || fail "重做期间原行和取代标记应保留"
reg T3 一句话结果 新果; reg T3 取代了谁 无
CREW_TASK=T3 "$CREW" done >/dev/null; "$CREW" close T3 >/dev/null
grep -q '| 新果 |' "$X/VLA.md" && ! grep -q '果T3' "$X/VLA.md" || fail "重做后应更新"
grep -q '^| T76、T77 | 旧甲 | 审过 |$' "$X/VLA.md" || fail "不再取代时旧行应还原"
same_old || fail "人工内容应逐字节不变"

# 7. 程序块被改坏：任务照样关掉，提示怎么补救
card T6 是; go T6 >/dev/null; regall T6 VLA; body T6
CREW_TASK=T6 "$CREW" done >/dev/null
cp "$X/VLA.md" "$T/good"; sed -i '/crew:end/d' "$X/VLA.md"
"$CREW" close T6 | grep -q '实验总表没更新：.*不成对' || fail "块坏了应提示"
node -e 'if(require(process.argv[1]).tasks.T6.state!=="closed") process.exit(1)' "$CREW_DIR/crew.json" || fail "任务应已关闭"
cp "$T/good" "$X/VLA.md"; "$CREW" table >/dev/null; grep -q '^| T6 ' "$X/VLA.md" || fail "修好后补写"
[[ ! -e $CREW_DIR/.table.lock ]] || fail "锁应释放"
left=$(grep -l "{{" "$CREW_DIR"/tasks/*.md "$R"/*.md || true); [[ -z $left ]] || fail "有没填的占位符: $left"

echo "table: 全部通过"
