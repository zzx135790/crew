#!/usr/bin/env bash
# crew 机制自测：用 cat 代替真实 agent（CREW_TEST_CLI=1），不消耗任何模型额度。
# 覆盖：spawn / done / 依据变更提醒 / reopen 保留上一轮报告 / close / 接续 spawn / GPU 重叠提醒 / 讨论组（协调会话发起、执行会话发起）。
set -euo pipefail
CREW="$(cd "$(dirname "$0")/.." && pwd)/bin/crew"
T=$(mktemp -d "${TMPDIR:-/tmp}/crew-mech.XXXXXX")
S="crew-mech-$$"
cleanup() { tmux kill-session -t "$S" 2>/dev/null || true; rm -rf "$T"; }
trap cleanup EXIT
fail() { echo "FAIL: $*"; exit 1; }
export CREW_TEST_CLI=1

git init -q "$T/repo"
git -C "$T/repo" checkout -q -b main
echo a > "$T/repo/f.txt"
mkdir -p "$T/repo/.agents/skills/demo-skill"
printf -- '---\nname: demo-skill\ndescription: 测试用项目级技能\n---\n步骤\n' > "$T/repo/.agents/skills/demo-skill/SKILL.md"
git -C "$T/repo" add f.txt .agents
git -C "$T/repo" -c user.name=t -c user.email=t@t commit -qm init

tmux new-session -d -s "$S" -n coord -c "$T" cat
P=$(tmux display -p -t "$S:coord" '#{pane_id}')
TMUX_PANE=$P "$CREW" init "$T/crew" --repo "$T/repo" --agent other >/dev/null
export CREW_DIR=$T/crew
sed -i 's/^## 用户硬约束与已否定方案$/&\n无/; s/^## 已作废，不要作为依据$/&\n无/' "$CREW_DIR/PROJECT.md"

card() {
  "$CREW" new "$1" 测试 >/dev/null
  sed -i 's/^## \(目标\|主线对应\|只做\|不做\|完成标准\|停下来问\)$/&\nx/' "$CREW_DIR/tasks/$1.md"
}
fill_report() {
  sed -i 's/^## \(结论\|覆盖与未覆盖\|改动位置\|证据\|决定归属\|自查\)$/&\n'"$2"'/' "$CREW_DIR/results/$1.md"
}
logq() { grep -c "$1" "$CREW_DIR/log.jsonl" || true; }

# 1. spawn + done
card T1
"$CREW" spawn T1 codex --gpu 0 | grep -q 已启动 || fail spawn
WT=$CREW_DIR/worktrees/T1
[[ -d $WT ]] || fail worktree
grep -q "CREW_TASK\|T1" "$CREW_DIR/tasks/T1.brief.md" || fail brief
if CREW_TASK=T1 "$CREW" done 2>/dev/null; then fail "空报告应被拒绝"; fi
fill_report T1 第一轮结论
echo b > "$WT/f.txt"
if CREW_TASK=T1 "$CREW" done 2>/dev/null; then fail "未提交改动应被拒绝"; fi
git -C "$WT" -c user.name=t -c user.email=t@t commit -qam r1
CREW_TASK=T1 "$CREW" done >/dev/null
[[ $(logq 'T1 交付') -ge 1 ]] || fail "交付通知"
grep 'T1 交付' "$CREW_DIR/log.jsonl" | grep -q '注意' && fail "依据未变时不应提醒"

# 2. 依据变更 → reopen 提示子会话 + 保留上一轮报告
echo "- 新约束" >> "$CREW_DIR/PROJECT.md"
"$CREW" status | grep -q 'PROJECT.md开工后改过' || fail "status 应显示依据变化"
"$CREW" reopen T1 补一处 >/dev/null
[[ -f $CREW_DIR/results/T1.r1.md ]] || fail "上一轮报告应另存为 T1.r1.md"
grep '打回' "$CREW_DIR/log.jsonl" | grep -q 'PROJECT.md 改过' || fail "打回消息应提示依据变化"
CREW_TASK=T1 "$CREW" done >/dev/null
grep 'T1 交付' "$CREW_DIR/log.jsonl" | tail -1 | grep -q '注意' && fail "reopen 已刷新依据，不应再提醒"

# 3. 依据在交付前变化 → 交付通知提醒协调会话
echo "- 又一条" >> "$CREW_DIR/tasks/T1.md"
"$CREW" reopen T1 再补 >/dev/null
echo "- 第三条" >> "$CREW_DIR/PROJECT.md"
CREW_TASK=T1 "$CREW" done >/dev/null
grep 'T1 交付' "$CREW_DIR/log.jsonl" | tail -1 | grep -q '注意：开工后 PROJECT.md 改过' || fail "交付通知应提醒依据变化"

