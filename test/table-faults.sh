#!/usr/bin/env bash
# 实验总表故障自测：T152-1 审查找到的问题，每类一段复现。用管道卡住程序，在指定的一步插进别的操作或中断它。
# 覆盖：1 写表时有人在改 / 2 关闭中断 / 3 表没写齐 / 4 缺项混过去 / 5 取代关系矛盾 / 6 重做中的任务留在表里的旧标记和新登记矛盾 /
# 7 对过的不重读，变了的看得出来。
# 用法：test/table-faults.sh <1-7>。各段互不依赖，test/run.sh 让它们并行。
[[ ${1:-} == [1-7] ]] || { echo "用法: test/table-faults.sh <1-7>"; exit 2; }
source "$(dirname "$0")/table-setup.sh"

mkdir "$X"; echo '# 总表' > "$O"
printf '# VLA\n\n| 任务 | 结果 |\n|---|---|\n| T7 | 旧结论 |\n| T8 | 旧结论 |\n' > "$X/VLA.md"
exp() { card "$1" 是; go "$1" >/dev/null; body "$1"; }                       # 建好、启动、正文填好，登记还空着
finish() { as $1 done >/dev/null && "$CREW" close "$1"; }
state() { sget "tasks['$1'].state" | tr -d '"'; }
until_ok() { for _ in $(seq 400); do if "$@"; then return 0; fi; sleep .02; done; fail "等不到：$*"; }
is_closed() { [[ $(state "$1") == closed ]]; }
row() { grep "^| $1 " "$X/VLA.md"; }
quiet() { local s; s=$("$CREW" status); ! grep -q '总表' <<<"$s"; }
warns() { local s; s=$("$CREW" status); grep '总表' <<<"$s" | grep -q "$1"; }

# 1. 程序读完表、还没写回时，有人在程序块外加了行、建了同名新分页：都要留下，程序的行也要写进去
part1() {
exp T3; regall T3 VLA; finish T3 >/dev/null
exp T4; regall T4 '新开：新组'
"$CREW" close T4 >/dev/null; rm "$X/新组.md"
reg T3 一句话结果 改过的结果
mkfifo "$X/ZZZ.md"; "$CREW" table > "$T/out" 2>&1 & p=$!
exec 9> "$X/ZZZ.md"                                                         # 程序读到 ZZZ 才放行：前面的 VLA 和总览已经读完
printf '\n| 任务 | 结果 |\n|---|---|\n| T40 | 人工新行 |\n' >> "$X/VLA.md"
printf '\n人工新写的现状\n' >> "$O"
printf '# 新组\n\n人工先建的页\n' > "$X/新组.md"
echo '# ZZZ' > "$T/zzz"; mv "$T/zzz" "$X/ZZZ.md"                            # 程序重读时是普通文件
echo '# ZZZ' >&9; exec 9>&-
wait "$p" || fail "有人同时在改时应重读后写完: $(cat "$T/out")"
row T40 | grep -q 人工新行 || fail "分页里人工新加的行被盖掉了"
grep -q 人工新写的现状 "$O" || fail "总览里人工新写的话被盖掉了"
grep -q 人工先建的页 "$X/新组.md" || fail "别人刚建的分页被盖掉了"
row T3 | grep -q 改过的结果 && grep -q '^| T4 ' "$X/新组.md" || fail "重读后程序的行也应写进去"
[[ -z $(ls "$CREW_DIR" "$X" | grep '\.tmp$' || true) ]] || fail "不应留下临时文件"
}

# 2. 没交付就关闭，关到一半被中断：别的进程重建表时也要标明未交付
part2() {
exp T20; regall T20 VLA T7
rm -f "$R/INDEX.md"                                                          # 关闭已经写进状态、正要写结论索引时被杀
echo 'const fs=require("fs"),p=require("path"); for (const k of ["appendFileSync","renameSync"]) { const f=fs[k]; fs[k]=(...a)=>{ if (a.slice(0,2).some(x=>/INDEX\.md$/.test(String(x)))) process.kill(process.pid,"SIGKILL"); return f(...a); }; }' > "$T/kill.cjs"
NODE_OPTIONS="--require $T/kill.cjs" "$CREW" close T20 >/dev/null 2>&1 && fail "应在写索引时被杀"
is_closed T20 && [[ ! -e $R/INDEX.md ]] || fail "应停在已关闭、索引没写的那一步"
"$CREW" table >/dev/null; row T20 | grep -q '未交付就关闭' || fail "中断后重建，丢了未交付标记: $(row T20)"
[[ $(grep -c '\*\*T20\*\*' "$R/INDEX.md") == 1 ]] || fail "没写完的结论索引应由下一条命令补上，只补一次"
}

# 3. 表没写齐：status 一直提醒，写齐才停
part3() {
exp T3; regall T3 VLA; finish T3 >/dev/null                                 # 先有一个程序块
quiet || fail "写齐时不应提醒: $("$CREW" status)"
exp T9; regall T9 VLA; cp "$X/VLA.md" "$T/good"
sed -i '/crew:end/d' "$X/VLA.md"; finish T9 | grep -q '实验总表没更新：.*不成对' || fail "块坏了应提示"
is_closed T9 || fail "块坏了任务也应关掉"
warns 不成对 || fail "块还坏着时 status 应提醒"
cp "$T/good" "$X/VLA.md"; warns T9 || fail "块修好但没重建时 status 应提醒 T9"
"$CREW" table >/dev/null; quiet && row T9 >/dev/null || fail "修好后应补写，不再提醒"
exp T10; regall T10 VLA; as T10 done >/dev/null
bash -c 'mkfifo "$CREW_DIR/EXPERIMENTS.md.$$.tmp"; exec "$1" close T10' _ "$CREW" >/dev/null 2>&1 & p=$!   # 分页写完、总览写之前停住
until_ok row T10 >/dev/null
kill -9 "$p"; wait "$p" 2>/dev/null || true; rm "$O".*.tmp
grep -q T10 "$O" && fail "这一步总览不应已写好"
warns T10 || fail "分页有、总览没有时 status 应提醒 T10"
touch -d '-65 seconds' "$CREW_DIR/.table.lock"; "$CREW" table >/dev/null
grep -q T10 "$O" && quiet || fail "重建后两处都应写齐"
}

# 4. 缺项不能混过去：派发后把卡上那一节清空或写乱；填的内容清洗后是空的。整节都没有的旧卡照常放行
part4() {
exp T21; C=$CREW_DIR/tasks/T21.md; cp "$C" "$T/card"
for v in '' 看情况; do
  sed "/^## 是不是实验\$/{n;s/.*/$v/}" "$T/card" > "$C"
  out=$(as T21 done 2>&1) && fail "卡上“是不是实验”写成“$v”时应拦"
  grep -q '是不是实验' <<<"$out" || fail "提示: $out"
done
"$CREW" close T21 >/dev/null; warns T21 || fail "卡没写清就关闭的，status 应提醒"
cp "$T/card" "$C"; regall T21 VLA; "$CREW" table >/dev/null; quiet || fail "补好卡和报告后不应再提醒"
row T21 | grep -q '未交付就关闭' || fail "卡后来才写清的，未交付标记也要在"
exp T22; regall T22 VLA
for v in '-->' '**' '|'; do
  reg T22 一句话结果 "$v"; out=$(as T22 done 2>&1) && fail "结果写成“$v”时应拦"
  grep -q '缺：一句话结果' <<<"$out" || fail "提示: $out"
done
regall T22 VLA; finish T22 >/dev/null
exp T23; sed -i '/^## 是不是实验$/,/^是$/d' "$CREW_DIR/tasks/T23.md"
finish T23 | grep -q '没写清是不是实验' || fail "整节都没有的卡应放行并提醒"
}