# 4. GPU 重叠提醒
card T2
"$CREW" spawn T2 agy --readonly --gpu 0,1 | grep -q 'GPU 与未关闭的任务重叠：T1' || fail "GPU 重叠提醒"

# 5. close + 接续 spawn 沿用原分支
"$CREW" close T1 >/dev/null
"$CREW" spawn T1 codex | grep -q '第 2 次启动' || fail "接续 spawn"
[[ $(git -C "$WT" rev-parse --abbrev-ref HEAD) == crew/T1 ]] || fail "应沿用 crew/T1"
git -C "$WT" log --oneline | grep -q r1 || fail "应保留之前的提交"
grep -q '接续：这是 T1 的第 2 次启动' "$CREW_DIR/tasks/T1.brief.md" || fail "开工包应有接续说明"
node -e 'const s=require(process.argv[1]); if(s.tasks.T1.history.length!==1) process.exit(1)' "$CREW_DIR/crew.json" || fail "history"

# 6. 技能：目标平台有 → 写进开工包；没有 → 拒绝并清理 worktree
"$CREW" skills codex --grep demo | grep -q 'demo-skill — 测试用项目级技能' || fail "crew skills 应列出项目级技能"
card T3
sed -i 's/^## 技能（可选）$/&\n- demo-skill：第一步/' "$CREW_DIR/tasks/T3.md"
"$CREW" spawn T3 codex >/dev/null || fail "有技能时应能派发"
grep -q 'demo-skill.*（第一步）.*worktrees/T3/.agents/skills/demo-skill/SKILL.md' "$CREW_DIR/tasks/T3.brief.md" || fail "开工包应写明技能和 SKILL.md 路径"
card T4
sed -i 's/^## 技能（可选）$/&\nno-such-skill：随便/' "$CREW_DIR/tasks/T4.md"
out=$("$CREW" spawn T4 claude 2>&1) && fail "缺技能时应拒绝"
grep -q 'claude 上没有技能 no-such-skill；三个平台都没有' <<<"$out" || fail "缺技能提示: $out"
[[ ! -e $CREW_DIR/worktrees/T4 ]] || fail "拒绝后应清理 worktree"
git -C "$T/repo" rev-parse --verify --quiet refs/heads/crew/T4 >/dev/null && fail "拒绝后应删除分支"

# 7. 身份与目录：过期窗格号不能猜项目；开工包命令带前缀；只有 shell 的窗口不投递
out=$(env -u CREW_DIR TMUX_PANE=%999999 "$CREW" status 2>&1) && fail "过期窗格不应找到协作目录"
grep -q '找不到协作目录' <<<"$out" || fail "过期窗格提示: $out"
grep -q "CREW_DIR='$CREW_DIR' CREW_TASK=T3 crew send coord" "$CREW_DIR/tasks/T3.brief.md" || fail "开工包里的命令应带前缀"
tmux new-window -d -t "$S:" -n sh bash
SP=$(tmux display -p -t "$S:sh" '#{pane_id}')
# 等 bashrc（conda 初始化等，可能十几秒）跑完，窗格回到空闲提示符
SPID=$(tmux display -p -t "$S:sh" '#{pane_pid}')
idle=0; for _ in $(seq 120); do if pgrep -P "$SPID" >/dev/null; then idle=0; else idle=$((idle+1)); [[ $idle -ge 4 ]] && break; fi; sleep 0.5; done
TMUX_PANE=$SP "$CREW" init "$T/crew2" | grep -q '只有 shell' || fail "init 应提示协调窗口只有 shell"
out=$(CREW_DIR=$T/crew2 CREW_TASK=X "$CREW" send coord 'echo PWNED' 2>&1)
grep -q '只有 shell' <<<"$out" || fail "shell 窗口应排队: $out"
sleep 1
tmux capture-pane -p -t "$SP" | grep -q PWNED && fail "消息不应打进 shell"
kill "$(cat "$T/crew2/outbox/coord.flusher" 2>/dev/null)" 2>/dev/null || true