# 5. 取代关系：无条件互相取代、编号不存在、同一个写两遍都要拦；有任务但没进表的只提醒
part5() {
exp T5; exp T6
regall T5 VLA T999; out=$(as T5 done 2>&1) && fail "取代不存在的任务应拦"
grep -q 'T999' <<<"$out" || fail "提示: $out"
regall T5 VLA 'T7（只看A组）、T7（只看B组）'; out=$(as T5 done 2>&1) && fail "同一个任务写两遍应拦"
grep -q 'T7 写了两遍' <<<"$out" || fail "提示: $out"
regall T5 VLA T6; regall T6 VLA T5
as T5 done >/dev/null || fail "被取代的任务存在，应通过"
out=$(as T6 done 2>&1) && fail "对方已交付时，无条件互相取代应拦"
grep -q '互相取代' <<<"$out" || fail "提示: $out"
"$CREW" close T5 | grep -q 'T6 有这个任务，但还没进总表' || fail "有任务但没进表应说清"
grep -q '已被取代的旧实验.*T6' "$O" && fail "没进表的不应列成已被取代"
out=$(as T6 done 2>&1) && fail "对方已关闭时，无条件互相取代应拦"
regall T6 VLA 'T5（只看A组）'; finish T6 >/dev/null || fail "写了范围的应通过"
row T6 | grep -q 'T6 已被 T5 取代】' && row T5 | grep -q 'T5 已被 T6 取代：只看A组】' || fail "两边都应标出"
snap > "$T/s1"
for v in T5 T999 'T7（只看A组）、T7（只看B组）'; do                          # 关闭后才把报告改坏：不采用，保留原来的行，一直提醒
  regall T6 VLA "$v"; out=$("$CREW" table) && fail "取代写成“$v”时 crew table 应返回非零"
  grep -q '没写进总表：T6' <<<"$out" || fail "提示: $out"
  snap | cmp - "$T/s1" || fail "取代写成“$v”时表不应变"
  warns T6 || fail "取代写成“$v”时 status 应提醒"
done
grep -q T999 "$O" && fail "不存在的编号不应出现在总览"
regall T6 VLA; "$CREW" table >/dev/null && quiet || fail "改好后应写齐"
}

# 6. 重做中的任务，旧行和它标过的取代还留在表里：别的实验反过来取代它时要一起查；它自己重做不受自己的旧标记影响
part6() {
exp T1; regall T1 VLA; finish T1 >/dev/null
exp T2; regall T2 VLA T1; finish T2 >/dev/null; snap > "$T/s0"
row T1 | grep -q 'T1 已被 T2 取代】' || fail "T1 应标成已被 T2 取代"
same() { snap | cmp - "$T/s0" || fail "$1"; }
for t in T2 T1; do                                                         # 单个任务正常重做，登记没变
  go $t >/dev/null; "$CREW" table >/dev/null; same "$t 重做期间表不应变"
  finish $t >/dev/null || fail "$t 正常重做被误拦"
  same "$t 照原样重做完，表不应变"; quiet || fail "$t 正常重做完不应提醒"
done
go T2 >/dev/null; go T1 >/dev/null; regall T1 VLA T2                       # 两个都重做，T1 反过来取代 T2
out=$(as T1 done 2>&1) && fail "T2 的旧标记还在表里，T1 反过来取代它应拦"
grep -q 'T1 → T2 → T1' <<<"$out" && grep -q 'T2 .*旧标记' <<<"$out" || fail "提示要写明涉及哪些任务: $out"
"$CREW" close T1 | grep -q '没写进实验总表：T1：.*T1 → T2 → T1' || fail "没交付就关闭也不能写进去"
same "矛盾时表应保持上次的样子"; warns 'T1 → T2 → T1' || fail "矛盾没解决时 status 应提醒"
"$CREW" table >/dev/null && fail "矛盾没解决时 crew table 应返回非零"; same "重建也不应变"
out=$(as T2 done 2>&1) && fail "T1 已关闭并取代 T2，T2 照原样交付应拦"
regall T2 VLA; finish T2 >/dev/null || fail "T2 不再取代 T1，应通过"
row T2 | grep -q 'T2 已被 T1 取代】' && ! row T1 | grep -q '【crew' && quiet || fail "只应剩 T1 取代 T2: $(row T1; row T2)"
go T1 >/dev/null; go T2 >/dev/null; regall T1 VLA; regall T2 VLA T1; snap > "$T/s0"   # 再反过来，这次两边都改好了
as T1 done >/dev/null; as T2 done >/dev/null || fail "T1 已重新交付、不再取代 T2，T2 应通过"
"$CREW" close T2 | grep -q '没写进实验总表：T2' || fail "T1 还没关闭，旧标记还在，T2 先不写"
same "先关 T2 时表不应变"; warns T2 || fail "先关 T2 时 status 应提醒"
"$CREW" close T1 >/dev/null
row T1 | grep -q 'T1 已被 T2 取代】' && ! row T2 | grep -q '【crew' && quiet || fail "T1 关闭后应自动写齐: $(row T1; row T2)"
}

# 7. 表和报告对过一次，没变就不再逐份重读；该看出来的变化都看得出来
part7() {
reads() { reads_of status "$@"; }
reads_of() { CREW_COUNT_IO=$T/io node --require "$PKG/test/count-io.cjs" "$CREW" "$@" >/dev/null || fail "$*"; node -p "JSON.parse(fs.readFileSync(process.argv[1], 'utf8')).files.filter((f) => /^results\\/T/.test(f)).join(' ')" "$T/io"; rm "$T/io"; }
exp T1; regall T1 VLA; finish T1 >/dev/null; exp T2; regall T2 VLA T1; finish T2 >/dev/null
[[ -z $(reads) ]] && quiet || fail "关闭时写齐了，status 不应再读旧报告: $(reads)"
card T3 不是; go T3 >/dev/null; body T3; finish T3 >/dev/null; "$CREW" send coord 推一下 >/dev/null 2>&1 || true
[[ -z $(reads) ]] && quiet || fail "关的不是实验，不应重读: $(reads)"
reg T2 一句话结果 改过的结果
if [[ $(sget version) == 1 || -e $CREW_DIR/closed/tasks/T2.json ]]; then :; else warns 对不上 || fail "刚关闭的改了报告应看得出来"; fi
[[ $(reads --all) == *T1.md*T2.md* ]] && "$CREW" status --all | grep -q '总表和报告对不上' || fail "--all 应从头对"
"$CREW" table >/dev/null; row T2 | grep -q 改过的结果 && [[ -z $(reads) ]] || fail "crew table 应从头对，写齐后不再重读"
sed -i 's/改过的结果/手改的/' "$X/VLA.md"; warns 对不上 || fail "表被人改了应看得出来"; "$CREW" table >/dev/null; quiet || fail "重建后不应提醒"
exp T4; regall T4 VLA; as T4 done >/dev/null; reg T4 问题组 ''
"$CREW" close T4 | grep -q '没写进实验总表' || fail "登记被改坏应提示"
for i in 1 2; do "$CREW" decide "$i" --scope x >/dev/null; warns T4 || fail "没写进去的要一直提醒，搬走了也一样"; done
regall T4 VLA; "$CREW" table >/dev/null; quiet && [[ -z $(reads) ]] || fail "补好后不应再提醒"
# 交付、关闭一个实验只读它自己的报告，写出来的和从头算的一样
by() { CREW_TASK=$1 CREW_INSTANCE=$(sget "tasks['$1'].instance" | tr -d '"') reads_of done; }
same_as_full() { "$CREW" table | grep -q 没有变化 || fail "$1：只补一行的和从头算的不一样"; quiet || fail "$1：不应提醒"; }
exp T10; regall T10 新开：另一组 T2; [[ $(by T10) == results/T10.md ]] || fail "交付不应重读旧报告"
[[ $(reads_of close T10) == results/T10.md ]] || fail "关闭不应重读旧报告"; row T2 | grep -q 'T2 已被 T10 取代' || fail "旧行应标出"; same_as_full T10
# 取代的那个还没进表：记着，等它关闭时从头算，回头给它标上
exp T12; exp T11; regall T11 VLA T12; finish T11 | grep -q 'T12 有这个任务，但还没进总表' || fail "应说清"
regall T12 VLA; finish T12 >/dev/null; row T12 | grep -q 'T12 已被 T11 取代' || fail "后进表的旧任务应补标"; same_as_full T12
exp T13; regall T13 VLA; [[ $(by T13) == results/T13.md && $(reads_of close T13) == results/T13.md ]] || fail "都标上以后又只读自己的"; same_as_full T13
}

"part$1"
echo "table-faults 第 $1 段: 全部通过"