# 8. 讨论组：独立第 1 轮 → 自动开第 2 轮 → 成员关闭也能推进 → 协调会话派子 agent 写总结
"$CREW" new D1 测试议题 --discuss | grep -q 'crew discuss D1' || fail "议题卡"
out=$("$CREW" discuss D1 --members claude,codex 2>&1) && fail "议题卡没填应拒绝"
grep -q '议题卡还没写' <<<"$out" || fail "议题卡提示: $out"
sed -i 's/^## \(议题\|主线对应\|要产出\)$/&\nx/' "$CREW_DIR/tasks/D1.md"
out=$("$CREW" discuss D1 --members 'agy:gemini-4-carbon-high/high,claude' 2>&1) && fail "agy 后缀加 effort 应拒绝"
"$CREW" discuss D1 --members 'codex:gpt-6.3-astra/ultra,claude:opus/high,agy:gemini-4-carbon-high' | grep -q '由你派子 agent 写总结' || fail "总结由发起者负责"
grep -q 'summary.md' "$CREW_DIR/tasks/D1-B.brief.md" && fail "成员开工包不应让成员写总结"
out=$("$CREW" discuss D2 --members claude,codex --summary B 2>&1) && fail "--summary 应拒绝"
grep -q "CREW_TASK=D1-C crew done" "$CREW_DIR/tasks/D1-C.brief.md" || fail "成员开工包前缀"
DD=$CREW_DIR/discussions/D1
if CREW_TASK=D1-A "$CREW" done 2>/dev/null; then fail "没写发言应拒绝"; fi
echo 观点A > "$DD/r1-A.md"
CREW_TASK=D1-A "$CREW" done | grep -q '还在等 B、C' || fail "等待其他成员"
echo 观点B > "$DD/r1-B.md"; CREW_TASK=D1-B "$CREW" done >/dev/null
echo 观点C > "$DD/r1-C.md"; CREW_TASK=D1-C "$CREW" done | grep -q '全员已交齐' || fail "第 1 轮交齐"
[[ $(grep -c 'crew D1 第 2 轮' "$CREW_DIR/log.jsonl") -ge 3 ]] || fail "第 2 轮应发给 3 个成员"
grep '"to":"D1-A".*D1 第 2 轮' "$CREW_DIR/log.jsonl" | head -1 | grep -q 'r1-B.md r1-C.md' || fail "应列出其他成员的文件"
grep '"to":"D1-A".*D1 第 2 轮' "$CREW_DIR/log.jsonl" | head -1 | grep -q 'r1-A.md' && fail "不应把自己的文件发给自己"
"$CREW" status | grep -q '讨论 D1：第 2/2 轮' || fail "status 讨论进度"
out=$(CREW_TASK=D1-A "$CREW" discuss D1 --more 想加 2>&1) && fail "成员不能加轮"
"$CREW" discuss D1 --more 重点X | grep -q '共 3 轮' || fail "发言中加轮"
"$CREW" status | grep -q '讨论 D1：第 2/3 轮' || fail "加轮后进度"
"$CREW" send D1 用户插话 >/dev/null
[[ $(grep -c 'coord→D1 全体' "$CREW_DIR/log.jsonl") -ge 3 ]] || fail "广播给全体成员"
echo 回应A > "$DD/r2-A.md"; CREW_TASK=D1-A "$CREW" done >/dev/null
echo 回应B > "$DD/r2-B.md"; CREW_TASK=D1-B "$CREW" done >/dev/null
"$CREW" close D1-C >/dev/null   # 成员掉线：关掉后其余人交齐即推进
grep '"to":"D1-A".*D1 第 3 轮' "$CREW_DIR/log.jsonl" | grep -q '重点X.*这是最后一轮' || fail "追加的轮应带重点"
echo 再议A > "$DD/r3-A.md"; CREW_TASK=D1-A "$CREW" done >/dev/null
echo 再议B > "$DD/r3-B.md"; CREW_TASK=D1-B "$CREW" done >/dev/null
grep '"to":"coord".*crew D1 总结' "$CREW_DIR/log.jsonl" | grep -q '派一个子 agent.*discuss-summary.md' || fail "应请协调会话派子 agent 总结"
grep '"to":"D1-A".*crew D1\]' "$CREW_DIR/log.jsonl" | grep -q '发起讨论的会话' || fail "应告诉成员由发起者总结"
if CREW_TASK=D1-A "$CREW" done 2>/dev/null; then fail "成员在总结阶段 done 应拒绝"; fi
if "$CREW" done D1 2>/dev/null; then fail "总结没写应拒绝"; fi
printf '## 结论\n推荐甲\n## 共识\n无\n## 立场变化审计\n无改动\n## 分歧\nA 与 B\n## 提出的方法\n甲（A）\n## 需要用户决定的问题\n选甲还是乙\n' > "$DD/summary.md"
out=$("$CREW" done D1)
grep -q 'D1 讨论完成\] 推荐甲.*A=codex gpt-6.3-astra/ultra，B=claude opus/high，C=agy gemini-4-carbon-high' <<<"$out" || fail "讨论完成: $out"
grep -q 'crew discuss D1 --more' <<<"$out" || fail "完成时应提示可加轮"
grep -q '"to":"coord".*D1 讨论完成' "$CREW_DIR/log.jsonl" && fail "协调会话自己总结，不用给自己发通知"
"$CREW" discuss D1 --more 重点Y | grep -q '追加第 4 轮' || fail "完成后重开一轮"
[[ -f "$DD/summary.md" ]] && fail "旧总结应另存"
[[ -f "$DD/summary.before-r4.md" ]] || fail "旧总结另存位置"
grep '"to":"D1-B".*D1 第 4 轮' "$CREW_DIR/log.jsonl" | grep -q 'r3-A.md.*重点Y' || fail "重开轮的消息"
echo 四A > "$DD/r4-A.md"; CREW_TASK=D1-A "$CREW" done >/dev/null
echo 四B > "$DD/r4-B.md"; CREW_TASK=D1-B "$CREW" done >/dev/null
if "$CREW" done D1 2>/dev/null; then fail "重开后要重写总结"; fi
sed 's/推荐甲/改推荐乙/' "$DD/summary.before-r4.md" > "$DD/summary.md"
"$CREW" done D1 | grep -q 'D1 总结已更新\] 改推荐乙' || fail "重开后的完成提示"
"$CREW" discuss D1 --more 五 >/dev/null || fail "第 5 轮应允许"
out=$("$CREW" discuss D1 --more 六 2>&1) && fail "超过 5 轮应拒绝"
"$CREW" close D1 | grep -q '讨论 D1 已关闭' || fail "关闭讨论"
node -e 'const s=require(process.argv[1]); if(s.discussions.D1.phase!=="closed"||s.tasks["D1-A"].state!=="closed") process.exit(1)' "$CREW_DIR/crew.json" || fail "讨论和成员都应关闭"
out=$("$CREW" spawn D1 claude 2>&1) && fail "讨论编号不能再当任务号"

# 9. 执行会话开讨论：先申请、协调会话批准后自己启动、规模限制、成员不能再开、派子 agent 写总结、协调会话只收完成告知、关任务连带关讨论
card T9
"$CREW" spawn T9 claude --readonly >/dev/null
grep -q "CREW_TASK=T9 crew discuss T9-D1" "$CREW_DIR/tasks/T9.brief.md" || fail "任务开工包应有讨论组一节"
out=$(CREW_TASK=T9 "$CREW" new X-D1 议题 --discuss 2>&1) && fail "编号不挂在自己任务下应拒绝"
out=$(CREW_TASK=T9 "$CREW" new T9-X 议题 2>&1) && fail "执行会话只能建讨论议题卡"
CREW_TASK=T9 "$CREW" new T9-D1 子议题 --discuss >/dev/null
sed -i 's/^## \(议题\|主线对应\|要产出\)$/&\nx/' "$CREW_DIR/tasks/T9-D1.md"
out=$(CREW_TASK=T9 "$CREW" discuss T9-D1 --members claude,codex,agy,claude 2>&1) && fail "超过 3 个成员应拒绝"
out=$(CREW_TASK=T9 "$CREW" discuss T9-D1 --members claude,codex --rounds 6 2>&1) && fail "超过 5 轮应拒绝"
CREW_TASK=T9 "$CREW" discuss T9-D1 --members codex,claude | grep -q '已向协调会话申请' || fail "执行会话应先申请"
grep '"to":"coord"' "$CREW_DIR/log.jsonl" | grep -q 'T9 申请开讨论\] T9-D1.*--approve' || fail "协调会话应收到申请"
[[ -e "$CREW_DIR/tasks/T9-D1-A.brief.md" ]] && fail "批准前不应启动成员"
"$CREW" status | grep -q '讨论 T9-D1（T9 发起）：等你批准' || fail "status 应显示待批准"
out=$(CREW_TASK=T9 "$CREW" discuss T9-D1 --members codex,claude 2>&1) && fail "等批准时不能启动"
out=$(CREW_TASK=T9 "$CREW" discuss T9-D1 --approve 2>&1) && fail "执行会话不能自己批准"
out=$("$CREW" discuss T9-D1 --reject 2>&1) && fail "驳回要写原因"
"$CREW" discuss T9-D1 --reject 先查文献 >/dev/null
grep '"to":"T9".*T9-D1 不批准\] 先查文献' "$CREW_DIR/log.jsonl" >/dev/null || fail "驳回原因应发给发起者"
CREW_TASK=T9 "$CREW" discuss T9-D1 --members codex,claude | grep -q '已向协调会话申请' || fail "驳回后可重新申请"
"$CREW" discuss T9-D1 --approve | grep -q '已批准' || fail "批准"
grep '"to":"T9".*T9-D1 已批准\].*--members codex,claude --rounds 2' "$CREW_DIR/log.jsonl" >/dev/null || fail "批准消息应带启动命令"
out=$(CREW_TASK=T9 "$CREW" discuss T9-D1 --members codex,claude,agy 2>&1) && fail "和批准的成员不一致应拒绝"
CREW_TASK=T9 "$CREW" discuss T9-D1 --members codex,claude | grep -q '由你派子 agent 写总结' || fail "批准后由发起者启动"
out=$(CREW_TASK=T9-D1-A "$CREW" discuss T9-D1-A-D1 --members codex,claude 2>&1) && fail "成员不能再开讨论"
grep -q '成员不能再开讨论' <<<"$out" || fail "递归提示: $out"
out=$(CREW_TASK=T9 "$CREW" close T1 2>&1) && fail "执行会话不能关别的任务"
CREW_TASK=T9-D1-A "$CREW" ask 背景是什么
grep -q '"to":"T9".*T9-D1-A 提问' "$CREW_DIR/log.jsonl" || fail "成员提问应发给发起者"
DD9=$CREW_DIR/discussions/T9-D1
if CREW_TASK=T9 "$CREW" done T9-D1 2>/dev/null; then fail "发言没结束不能交总结"; fi
for r in 1 2; do for L in A B; do echo "r$r$L" > "$DD9/r$r-$L.md"; CREW_TASK=T9-D1-$L "$CREW" done >/dev/null; done; done
grep '"to":"T9".*T9-D1 总结' "$CREW_DIR/log.jsonl" | grep -q '派一个子 agent' || fail "应请发起者派子 agent 写总结"
grep '"to":"T9-D1-A".*crew T9-D1\]' "$CREW_DIR/log.jsonl" | grep -q '发起讨论的会话' || fail "应告诉成员由发起者总结"
if CREW_TASK=T9-D1-A "$CREW" done 2>/dev/null; then fail "成员不能交总结"; fi
grep '"to":"T9".*T9-D1 总结' "$CREW_DIR/log.jsonl" | grep -q 'crew discuss T9-D1 --more' || fail "应提示发起者可加轮"
out=$("$CREW" discuss T9-D1 --more 协调插手 2>&1) && fail "非发起者不能加轮"
CREW_TASK=T9 "$CREW" discuss T9-D1 --more 讲清代价 | grep -q '追加第 3 轮' || fail "发起者加轮"
grep '"to":"T9-D1-A".*T9-D1 第 3 轮' "$CREW_DIR/log.jsonl" | grep -q '讲清代价' || fail "加轮消息应带重点"
for L in A B; do echo "r3$L" > "$DD9/r3-$L.md"; CREW_TASK=T9-D1-$L "$CREW" done >/dev/null; done
[[ $(grep -c '"to":"T9".*T9-D1 总结' "$CREW_DIR/log.jsonl") -ge 2 ]] || fail "加的轮结束后再请发起者总结"
printf '## 结论\n推荐乙\n## 共识\n无\n## 立场变化审计\n无改动\n## 分歧\n无\n## 提出的方法\n乙（B）\n## 需要用户决定的问题\n无\n' > "$DD9/summary.md"
CREW_TASK=T9 "$CREW" done T9-D1 >/dev/null
grep '"to":"coord"' "$CREW_DIR/log.jsonl" | grep -q 'T9-D1 讨论完成\] T9 发起｜推荐乙' || fail "协调会话应收到完成告知"
"$CREW" status | grep -q '讨论 T9-D1（T9 发起）：已完成' || fail "status 应显示发起者"
CREW_TASK=T9 "$CREW" new T9-D2 再议 --discuss >/dev/null
sed -i 's/^## \(议题\|主线对应\|要产出\)$/&\nx/' "$CREW_DIR/tasks/T9-D2.md"
out=$(CREW_TASK=T9 "$CREW" discuss T9-D2 --members codex,claude 2>&1) && fail "上一个讨论没关不能再开"
"$CREW" close T9 | grep -q '讨论 T9-D1 已关闭' || fail "关任务应连带关它发起的讨论"
node -e 'const s=require(process.argv[1]); if(s.tasks["T9-D1-B"].state!=="closed") process.exit(1)' "$CREW_DIR/crew.json" || fail "讨论成员应已关闭"

echo "mechanics: 全部通过"
