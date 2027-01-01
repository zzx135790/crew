#!/usr/bin/env bash
# crew 机制自测：用 cat 代替真实 agent（CREW_TEST_CLI=1），不消耗任何模型额度。
# 覆盖：spawn / done / 依据变更提醒 / reopen 保留上一轮报告 / close / 接续 spawn / GPU 重叠提醒 / 讨论组（协调会话发起、执行会话发起）/ 路线负责人层级 / 决定账本与原话核对 / 结论索引。
# 用法：test/mechanics.sh [basic|discuss|question|subdiscuss|levels|numbers|grants|archive|direction|direction2|direction3|direction4|rules|roles|coord|coordgate|names|send|preflight]；不带参数按顺序全跑。各段互不依赖，npm test 用 test/run.sh 并行跑。
set -euo pipefail
ONLY=${1:-}
case $ONLY in ''|basic|discuss|question|subdiscuss|levels|numbers|grants|archive|direction|direction2|direction3|direction4|rules|roles|coord|coordgate|names|send|preflight) ;; *) echo "没有这一段: $ONLY"; exit 2;; esac
part() { [[ -z $ONLY || $ONLY == "$1" ]]; }
CREW="$(cd "$(dirname "$0")" && pwd)/with-kind.sh"   # spawn 没写类型时补一个，其余原样交给 bin/crew
source "$(dirname "${BASH_SOURCE[0]}")/tmux-isolate.sh"
T=$(mktemp -d "${TMPDIR:-/tmp}/crew-mech.XXXXXX")
S="crew-mech-$$"
cleanup() { for s in "$S" "$S-b"; do tmux kill-session -t "=$s" 2>/dev/null || true; done; rm -rf "$T" "$TMUX_TMPDIR" "$TEST_HOME"; }
trap cleanup EXIT
fail() { echo "FAIL: $*"; exit 1; }
export CREW_TEST_CLI=1
unset CREW_TASK CREW_DIR CREW_INSTANCE CREW_HANDOFF CLAUDE_CODE_SESSION_ID CODEX_THREAD_ID ANTIGRAVITY_CONVERSATION_ID   # 在 crew 子会话里跑测试时，不要继承它的身份

git init -q "$T/repo"
git -C "$T/repo" checkout -q -b main
echo a > "$T/repo/f.txt"
mkdir -p "$T/repo/.agents/skills/demo-skill"
printf -- '---\nname: demo-skill\ndescription: 测试用项目级技能\n---\n步骤\n' > "$T/repo/.agents/skills/demo-skill/SKILL.md"
git -C "$T/repo" add f.txt .agents
git -C "$T/repo" -c user.name=t -c user.email=t@t commit -qm init

tmux -f /dev/null new-session -d -s "$S" -n coord -c "$T" cat
own_tmux "$S"
P=$(tmux display -p -t "$S:coord" '#{pane_id}')
TMUX_PANE=$P "$CREW" init "$T/crew" --repo "$T/repo" --agent other >/dev/null
export CREW_DIR=$T/crew
sed -i 's/^## 用户硬约束与已否定方案$/&\n无/; s/^## 已作废，不要作为依据$/&\n无/; s/^## 主线待答问题$/&\n- 问1：哪种读出能用（U3）\n  - 现在知道：第一种能跑\n- 问2：换个物体还行不行/' "$CREW_DIR/PROJECT.md"
MAIN=(--for 问1 --then 就能定用哪种)

card() {
  "$CREW" new "$1" 测试 >/dev/null
  sed -i 's/^## \(目标\|主线对应\|只做\|不做\|完成标准\|停下来问\)$/&\nx/; s/^## 方向$/&\n不涉及/' "$CREW_DIR/tasks/$1.md"
}
fill_report() {
  sed -i 's/^## \(结论\|覆盖与未覆盖\|改动位置\|证据\|决定归属\|自查\)$/&\n'"$2"'/' "$CREW_DIR/results/$1.md"
}
# 长消息存成文件、日志里只有路径（路径长时常见）：检查时把全文接回那一行，写成普通文件（管道里 grep -q 提前退出会触发 pipefail）
logx() {
  python3 -c 'import os, re, sys
for l in open(sys.argv[1], encoding="utf-8"):
    l = l.rstrip("\n"); m = re.search(r"全文见 (\S+\.md)", l)
    print(l + (" " + open(m.group(1), encoding="utf-8").read().replace("\n", " ") if m and os.path.exists(m.group(1)) else ""))' "$CREW_DIR/log.jsonl" > "$T/log.x"
  echo "$T/log.x"
}
# 从 decide 的输出里取编号（不能直接找 U：临时目录名里也可能有）
uid() { sed -n 's/^已记入 .*：\(U[0-9][0-9]*\)。之后.*/\1/p'; }
# 读状态里的一项
dec() { node -e 'const s=require(process.argv[1]); console.log(JSON.stringify(eval("s."+process.argv[2])??null))' "$CREW_DIR/crew.json" "$1"; }
logq() { grep -c "$1" "$(logx)" || true; }

if part basic; then
# 1. spawn + done
card T1
"$CREW" spawn T1 codex --gpu 0 | grep -q 已启动 || fail spawn
WT=$CREW_DIR/worktrees/T1
[[ -d $WT ]] || fail worktree
grep -q "CREW_TASK\|T1" "$CREW_DIR/tasks/T1.brief.md" || fail brief
grep -q '^- 不运行 `tmux kill-server`' "$CREW_DIR/tasks/T1.brief.md" || fail "开工包应禁止 kill-server"
if CREW_TASK=T1 "$CREW" done 2>/dev/null; then fail "空报告应被拒绝"; fi
fill_report T1 第一轮结论
echo b > "$WT/f.txt"
if CREW_TASK=T1 "$CREW" done 2>/dev/null; then fail "未提交改动应被拒绝"; fi
git -C "$WT" -c user.name=t -c user.email=t@t commit -qam r1
CREW_TASK=T1 "$CREW" done >/dev/null
[[ $(logq 'T1 交付') -ge 1 ]] || fail "交付通知"
grep 'T1 交付' "$(logx)" | grep -q '注意' && fail "依据未变时不应提醒"

# 2. 依据变更 → reopen 提示子会话 + 保留上一轮报告
grep '只读这几节' "$CREW_DIR/tasks/T1.brief.md" | sed 's/。“用户硬约束”.*//' | grep -q '用户硬约束' && fail "必读清单不应再列硬约束"
grep -q '已原样抄在下面第 3 节' "$CREW_DIR/tasks/T1.brief.md" || fail "应注明硬约束抄在第 3 节"
sed -i 's/^## 用户硬约束与已否定方案$/&\n- 新硬约束/' "$CREW_DIR/PROJECT.md"
"$CREW" status | grep '^T1 ' | grep -q 'PROJECT.md开工后改过' || fail "改硬约束后，正在跑的任务应显示依据变了"
"$CREW" rebrief T1 >/dev/null
grep -q '^- 新硬约束$' "$CREW_DIR/tasks/T1.brief.md" || fail "rebrief 应抄进新硬约束"
printf '\n## 用户硬约束补充\n补充的一条\n' >> "$CREW_DIR/PROJECT.md"
"$CREW" rebrief T1 >/dev/null
grep '只读这几节' "$CREW_DIR/tasks/T1.brief.md" | sed 's/。“用户硬约束”.*//' | grep -q '“用户硬约束补充”' || fail "没抄进开工包的节仍要列进必读"
"$CREW" status | grep '^T1 ' | grep -q '开工后改过' && fail "rebrief 后依据应刷新"
echo "- 新约束" >> "$CREW_DIR/PROJECT.md"
"$CREW" status | grep -q 'PROJECT.md开工后改过' || fail "status 应显示依据变化"
"$CREW" reopen T1 补一处 >/dev/null
[[ -f $CREW_DIR/results/T1.r1.md ]] || fail "上一轮报告应另存为 T1.r1.md"
grep '打回' "$(logx)" | grep -q 'PROJECT.md 改过.*“用户硬约束”一节一起读' || fail "打回消息应提示依据变化"
CREW_TASK=T1 "$CREW" done >/dev/null
grep 'T1 交付' "$(logx)" | tail -1 | grep -q '注意' && fail "reopen 已刷新依据，不应再提醒"

# 3. 依据在交付前变化 → 交付通知提醒协调会话
echo "- 又一条" >> "$CREW_DIR/tasks/T1.md"
"$CREW" reopen T1 再补 >/dev/null
echo "- 第三条" >> "$CREW_DIR/PROJECT.md"
CREW_TASK=T1 "$CREW" done >/dev/null
grep 'T1 交付' "$(logx)" | tail -1 | grep -q '注意：开工后 PROJECT.md 改过' || fail "交付通知应提醒依据变化"

# 4. GPU 重叠提醒
card T2
"$CREW" spawn T2 agy --readonly --gpu 0,1 | grep -q 'GPU 与未关闭的任务重叠：T1' || fail "GPU 重叠提醒"

# 只读审查只提意见，原执行者处理小错，不重新交付。
card T1-rev
"$CREW" spawn T1-rev codex --readonly >/dev/null
grep -q '独立审查任务只读原件.*不再派审' "$CREW_DIR/tasks/T1-rev.brief.md" || fail "审查任务不可递归派审"
fill_report T1-rev "必须先改无，小错一处"
CREW_TASK=T1-rev "$CREW" done >/dev/null
"$CREW" close T1-rev >/dev/null
"$CREW" send T1 "修正一处小错，无需再 done" >/dev/null
echo c > "$WT/f.txt"
git -C "$WT" -c user.name=t -c user.email=t@t commit -qam small
rev=$(git -C "$WT" rev-parse --short HEAD)
CREW_TASK=T1 "$CREW" send up "小错已修 $rev" >/dev/null
[[ $(dec tasks.T1.rounds) == 3 ]] && grep -q "小错已修 $rev" "$(logx)" || fail "保持原交付轮次并回报提交号"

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
grep -q "CREW_DIR='$CREW_DIR' CREW_TASK=T3 crew send up" "$CREW_DIR/tasks/T3.brief.md" || fail "开工包里的命令应带前缀"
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

# 7b. 屏幕不可信：终端尺寸和窗格对不上（输入框画到屏幕外），马上改回来让对方重画；尺寸对、只是花屏（stale），排久了再重画。
# 重画后看清整个输入框是空的才投，否则继续排队、一个键都不发
cat > "$T/fake.mjs" <<'EOS'
import fs from 'node:fs';
const [got, kind] = process.argv.slice(2);
const real = process.stdout.rows, bar = '─'.repeat(40);
const box = { empty: '❯ ', stale: '❯ ', one: '❯ 用户的草稿', two: '❯ \r\n  用户的草稿' }[kind];
const screen = () => (process.stdout.rows > real ? '花屏' : box ? `${bar}\r\n${box}\r\n${bar}\r\n底栏` : '');
const draw = (t) => process.stdout.write(`\x1b[2J\x1b[H正文\r\n${t}`);
process.stdin.setRawMode(true);
process.stdin.on('data', (d) => fs.appendFileSync(got, d));
process.stdout.on('resize', () => draw(screen()));
draw(kind === 'stale' ? '❯ 旧消息 花屏' : screen()); fs.writeFileSync(`${got}.up`, '');
EOS
tty_of() { tmux display -p -t "$S:fake-$1" '#{pane_tty}'; }
want() { tmux display -p -t "$S:fake-$1" '#{pane_height} #{pane_width}'; }
waiting() { ls "$T/crew-$1/outbox/coord/" | grep -q .; }
kinds='empty one two blank stale'
for k in $kinds; do
  tmux new-window -d -t "$S:" -n "fake-$k" "node '$T/fake.mjs' '$T/got-$k' $k"
  for _ in $(seq 100); do [[ -e $T/got-$k.up ]] && break; sleep 0.1; done
  [[ $k == stale ]] || stty rows $(( $(want $k | cut -d' ' -f1) + 5 )) < "$(tty_of $k)"
  for _ in $(seq 50); do tmux capture-pane -p -t "$S:fake-$k" | grep -q 花屏 && break; sleep 0.1; done
  "$CREW" init "$T/crew-$k" --pane "$(tmux display -p -t "$S:fake-$k" '#{pane_id}')" --agent claude >/dev/null
  out=$(CREW_DIR=$T/crew-$k CREW_TASK=X "$CREW" send coord "消息-$k")
  if [[ $k == stale ]]; then grep -q '输入框里有没发出的文字' <<<"$out" || fail "应先排队: $out"; else grep -q '屏幕没画对' <<<"$out" || fail "尺寸不对应先重画: $out"; fi
done
for _ in $(seq 40); do waiting empty || break; sleep 0.5; done
grep -q '消息-empty' "$T/got-empty" || fail "重画后输入框是空的，应送达"
grep -q '"redraw"' "$T/crew-stale/log.jsonl" && fail "没排够时间不应重画"
B=$T/crew-stale/outbox/coord; f=$(ls "$B"); mv "$B/$f" "$B/$(( ${f%%-*} - 200000 ))-${f#*-}"
for _ in $(seq 40); do waiting stale || break; sleep 0.5; done
grep -q '消息-stale' "$T/got-stale" || fail "花屏排久了应重画后送达"
for k in $kinds; do
  [[ $(stty size < "$(tty_of $k)") == "$(want $k)" ]] || fail "终端尺寸应和窗格一致: $k"
  [[ $(grep -c '"type":"redraw".*"ok":true' "$T/crew-$k/log.jsonl") == 1 ]] || fail "应只重画一次: $k"
  [[ $k == empty || $k == stale ]] && continue
  [[ ! -e $T/got-$k ]] || fail "不该收到任何按键: $k $(cat "$T/got-$k")"
  waiting $k || fail "应继续排队: $k"
  kill "$(cat "$T/crew-$k/outbox/coord.flusher" 2>/dev/null)" 2>/dev/null || true
done

fi
if part send; then
# 回车被吞：字留在输入框里没发出去时，补按回车；确认发出去了才算送达，也不重复打字（2027-01-01 T241 停了近 11 小时）
# 假界面：前 eat 个回车只当换行；extra 是用户接着打的字；有 open 文件后回车才管用
cat > "$T/eat.mjs" <<'EOS'
import fs from 'node:fs';
const [got, eat, extra = '', hang = 0] = process.argv.slice(2);
const bar = '─'.repeat(40); let box = ''; let left = Number(eat);
const draw = () => process.stdout.write(`\x1b[2J\x1b[H正文\r\n${bar}\r\n❯ ${box}\r\n${bar}\r\n底栏`);
process.stdin.setRawMode(true);
let held = '';
process.stdin.on('data', (d) => {
  if (!+hang) return read(d.toString());
  // 卡住：先不显示，到时间再一起处理，混在文字里的回车不算
  if (!held) setTimeout(() => { box += held.replace(/\r/g, ''); held = ''; draw(); process.stdin.removeAllListeners('data'); process.stdin.on('data', (x) => read(x.toString())); }, +hang);
  held += d;
});
const read = (d) => {
  for (const c of d) {
    if (c !== '\r') { box += c; continue; }
    fs.appendFileSync(`${got}.keys`, 'E');
    if (left > 0 && !fs.existsSync(`${got}.open`)) { left--; if (extra && !box.endsWith(extra)) box += extra; continue; }
    if (box) fs.appendFileSync(got, `${box}\n`);
    box = '';
  }
  draw();
};
process.on('SIGUSR1', () => { box = ''; draw(); });
draw(); fs.writeFileSync(`${got}.up`, '');
EOS
long="$(printf '第%s项要写明计分单位和分母。' $(seq 12))"
eater() { # 名字 吞几个回车 [用户接着打的字]
  tmux new-window -d -t "$S:" -n "eat-$1" "exec node '$T/eat.mjs' '$T/eat-$1' $2 '${3:-}' ${4:-0}"
  for _ in $(seq 100); do [[ -e $T/eat-$1.up ]] && break; sleep 0.1; done
  "$CREW" init "$T/crew-$1" --pane "$(tmux display -p -t "$S:eat-$1" '#{pane_id}')" --agent codex >/dev/null
}
say() { CREW_DIR=$T/crew-$1 CREW_TASK=X "$CREW" send coord "$2"; }
count() { grep -c "\"type\":\"$2\"" "$T/crew-$1/log.jsonl" || true; }
empty() { ! ls "$T/crew-$1/outbox/coord/" | grep -q .; }
stop() { kill "$(cat "$T/crew-$1/outbox/coord.flusher" 2>/dev/null)" 2>/dev/null || true; }
for k in 'none 0' 'once 1' 'stuck 99' 'user 99 我还没说完'; do eater $k; done; eater hang 0 '' 7000
for k in none once stuck user hang; do say $k "$long" > "$T/out-$k" & done; wait
for k in none once hang; do # hang：界面卡得比等显示的时间还久，空框不能当成已发出
  grep -q '已送达' "$T/out-$k" || fail "$k 应送达: $(cat "$T/out-$k")"
  [[ $(wc -l < "$T/eat-$k") == 1 ]] || fail "$k 应只收到一条: $(cat "$T/eat-$k")"
  [[ $(count $k unsent) == 0 && $(count $k delivered) == 1 ]] || fail "$k 日志"
done
[[ $(cat "$T/eat-none.keys") == E ]] || fail "正常发出时不应多按回车"
[[ $(cat "$T/eat-once.keys") == EE ]] || fail "吞了一次应只补一次: $(cat "$T/eat-once.keys")"
for k in stuck user; do
  grep -q '还没发出去' "$T/out-$k" || fail "$k 不应报已送达: $(cat "$T/out-$k")"
  [[ $(count $k unsent) == 1 && $(count $k delivered) == 0 ]] && ! empty $k || fail "$k 没发出去不应记已送达"
  CREW_DIR=$T/crew-$k "$CREW" status | grep -q '在输入框里没发出去' || fail "$k 状态页应写明"
done
[[ $(cat "$T/eat-user.keys") == E ]] || fail "框里有用户接着打的字时不应替他按回车"
touch "$T/eat-stuck.open"; kill -USR1 "$(tmux display -p -t "$S:eat-user" '#{pane_pid}')" # 用户自己处理掉了
for k in stuck user; do
  for _ in $(seq 40); do empty $k && break; sleep 0.5; done
  empty $k && [[ $(count $k delivered) == 1 && $(count $k unsent) == 1 ]] || fail "$k 之后应送达"
  [[ ! -e $T/crew-$k/outbox/coord.typed ]] || fail "$k 送达后应清掉记号"
done
[[ $(wc -l < "$T/eat-stuck") == 1 ]] || fail "补按成功后应只有一条，不能重复打字"

# 框里留着没发出去的字时窗格换了进程：字没了，要重打
eater swap 99; say swap "$long" >/dev/null; stop swap
tmux respawn-pane -k -t "$S:eat-swap" "exec node '$T/eat.mjs' '$T/eat-swap2' 0"
for _ in $(seq 100); do [[ -e $T/eat-swap2.up ]] && break; sleep 0.1; done
CREW_DIR=$T/crew-swap CREW_TASK=X "$CREW" send coord 第二条 >/dev/null
[[ $(wc -l < "$T/eat-swap2") == 2 ]] || fail "换了进程应重打: $(cat "$T/eat-swap2")"

# 两条正文相同的通知同时排队，其中第一条先遇到未发送，之后由后台重试
eater same 99
sameText='同文日志样例'
say same "$sameText" > "$T/same-first.out"
say same "$sameText" > "$T/same-second.out"
[[ $(count same queued) == 2 && $(count same unsent) == 1 ]] || fail "同文样例应有两条队列记录和一次未发送"
[[ $(count same delivered) == 0 ]] || fail "解除阻塞前不应记为已投递"
touch "$T/eat-same.open"
for _ in $(seq 60); do empty same && [[ $(count same delivered) == 2 ]] && break; sleep 0.5; done
empty same && [[ $(count same delivered) == 2 ]] || fail "同文两条都应最终投递"
node --input-type=module - "$T/crew-same/log.jsonl" "$sameText" <<'NODE' || fail "同文消息缺少稳定关联或重试关联错误"
import fs from 'node:fs';
import assert from 'node:assert/strict';
const [file, text] = process.argv.slice(2);
const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse);
const events = lines.filter(e => ['queued', 'unsent', 'delivered'].includes(e.type) && e.to === 'coord' && e.text.includes(text));
const queued = events.filter(e => e.type === 'queued');
assert.equal(queued.length, 2);
assert.ok(queued.every(e => typeof e.queueId === 'string' && e.queueId.length > 0), 'queued needs queueId');
const ids = queued.map(e => e.queueId);
assert.equal(new Set(ids).size, 2, 'same text must keep distinct queue IDs');
const groups = ids.map(id => events.filter(e => e.queueId === id).map(e => e.type).sort());
assert.deepEqual(groups.sort((a, b) => a.join().localeCompare(b.join())), [
  ['delivered', 'queued'], ['delivered', 'queued', 'unsent'],
].sort((a, b) => a.join().localeCompare(b.join())), 'one retry must retain its message ID through delivery');
const legacy = { ts: '2027-01-01T00:00:00.000Z', type: 'queued', to: 'coord', text: 'legacy event without queueId' };
fs.appendFileSync(file, JSON.stringify(legacy) + '\n');
const legacyRead = fs.readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse).at(-1);
assert.deepEqual(legacyRead, legacy, 'old and new JSONL rows can be parsed together');
NODE

# 下级一直没收到：告诉上级，只说一次
card T1; "$CREW" spawn T1 codex --readonly >/dev/null
TP=$(dec tasks.T1.pane | tr -d '"')
node -e 'const f=process.argv[1],fs=require("fs"),s=JSON.parse(fs.readFileSync(f));delete s.tasks.T1.binding;s.tasks.T1.strictInstance=false;fs.writeFileSync(f,JSON.stringify(s))' "$CREW_DIR/crew.json"
tmux respawn-pane -k -t "$TP" "exec node '$T/eat.mjs' '$T/eat-T1' 99"
for _ in $(seq 100); do [[ -e $T/eat-T1.up ]] && break; sleep 0.1; done
CREW_TEST_UNSENT_MS=1000 TMUX_PANE=$P "$CREW" send T1 "$long" | grep -q '还没发出去' || fail "T1 应报没发出去"
told() { grep -c '"type":"queued","to":"coord".*T1 没收到消息' "$CREW_DIR/log.jsonl" || true; }
for _ in $(seq 40); do [[ $(told) -ge 1 ]] && break; sleep 0.5; done
sleep 7; [[ $(told) == 1 ]] || fail "应告诉上级一次: $(told)"
kill "$(cat "$CREW_DIR/outbox/T1.flusher" 2>/dev/null)" 2>/dev/null || true
fi
if part discuss; then
# 8. 讨论组：独立第 1 轮 → 自动开第 2 轮 → 成员关闭也能推进 → 协调会话派子 agent 写总结
"$CREW" new D1 测试议题 --discuss | grep -q 'crew discuss D1' || fail "议题卡"
out=$("$CREW" discuss D1 --members claude,codex 2>&1) && fail "议题卡没填应拒绝"
grep -q '议题卡还没写' <<<"$out" || fail "议题卡提示: $out"
sed -i 's/^## \(议题\|主线对应\|要产出\)$/&\nx/' "$CREW_DIR/tasks/D1.md"
out=$("$CREW" discuss D1 --members 'agy:gemini-4-carbon-high/high,claude' 2>&1) && fail "agy 后缀加 effort 应拒绝"
"$CREW" discuss D1 --members 'codex:gpt-6.3-astra/max,claude:opus/high,agy:gemini-4-carbon-high' | grep -q '由你派子 agent 写总结' || fail "总结由发起者负责"
grep -q 'summary.md' "$CREW_DIR/tasks/D1-B.brief.md" && fail "成员开工包不应让成员写总结"
out=$("$CREW" discuss D2 --members claude,codex --summary B 2>&1) && fail "--summary 应拒绝"
grep -q "CREW_TASK=D1-C crew done" "$CREW_DIR/tasks/D1-C.brief.md" || fail "成员开工包前缀"
grep -q '^- 不运行 `tmux kill-server`' "$CREW_DIR/tasks/D1-C.brief.md" || fail "成员开工包应禁止 kill-server"
DD=$CREW_DIR/discussions/D1
if CREW_TASK=D1-A "$CREW" done 2>/dev/null; then fail "没写发言应拒绝"; fi
echo 观点A > "$DD/r1-A.md"
CREW_TASK=D1-A "$CREW" done | grep -q '还在等 B、C' || fail "等待其他成员"
echo 观点B > "$DD/r1-B.md"; CREW_TASK=D1-B "$CREW" done >/dev/null
echo 观点C > "$DD/r1-C.md"; CREW_TASK=D1-C "$CREW" done | grep -q '全员已交齐' || fail "第 1 轮交齐"
[[ $(grep -c 'crew D1 第 2 轮' "$(logx)") -ge 3 ]] || fail "第 2 轮应发给 3 个成员"
grep '"to":"D1-A".*D1 第 2 轮' "$(logx)" | head -1 | grep -q 'r1-B.md r1-C.md' || fail "应列出其他成员的文件"
grep '"to":"D1-A".*D1 第 2 轮' "$(logx)" | head -1 | grep -q 'r1-A.md' && fail "不应把自己的文件发给自己"
"$CREW" status | grep -q '讨论 D1：第 2/2 轮' || fail "status 讨论进度"
out=$(CREW_TASK=D1-A "$CREW" discuss D1 --more 想加 2>&1) && fail "成员不能加轮"
"$CREW" discuss D1 --more 重点X | grep -q '共 3 轮' || fail "发言中加轮"
"$CREW" status | grep -q '讨论 D1：第 2/3 轮' || fail "加轮后进度"
"$CREW" send D1 用户插话 >/dev/null
[[ $(grep -c 'coord→D1 全体' "$(logx)") -ge 3 ]] || fail "广播给全体成员"
echo 回应A > "$DD/r2-A.md"; CREW_TASK=D1-A "$CREW" done >/dev/null
echo 回应B > "$DD/r2-B.md"; CREW_TASK=D1-B "$CREW" done >/dev/null
"$CREW" close D1-C >/dev/null   # 成员掉线：关掉后其余人交齐即推进
grep '"to":"D1-A".*D1 第 3 轮' "$(logx)" | grep -q '重点X.*这是最后一轮' || fail "追加的轮应带重点"
echo 再议A > "$DD/r3-A.md"; CREW_TASK=D1-A "$CREW" done >/dev/null
echo 再议B > "$DD/r3-B.md"; CREW_TASK=D1-B "$CREW" done >/dev/null
grep '"to":"coord".*crew D1 总结' "$(logx)" | grep -q '派一个子 agent.*discuss-summary.md' || fail "应请协调会话派子 agent 总结"
grep '"to":"D1-A".*crew D1\]' "$(logx)" | grep -q '发起讨论的会话' || fail "应告诉成员由发起者总结"
out=$(CREW_TASK=D1-A "$CREW" done 2>&1) && fail "成员在总结阶段 done 应拒绝"
grep -q '发言轮次已结束，总结由发起讨论的会话写' <<<"$out" || fail "应说清总结归谁写: $out"
if "$CREW" done D1 2>/dev/null; then fail "总结没写应拒绝"; fi
printf '## 结论\n推荐甲\n## 共识\n无\n## 立场变化审计\n无改动\n## 分歧\nA 与 B\n## 提出的方法\n甲（A）\n## 需要用户决定的问题\n选甲还是乙\n' > "$DD/summary.md"
out=$("$CREW" done D1)
grep -q 'D1 讨论完成\] 推荐甲.*A=codex gpt-6.3-astra/max，B=claude opus/high，C=agy gemini-4-carbon-high' <<<"$out" || fail "讨论完成: $out"
grep -q 'crew discuss D1 --more' <<<"$out" || fail "完成时应提示可加轮"
grep -q '"to":"coord".*D1 讨论完成' "$(logx)" && fail "协调会话自己总结，不用给自己发通知"
"$CREW" discuss D1 --more 重点Y | grep -q '追加第 4 轮' || fail "完成后重开一轮"
[[ -f "$DD/summary.md" ]] && fail "旧总结应另存"
[[ -f "$DD/summary.before-r4.md" ]] || fail "旧总结另存位置"
grep '"to":"D1-B".*D1 第 4 轮' "$(logx)" | grep -q 'r3-A.md.*重点Y' || fail "重开轮的消息"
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

fi
if part question; then
# 8b. 先定问法的讨论：第 1 轮只交问题，交齐后停下；定了问法再走 2 轮；执行会话申请、批准后改卡要拒绝
[[ -e $CREW_DIR/tasks/T1.md ]] || { card T1; "$CREW" spawn T1 codex >/dev/null; }
fill() { sed -i 's/^## \(议题\|主线对应\|要产出\)$/&\nx/' "$CREW_DIR/tasks/$1.md"; }
ask() { sed -i "s/^## 先定问法（可选）\$/&\n$2/" "$CREW_DIR/tasks/$1.md"; }
"$CREW" new D5 找新想法 --discuss >/dev/null; fill D5; ask D5 随便
out=$("$CREW" discuss D5 --members claude,codex 2>&1) && fail "先定问法认不出应拒绝"
grep -q '先定问法”一节写“是”' <<<"$out" || fail "先定问法提示: $out"
sed -i 's/^随便$/是/' "$CREW_DIR/tasks/D5.md"
out=$("$CREW" discuss D5 --members claude,codex --rounds 2 2>&1) && fail "先定问法不能写 --rounds 2"
out=$("$CREW" discuss D5 --members claude,codex)
grep -q '先定问法。第 1 轮每人只交问题' <<<"$out" || fail "启动提示: $out"
B=$CREW_DIR/tasks/D5-A.brief.md
grep -q '第 1 轮：只交问题，不交方案' "$B" || fail "开工包应只要问题"
grep -q '第 1 轮：独立思考' "$B" && fail "开工包不应再要方案"
grep -q '第 3 轮起' "$B" && grep -q '你第 2 轮的哪条推翻条件' "$B" && grep -q '## 改后的想法' "$B" || fail "后面几轮的格式"
grep -q '共 3 轮，第 1 轮交齐后停下' "$B" || fail "开工包轮数"
grep -q '{{' "$B" && fail "开工包有没填的占位: $(grep '{{' "$B")"
D5=$CREW_DIR/discussions/D5
echo 问A > "$D5/r1-A.md"; CREW_TASK=D5-A "$CREW" done >/dev/null
out=$("$CREW" discuss D5 --more 抢跑 2>&1) && fail "问法没交齐不能加轮"
grep -q '问法还没交齐' <<<"$out" || fail "抢跑提示: $out"
echo 问B > "$D5/r1-B.md"; CREW_TASK=D5-B "$CREW" done >/dev/null
grep '"to":"coord"' "$(logx)" | grep -q 'crew D5 问法\].*r1-A.md r1-B.md' || fail "应请发起者去定问法"
grep '"to":"coord"' "$(logx)" | grep -q 'crew D5 总结\]' && fail "定问法前不应请人写总结"
grep -q 'crew D5 第 2 轮\] ' "$(logx)" && fail "定问法前不应开第 2 轮"
"$CREW" status | grep -q '讨论 D5：问法交齐，等守门者定' || fail "status 应显示等定问法"
SUM='## 结论\n早交的草稿\n## 共识\n无\n## 立场变化审计\n无\n## 分歧\n无\n## 提出的方法\n无\n## 需要用户决定的问题\n无\n'
printf "$SUM" > "$D5/summary.md"
out=$("$CREW" done D5 2>&1) && fail "等定问法时不应收总结"
grep -q '还在等守门者定问法.*--more' <<<"$out" || fail "误交总结的提示: $out"
rm "$D5/summary.md"
out=$(CREW_TASK=D5-A "$CREW" done 2>&1) && fail "等定问法时成员 done 应拒绝"
grep -q '问法已经交了' <<<"$out" || fail "成员重复 done 的提示: $out"
out=$("$CREW" discuss D5 --more 怎么逼它去算)
grep -q '问法已发给讨论 D5 的成员，开始第 2/3 轮。第 3 轮交齐后会请你派人写总结' <<<"$out" || fail "发问法: $out"
grep '"to":"D5-A".*D5 第 2 轮\]' "$(logx)" | grep -q '问法定了：怎么逼它去算。现在是第 2/3 轮.*r1-B.md' || fail "第 2 轮消息应带问法"
grep '"to":"D5-A".*D5 第 2 轮\]' "$(logx)" | grep -q '这是最后一轮' && fail "第 2 轮不是最后一轮"
for r in 2 3; do for L in A B; do echo "r$r$L" > "$D5/r$r-$L.md"; CREW_TASK=D5-$L "$CREW" done >/dev/null; done; done
grep '"to":"D5-B".*D5 第 3 轮\]' "$(logx)" | grep -q '这是最后一轮' || fail "第 3 轮应自动开"
grep '"to":"coord"' "$(logx)" | grep -q 'crew D5 总结\].*全部 3 轮' || fail "第 3 轮后应请人总结"
"$CREW" status | grep -q '讨论 D5：总结中' || fail "status 应回到总结中"
"$CREW" discuss D5 --more 再讲清代价 | grep -q '追加第 4 轮（共 4 轮）' || fail "之后加轮只加一轮"
"$CREW" close D5 >/dev/null
# 问法没定时只剩一人：交齐前少一人、交齐后少一人，都告诉发起者收尾；关掉整组，草稿不进索引
for g in D7 D8; do
  "$CREW" new $g 找新想法 --discuss >/dev/null; fill $g; ask $g 是
  "$CREW" discuss $g --members claude,codex >/dev/null
  echo 问A > "$CREW_DIR/discussions/$g/r1-A.md"; CREW_TASK=$g-A "$CREW" done >/dev/null
  echo 问B > "$CREW_DIR/discussions/$g/r1-B.md"; files=r1-A.md   # D7 的 B 写了没交，不算交上来的
  if [[ $g == D8 ]]; then CREW_TASK=$g-B "$CREW" done >/dev/null; files='r1-A.md r1-B.md'; fi
  "$CREW" close $g-B >/dev/null
  grep '"to":"coord"' "$(logx)" | grep -q "crew $g 问法\].*交上来的问法：$files（在" || fail "$g 交上来的文件清单"
  out=$(CREW_TASK=$g-A "$CREW" done 2>&1) && fail "$g 只剩一人时成员 done 应拒绝"
  grep -q '这一组到此为止' <<<"$out" || fail "$g 成员重复 done 的提示: $out"
  grep '"to":"coord"' "$(logx)" | grep "crew $g 问法\]" | grep -q "只剩 1 个成员.*crew close $g" || fail "$g 只剩一人应请发起者收尾"
  grep "\"to\":\"$g-A\"" "$(logx)" | grep -q '这一组到此为止' || fail "$g 应告诉剩下的成员不用等"
  "$CREW" status | grep -q "讨论 $g：问法没定，成员不到两人" || fail "$g 的 status"
  out=$("$CREW" discuss $g --more 接着走 2>&1) && fail "$g 只剩一人不能接着走"
  grep -q "crew close $g" <<<"$out" || fail "$g 接着走的提示: $out"
  printf "$SUM" > "$CREW_DIR/discussions/$g/summary.md"
  "$CREW" close $g | grep -q '问法没定就关了，没有总结' || fail "$g 关闭提示"
  grep -q "$g" "$CREW_DIR/results/INDEX.md" 2>/dev/null && fail "$g 的草稿不应进结论索引"
  [[ -f $CREW_DIR/discussions/$g/summary.md ]] || fail "$g 的草稿应保留"
done
grep '"to":"D7-A"' "$(logx)" | grep -q '等守门者定' && fail "D7 只剩一人时不应让成员等"
# 写“不是”或留空都按平常的讨论
"$CREW" new D6 取舍 --discuss >/dev/null; fill D6; ask D6 不是
"$CREW" discuss D6 --members claude,codex | grep -q '已开始：2 轮，' || fail "写不是应照常 2 轮"
grep -q '第 1 轮：独立思考' "$CREW_DIR/tasks/D6-A.brief.md" || fail "平常讨论的开工包"
"$CREW" close D6 >/dev/null
# 执行会话申请
card T8; "$CREW" spawn T8 claude --readonly >/dev/null
CREW_TASK=T8 "$CREW" new T8-D1 找想法 --discuss >/dev/null; fill T8-D1; ask T8-D1 是
CREW_TASK=T8 "$CREW" discuss T8-D1 --members codex,claude >/dev/null
grep '"to":"coord"' "$(logx)" | grep -q 'T8 申请开讨论\] T8-D1.*先定问法：1 轮，定了再 2 轮' || fail "申请应写明先定问法"
"$CREW" discuss T8-D1 --approve >/dev/null
sed -i 's/^是$//' "$CREW_DIR/tasks/T8-D1.md"
out=$(CREW_TASK=T8 "$CREW" discuss T8-D1 --members codex,claude --rounds 1 2>&1) && fail "批准后改了先定问法应拒绝"
grep -q '批准后改过' <<<"$out" || fail "改卡提示: $out"
ask T8-D1 是
CREW_TASK=T8 "$CREW" discuss T8-D1 --members codex,claude --rounds 1 | grep -q '先定问法' || fail "照批准消息里的命令启动"
"$CREW" close T8 >/dev/null

fi
if part subdiscuss; then
# 9. 执行会话开讨论：先申请、协调会话批准后自己启动、规模限制、成员不能再开、派子 agent 写总结、协调会话只收完成告知、关任务连带关讨论
[[ -e $CREW_DIR/tasks/T1.md ]] || { card T1; "$CREW" spawn T1 codex >/dev/null; }   # 单独跑这一段时，补一个“别人的任务”
card T9
"$CREW" spawn T9 claude --readonly >/dev/null
grep -q "CREW_TASK=T9 crew discuss T9-D1" "$CREW_DIR/tasks/T9.brief.md" || fail "任务开工包应有讨论组一节"
DOC=$(grep -o '/[^ ]*references/discuss\.md' "$CREW_DIR/tasks/T9.brief.md" | head -1)
[[ -f $DOC ]] || fail "开工包应给出讨论组说明的路径: $DOC"
grep -q -- '--more' "$DOC" || fail "讨论组详细步骤应在 references/discuss.md"
grep -q -- '--more' "$CREW_DIR/tasks/T9.brief.md" && fail "开工包不应再带讨论组详细步骤"
out=$(CREW_TASK=T9 "$CREW" new X-D1 议题 --discuss 2>&1) && fail "编号不挂在自己任务下应拒绝"
out=$(CREW_TASK=T9 "$CREW" new T9-X 议题 2>&1) && fail "执行会话只能建讨论议题卡"
CREW_TASK=T9 "$CREW" new T9-D1 子议题 --discuss >/dev/null
sed -i 's/^## \(议题\|主线对应\|要产出\)$/&\nx/' "$CREW_DIR/tasks/T9-D1.md"
out=$(CREW_TASK=T9 "$CREW" discuss T9-D1 --members claude,codex,agy,claude 2>&1) && fail "超过 3 个成员应拒绝"
out=$(CREW_TASK=T9 "$CREW" discuss T9-D1 --members claude,codex --rounds 6 2>&1) && fail "超过 5 轮应拒绝"
CREW_TASK=T9 "$CREW" discuss T9-D1 --members codex,claude | grep -q '已向上级 coord 申请' || fail "执行会话应先申请"
grep '"to":"coord"' "$(logx)" | grep -q 'T9 申请开讨论\] T9-D1.*--approve' || fail "协调会话应收到申请"
[[ -e "$CREW_DIR/tasks/T9-D1-A.brief.md" ]] && fail "批准前不应启动成员"
"$CREW" status | grep -q '讨论 T9-D1（T9 发起）：等你批准' || fail "status 应显示待批准"
out=$(CREW_TASK=T9 "$CREW" discuss T9-D1 --members codex,claude 2>&1) && fail "等批准时不能启动"
out=$(CREW_TASK=T9 "$CREW" discuss T9-D1 --approve 2>&1) && fail "执行会话不能自己批准"
out=$("$CREW" discuss T9-D1 --reject 2>&1) && fail "驳回要写原因"
"$CREW" discuss T9-D1 --reject 先查文献 >/dev/null
grep '"to":"T9".*T9-D1 不批准\] 先查文献' "$(logx)" >/dev/null || fail "驳回原因应发给发起者"
CREW_TASK=T9 "$CREW" discuss T9-D1 --members codex,claude | grep -q "已向上级 coord 申请" || fail "驳回后可重新申请"
"$CREW" discuss T9-D1 --approve | grep -q '已批准' || fail "批准"
grep '"to":"T9".*T9-D1 已批准\].*--members codex,claude --rounds 2' "$(logx)" >/dev/null || fail "批准消息应带启动命令"
out=$(CREW_TASK=T9 "$CREW" discuss T9-D1 --members codex,claude,agy 2>&1) && fail "和批准的成员不一致应拒绝"
CREW_TASK=T9 "$CREW" discuss T9-D1 --members codex,claude | grep -q '由你派子 agent 写总结' || fail "批准后由发起者启动"
out=$(CREW_TASK=T9-D1-A "$CREW" discuss T9-D1-A-D1 --members codex,claude 2>&1) && fail "成员不能再开讨论"
grep -q '成员不能再开讨论' <<<"$out" || fail "递归提示: $out"
out=$(CREW_TASK=T9 "$CREW" close T1 2>&1) && fail "执行会话不能关别的任务"
CREW_TASK=T9-D1-A "$CREW" ask 背景是什么
[[ $(dec "asks.A1.to") == '"T9"' ]] || fail "普通提问应登记在讨论发起人名下"
grep -q '"to":"T9".*T9-D1-A 提问' "$(logx)" || fail "成员提问应发给发起者"
DD9=$CREW_DIR/discussions/T9-D1
if CREW_TASK=T9 "$CREW" done T9-D1 2>/dev/null; then fail "发言没结束不能交总结"; fi
for r in 1 2; do for L in A B; do echo "r$r$L" > "$DD9/r$r-$L.md"; CREW_TASK=T9-D1-$L "$CREW" done >/dev/null; done; done
grep '"to":"T9".*T9-D1 总结' "$(logx)" | grep -q '派一个子 agent' || fail "应请发起者派子 agent 写总结"
grep '"to":"T9-D1-A".*crew T9-D1\]' "$(logx)" | grep -q '发起讨论的会话' || fail "应告诉成员由发起者总结"
if CREW_TASK=T9-D1-A "$CREW" done 2>/dev/null; then fail "成员不能交总结"; fi
grep '"to":"T9".*T9-D1 总结' "$(logx)" | grep -q 'crew discuss T9-D1 --more' || fail "应提示发起者可加轮"
out=$("$CREW" discuss T9-D1 --more 协调插手 2>&1) && fail "非发起者不能加轮"
CREW_TASK=T9 "$CREW" discuss T9-D1 --more 讲清代价 | grep -q '追加第 3 轮' || fail "发起者加轮"
grep '"to":"T9-D1-A".*T9-D1 第 3 轮' "$(logx)" | grep -q '讲清代价' || fail "加轮消息应带重点"
for L in A B; do echo "r3$L" > "$DD9/r3-$L.md"; CREW_TASK=T9-D1-$L "$CREW" done >/dev/null; done
[[ $(grep -c '"to":"T9".*T9-D1 总结' "$(logx)") -ge 2 ]] || fail "加的轮结束后再请发起者总结"
printf '## 结论\n推荐乙\n## 共识\n无\n## 立场变化审计\n无改动\n## 分歧\n无\n## 提出的方法\n乙（B）\n## 需要用户决定的问题\n无\n' > "$DD9/summary.md"
CREW_TASK=T9 "$CREW" done T9-D1 >/dev/null || fail "交总结: $(CREW_TASK=T9 "$CREW" done T9-D1 2>&1)"
grep '"to":"coord"' "$(logx)" | grep -q 'T9-D1 讨论完成\].*T9 发起｜推荐乙' || fail "协调会话应收到完成告知: $(grep '"to":"coord"' "$(logx)" | tail -3)"
"$CREW" status | grep -q '讨论 T9-D1（T9 发起）：已完成' || fail "status 应显示发起者"
CREW_TASK=T9 "$CREW" new T9-D2 再议 --discuss >/dev/null
sed -i 's/^## \(议题\|主线对应\|要产出\)$/&\nx/' "$CREW_DIR/tasks/T9-D2.md"
out=$(CREW_TASK=T9 "$CREW" discuss T9-D2 --members codex,claude 2>&1) && fail "上一个讨论没关不能再开"
"$CREW" close T9 | grep -q '讨论 T9-D1 已关闭' || fail "关任务应连带关它发起的讨论"
node -e 'const s=require(process.argv[1]); if(s.tasks["T9-D1-B"].state!=="closed") process.exit(1)' "$CREW_DIR/crew.json" || fail "讨论成员应已关闭"

fi
if part levels; then
# 10. 层级：普通任务转负责人、负责人派下级、提问/交付/讨论申请走上级、上报、决定账本、原话核对、INDEX、撤销负责人
card T6
"$CREW" spawn T6 claude --readonly >/dev/null
card T5
"$CREW" spawn T5 claude --readonly >/dev/null
grep -q '你的上级是协调会话（coord）' "$CREW_DIR/tasks/T5.brief.md" || fail "开工包应写明上级"
grep -q '^## 8\.' "$CREW_DIR/tasks/T5.brief.md" && fail "普通任务开工包不应有负责人一节"
out=$(CREW_TASK=T5 "$CREW" new T5-1 子任务 2>&1) && fail "普通任务不能派下级"
out=$(CREW_TASK=T5 "$CREW" lead T6 2>&1) && fail "只有协调会话能设负责人"
"$CREW" lead T5 | grep -q 'T5 现在是路线负责人，已重写开工包' || fail "设负责人"
grep -q '^## 8\. 你是路线 T5 的负责人' "$CREW_DIR/tasks/T5.brief.md" || fail "负责人开工包应有第 8 节"
doc=$(grep -o '卡的“必读”写 [^，]*ideas.md' "$CREW_DIR/tasks/T5.brief.md" | sed 's/.*写 //'); [ -f "$doc" ] || fail "负责人开工包应写明想法流程的路径: $doc"
grep -q '先问守门者，它定了再动' "$CREW_DIR/tasks/T5.brief.md" || fail "负责人开工包应写想法上的事问谁"
for pass in lead rebrief; do
  if [[ "$pass" == rebrief ]]; then "$CREW" rebrief T5 >/dev/null; fi
  for rule in '审查任务本身不再派审' '不改下级分支' '等原执行者回报' 'T5-1-rev <平台> --kind review --readonly'; do
    grep -q -- "$rule" "$CREW_DIR/tasks/T5.brief.md" || fail "$pass 缺少审查边界 $rule"
  done
done
grep -q '下级和自己讨论的卡' "$CREW_DIR/tasks/T5.brief.md" || fail "负责人禁止事项应允许写下级的卡"
grep -q '只写 .*T5.md' "$CREW_DIR/tasks/T5.brief.md" && fail "负责人禁止事项不应只许写自己的报告"
grep '"to":"T5"' "$(logx)" | grep -q '角色变更\] 你现在是路线 T5 的负责人' || fail "应通知新负责人"
printf '\n## 路线 T5：分级\n在跑什么：x\n' >> "$CREW_DIR/PROJECT.md"
CREW_TASK=T5 "$CREW" new T5-1 子任务 >/dev/null || fail "负责人建下级卡"
sed -i 's/^## \(目标\|主线对应\|只做\|不做\|完成标准\|停下来问\)$/&\nx/; s/^## 方向$/&\n不涉及/' "$CREW_DIR/tasks/T5-1.md"
out=$(CREW_TASK=T5 "$CREW" new T8 别的 2>&1) && fail "负责人的下级编号须以 T5- 开头"
out=$(CREW_TASK=T5 "$CREW" new T5-D1-A 别的 2>&1) && fail "下级编号不能像讨论成员编号"
out=$(CREW_TASK=T5 "$CREW" spawn T6 claude 2>&1) && fail "负责人不能派别人的任务"
out=$(CREW_TASK=T5 "$CREW" spawn T5-1 claude --lead 2>&1) && fail "只有协调会话能 --lead"
CREW_TASK=T5 "$CREW" spawn T5-1 codex --readonly >/dev/null || fail "负责人派下级"
grep -q '你的上级是路线负责人 T5' "$CREW_DIR/tasks/T5-1.brief.md" || fail "下级开工包应写明上级"
grep '只读这几节' "$CREW_DIR/tasks/T5-1.brief.md" | grep -q '路线 T5：分级' || fail "下级应读本路线一节"
grep '只读这几节' "$CREW_DIR/tasks/T6.brief.md" | grep -q '路线 T5' && fail "直属任务不读别的路线"
"$CREW" status | grep -q '^T5-1 .*↳T5' || fail "status 显示上级"
"$CREW" status | grep -q '^T5 .*负责人' || fail "status 显示负责人"
CREW_TASK=T5-1 "$CREW" send up 理解回执X >/dev/null
grep -q '"to":"T5".*T5-1→T5\] 理解回执X' "$(logx)" || fail "send up 应发给负责人"
CREW_TASK=T5-1 "$CREW" ask 范围问题 要不要加 --rounds 3 还是不加 >/dev/null
grep -q '"to":"T5".*T5-1 提问\] 范围问题 要不要加 --rounds 3 还是不加' "$(logx)" || fail "提问应发给负责人，正文里的 --xxx 不能丢"
# 依据按节：改本路线一节只提醒本路线的任务
sed -i 's/^在跑什么：x$/在跑什么：y/' "$CREW_DIR/PROJECT.md"
"$CREW" status | grep '^T5-1 ' | grep -q 'PROJECT.md开工后改过' || fail "改本路线一节应提醒下级"
"$CREW" status | grep '^T6 ' | grep -q '开工后改过' && fail "改别的路线不应提醒直属任务"
"$CREW" status | grep '^T5 ' | grep -q '开工后改过' && fail "负责人改自己路线一节不应提醒它自己"
CREW_TASK=T5 "$CREW" rebrief T5-1 >/dev/null || fail "负责人重写下级开工包"
"$CREW" status | grep '^T5-1 ' | grep -q '开工后改过' && fail "rebrief 后依据应刷新"
out=$(CREW_TASK=T6 "$CREW" rebrief T5-1 2>&1) && fail "别的任务不能 rebrief"
# 下级的讨论申请：负责人批准；负责人可以上报给协调会话
CREW_TASK=T5-1 "$CREW" new T5-1-D1 子议题 --discuss >/dev/null
sed -i 's/^## \(议题\|主线对应\|要产出\)$/&\nx/' "$CREW_DIR/tasks/T5-1-D1.md"
CREW_TASK=T5-1 "$CREW" discuss T5-1-D1 --members codex,claude | grep -q '已向上级 T5 申请' || fail "下级的讨论申请应发给负责人"
grep -q '"to":"T5".*T5-1 申请开讨论\] T5-1-D1.*--escalate' "$(logx)" || fail "负责人应收到申请和上报提示"
grep '"to":"coord"' "$(logx)" | grep -q 'T5-1-D1' && fail "协调会话不应收到下级的申请"
"$CREW" status | grep -q '讨论 T5-1-D1（T5-1 发起）：等 T5 批准' || fail "status 显示等负责人批准"
out=$(CREW_TASK=T6 "$CREW" discuss T5-1-D1 --approve 2>&1) && fail "别的任务不能批"
out=$(CREW_TASK=T5 "$CREW" discuss T5-1-D1 --escalate 2>&1) && fail "上报要写原因"
CREW_TASK=T5 "$CREW" discuss T5-1-D1 --escalate 涉及主线 >/dev/null || fail "负责人上报"
grep -q '"to":"coord".*T5 上报讨论申请\] T5-1-D1' "$(logx)" || fail "上报应发给协调会话"
grep -q '"to":"T5-1".*T5-1-D1 已上报\] T5 把申请转给了 coord：涉及主线' "$(logx)" || fail "应告知发起者已上报"
out=$(CREW_TASK=T5 "$CREW" discuss T5-1-D1 --approve 2>&1) && fail "上报后负责人不再能批"
"$CREW" discuss T5-1-D1 --approve >/dev/null || fail "协调会话批准上报的申请"
grep -q '"to":"T5-1".*T5-1-D1 已批准\]' "$(logx)" || fail "批准发给发起者"
grep -q '"to":"T5".*T5-1-D1 已批准\] coord 批准了' "$(logx)" || fail "应告知上报的负责人"
CREW_TASK=T5-1 "$CREW" close T5-1-D1 >/dev/null || fail "发起者撤销讨论"
grep -q '"to":"coord".*T5-1-D1 申请已撤销\] T5-1 撤销了申请' "$(logx)" || fail "撤销应告知审批人"
CREW_TASK=T5-1 "$CREW" new T5-1-D2 再议 --discuss >/dev/null
sed -i 's/^## \(议题\|主线对应\|要产出\)$/&\nx/' "$CREW_DIR/tasks/T5-1-D2.md"
CREW_TASK=T5-1 "$CREW" discuss T5-1-D2 --members codex,claude >/dev/null
"$CREW" close T5-1-D2 >/dev/null || fail "协调会话撤销下级的申请"
grep -q '"to":"T5".*T5-1-D2 申请已撤销\] coord 撤销了 T5-1 的申请' "$(logx)" || fail "代撤销应以实际撤销者署名告知审批人"
grep -q '"to":"T5-1".*T5-1-D2 申请已撤销\] coord 撤销了 T5-1 的申请' "$(logx)" || fail "代撤销应告知发起者"
# 问用户 → 登记、置顶；负责人记账 → 通知提问者
CREW_TASK=T5-1 "$CREW" ask --user 要下载数据集吗 --consent "同意：T5-1 下载 X 数据集" | grep -q '已登记 Q1' || fail "登记用户问题"
grep -q '"to":"T5".*T5-1 问用户\] Q1：要下载数据集吗｜同意句：同意：T5-1 下载 X 数据集' "$(logx)" || fail "问用户应发给负责人"
"$CREW" status | head -2 | grep -q 'Q1（T5-1 问' || fail "status 应置顶待决问题"
out=$(CREW_TASK=T5 "$CREW" decide 随便 2>&1) && fail "decide 要写范围"
out=$(CREW_TASK=T5 "$CREW" decide 同意，下载吧 --for Q1 2>&1) && fail "不是光说同意的话，不能照抄同意句"
grep -q -- '--scope.*--no' <<<"$out" || fail "应提示写范围或用 --no: $out"
[[ $(grep -c '^## U' "$CREW_DIR/DECISIONS.md") -eq 0 ]] || fail "没记成就不应占编号"
CREW_TASK=T5 "$CREW" decide 同意，下载吧 --for Q1 --scope "同意：T5-1 下载 X 数据集" | grep -q '：U1' || fail "记账"
CREW_TASK=T5 "$CREW" decide $'同意下载\n上限 20 GPU·h' --scope 多行原话 >/dev/null
grep -q '^## U1 · .* · 记录：T5$' "$CREW_DIR/DECISIONS.md" && grep -q '^> 同意，下载吧$' "$CREW_DIR/DECISIONS.md" || fail "账本条目"
grep -q '"to":"T5-1".*Q1 用户已回答\] U1：「同意，下载吧」' "$(logx)" || fail "回答应通知提问者"
"$CREW" status | grep -q '待用户决定' && fail "回答后不再置顶"
out=$(CREW_TASK=T5 "$CREW" decide 再答 --for Q1 2>&1) && fail "已回答的问题不能再答"
CREW_TASK=T5-1 "$CREW" decide 用户说的话 --scope 测试 >/dev/null
grep -q '"to":"T5".*T5-1 记录用户决定\] U3：「用户说的话」' "$(logx)" || fail "普通任务记账应告知上级"
CREW_TASK=T5-1 "$CREW" decide "用户 --rounds 2 原话" --scope 测试 >/dev/null
grep -q '^> 用户 --rounds 2 原话$' "$CREW_DIR/DECISIONS.md" || fail "原话里的 --xxx 不能丢"
# --allow 只接受账本编号
card T7
out=$("$CREW" spawn T7 claude --allow 可以下载 2>&1) && fail "--allow 自由文字应拒绝"
out=$("$CREW" spawn T7 claude --allow U9 2>&1) && fail "--allow 不存在的编号应拒绝"
"$CREW" spawn T7 claude --readonly --allow U1 >/dev/null || fail "--allow U1"
grep -q 'U1「同意，下载吧」（范围：' "$CREW_DIR/tasks/T7.brief.md" || fail "开工包应写明授权原话和范围"
# 交付：「」原话核对，交付发给负责人；关闭后记进 INDEX.md
fill_report T5-1 '用户说「全部重跑」'
out=$(CREW_TASK=T5-1 "$CREW" done 2>&1) && fail "账本里没有的「」应拒绝"
grep -q '「全部重跑」' <<<"$out" || fail "应列出找不到的原话: $out"
sed -i 's/「全部重跑」/「同意：T5-1 下载 X 数据集」/' "$CREW_DIR/results/T5-1.md"
out=$(CREW_TASK=T5-1 "$CREW" done 2>&1) && fail "同意句是 agent 写的，不能当原话"
sed -i 's/「同意：T5-1 下载 X 数据集」/「同意， 下载吧」/' "$CREW_DIR/results/T5-1.md"
echo '用户原话「同意下载 / 上限 20 GPU·h」' >> "$CREW_DIR/results/T5-1.md"
CREW_TASK=T5-1 "$CREW" done >/dev/null || fail "账本里有的原话应通过"
grep -q '"to":"T5".*T5-1 交付\]' "$(logx)" || fail "交付应发给负责人"
grep '"to":"coord"' "$(logx)" | grep -q 'T5-1 交付' && fail "交付不应发给协调会话"
out=$(CREW_TASK=T6 "$CREW" close T5-1 2>&1) && fail "别的任务不能关"
CREW_TASK=T5 "$CREW" close T5-1 >/dev/null || fail "负责人关下级"
grep -q '^- .* \*\*T5-1\*\*（路线 T5）：用户说「同意， 下载吧」｜主线：x｜证据：用户说' "$CREW_DIR/results/INDEX.md" || fail "close 应记进 INDEX.md"
out=$(CREW_TASK=T5 "$CREW" close T5-1 2>&1) && fail "已关闭的不能再关"
[[ $(grep -c 'T5-1\*\*' "$CREW_DIR/results/INDEX.md") -eq 1 ]] || fail "INDEX 不应重复记"
# 撤销负责人：下级转给协调会话
CREW_TASK=T5 "$CREW" new T5-2 再派 >/dev/null
sed -i 's/^## \(目标\|主线对应\|只做\|不做\|完成标准\|停下来问\)$/&\nx/; s/^## 方向$/&\n不涉及/' "$CREW_DIR/tasks/T5-2.md"
CREW_TASK=T5 "$CREW" spawn T5-2 claude --readonly >/dev/null
out=$("$CREW" lead T5 --off) || fail "撤销负责人"
grep -q '下级 T5-2 转给你了' <<<"$out" || fail "撤销时只列运行中的下级: $out"
grep -q '"to":"T5-2".*上级变更\] T5 不再是路线负责人' "$(logx)" || fail "应通知下级换上级"
CREW_TASK=T5-2 "$CREW" send up 回执2 >/dev/null
grep -q '"to":"coord".*T5-2→coord\] 回执2' "$(logx)" || fail "撤销后 send up 应发给协调会话"
grep -q '^## 8\.' "$CREW_DIR/tasks/T5.brief.md" && fail "撤销后开工包不应有第 8 节"
grep -q '你的上级是协调会话（coord）' "$CREW_DIR/tasks/T5-2.brief.md" || fail "撤销后下级开工包应按新上级重写"
"$CREW" status | grep '^T5-2 ' | grep -q '开工后改过' && fail "撤销后下级依据应刷新"
# 关闭负责人：等它批的申请转给协调会话，下级被告知；负责人派 GPU 要有授权
"$CREW" lead T6 >/dev/null
CREW_TASK=T6 "$CREW" new T6-1 子任务 >/dev/null
sed -i 's/^## \(目标\|主线对应\|只做\|不做\|完成标准\|停下来问\)$/&\nx/; s/^## 方向$/&\n不涉及/' "$CREW_DIR/tasks/T6-1.md"
out=$(CREW_TASK=T6 "$CREW" spawn T6-1 claude --readonly --gpu 0 2>&1) && fail "负责人给下级 GPU 要有 --allow"
CREW_TASK=T6 "$CREW" spawn T6-1 claude --readonly >/dev/null
CREW_TASK=T6-1 "$CREW" new T6-1-D1 议题 --discuss >/dev/null
sed -i 's/^## \(议题\|主线对应\|要产出\)$/&\nx/' "$CREW_DIR/tasks/T6-1-D1.md"
CREW_TASK=T6-1 "$CREW" discuss T6-1-D1 --members codex,claude >/dev/null
"$CREW" close T6 | grep -q '等它批的讨论申请 T6-1-D1 转给了 coord' || fail "关负责人应转走待批申请"
grep -q '"to":"coord".*T6-1 申请开讨论\] （T6 已关闭，转给你批）T6-1-D1' "$(logx)" || fail "协调会话应收到转来的申请"
grep -q '"to":"T6-1".*上级变更\] T6 已关闭' "$(logx)" || fail "应告知下级"
"$CREW" discuss T6-1-D1 --approve >/dev/null || fail "协调会话批转来的申请"
grep -q '"to":"T6".*T6-1-D1 已批准' "$(logx)" && fail "不应给已关闭的负责人发告知"
# 当前范围超长提醒；init 提示会注入内容的钩子
seq -f '第%g行' 1 31 > "$T/lines"
sed -i "/^## 当前范围\$/r $T/lines" "$CREW_DIR/PROJECT.md"
"$CREW" status | grep -q '提醒：项目页“当前范围”有 31 行' || fail "当前范围超长应提醒"
mkdir -p "$T/home/.claude"
echo '{"hooks":{"UserPromptSubmit":[{"hooks":[{"type":"command","command":"node other-board.mjs hook"}]}]}}' > "$T/home/.claude/settings.json"
HOME=$T/home TMUX_PANE=$P "$CREW" init "$CREW_DIR" | grep -q 'UserPromptSubmit → node other-board.mjs hook' || fail "init 应提示注入钩子"
left=$(grep -l "{{" "$CREW_DIR"/tasks/*.brief.md || true); [[ -z $left ]] || fail "开工包里有没填的占位符: $left"

fi
if part numbers; then
# 11. 编号和问题：同意句、--no、一次答几个、补挂、--card 填号、spawn 查编号
for x in T35 T36 T37; do card $x; done
"$CREW" spawn T35 claude --readonly --lead >/dev/null & "$CREW" spawn T36 claude --readonly >/dev/null & "$CREW" spawn T37 claude --readonly >/dev/null & wait
CREW_TASK=T35 "$CREW" new T35-1 子任务 >/dev/null
sed -i 's/^## \(目标\|主线对应\|只做\|不做\|完成标准\|停下来问\)$/&\nx/; s/^## 方向$/&\n不涉及/' "$CREW_DIR/tasks/T35-1.md"
CREW_TASK=T35 "$CREW" spawn T35-1 claude --readonly >/dev/null
BG=$("$CREW" decide 背景 --scope 背景 | uid)   # 只供引用的一条
askq() { CREW_TASK=T35-1 "$CREW" ask --user "$1" --consent "同意：$1" | grep -o 'Q[0-9]*' | head -1; }
Qa=$(askq 下载甲); Qb=$(askq 下载乙); Qc=$(askq 下载丙); Qd=$(askq 下载丁); Qe=$(askq 下载戊)
U=$("$CREW" decide 先放着 --for "$Qa" --no | uid)
dec "decisions.$U.scope" | grep -q '没有同意' || fail "--no 应写明没有同意"
awk -v u="## $U " 'index($0,u)==1{p=1;next} /^## /{p=0} p' "$CREW_DIR/DECISIONS.md" > "$T/entry"
grep -q '同意：下载甲' "$T/entry" && fail "--no 不应抄同意句: $(cat "$T/entry")"
grep -q '没有同意' "$T/entry" || fail "账本里应写明没有同意"
card T32
out=$("$CREW" spawn T32 claude --readonly --allow "$BG,$U" 2>&1) && fail "没有同意的条目不能当授权"
grep -q "$U 记的是用户没有同意" <<<"$out" || fail "应因为没有同意被拒绝: $out"
out=$("$CREW" spawn T32 claude --readonly --allow "$BG," "$U" 2>&1) && fail "--allow 被空格拆开应拒绝"
out=$("$CREW" decide 不要 --no 2>&1) && fail "--no 要写清没同意什么"
U=$("$CREW" decide 不要下载己 --no --scope 下载己 | uid); [[ $(dec "decisions.$U.no") == true ]] && dec "decisions.$U.scope" | grep -q '没有同意.*下载己' || fail "没登记过的问题也能记成没有同意"
out=$("$CREW" spawn T32 claude --readonly --allow "$U" 2>&1) && fail "直接说不要的不能当授权"
U=$("$CREW" decide 都同意。 --for "$Qb,$Qc" | uid)
dec "decisions.$U.scope" | grep -q '同意：下载乙.*同意：下载丙' || fail "光说同意应抄两个问题的同意句"
[[ $(dec "questions.$Qb.answer")$(dec "questions.$Qc.answer") == "\"$U\"\"$U\"" ]] || fail "一次回答两个问题"
n=$(grep -c '^## U' "$CREW_DIR/DECISIONS.md")
out=$(CREW_TASK=T35 "$CREW" decide --for "$Qd" --as "$U" 2>&1) && fail "负责人不能用 --as"
out=$("$CREW" decide --for "$Qd" --as U999 2>&1) && fail "--as 只能挂到账本里已有的编号"
out=$("$CREW" decide 又一句 --for "$Qd" --as "$U" 2>&1) && fail "--as 不能带原话"
out=$("$CREW" decide --for "$Qd,$Qb" --as "$U" 2>&1) && fail "有一个答过就整条拒绝"
[[ $(dec "questions.$Qd.state") == '"open"' ]] || fail "被拒绝时不应改任何问题"
"$CREW" decide --for "$Qd,$Qe" --as "$U" | grep -q '没有新记决定' || fail "补挂"
[[ $(grep -c '^## U' "$CREW_DIR/DECISIONS.md") -eq $n ]] || fail "补挂不应新记条目"
dec "questions.$Qd" | grep -q "\"answer\":\"$U\".*补挂" || fail "问题上应写明是补挂"
"$CREW" status | grep -q '待用户决定' && fail "都答了就不再置顶"
# 复述同意句时改了数字，不算同意原句；参数看不准就整条拒绝，不改写原话
Qf=$(askq "最多 15 小时"); Qg=$(askq 甲); Qh=$(askq 乙)
n=$(grep -c '^## U' "$CREW_DIR/DECISIONS.md")
out=$("$CREW" decide "同意：最多 1.5 小时" --for "$Qf" 2>&1) && fail "改了数字不能照抄同意句"
out=$("$CREW" decide 暂缓 --no --for "$Qg" --for "$Qh" 2>&1) && fail "选项写两次应拒绝"
out=$("$CREW" decide 暂缓 --for "$Qg" --scope --no 2>&1) && fail "选项缺值应拒绝"
out=$("$CREW" decide 暂缓 --for "$Qg," --no 2>&1) && fail "编号列表残缺应拒绝"
out=$("$CREW" decide 现在使用 --card T32 格式 --scope 甲 2>&1) && fail "没用引号括起来的原话应拒绝"
grep -q '引号' <<<"$out" || fail "应提示用引号: $out"
[[ $(grep -c '^## U' "$CREW_DIR/DECISIONS.md") -eq $n ]] || fail "拒绝时不应记账"
"$CREW" decide 暂缓 --no --for "$Qg," "$Qh" >/dev/null || fail "Q1, Q2 被空格拆开应能接上"
[[ $(dec "decisions.U$((n + 1))") == *'"quote":"暂缓"'*"\"for\":\"$Qg,$Qh\""* ]] || fail "原话和问题编号: $(dec "decisions.U$((n + 1))")"
"$CREW" decide "同意：最多 15 小时。" --for "$Qf" >/dev/null || fail "同意句原样说一遍算同意"
# 编号：卡里写 U?，记账时填上；spawn 只自动带为这张卡记的那条
card T30
sed -i 's/^## 主线对应$/&\n依据 U?（背景见 '$BG'）/' "$CREW_DIR/tasks/T30.md"
out=$("$CREW" spawn T30 claude --readonly 2>&1) && fail "卡里还有 U? 不能派"
grep -q -- '--card T30' <<<"$out" || fail "应提示用 --card 填: $out"
out=$(CREW_TASK=T35 "$CREW" decide 可以 --scope 甲 --card T30 2>&1) && fail "负责人不能填别人的卡"
out=$(CREW_TASK=T36 "$CREW" decide 可以 --scope 甲 --card T30 2>&1) && fail "普通任务不能用 --card"
n=$(grep -c '^## U' "$CREW_DIR/DECISIONS.md")
out=$("$CREW" decide 可以 --scope 甲 --card T37 2>&1) && fail "在跑的任务不能用 --card"
card T31
out=$("$CREW" decide 可以 --scope 甲 --card T31 2>&1) && fail "卡里没有 U? 应拒绝"
[[ $(grep -c '^## U' "$CREW_DIR/DECISIONS.md") -eq $n ]] || fail "拒绝时不应占编号"
"$CREW" decide 可以，去下吧 --scope "T30 下载乙" --card T30 >/dev/null || fail "记账并填卡"
U=U$((n + 1))
grep -q "^依据 $U（背景见 $BG）$" "$CREW_DIR/tasks/T30.md" || fail "应把 U? 换成真编号: $(cat "$CREW_DIR/tasks/T30.md")"
out=$("$CREW" spawn T30 claude --readonly) || fail "填好后应能派"
grep -q "授权  $U（为这张卡记的，coord 记）：T30 下载乙" <<<"$out" || fail "spawn 应列出带了哪条授权: $out"
grep -q "$U「可以，去下吧」（范围：T30 下载乙）" "$CREW_DIR/tasks/T30.brief.md" || fail "开工包应自动带上为这张卡记的授权"
grep -q "$BG「" "$CREW_DIR/tasks/T30.brief.md" && fail "卡里引用的其他编号不能当授权"
[[ $(dec "tasks.T30.allow") == "\"$U\"" ]] || fail "只应带为这张卡记的那条"
sed -i 's/^## 主线对应$/&\n见 U998/' "$CREW_DIR/tasks/T31.md"
out=$("$CREW" spawn T31 claude --readonly 2>&1) && fail "卡里写了账本没有的编号应拒绝"
grep -q 'U998' <<<"$out" || fail "应指出是哪个编号: $out"
sed -i 's/^见 U998$/见 '$BG'/' "$CREW_DIR/tasks/T31.md"
"$CREW" spawn T31 claude --readonly | grep -q '授权  ' && fail "只在卡里引用不应带授权"
fi

if part grants; then
# 12. 派出时带哪几条授权：为别的卡记的不能用、接续换授权不叠加；记账、填卡一起成或一起不成
card T40
"$CREW" spawn T40 claude --readonly --lead >/dev/null
BG=$("$CREW" decide 背景 --scope 背景 | uid)
CREW_TASK=T40 "$CREW" new T40-3 要卡 >/dev/null
sed -i 's/^## \(目标\|主线对应\|只做\|不做\|完成标准\|停下来问\)$/&\nU?/; s/^## 方向$/&\n不涉及/' "$CREW_DIR/tasks/T40-3.md"
out=$(CREW_TASK=T40 "$CREW" spawn T40-3 claude --readonly --gpu 3 2>&1) && fail "负责人给下级 GPU 要有授权"
CREW_TASK=T40 "$CREW" decide 给它一张卡 --scope "T40-3 用 GPU 3" --card T40-3 >/dev/null || fail "负责人给自己的下级填卡"
U=$(dec "cardAllow['T40-3'][0]" | tr -d '"')
out=$(CREW_TASK=T40 "$CREW" spawn T40-3 claude --readonly --gpu 3 2>&1) && fail "填过卡不等于获准用卡，要写 --allow"
CREW_TASK=T40 "$CREW" spawn T40-3 claude --readonly --gpu 3 --allow "$U" | grep -q "授权  $U（--allow，T40 记）：T40-3 用 GPU 3" || fail "写了 --allow 应能用 GPU"
CREW_TASK=T40 "$CREW" close T40-3 >/dev/null
# 为别的卡记的不能拿来用；记给负责人的可以分给它的下级
CREW_TASK=T40 "$CREW" new T40-4 别的 >/dev/null
sed -i 's/^## \(目标\|主线对应\|只做\|不做\|完成标准\|停下来问\)$/&\nx/; s/^## 方向$/&\n不涉及/' "$CREW_DIR/tasks/T40-4.md"
out=$(CREW_TASK=T40 "$CREW" spawn T40-4 claude --readonly --allow "$U" 2>&1) && fail "为别的卡记的授权应拒绝"
grep -q "$U 是为 T40-3 记的" <<<"$out" || fail "应说明是为谁记的: $out"
"$CREW" close T40 >/dev/null
sed -i '0,/^x$/s//依据 U?/' "$CREW_DIR/tasks/T40.md"
"$CREW" decide 可以 --scope "这条路线用 GPU 3" --card T40 >/dev/null; L=$(dec "cardAllow.T40[0]" | tr -d '"')
"$CREW" spawn T40 claude --readonly --lead >/dev/null
CREW_TASK=T40 "$CREW" spawn T40-4 claude --readonly --gpu 3 --allow "$L" | grep -q "授权  $L" || fail "记给负责人的授权应能分给下级"
# 接续：换了新授权就只带新的；说不清旧的还算不算就停下；卡里删掉的不带
card T42
sed -i '0,/^x$/s//依据 U?/' "$CREW_DIR/tasks/T42.md"
"$CREW" decide 可以 --scope "8 小时" --card T42 >/dev/null; A=$(dec "cardAllow.T42[0]" | tr -d '"')
"$CREW" spawn T42 claude --readonly >/dev/null; "$CREW" close T42 >/dev/null
"$CREW" spawn T42 claude --readonly | grep -q "授权  $A（沿用上次" || fail "卡没变，接续应沿用"
"$CREW" close T42 >/dev/null
sed -i "s/^依据 $A\$/依据 U?/" "$CREW_DIR/tasks/T42.md"
"$CREW" decide 改成一小时 --scope "1 小时" --card T42 >/dev/null; B=$(dec "cardAllow.T42[0]" | tr -d '"')
out=$("$CREW" spawn T42 claude --readonly)
[[ $(dec "tasks.T42.allow") == "\"$B\"" ]] || fail "换了授权应只带新的: $(dec "tasks.T42.allow")"
grep -q "没有带上 $A" <<<"$out" || fail "没带上的旧授权应提醒: $out"
"$CREW" close T42 >/dev/null
sed -i "s/^依据 $B\$/&，再加 U?/" "$CREW_DIR/tasks/T42.md"
"$CREW" decide 可以 --scope "再加乙" --card T42 >/dev/null; C=$(dec "cardAllow.T42[0]" | tr -d '"')
out=$("$CREW" spawn T42 claude --readonly 2>&1) && fail "旧授权还在卡里又新记一条，应停下来问"
grep -q -- "--allow $B,$C" <<<"$out" || fail "应给出两种写法: $out"
"$CREW" spawn T42 claude --readonly --allow "$C" | grep -q "没有带上.*$B" || fail "写 --allow 漏了卡里的应提醒"
"$CREW" close T42 >/dev/null
sed -i "s/^依据 $B，再加 $C\$/只读/" "$CREW_DIR/tasks/T42.md"
out=$("$CREW" spawn T42 claude --readonly)
grep -q '授权  ' <<<"$out" && fail "卡里已经删掉的授权不应再带: $out"
grep -q "没有带上 $C（为这张卡记的，卡里没有它）" <<<"$out" || fail "应提醒没带: $out"
# 首次启动前连记两条、都还在卡里：要写明带哪条
card T44
sed -i '0,/^x$/s//依据 U?/' "$CREW_DIR/tasks/T44.md"
"$CREW" decide 可以 --scope "8 小时" --card T44 >/dev/null; A=$(dec "cardAllow.T44[0]" | tr -d '"')
sed -i "s/^依据 $A\$/旧授权 $A 已废止，改为 U?/" "$CREW_DIR/tasks/T44.md"
"$CREW" decide 改成一小时 --scope "1 小时" --card T44 >/dev/null; B=$(dec "cardAllow.T44[1]" | tr -d '"')
out=$("$CREW" spawn T44 claude --readonly 2>&1) && fail "卡里有两条待带的授权，应停下来问"
grep -q -- "--allow $A,$B" <<<"$out" || fail "应列出两条: $out"
# 上次用 --allow 带的：卡没变就沿用；卡改过、卡里没有它就不带
"$CREW" spawn T44 claude --readonly --allow "$BG" >/dev/null; "$CREW" close T44 >/dev/null
"$CREW" spawn T44 claude --readonly | grep -q "授权  $BG（沿用上次" || fail "卡没变应沿用上次的 --allow"
echo "- 本轮只读" >> "$CREW_DIR/tasks/T44.md"; "$CREW" reopen T44 只读 >/dev/null; "$CREW" close T44 >/dev/null
out=$("$CREW" spawn T44 claude --readonly)
[[ $(dec "tasks.T44.allow") == null ]] || fail "卡改过、卡里没有的旧授权不应再带: $out"
grep -q "没有带上 $BG（上次带过，卡里没有它）" <<<"$out" || fail "应提醒没带: $out"
# 旧版启动的任务没记启动时的卡：删掉授权后 rebrief 或 reopen 过，也不能再带上
card T45
for how in "rebrief T45" "reopen T45 只读"; do
  sed -i "0,/^x\$/s//依据 $BG/" "$CREW_DIR/tasks/T45.md"
  "$CREW" spawn T45 claude --readonly --allow "$BG" >/dev/null
  node -e 'const fs=require("fs"),f=process.argv[1],s=JSON.parse(fs.readFileSync(f));delete s.tasks.T45.cardAtSpawn;fs.writeFileSync(f,JSON.stringify(s,null,2))' "$CREW_DIR/crew.json"
  sed -i "s/^依据 $BG\$/只读/" "$CREW_DIR/tasks/T45.md"
  "$CREW" $how >/dev/null; "$CREW" close T45 >/dev/null
  out=$("$CREW" spawn T45 claude --readonly); "$CREW" close T45 >/dev/null
  [[ $(dec "tasks.T45.allow") == null ]] || fail "$how 之后，卡里删掉的旧授权不应再带: $out"
  grep -q "没有带上 $BG" <<<"$out" || fail "应提醒没带: $out"
done
# 上级换了：记给原负责人的授权不再适用，不带但能接续
sed -i "0,/^x\$/s//路线授权 $L/" "$CREW_DIR/tasks/T40-4.md"
"$CREW" close T40-4 >/dev/null; "$CREW" lead T40 --off >/dev/null
out=$("$CREW" spawn T40-4 claude --readonly) || fail "上级换了也应能接续"
grep -q "没有带上 $L（上次带过，是为 T40 记的）" <<<"$out" || fail "应提醒原负责人的授权没带: $out"
grep -q '还要的话' <<<"$out" && fail "不再适用的授权，不应建议用 --allow 再带: $out"
# 没同意的话不能填进卡；编号区间右边那个也要查
card T43
sed -i '0,/^x$/s//依据 U?/' "$CREW_DIR/tasks/T43.md"
out=$("$CREW" decide 暂缓 --scope 未同意，暂缓 --card T43 2>&1) && fail "没同意的话填进卡应拒绝"
grep -q -- '--no' <<<"$out" || fail "应提示用 --no: $out"
sed -i "0,/^x\$/s//见 $BG-U999/" "$CREW_DIR/tasks/T43.md"
# 占编号、写账本、填卡一起成或一起不成
n=$(grep -c '^## U' "$CREW_DIR/DECISIONS.md")
Qi=$("$CREW" ask --user 丙 --consent 同意：丙 | grep -o 'Q[0-9]*' | head -1); before=$(cat "$CREW_DIR/crew.json" "$CREW_DIR/DECISIONS.md" "$CREW_DIR/tasks/T43.md" | sha256sum)
if [[ $(id -u) -ne 0 ]]; then
  for f in DECISIONS.md tasks/T43.md tasks; do   # 最后一个：账本写完才失败，要能撤回
    chmod a-w "$CREW_DIR/$f"
    out=$("$CREW" decide 可以 --for "$Qi" --scope 甲 --card T43 2>&1) && fail "$f 写不进去应报错"
    chmod u+w "$CREW_DIR/$f"
    [[ $(cat "$CREW_DIR/crew.json" "$CREW_DIR/DECISIONS.md" "$CREW_DIR/tasks/T43.md" | sha256sum) == "$before" ]] || fail "$f 写不进去时，状态、账本、卡都不应变"
  done
fi
# 最后一步换状态文件失败：卡和账本都要还原
cat > "$T/boom.cjs" <<'JS'
const fs = require('fs'); const real = fs.renameSync;
fs.renameSync = (a, b) => { if (String(b).endsWith('/crew.json')) throw new Error('ENOSPC 模拟'); return real(a, b); };
JS
out=$(NODE_OPTIONS="--require $T/boom.cjs" "$CREW" decide 可以 --for "$Qi" --scope 甲 --card T43 2>&1) && fail "状态换不上应报错"
grep -q 'ENOSPC 模拟' <<<"$out" || fail "应是模拟的那个错: $out"
[[ $(cat "$CREW_DIR/crew.json" "$CREW_DIR/DECISIONS.md" "$CREW_DIR/tasks/T43.md" | sha256sum) == "$before" ]] || fail "状态换不上时，账本和卡应还原"
mkdir "$CREW_DIR/.state.lock"   # 先占住锁，让两个窗口都查完卡再一起往下走
("$CREW" decide 可以 --scope 甲 --card T43 >/dev/null 2>&1 && echo 成 >> "$T/won" || true) &
("$CREW" decide 可以 --scope 乙 --card T43 >/dev/null 2>&1 && echo 成 >> "$T/won" || true) &
sleep 1.5; rmdir "$CREW_DIR/.state.lock"; wait
[[ $(wc -l < "$T/won") -eq 1 && $(dec "cardAllow.T43.length") == 1 && $(grep -c '^## U' "$CREW_DIR/DECISIONS.md") -eq $((n + 1)) ]] || fail "同一处 U? 只能填一次"
ls "$CREW_DIR" "$CREW_DIR/tasks" | grep -E '\.(tmp|old)$' && fail "不应留下临时文件"
out=$("$CREW" spawn T43 claude --readonly 2>&1) && fail "编号区间右边那个不在账本里应拒绝"
grep -q U999 <<<"$out" || fail "应指出 U999: $out"
fi

if part archive; then
# 归档已结束的路线：原样移到 history/routes.md，拿不准就都不动
PJ=$CREW_DIR/PROJECT.md; H=$CREW_DIR/history/routes.md
for t in T50 T51 T52 T5; do card $t; "$CREW" spawn $t claude --readonly --lead >/dev/null; done
printf '\n## 路线 T5：另一条\n留着\n\n## 路线 T50：先结束的\n- 数 −0.7 点  \n```\n<!-- 代码 -->\n```\n\n\n## 路线 T51：晚结束的\n甲\n### 小节\n乙\n## 页尾\n留着' >> "$PJ"
cp "$PJ" "$T/p0"
same() { cmp -s "$PJ" "$1" || fail "$2：项目页不应变"; }
card T50-1 2>/dev/null; CREW_TASK=T50 "$CREW" spawn T50-1 claude --readonly >/dev/null
out=$("$CREW" close T50 --archive 2>&1) && fail "下级没关应拒绝"
grep -q '下级 T50-1 没关闭' <<<"$out" || fail "应指出没关的下级: $out"
CREW_TASK=T50-1 "$CREW" ask --user 要不要 >/dev/null; "$CREW" close T50-1 >/dev/null
out=$("$CREW" close T50 --archive 2>&1) && fail "问题没答应拒绝"
grep -q '问题 Q1 没答' <<<"$out" || fail "应指出没答的问题: $out"
[[ $(dec "tasks.T50.state") == '"running"' && ! -e $H ]] || fail "拒绝时不应关闭或移动"; same "$T/p0" 拒绝
"$CREW" decide 不要 --for Q1 --no >/dev/null
"$CREW" close T50 --archive | grep -q '路线 T50：先结束的”一节.*已原样移到' || fail "归档"
[[ $(dec "tasks.T50.state") == '"closed"' ]] || fail "应已关闭"
python3 - "$T/p0" "$PJ" "$H" <<'PY' || fail "移走的和留下的拼起来应与原来逐字节相同"
import sys
a, b, h = (open(p, 'rb').read() for p in sys.argv[1:])
i = a.index('## 路线 T50'.encode()); j = a.index('## 路线 T51'.encode())
sys.exit(0 if b == a[:i] + a[j:] and h.count(a[i:j]) == 1 else 1)
PY
out=$("$CREW" close T50 --archive 2>&1) && fail "已经移走的应报没有这一节"
grep -q '没有这一节' <<<"$out" || fail "应说没有这一节: $out"
"$CREW" spawn T50 claude --readonly --lead | grep -q '上次归档的在 .*history/routes.md' || fail "再启动时应指出归档在哪"
"$CREW" close T50 >/dev/null
# 中途出错：换不上、刚被别人改过，两边都还原；任务已关时说清楚，之后能补做
cp "$PJ" "$T/p1"; cp "$H" "$T/h1"
hook() { printf 'const fs = require("fs"), { linkSync: link, renameSync: ren, appendFileSync: add, readFileSync: rd } = fs, PJ = %s;\n%s\n' "'$PJ'" "$1" > "$T/hook.cjs"; }
hooked() { NODE_OPTIONS="--require $T/hook.cjs" "$CREW" "$@" 2>&1; }
hook 'fs.renameSync = (a, b) => { if (b === PJ) throw new Error("ENOSPC 模拟"); return ren(a, b); };'
out=$(hooked close T51 --archive) && fail "换不上应报错"
grep -q 'T51 已关闭，但项目页那一节没有移：ENOSPC 模拟' <<<"$out" || fail "应说清已关闭、没移: $out"
clean() { same "$T/p1" "$1"; cmp -s "$H" "$T/h1" || fail "$1：归档文件应还原"; [[ $(ls "$CREW_DIR/history" | wc -l) -eq $K ]] || fail "$1：不应多留文件"; }
K=$(ls "$CREW_DIR/history" | wc -l); [[ $K -eq 2 ]] || fail "应只有归档文件和 T50 移之前的整页"
clean 换不上
hook 'fs.linkSync = (a, b) => { add(PJ, "别人刚写的"); return link(a, b); };'
out=$(hooked close T51 --archive) && fail "核对前被改过应报错"
grep -q '刚被别的会话改过' <<<"$out" || fail "应说刚被改过: $out"
printf '别人刚写的' >> "$T/p1"; clean 核对前被改过
hook 'fs.linkSync = (a, b) => { link(a, b); fs.writeFileSync(PJ + ".x", rd(PJ)); ren(PJ + ".x", PJ); };'
out=$(hooked close T51 --archive) && fail "被整体替换过应报错"
clean 被整体替换过
# 备份名撞上已有的文件：报错，不删原有的
echo 原有的 > "$CREW_DIR/history/keep"; hook 'fs.linkSync = (a, b) => { ren(PJ.replace("PROJECT.md", "history/keep"), b); return link(a, b); };'
out=$(hooked close T51 --archive) && fail "备份名撞上应报错"
[[ $(cat "$CREW_DIR"/history/PROJECT.*.before-T51.*.md) == 原有的 ]] || fail "不应删掉不是自己建的文件"
rm "$CREW_DIR"/history/PROJECT.*.before-T51.*.md; clean 备份名撞上
# 换上前最后一刻、换上之后还有人往原来打开的那份里写：不丢，并且提醒
hook 'fs.renameSync = (a, b) => { if (b !== PJ) return ren(a, b); if (!fs.existsSync(PJ)) throw new Error("缺页"); add(PJ, "甲刚写的"); const f = fs.openSync(PJ, "a"); ren(a, b); fs.writeSync(f, "乙刚写的"); };'
out=$(hooked close T51 --archive) || fail "应移好: $out"
grep -q '注意：换页时别的会话正好在写' <<<"$out" || fail "应提醒有人在写: $out"
kept=$(sed -n 's/.*移之前的整页留在 \(.*\.md\)$/\1/p' <<<"$out")
[[ $(cat "$kept") == "$(cat "$T/p1")甲刚写的乙刚写的" ]] || fail "写进原来那份的内容应留着"
cp "$T/p1" "$PJ"; cp "$T/h1" "$H"
# 已关闭的补归档：不碰窗口（旧编号可能已经是别的任务的）；日志写不进去也算移好了
W51=$(dec "tasks.T5.window" | tr -d '"'); P51=$(dec "tasks.T5.pane" | tr -d '"')
node -e 'const fs=require("fs"),p=process.argv[1],s=JSON.parse(fs.readFileSync(p)); Object.assign(s.tasks.T51,{window:process.argv[2],pane:process.argv[3]}); fs.writeFileSync(p,JSON.stringify(s))' "$CREW_DIR/crew.json" "$W51" "$P51"
hook 'fs.appendFileSync = (p, ...r) => { if (String(p).endsWith("/log.jsonl")) throw new Error("ENOSPC 模拟"); return add(p, ...r); };'
hooked close T51 --archive | grep -q '已经移好，只是.*ENOSPC 模拟' || fail "已关闭的也能归档；换上之后出错只提醒"
tmux display -p -t "$P51" '#{pane_id}' | grep -q "$P51" || fail "补归档不应关窗口"
grep -q '^## 路线 T5：另一条$' "$PJ" && grep -q '^## 页尾$' "$PJ" || fail "别的节应留着"
[[ $(grep -c '^## 路线' "$H") -eq 2 && $(grep -c '^# 已结束的路线' "$H") -eq 1 ]] || fail "归档文件应只追加"
printf '\n## 路线 T52：没配对\n```\n## 不是标题\n' >> "$PJ"; cp "$PJ" "$T/p2"
out=$("$CREW" close T52 --archive 2>&1) && fail "边界拿不准应拒绝"
grep -q 拿不准这一节到哪里结束 <<<"$out" && [[ $(dec "tasks.T52.state") == '"running"' ]] || fail "拿不准时应不关闭: $out"; same "$T/p2" 拿不准
ls "$CREW_DIR" "$CREW_DIR/history" | grep -E '\.(tmp|lock|x)$' && fail "不应留下临时文件"
# “结论”一节太长只提醒，照常交付
fill_report T5 "$(printf '长%.0s' {1..601})"; CREW_TASK=T5 "$CREW" done > "$T/o" || fail "太长也应能交付"
grep -q '“结论”一节有 601 字' "$T/o" && [[ $(dec "tasks.T5.state") == '"done"' ]] || fail "应提醒并交付"
"$CREW" reopen T5 改短 >/dev/null; python3 - "$CREW_DIR/results/T5.md" <<'PY'
import sys; p = sys.argv[1]; s = open(p).read(); open(p, 'w').write(s.replace('长' * 601, '长' * 600))
PY
CREW_TASK=T5 "$CREW" done | grep -q '“结论”一节有' && fail "600 字不应提醒"
# 长消息：一整行（含开头）到上限仍直接送，多一个字就存成文件、给前 300 字；上限按平台
for a in claude:800 codex:800 agy:500; do
  t=M${a%:*}; h="[crew coord→$t] "; n=$((${a#*:} - ${#h})); card $t; "$CREW" spawn $t ${a%:*} --readonly >/dev/null
  b=$(printf '字%.0s' $(seq $n)); "$CREW" send $t "$b" >/dev/null; "$CREW" send $t "多😀$b" >/dev/null
  python3 - "$CREW_DIR/log.jsonl" $t "$h$b" "$h" "多😀$b" <<'PY' || fail "$t 的长消息"
import json, re, sys
p, t, full, h, body = sys.argv[1:]
x = [e['text'] for e in map(json.loads, open(p)) if e['type'] == 'queued' and e['to'] == t]
m = re.fullmatch(re.escape(h) + r'消息较长，全文见 (\S+) 。开头：(.*)…', x[1])
sys.exit(0 if x[0] == full and m and m[2] == body[:300] and '\ufffd' not in x[1] and open(m[1]).read() == body + '\n' else 1)
PY
done
fi

if part direction || part direction2 || part direction3 || part direction4; then
D=$CREW_DIR/directions
no() { local want=$1; shift; if out=$("$CREW" "$@" 2>&1); then fail "应拒绝：$*"; fi; grep -qF -- "$want" <<<"$out" || fail "应说明“$want”: $out"; }
# 填好一页：fillpage <F> <怪事>
fillpage() {
  sed -i "s/^## 怪事\$/&\n$2/; s/^## 要弄明白什么\$/&\n怎样学会算/; s/^## 盯的数\$/&\n放成 21\/96/; s/^## 现在猜的原因\$/&\n- 猜1：在背\n- 猜2：看不见（排除：T0）/; s/^## 和别的方向不同在哪\$/&\n别的有答案它也值得做/" "$D/$1.md"
}
say() { "$CREW" decide "$1" --scope 方向 | uid; }
# 研究任务的卡：rcard <ID> <方向> [猜测]
rcard() {
  "$CREW" new "$1" 研究 >/dev/null
  sed -i 's/^## \(目标\|主线对应\|只做\|不做\|完成标准\|停下来问\)$/&\nx/; s/^- 方向：$/&'"$2"'/; s/^- 猜测：$/&'"${3:-猜1}"'/; s/^- 结果一：$/&学得会 → 搬到真任务/; s/^- 结果二：$/&学不会 → 换教法/' "$CREW_DIR/tasks/$1.md"
}
rspawn() { "$CREW" spawn "$1" claude --readonly; }
# 交付并关闭：finish <ID> <看到的是> <那个数>
finish() {
  fill_report "$1" "$1 的结论"; sed -i "s/^- 看到的是：\$/&$2/; s/^- 那个数：\$/&$3/" "$CREW_DIR/results/$1.md"
  CREW_TASK=$1 "$CREW" done >/dev/null || fail "$1 应能交付"
  "$CREW" close "$1"
}
# 建一页、写好、开始，返回编号；mk <名称> queued 只建不开始
mk() { local f; f=$("$CREW" direction new "$1" | sed -n 's/^\(F[0-9]*\) 建好了.*/\1/p'); fillpage "$f" "$1"; [[ ${2:-} == queued ]] || "$CREW" direction "$f" --start --by "$(say "做$1")" >/dev/null; echo "$f"; }
stop() { "$CREW" direction "$1" --stop --by "$(say 停掉)" >/dev/null || fail "停 $1"; }
go() { local f=$1; shift; for i in "$@"; do rcard "$i" "$f"; rspawn "$i" >/dev/null || fail "$i 应能启动"; done; }
ask() { "$CREW" direction "$1" --ask 想不通 --good "$T/g.mp4" --bad "$T/b.mp4"; }
state() { "$CREW" direction | grep "^| $1 "; }
# 两条命令都过了锁外的检查、一起等锁：both <输出前缀> <命令一> -- <命令二>
both() {
  local o=$1 a=(); shift; while [[ $1 != -- ]]; do a+=("$1"); shift; done; shift
  mkdir "$CREW_DIR/.state.lock"; "$CREW" "${a[@]}" > "$o.1" 2>&1 & local p=$!; "$CREW" "$@" > "$o.2" 2>&1 & local r=$!
  sleep 2; rmdir "$CREW_DIR/.state.lock"; OKS=0; if wait $p; then OKS=$((OKS + 1)); fi; if wait $r; then OKS=$((OKS + 1)); fi
}
echo a > "$T/g.mp4"; echo b > "$T/b.mp4"
# 前一段留下的在做的方向先停掉，免得占名额
clear_dirs() {
  local f; for f in $(node -e 'const d=require(process.argv[1]).directions||{}; console.log(Object.keys(d).filter((k)=>d[k].state==="active").join(" "))' "$CREW_DIR/crew.json"); do "$CREW" direction "$f" --stop --by "$(say 停掉)" >/dev/null || fail "清场"; done
}
fi

if part direction; then
# 1. 没有方向时：总表和 status 都不多话；写代码的照常派
"$CREW" direction | grep -q '还没有方向' || fail "没有方向"
"$CREW" status | grep -q 方向 && fail "没有方向时 status 不应提"
card K1; "$CREW" spawn K1 claude --readonly > "$T/o"; grep -q 方向 "$T/o" && fail "写了不涉及不用提醒"
grep -q 方向 "$CREW_DIR/tasks/K1.brief.md" && fail "没有方向时开工包不应提"
grep -q '^## 方向结果$' "$CREW_DIR/results/K1.md" && fail "不涉及的报告不应有方向结果"

# 2. 建页、写好、用户说了才开始
if CREW_TASK=K1 "$CREW" direction new 甲 >/dev/null 2>&1; then fail "执行会话不能建方向"; fi
"$CREW" direction new 挪一下就不会 | grep -q '^F1 建好了，先排队' || fail "建方向"
grep -q '^# F1：挪一下就不会$' "$D/F1.md" || fail "方向页"
OLD=$(say 早先说的); no '“怪事”没写' direction F1 --start --by "$OLD"
fillpage F1 挪十厘米就放不成
no 用法 direction F1 --start; no 用法 direction F1 --start --pause --by "$OLD"; no 用法 direction F1 --by "$OLD"; no 用法 direction F1 --start --by "$OLD" --why x
no '没有 U999' direction F1 --start --by U999
no '没有方向 F9' direction F9 --start --by "$OLD"
AS=$("$CREW" decide '【协调会话代批】可以开始' --scope 代批 | uid); no '是代批' direction F1 --start --by "$AS"
Q=$("$CREW" ask --user 做不做甲 | grep -o 'Q[0-9]*' | head -1); NO=$("$CREW" decide 先不做 --for "$Q" --no | uid); no '没有同意' direction F1 --start --by "$NO"
rcard R0 F1; no '现在是“排队”，不能开研究任务' spawn R0 claude --readonly
"$CREW" direction F1 --start --by "$(say 做甲)" | grep -q '^F1 挪一下就不会：在做，负责人 coord' || fail "开始"
"$CREW" direction > "$T/o"; grep -qxF '| F1 挪一下就不会 | 在做 | 挪十厘米就放不成 | 在背 | 放成 21/96 | 还没试 |' "$T/o" || fail "总表: $(cat "$T/o")"
"$CREW" status | grep -q '^| F1 挪一下就不会 | 在做 |' || fail "status 应有方向总表"

# 3. 最多同时三个
for i in 2 3 4; do "$CREW" direction new "方向$i" >/dev/null; fillpage "F$i" "怪事$i"; done
"$CREW" direction F2 --start --by "$(say 做二)" >/dev/null; "$CREW" direction F3 --start --by "$(say 做三)" >/dev/null
no '已经有 3 个方向在做' direction F4 --start --by "$(say 做四)"
"$CREW" direction F3 --pause --by "$(say 三先放放)" | grep -q '放一放' || fail "放一放"
"$CREW" direction F4 --start --by "$(say 那做四)" >/dev/null || fail "放下一个后应能开始"
no '是上次改状态之前的话' direction F3 --stop --by "$OLD"
"$CREW" direction F3 --stop --by "$(say 三不做了)" >/dev/null; "$CREW" direction | grep -q '^停了的：F3$' || fail "停了的只列编号"

# 4. 研究任务要挂在在做的方向和没排除的猜测上
"$CREW" new R1 研究 >/dev/null; sed -i 's/^## \(目标\|主线对应\|只做\|不做\|完成标准\|停下来问\)$/&\nx/' "$CREW_DIR/tasks/R1.md"
no '“方向”要写编号（F1）；“猜测”要写方向页上的编号（猜1）；“结果一”没写；“结果二”没写' spawn R1 claude --readonly
sed -i '/^## 方向$/d; /^- 方向：$/d; /^- 猜测：$/d; /^- 结果[一二]：$/d' "$CREW_DIR/tasks/R1.md"; no '没有“## 方向”一节' spawn R1 claude --readonly
rcard R2 F9; no '没有方向 F9' spawn R2 claude --readonly
rcard R3 F1 猜2; no '猜2已经排除了' spawn R3 claude --readonly
"$CREW" direction F1 --compare 猜2 | grep -q '已排除' || fail "核对已排除编号"
sed -i '/^- 猜2：看不见（排除：T0）$/a- 猜8：看不见（复查猜2：观察条件已变，原始样例见 T9）' "$D/F1.md"
"$CREW" direction F1 --compare 猜8 | grep -q '相近旧证据 猜2.*T0.*T9' || fail "复查应带旧依据和新前提"
sed -i '/^- 猜8：/d' "$D/F1.md"
rcard R4 F1 猜7; no '里没有猜7' spawn R4 claude --readonly
rcard R5 F3; no '现在是“停了”' spawn R5 claude --readonly
[[ $(dec 'tasks.R1') == null && $(dec 'tasks.R5') == null ]] || fail "拒绝时不应登记任务"
card K2; sed -i 's/^不涉及$/找新方向/' "$CREW_DIR/tasks/K2.md"; "$CREW" spawn K2 claude --readonly >/dev/null || fail "找新方向应能启动"

# 5. 开工包：在哪个方向、验证哪条、约束抄进来；给某个方向写代码的也抄约束；别的只指路
sed -i 's/^## 只管这个方向的约束$/&\n- 只在本机跑（U3）/' "$D/F1.md"
rspawn R0 >/dev/null || fail "写好了应能启动"
B=$CREW_DIR/tasks/R0.brief.md
grep -q '^\*\*这个任务在方向 F1（挪一下就不会）上，验证猜1\*\*$' "$B" && grep -q '要弄明白的是：怎样学会算' "$B" && grep -q -- '--case "F1 退回' "$B" || fail "开工包的方向一段"
grep -q '^\*\*只管方向 F1（挪一下就不会）的约束' "$B" && grep -q '^- 只在本机跑（U3）$' "$B" && grep -q "^- $D/F1.md —— 方向 F1 的页" "$B" && ! grep -q '{{' "$B" || fail "开工包的约束和必读"
card K3; sed -i 's/^不涉及$/不涉及（给 F1 写代码）/' "$CREW_DIR/tasks/K3.md"; "$CREW" spawn K3 claude --readonly >/dev/null
grep -q '^- 只在本机跑（U3）$' "$CREW_DIR/tasks/K3.brief.md" && ! grep -q '这个任务在方向' "$CREW_DIR/tasks/K3.brief.md" || fail "给方向写代码的只抄约束"
card K4; "$CREW" spawn K4 claude --readonly >/dev/null
grep -q "手上的事碰到.*F1 挪一下就不会（$D/F1.md）" "$CREW_DIR/tasks/K4.brief.md" && ! grep -q '^- 只在本机跑' "$CREW_DIR/tasks/K4.brief.md" || fail "不相关的只指路"
"$CREW" direction | grep -q '^| F1 .* | 在做，在跑 R0 |' || fail "总表应列在跑的"
"$CREW" status | grep '^R0 ' | grep -q 开工后改过 && fail "没改时不应提醒"
sed -i 's/^- 只在本机跑（U3）$/- 只在本机跑，不用卡（U3）/' "$D/F1.md"
"$CREW" status | grep '^R0 ' | grep -q '方向页开工后改过' || fail "约束改了应提醒"
"$CREW" status | grep '^K4 ' | grep -q 开工后改过 && fail "别的任务不受影响"
"$CREW" rebrief R0 >/dev/null; "$CREW" status | grep '^R0 ' | grep -q 开工后改过 && fail "重发后不应再提醒"

# 6. 交付要写方向结果；关闭时记一次
fill_report R0 甲的结论
if out=$(CREW_TASK=R0 "$CREW" done 2>&1); then fail "没写方向结果应拒绝"; fi; grep -q '“看到的是”写结果一、结果二、没答案' <<<"$out" || fail "方向结果: $out"
cp "$CREW_DIR/results/R0.md" "$T/rep"; sed -i '/^## 方向结果$/d; /^- 看到的是：$/d; /^- 那个数：$/d' "$CREW_DIR/results/R0.md"
if out=$(CREW_TASK=R0 "$CREW" done 2>&1); then fail "缺一节应拒绝"; fi; grep -q '还没有“方向结果”一节' <<<"$out" && grep -q '^- 看到的是：$' <<<"$out" || fail "应给出表单: $out"
cp "$T/rep" "$CREW_DIR/results/R0.md"; sed -i 's/^- 看到的是：$/&没答案/; s/^- 那个数：$/&没动/' "$CREW_DIR/results/R0.md"
CREW_TASK=R0 "$CREW" done >/dev/null; grep 'R0 交付' "$(logx)" | grep -q '方向 F1 猜1：没答案，那个数没动' || fail "交付消息应带方向结果"
"$CREW" close R0 | grep -q '结果已记进方向 F1（没答案，那个数没动）' || fail "关闭时应记"
grep -q '^- [0-9-]* R0，猜1：没答案。甲的结论｜那个数：没动｜results/R0.md$' "$D/F1.md" || fail "方向页应多一行: $(cat "$D/F1.md")"
rcard R6 F1; rspawn R6 >/dev/null; "$CREW" close R6 | grep -q '没交付就关了，没有记进方向 F1' || fail "没交付的不计"
[[ $(dec 'directions.F1.tries.length') == 1 ]] || fail "应只记一次"

# 7. 连着两次没答案：不能开新任务；在跑的、断掉的照常；带录像问用户；用户定了才接着做
rcard R7 F1; rspawn R7 >/dev/null; rcard R8 F1; rspawn R8 >/dev/null
BEFORE=$(say 卡住之前说的)
finish R7 没答案 没量 > "$T/o"; grep -q '方向 F1 连着 2 次没答案（R0、R7），先不开新任务' "$T/o" || fail "应说明卡住: $(cat "$T/o")"
"$CREW" status | grep -q '^| F1 .* | 卡住，等用户定，在跑 R8 |' || fail "总表应显示卡住"
rcard R9 F1; no '方向 F1 连着 2 次没答案，不能再开新任务，也不能让在跑的换猜测。挑一次成功和一次失败的录像去问用户' spawn R9 claude --readonly
no '连着 2 次没答案' spawn R7 claude --readonly
rspawn R6 >/dev/null || fail "没交付就断掉的应能接着做"; "$CREW" close R6 >/dev/null
no '是卡住之前的话' direction F1 --start --by "$BEFORE"
echo a > "$T/good.mp4"; echo b > "$T/bad.mp4"; : > "$T/empty.mp4"
no 用法 direction F1 --ask 想不通 --good "$T/good.mp4"
no '打不开，或者是空的' direction F1 --ask 想不通 --good "$T/good.mp4" --bad "$T/empty.mp4"
no '要是两次' direction F1 --ask 想不通 --good "$T/good.mp4" --bad "$T/good.mp4"
Q=$("$CREW" direction F1 --ask 盘子在眼前却不去 --good "$T/good.mp4" --bad "$T/bad.mp4" | tee "$T/o" | grep -o 'Q[0-9]*' | head -1)
grep -q "成功的一次 $T/good.mp4｜失败的一次 $T/bad.mp4｜看完请定" "$T/o" || fail "问用户: $(cat "$T/o")"
"$CREW" direction | grep -q "卡住，等用户定（$Q）" || fail "总表应写问的是哪个问题"
no "已经问过了：$Q" direction F1 --ask 再问 --good "$T/good.mp4" --bad "$T/bad.mp4"
A=$("$CREW" decide 换个猜测 --scope 换猜测 --for "$Q" | uid)
"$CREW" direction F1 --start --by "$A" | grep -q '“现在猜的原因”和上次开始时一样' || fail "猜测没改应提醒"
rspawn R9 >/dev/null || fail "用户定了以后应能启动"
finish R9 没答案 没动 | grep -q 连着 && fail "接着做以后要重新数"
finish R8 '结果一，学得会' '从 21 到 60' | grep -q '记进方向 F1（结果一，那个数从 21 到 60）' || fail "有答案的"

# 8. 方向页缺一节：任务照样关，结果记在账上，下次写这一页时补上
rcard RA F2; rspawn RA >/dev/null; sed -i 's/^## 试过什么$/## 别的/' "$D/F2.md"; cp "$D/F2.md" "$T/f2"
finish RA 没答案 没动 | grep -q '方向页没写上：没有“## 试过什么”一节。下次写这一页时自动补' || fail "应说明没写上"
[[ $(dec 'tasks.RA.state') == '"closed"' && $(dec 'directions.F2.tries.length') == 1 ]] && cmp -s "$D/F2.md" "$T/f2" || fail "状态应记、页不应动"
sed -i 's/^## 别的$/## 试过什么/' "$D/F2.md"

# 9. 卡住时告诉负责人
"$CREW" new L1 带路 >/dev/null; sed -i 's/^## \(目标\|主线对应\|只做\|不做\|完成标准\|停下来问\)$/&\nx/; s/^## 方向$/&\n不涉及/' "$CREW_DIR/tasks/L1.md"
"$CREW" spawn L1 claude --lead --readonly >/dev/null || fail "启动负责人"
no '不是在任的路线负责人' direction F2 --owner K4
"$CREW" direction F2 --owner L1 >/dev/null; grep 'crew 方向 F2' "$(logx)" | grep -q '"to":"L1"' || fail "应告诉新负责人"
rcard RB F2; rspawn RB >/dev/null; finish RB 没答案 没动 >/dev/null
[[ $(grep -c '^- [0-9-]* RA，' "$D/F2.md") == 1 && $(grep -c '^- [0-9-]* RB，' "$D/F2.md") == 1 && $(dec 'directions.F2.unwritten') == null ]] || fail "上次没写上的应补上一次: $(cat "$D/F2.md")"
grep 'crew F2 卡住' "$(logx)" | grep -q '"to":"L1"' || fail "卡住应告诉负责人"

# 10. 用户的评价：和账本一起记进方向页；写不进去就都不记
N=$(dec seq.U)
no '没有记账' decide 好烦 --scope 不满意 --case 三句问法; no '没有方向 F9，没有记账' decide 好烦 --scope 不满意 --case 'F9 退回：三句'
[[ $(dec seq.U) == "$N" ]] || fail "拒绝时不应记账"
U1=$("$CREW" decide $'他的问题「好烦」\n换一个' --scope 不满意 --case 'F1 退回：三句 → 从读数出发的
问法' | tee "$T/o" | uid)
grep -q '也记进了 .*directions/F1.md 的“用户怎么说”' "$T/o" || fail "应说明记到哪"
[[ $(tail -n 1 "$D/F1.md") == "- 三句 ， 从读数出发的 问法 → 「他的问题“好烦” / 换一个」（$U1，退回）" ]] || fail "写法: $(tail -n 3 "$D/F1.md")"
U2=$("$CREW" decide 可以 --scope 选了 --case 继续：怎样学会算 | uid); grep -qxF -- "- 怎样学会算 → 「可以」（$U2，继续）" "$D/cases.md" || fail "不属于哪个方向的"
sed -i 's/^## 用户怎么说$/## 别的/' "$D/F1.md"; cp "$D/F1.md" "$T/f1"; N=$(dec seq.U)
no '没有“## 用户怎么说”一节' decide 再来 --scope x --case 'F1 退回：甲'
cmp -s "$D/F1.md" "$T/f1" && [[ $(dec seq.U) == "$N" ]] && ! grep -q '^> 再来' "$CREW_DIR/DECISIONS.md" && ! ls "$D" "$CREW_DIR" | grep -E '\.(tmp|old|lock)$' || fail "写不进去时账本也应撤回"

# 11. 有这条规则之前启动过的任务（状态里没有 way）：接续只提醒；有这一节但没写好的照样拒绝
"$CREW" close K4 >/dev/null; node -e 'const f=process.argv[1], fs=require("fs"), s=JSON.parse(fs.readFileSync(f)); delete s.tasks.K4.way; fs.writeFileSync(f, JSON.stringify(s, null, 2))' "$CREW_DIR/crew.json"
sed -i '/^## 方向$/,/^不涉及$/d; /^- 方向：$/d; /^- 猜测：$/d; /^- 结果[一二]：$/d' "$CREW_DIR/tasks/K4.md"
"$CREW" spawn K4 claude --readonly | grep -q '提醒：任务卡没有“## 方向”一节' || fail "旧卡接续应能启动并提醒"
"$CREW" close K4 >/dev/null; printf '\n## 方向\n- 方向：\n' >> "$CREW_DIR/tasks/K4.md"; no '没写好' spawn K4 claude --readonly

# 12. 讨论组：议题卡写明“方向 F1”的，约束抄给成员
"$CREW" new G1 讨论 --discuss >/dev/null; sed -i 's/^## \(主线对应\|要产出\)$/&\nx/; s/^## 议题$/&\n方向 F1 该怎么往下做/' "$CREW_DIR/tasks/G1.md"
"$CREW" discuss G1 --members claude,codex >/dev/null || fail "讨论"
grep -q '^- 只在本机跑，不用卡（U3）$' "$CREW_DIR/tasks/G1-A.brief.md" && grep -q "方向 F1 的页" "$CREW_DIR/tasks/G1-A.brief.md" || fail "讨论组应抄方向的约束"
fi

if part direction2; then
clear_dirs

# 1. 卡住以后只有用户能放行：在跑的交了有答案、又交了没答案，都不改变它，也不让用户刚给的答复过期
A=$(mk 甲); go "$A" A1 A2 A3 A4; rcard A5 "$A"
finish A1 没答案 没动 >/dev/null; finish A2 没答案 没动 >/dev/null; Q=$(ask "$A" | grep -o 'Q[0-9]*' | head -1)
finish A3 结果一 '从 1 到 2' >/dev/null; state "$A" | grep -q "卡住，等用户定（$Q）" || fail "后到的结果不应解锁: $(state "$A")"
no '连着 2 次没答案' spawn A5 claude --readonly
U=$("$CREW" decide 换个猜测接着做 --for "$Q" --scope 换猜测 | uid); finish A4 没答案 没动 >/dev/null
no "照 $U 说的 crew direction $A --start" spawn A5 claude --readonly
"$CREW" direction "$A" --start --by "$U" >/dev/null || fail "已经答过的不应因后到的结果过期"
[[ $(dec "directions.$A.tries.length") == 4 ]] || fail "在跑的照样记"

# 2. 检查和开窗口之间方向卡住了：不开窗口、不登记、不留 worktree；两个人同时问，只登记一个
go "$A" A6 A7; finish A6 没答案 没动 >/dev/null
fill_report A7 结论; sed -i 's/^- 看到的是：$/&没答案/; s/^- 那个数：$/&没动/' "$CREW_DIR/results/A7.md"; CREW_TASK=A7 "$CREW" done >/dev/null
cat > "$T/late.cjs" <<JS
const fs = require('fs'), cp = require('child_process'), w = fs.writeFileSync;
fs.writeFileSync = (p, ...a) => { const r = w(p, ...a); if (String(p).endsWith('/results/A5.md')) { fs.writeFileSync = w; cp.execFileSync('$CREW', ['close', 'A7'], { env: { ...process.env, NODE_OPTIONS: '' } }); } return r; };
JS
if out=$(NODE_OPTIONS="--require $T/late.cjs" "$CREW" spawn A5 claude 2>&1); then fail "中途卡住应拒绝"; fi
grep -q '连着 2 次没答案' <<<"$out" && [[ $(dec tasks.A5) == null && ! -e $CREW_DIR/worktrees/A5 ]] || fail "不应登记、不应留目录: $out"
tmux list-windows -t "$S" -F '#W' | grep -q A5 && fail "不应开窗口"
rcard A0 "$A"; stop "$A"; "$CREW" direction "$A" --start --by "$(say 接着做甲)" >/dev/null
both "$T/two" spawn A0 claude --readonly -- spawn A0 claude --readonly
[[ $OKS == 1 && $(tmux list-windows -t "$S" -F '#W' | grep -c '^A0-') == 1 ]] && cat "$T"/two.? | grep -q 'A0 刚被另一处启动了' || fail "同一个任务同时启动两次只应开一个: $(cat "$T"/two.?)"
"$CREW" close A0 >/dev/null
N=$(dec seq.Q); both "$T/ask" direction "$A" --ask 甲 --good "$T/g.mp4" --bad "$T/b.mp4" -- direction "$A" --ask 乙 --good "$T/g.mp4" --bad "$T/b.mp4"
[[ $OKS == 1 && $(dec seq.Q) == $((N + 1)) && $(dec "directions.$A.q") == "\"Q$((N + 1))\"" ]] || fail "同时问只应登记一个: $(cat "$T"/ask.?)"

# 3. --by：要用那个问题的答复；没答的不能绕过；改状态之前记的都算旧话；不从字眼猜同没同意；只认真的代批标记
Q=Q$((N + 1)); no "$Q 用户还没答" direction "$A" --start --by "$(say 说的是别的方向)"; [[ $(dec "directions.$A.q") == "\"$Q\"" ]] || fail "没答的问题不应清掉"
NO=$("$CREW" decide 先放着 --for "$Q" --no | uid); no "--scope 写明更正 $NO" direction "$A" --pause --by "$NO"
no "$Q 的答复是 $NO" direction "$A" --pause --by "$(say 放一放)"
U=$("$CREW" decide 先放着 --scope "$A 放一放，更正 $NO" | uid); "$CREW" direction "$A" --pause --by "$U" >/dev/null || fail "更正后应能放一放"
U1=$(say 现在开始); U2=$(say 改主意了); "$CREW" direction "$A" --start --by "$U1" >/dev/null; no '是上次改状态之前的话' direction "$A" --pause --by "$U2"
"$CREW" direction "$A" --pause --by "$(say 停一下)" >/dev/null
no '是代批' direction "$A" --start --by "$(say '【协调会话代批，非用户原话】可以')"
"$CREW" direction "$A" --start --by "$(say 我同意开始，后续训练不要代批)" >/dev/null || fail "话里提到代批的不应拒绝"
no '没有同意' direction "$A" --start --by "$("$CREW" decide 不同意启动 --scope "开始 $A" --no | uid)"
"$CREW" direction "$A" --start --by "$(say 别停，换个猜测继续做)" >/dev/null || fail "“别停”是要接着做"
go "$A" A8 A9; finish A8 没答案 没动 >/dev/null; finish A9 没答案 没动 >/dev/null; Q=$(ask "$A" | tee "$T/o" | grep -o 'Q[0-9]*' | head -1); grep -q '选放一放也是答复，不加 --no' "$T/o" || fail "提问时应说清怎么记"
U=$(say 换猜测吧); "$CREW" decide --for "$Q" --as "$U" >/dev/null; "$CREW" direction "$A" --start --by "$U" >/dev/null || fail "补挂的答复应能用"

# 4. 接着做：看上一轮交付没有、是不是同一个方向；新版启动过的卡丢了方向节不算旧卡
go "$A" B1 B2 B3; card B4; "$CREW" spawn B4 claude --readonly >/dev/null; "$CREW" close B4 >/dev/null
finish B1 结果一 没动 >/dev/null; rspawn B1 >/dev/null; "$CREW" close B1 >/dev/null
finish B2 没答案 没动 >/dev/null; finish B3 没答案 没动 >/dev/null
rspawn B1 >/dev/null || fail "第二轮没交付就断的应能接着做"; "$CREW" close B1 >/dev/null
no '连着 2 次没答案' spawn B2 claude --readonly
cp "$CREW_DIR/tasks/B3.md" "$T/b3"; sed -i '/^## 方向$/d; /^- 方向：/d; /^- 猜测：/d; /^- 结果[一二]：/d' "$CREW_DIR/tasks/B3.md"; no '没有“## 方向”一节' spawn B3 claude --readonly
sed 's/^# B3/# B4/' "$T/b3" > "$CREW_DIR/tasks/B4.md"; no '连着 2 次没答案' spawn B4 claude --readonly
stop "$A"
fi

if part direction4; then
clear_dirs
# 4（续）. 卡住后：断掉的、在跑的、打回的都不能趁机换去验证别的猜测；猜测没换的照常
A=$(mk 甲)
sed -i 's/^- 猜1：在背$/&\n- 猜3：看得见但不会比/' "$D/$A.md"
go "$A" B5 B6 B7 B8 B9; "$CREW" close B5 >/dev/null; finish B8 没答案 没动 >/dev/null; finish B9 没答案 没动 >/dev/null
for i in B5 B6 B7; do sed -i 's/^- 猜测：猜1$/- 猜测：猜3/' "$CREW_DIR/tasks/$i.md"; done
no '不能让在跑的换猜测' spawn B5 claude --readonly; no '不能让在跑的换猜测' rebrief B6; no '不能让在跑的换猜测' reopen B7 换猜测
[[ $(dec tasks.B6.way.guess) == '"猜1"' ]] || fail "拒绝后归属不应变"
sed -i 's/^- 猜测：猜3$/- 猜测：猜1/' "$CREW_DIR"/tasks/B[56].md; rspawn B5 >/dev/null && "$CREW" rebrief B6 >/dev/null || fail "猜测没换的应照常"
stop "$A"

# 两件事撞在一起：先写进状态的算数。held <命令…>：让它停在锁外，这时用 node 改 crew.json，再放行
held() {
  local js=$1; shift; mkdir "$CREW_DIR/.state.lock"; "$@" > "$T/o" 2>&1 & local p=$!; sleep 1
  node -e 'const fs=require("fs"),f=process.argv[1],s=JSON.parse(fs.readFileSync(f));eval(process.argv[2]);fs.writeFileSync(f,JSON.stringify(s,null,2)+"\n")' "$CREW_DIR/crew.json" "$js"
  rmdir "$CREW_DIR/.state.lock"; if wait $p; then return 0; else return 1; fi
}
A=$(mk 戊); G=$(mk 己); go "$A" H1 H2 H3
for i in H1 H2; do sed -i "s/^- 方向：$A/- 方向：$G/" "$CREW_DIR/tasks/$i.md"; done
if held "s.directions.$G.stuck={ids:['x'],u:0}" "$CREW" rebrief H1; then fail "等锁时方向卡住了，改挂应拒绝"; fi; grep -q '连着 2 次没答案' "$T/o" || fail "改挂: $(cat "$T/o")"
if held '' "$CREW" reopen H2 换方向; then fail "方向卡住了，打回时改挂应拒绝"; fi
# 打回：返修到一半的草稿不能盖掉存过的上一轮；没成时存档、开工包、归属都不变
R=$CREW_DIR/results; for i in 1 2; do sed -i "s/^- 方向：$G/- 方向：$A/" "$CREW_DIR/tasks/H$i.md"; done
fill_report H2 第一版; sed -i 's/^- 看到的是：$/&没答案/; s/^- 那个数：$/&没动/' "$R/H2.md"; CREW_TASK=H2 "$CREW" done >/dev/null; cp "$R/H2.md" "$T/first"
sed -i "s/^- 方向：$A/- 方向：$G/" "$CREW_DIR/tasks/H2.md"; no '不能让在跑的换猜测' reopen H2 改挂; [[ ! -e $R/H2.r1.md ]] || fail "拒绝时不应存档"
sed -i "s/^- 方向：$G/- 方向：$A/" "$CREW_DIR/tasks/H2.md"; "$CREW" reopen H2 补一处 >/dev/null; echo 草稿 >> "$R/H2.md"; "$CREW" reopen H2 再补一处 >/dev/null
cmp -s "$R/H2.r1.md" "$T/first" || fail "草稿盖掉了上一轮的存档"
"$CREW" close H2 >/dev/null; rspawn H2 >/dev/null; rm "$R/H2.r1.md"; echo 又一稿 >> "$R/H2.md"; "$CREW" reopen H2 接续时打回 >/dev/null
[[ ! -e $R/H2.r1.md ]] || fail "接续到一半的草稿不能当上一轮存"
A2=$(mk 庚); sed -i "s/^- 方向：$A/- 方向：$A2/" "$CREW_DIR"/tasks/H[12].md; cp "$CREW_DIR/tasks/H1.brief.md" "$T/b1"; cp "$CREW_DIR/tasks/H2.brief.md" "$T/b2"
echo 'const fs=require("fs"),r=fs.renameSync;fs.renameSync=(a,b)=>{if(String(b).endsWith("/crew.json"))throw new Error("写不进状态");return r(a,b)}' > "$T/norename.cjs"
for c in 'rebrief H1' 'reopen H2 改挂'; do out=$(NODE_OPTIONS="--require $T/norename.cjs" "$CREW" $c 2>&1) && fail "写不进状态应报错：$c"; grep -q 写不进状态 <<<"$out" || fail "$c: $out"; done
cmp -s "$CREW_DIR/tasks/H1.brief.md" "$T/b1" && cmp -s "$CREW_DIR/tasks/H2.brief.md" "$T/b2" || fail "状态没写成，开工包应退回原样"
"$CREW" direction "$A2" --stop --by "$(say 停掉庚)" >/dev/null
[[ $(dec tasks.H1.way.dir) == "\"$A\"" && $(dec tasks.H2.way.dir) == "\"$A\"" ]] || fail "拒绝后归属不应变"
fill_report H3 结论; sed -i 's/^- 看到的是：$/&没答案/; s/^- 那个数：$/&没动/' "$CREW_DIR/results/H3.md"
if held "s.tasks.H3.way.dir='$G';s.tasks.H3.way.ids=['$G']" env CREW_TASK=H3 "$CREW" done; then fail "核对报告时改挂了，应请它重交"; fi
grep -q '这次没有交付' "$T/o" && [[ $(dec tasks.H3.state) == '"running"' ]] || fail "交付: $(cat "$T/o")"
[[ ! -e $CREW_DIR/.state.lock ]] || fail "拒绝后不应留着锁"
stop "$A"; "$CREW" direction "$G" --stop --by "$(say 停掉)" >/dev/null

# 开工后才补标“是实验”、却没挂方向的：重发、打回、交付都拦
card M1; "$CREW" spawn M1 claude --readonly >/dev/null; printf '\n## 是不是实验\n是\n' >> "$CREW_DIR/tasks/M1.md"
no '不能写“不涉及”' rebrief M1; no '不能写“不涉及”' reopen M1 补方向; fill_report M1 结论
if out=$(CREW_TASK=M1 "$CREW" done 2>&1); then fail "没挂方向的实验不应能交付"; fi; grep -q '却没有挂方向' <<<"$out" || fail "应说明没挂方向: $out"

fi

if part direction3; then
clear_dirs

# 5. 关闭和记结果是一回事：同时关两次只记一次；页写不上、索引写不上都照记
C=$(mk 乙); go "$C" C1 C2 C3
for i in C1 C2 C3; do fill_report $i 结论; sed -i 's/^- 看到的是：$/&没答案/; s/^- 那个数：$/&没动/' "$CREW_DIR/results/$i.md"; CREW_TASK=$i "$CREW" done >/dev/null; done
both "$T/close" close C1 --keep-window -- close C1 --keep-window
[[ $OKS == 1 && $(dec "directions.$C.tries.length") == 1 && $(grep -c ' C1，猜1' "$D/$C.md") == 1 ]] || fail "只应记一次: $(cat "$T"/close.?)"
state "$C" | grep -q 卡住 && fail "同一个任务不能算两次"
if [[ $(id -u) -ne 0 ]]; then
  chmod 555 "$D"; "$CREW" close C2 > "$T/o" 2>&1 || true; chmod 755 "$D"; grep -q '方向页没写上' "$T/o" || fail "应说明没写上: $(cat "$T/o")"
  [[ $(dec "directions.$C.tries.length") == 2 ]] && state "$C" | grep -q 卡住 || fail "页写不上也要算数"
  touch "$CREW_DIR/results/INDEX.md"; chmod 444 "$CREW_DIR/results/INDEX.md"; "$CREW" close C3 > "$T/o" 2>&1 || true; chmod 644 "$CREW_DIR/results/INDEX.md"
  grep -q '结论没写进 results/INDEX.md' "$T/o" && [[ $(dec "directions.$C.tries.length") == 3 ]] || fail "索引写不上也要算数: $(cat "$T/o")"
  for i in C1 C2 C3; do [[ $(grep -c " $i，猜1" "$D/$C.md") == 1 ]] || fail "$i 应补上一次"; done
fi
stop "$C"

# 6. 按启动时核过的方向验收和记账：卡改坏了不让交付；交付后改卡不影响；要换方向就重发开工包，重新过检查
E=$(mk 丙); G=$(mk 丁 queued); go "$E" E1 E2 E3; K=$CREW_DIR/tasks
fill_report E1 结论; cp "$K/E1.md" "$T/e1"; sed -i 's/^- 结果二：.*/- 结果二：/' "$K/E1.md"
if out=$(CREW_TASK=E1 "$CREW" done 2>&1); then fail "卡坏了应拒绝交付"; fi; grep -q "开工时是“$E 猜1”" <<<"$out" || fail "应说明对不上: $out"
no '没写好' rebrief E1; cp "$T/e1" "$K/E1.md"; finish E1 结果一 没动 >/dev/null
sed -i "s/^- 看到的是：\$/&没答案/; s/^- 那个数：\$/&没动/" "$CREW_DIR/results/E2.md"; fill_report E2 结论; CREW_TASK=E2 "$CREW" done >/dev/null
sed -i "s/^- 方向：$E/- 方向：$G/" "$K/E2.md"; no '已经交付' rebrief E2; no '现在是“排队”' reopen E2 换方向
"$CREW" close E2 >/dev/null; [[ $(dec "directions.$E.tries.length") == 2 && $(dec "directions.$G.tries.length") == 0 ]] || fail "应记进启动时的方向"
"$CREW" direction "$G" --start --by "$(say 做丁)" >/dev/null; sed -i "s/^- 方向：$E/- 方向：$G/" "$K/E3.md"; "$CREW" rebrief E3 >/dev/null || fail "换到在做的方向应能重发"
grep -q "这个任务在方向 $G" "$K/E3.brief.md" && finish E3 没答案 没动 | grep -q "记进方向 $G" || fail "重发后按新方向记"
go "$E" E4; fill_report E4 结论; sed -i 's/^- 看到的是：$/&没答案/; s/^- 那个数：$/&没动/' "$CREW_DIR/results/E4.md"; CREW_TASK=E4 "$CREW" done >/dev/null
sed -i "s/^- 方向：$E/- 方向：$G/" "$K/E4.md"; "$CREW" reopen E4 换方向 >/dev/null || fail "打回时可以换方向"
grep 'E4\|打回' "$(logx)" | grep -q '开工包已重写' && [[ $(dec tasks.E4.way.dir) == "\"$G\"" && $(dec tasks.E4.delivered) == null ]] || fail "打回换方向"
"$CREW" close E4 >/dev/null

# 7. 上次记账写到一半断了：不重用编号，说清怎么修。方向页不见了：不记账，也不拿别的模板顶
N=$(dec seq.U); cp "$CREW_DIR/DECISIONS.md" "$T/led"; printf '\n## U%s · 2026-01-01 00:00 · 记录：coord\n> 断掉的那句\n' $((N + 1)) >> "$CREW_DIR/DECISIONS.md"; cp "$CREW_DIR/DECISIONS.md" "$T/led2"
no "账本里已经有 U$((N + 1))" decide 另一句 --scope x; cmp -s "$CREW_DIR/DECISIONS.md" "$T/led2" && [[ $(dec seq.U) == "$N" ]] || fail "不应再记"
cp "$T/led" "$CREW_DIR/DECISIONS.md"; [[ $(say 另一句) == "U$((N + 1))" ]] || fail "修好后接着编号"
mv "$D/$E.md" "$T/e.md"; no '方向页不见了，没有记账' decide 好 --scope x --case "$E 继续：甲"; [[ ! -e $D/$E.md && $(dec seq.U) == $((N + 1)) ]] || fail "不应建出别的页"; mv "$T/e.md" "$D/$E.md"

# 8. 负责人：开工包允许写自己的方向页，给出完整的提问命令；撤销、关闭后方向转回协调会话
for i in L5 L6; do card $i; "$CREW" spawn $i claude --lead --readonly >/dev/null; done
grep -qF "$D/ 里自己负责的方向页" "$K/L5.brief.md" && grep -qF "CREW_TASK=L5 crew direction F<n> --ask \"哪里想不通\" --good 文件 --bad 文件" "$K/L5.brief.md" || fail "负责人开工包"
"$CREW" direction "$E" --owner L5 >/dev/null; "$CREW" direction "$G" --owner L6 >/dev/null
"$CREW" lead L5 --off | grep -q "方向 $E 转给你了" || fail "撤销应转方向"; "$CREW" close L6 | grep -q "它带的方向 $G 转给协调会话" || fail "关闭应转方向"
[[ $(dec "directions.$E.owner") == '"coord"' && $(dec "directions.$G.owner") == '"coord"' ]] || fail "应转给协调会话"

# 9. 光写 F1 不是方向：可能是指标名。讨论组按抄进去的那几页提醒约束变了
sed -i 's/^## 只管这个方向的约束$/&\n- 只用甲数据/' "$D/$E.md"
card P1; sed -i 's/^不涉及$/不涉及（整理 F999 分数）/' "$K/P1.md"; "$CREW" spawn P1 claude --readonly >/dev/null || fail "指标名不应当成方向"
for g in G5 G6; do "$CREW" new $g 讨论 --discuss >/dev/null; done
sed -i "s/^## \(主线对应\|要产出\)\$/&\nx/; s/^## 议题\$/&\n分类的 $E 分数/" "$K/G5.md"; sed -i "s/^## \(主线对应\|要产出\)\$/&\nx/; s/^## 议题\$/&\n方向 $E 怎么往下做/" "$K/G6.md"
for g in G5 G6; do "$CREW" discuss $g --members claude >/dev/null 2>&1 || "$CREW" discuss $g --members claude,codex >/dev/null || fail "讨论 $g"; done
grep -q '^- 只用甲数据$' "$K/G5-A.brief.md" && fail "指标名不应抄约束"; grep -q '^- 只用甲数据$' "$K/G6-A.brief.md" || fail "应抄约束"
sed -i 's/^- 只用甲数据$/- 只用乙数据/' "$D/$E.md"
"$CREW" status > "$T/o"; grep '^ *G6-A ' "$T/o" | grep -q '方向页' && ! grep '^ *G5-A ' "$T/o" | grep -q '方向页' || fail "讨论组应提醒约束变了: $(grep G6-A "$T/o")"

# 10. 写重了、写含糊了就不收；没有总表时，写明是实验的也要挂方向
rcard H1 "$E" 猜2; echo >> "$K/H1.md"; sed -i 's/^- 猜测：猜2$/&\n- 猜测：猜1/' "$K/H1.md"; no '写了两次：猜测' spawn H1 claude --readonly
cp "$D/$E.md" "$T/e.md"; sed -i 's/^- 猜2：看不见（排除：T0）$/- 猜1：看不见（排除：T0）/' "$D/$E.md"; rcard H2 "$E"; no '里有两条猜1' spawn H2 claude --readonly; cp "$T/e.md" "$D/$E.md"
rspawn H2 >/dev/null; fill_report H2 结论; sed -i 's/^- 看到的是：$/&结果一、结果二、没答案/; s/^- 那个数：$/&没动/' "$CREW_DIR/results/H2.md"
if out=$(CREW_TASK=H2 "$CREW" done 2>&1); then fail "三个都写着应拒绝"; fi; grep -q 三选一 <<<"$out" || fail "$out"
card H3; printf '\n## 是不是实验\n是\n' >> "$K/H3.md"; no '任务卡标了是实验，要挂在一个方向上' spawn H3 claude --readonly
fi

if part rules; then
# 规则卡：压缩过就在下一条成功的命令后面附上；三个平台走同一条路。会话记录用假目录，不碰真的
export HOME=$T/home CLAUDE_CONFIG_DIR=$T/home/.claude CODEX_HOME=$T/home/.codex
declare -A V=([claude]=CLAUDE_CODE_SESSION_ID [codex]=CODEX_THREAD_ID [agy]=ANTIGRAVITY_CONVERSATION_ID)
declare -A F=([claude]=$T/home/.claude/projects/p/s1.jsonl [codex]=$T/home/.codex/sessions/2026/12/30/rollout-x-s1.jsonl [agy]=$T/home/.gemini/antigravity-cli/brain/s1/.system_generated/logs/transcript.jsonl)
declare -A M=([claude]='{"type":"system","subtype":"compact_boundary"}' [codex]='{"type":"compacted"}' [agy]='{"type":"CHECKPOINT"}')
for a in claude codex agy; do
  mkdir -p "$(dirname "${F[$a]}")"; echo '{}' > "${F[$a]}"
  card K$a; "$CREW" spawn K$a $a --readonly >/dev/null
  as() { env "${V[$a]}=s1" CREW_TASK=K$a "$CREW" "$@"; }
  as send up 甲 >/dev/null 2>"$T/e"; [[ ! -s $T/e ]] || fail "$a 新会话不应附规则卡: $(cat "$T/e")"
  echo "${M[$a]}" >> "${F[$a]}"
  if as ask 2>"$T/e"; then fail "空提问应失败"; fi; ! grep -q 规则卡 "$T/e" || fail "$a 失败的命令不附"
  as send up 乙 2>"$T/e" >"$T/o"; grep -q "规则卡：你是任务 K$a 的执行会话" "$T/e" && ! grep -q 规则卡 "$T/o" || fail "$a 压缩后应附在标准错误"
  grep -q "tasks/K$a.brief.md" "$T/e" && ! grep -q '{{' "$T/e" || fail "$a 规则卡没填全"
  as pending 2>"$T/e" >/dev/null; grep -q '上一条命令附过规则卡' "$T/e" || fail "$a 应提醒一句"
  as pending 2>"$T/e" >/dev/null; [[ ! -s $T/e ]] || fail "$a 不应再送"
done
# 协调会话：只认它自己的窗口，别的会话随手看 status 不会拿到
sed -i 's/"agent": "other"/"agent": "claude"/' "$CREW_DIR/crew.json"
CLAUDE_CODE_SESSION_ID=s1 TMUX_PANE=%99999 "$CREW" status 2>"$T/e" >/dev/null; [[ ! -s $T/e ]] || fail "别的窗口不应拿到协调会话的规则卡"
CLAUDE_CODE_SESSION_ID=s1 TMUX_PANE=$P "$CREW" status 2>"$T/e" >/dev/null; grep -q '规则卡：你是协调会话' "$T/e" || fail "协调会话应拿到规则卡"
! grep -q '主会话建议轮换.*上下文已压缩' "$T/e" || fail "压缩只补发规则卡"
CLAUDE_CODE_SESSION_ID=s1 TMUX_PANE=$P "$CREW" round 交接 --done 接上 "${MAIN[@]}" >/dev/null 2>&1
echo "${M[claude]}" >> "${F[claude]}"
CLAUDE_CODE_SESSION_ID=s1 TMUX_PANE=$P "$CREW" new Snap 交接 2>"$T/e" >/dev/null
grep -q '规则卡：你是协调会话' "$T/e" && [[ $(dec coord.rotationDue) == null ]] || fail "多次压缩也不应触发轮换"
CLAUDE_CODE_SESSION_ID=s1 TMUX_PANE=$P "$CREW" pending coord >"$T/o" 2>"$T/e"
! grep -q '轮换' "$T/o" || fail "压缩不能留下轮换待办"
"$CREW" status 2>"$T/e" >/dev/null; [[ ! -s $T/e ]] || fail "人在普通终端里敲不附"
"$CREW" lead Kclaude >/dev/null; CREW_TASK=Kclaude "$CREW" rules > "$T/o"; grep -q '规则卡：你是路线 Kclaude 的负责人' "$T/o" && ! grep -q '{{' "$T/o" || fail "负责人规则卡"
fi

if part roles; then
# 硬约束按角色发：小节里各放一条“给某某的”，看每种会话收到哪几节
ALL="所有人 协调会话 想法这条线 守门者 叩门人 负责人 执行任务 拿到卡的任务"
for n in $ALL; do printf '### %s\n- 给%s的\n' "$n" "$n"; done > "$T/hard"
sed -i "/^## 用户硬约束与已否定方案\$/r $T/hard" "$CREW_DIR/PROJECT.md"
B=$CREW_DIR/tasks
"$CREW" direction new 试方向 >/dev/null
got() { # got <任务> <该收到的小节…>：多一节少一节都算错
  local id=$1 n; shift
  ! grep -q '{{' "$B/$id.brief.md" || fail "$id 开工包没填全"
  for n in $ALL; do
    if [[ " $* " == *" $n "* ]]; then grep -q "^- 给$n的\$" "$B/$id.brief.md" || fail "$id 少了“$n”"
    else ! grep -q "^- 给$n的\$" "$B/$id.brief.md" || fail "$id 多了“$n”"; grep "没抄进来的小节" "$B/$id.brief.md" | grep -q "$n.*$CREW_DIR/PROJECT.md" || fail "$id 没写明省掉“$n”"; fi
  done
}
rule() { CREW_TASK=$1 "$CREW" rules > "$T/o"; grep -q "规则卡：你是$2" "$T/o" && ! grep -q '{{' "$T/o" || fail "$1 规则卡: $(head -1 "$T/o")"; }
way() { "$CREW" new $1 "${3:-试}" >/dev/null; sed -i "s/^## \(目标\|主线对应\|只做\|不做\|完成标准\|停下来问\)\$/&\nx/; /^- \(方向\|猜测\|结果一\|结果二\)：\$/d; s/^## 方向\$/&\n$2/" "$B/$1.md"; }
"$CREW" new DD 讨论 --discuss >/dev/null; sed -i 's/^## \(议题\|主线对应\|要产出\)$/&\nx/' "$CREW_DIR/tasks/DD.md"
"$CREW" discuss DD --members claude,agy >/dev/null; rule DD-A '讨论组 DD 的成员 A'; got DD-A 所有人
"$CREW" new DQ 找新想法 --discuss >/dev/null; sed -i 's/^## \(议题\|主线对应\|要产出\)$/&\nx/' "$B/DQ.md"
"$CREW" discuss DQ --members claude,agy >/dev/null; got DQ-A 所有人 想法这条线
U=$("$CREW" decide "可以下载" --scope "W1 下载 x" | uid); card W1; "$CREW" spawn W1 codex > "$T/o"; grep -q '没抄给别的角色的小节：.*守门者' "$T/o" || fail "应说少抄了什么: $(cat "$T/o")"; got W1 所有人 执行任务; rule W1 '任务 W1 的执行会话'
way W2 '不涉及（给 F1 提想法的人写工具）'; "$CREW" spawn W2 codex >/dev/null; got W2 所有人 执行任务; rule W2 '任务 W2 的执行会话'
card G1; "$CREW" spawn G1 codex --allow $U >/dev/null; got G1 所有人 执行任务 拿到卡的任务
way R1 不涉及 复核W1; "$CREW" spawn R1 codex --readonly > "$T/o"; ! grep -q 没抄 "$T/o" && ! grep -q 没抄进来 "$B/R1.brief.md" || fail "审查任务应拿全文"; got R1 $ALL
way I1 '不涉及（给 F1 提想法）'; "$CREW" spawn I1 claude --readonly > "$T/o"; ! grep -q '应该加 --readonly' "$T/o" || fail "已经只读，不该提醒"
got I1 所有人 想法这条线 叩门人; rule I1 '叩门人，任务 I1（方向 F1 的叩门人'; grep -q '你是方向 F1 的叩门人' "$B/I1.brief.md" || fail "叩门人开工包"
# 叩门人先读什么、进度怎么写照 ideas.md，不照给执行任务的通用说法；守门者对新想法只回下半页在哪
grep -q '方向 F1 的页。先看“怪事”' "$B/I1.brief.md" && ! grep -q '先看“试过什么”' "$B/I1.brief.md" && grep -q '不按第 5 节覆盖写' "$B/I1.brief.md" || fail "叩门人开工包的先读和进度"
for n in I1 W2; do grep '项目页，只读这几节' "$B/$n.brief.md" > "$T/$n.first"; done
grep -q '只读这几节：“目标”、“已作废[^”]*”。.*到“最后查”再按需看' "$T/I1.first" || fail "叩门人先读的项目页小节: $(cat "$T/I1.first")"
grep -q '“当前机制”.*与你无关' "$T/W2.first" || fail "执行任务的项目页小节不该变: $(cat "$T/W2.first")"
grep -q '方向 F1 的页。先看“试过什么”' "$B/W2.brief.md" || fail "执行任务的先读不该变"
way I2 找新方向; "$CREW" spawn I2 agy > "$T/o" 2>&1; grep -q '应该加 --readonly' "$T/o" || fail "叩门人没只读应提醒"; grep -q '只读这几节：“目标”、“已作废[^”]*”。' "$B/I2.brief.md" || fail "全项目叩门人先读的项目页小节"; got I2 所有人 想法这条线 叩门人; rule I2 '叩门人，任务 I2（全项目的叩门人）'
"$CREW" close W1 >/dev/null; "$CREW" spawn W1 codex --lead --allow $U >/dev/null; got W1 所有人 负责人; rule W1 '路线 W1 的负责人'; ! grep -q '项目页写你是守门者' "$T/o" || fail "普通负责人不该说自己是守门者"
# 守门者登记成了负责人：提醒，照提醒改登记；改名前的“总 idea 者”也认
for name in 守门者 '总 idea 者'; do
  sed -i "/^- \(守门者\|总 idea 者\)：/d; s/^## 协作约定\$/&\n- $name：W1/" "$CREW_DIR/PROJECT.md"
  "$CREW" status | grep -q '写守门者是 W1，但它登记的是路线负责人' || fail "status 应提醒登记错了（$name）"
done
rule W1 '路线 W1 的负责人'; grep -q '项目页写你是守门者，crew 里登记的却是负责人' "$T/o" || fail "负责人规则卡应说明登记不符"
"$CREW" lead W1 --off >/dev/null; "$CREW" close W1 >/dev/null
"$CREW" spawn W1 codex --readonly --judge > "$T/o"; grep -q '新想法只写下半页在哪' "$B/W1.brief.md" || fail "守门者开工包的答复"; grep -q "守门者不带特许，上次的 U" "$T/o" || fail "改登记应说明没带特许: $(cat "$T/o")"; got W1 所有人 想法这条线 守门者; rule W1 '守门者，任务 W1'
! "$CREW" status | grep -q '写守门者是' || fail "改好登记后不该再提醒"
# 认不出的小标题：发给所有人，并提醒
sed -i 's/^### 负责人$/### 环境/' "$CREW_DIR/PROJECT.md"; "$CREW" status | grep -q '认不出小标题 “环境”' || fail "应提醒认不出的小标题"
card W3; "$CREW" spawn W3 codex >/dev/null; grep -q '^- 给负责人的$' "$B/W3.brief.md" || fail "认不出的小节应发给所有人"
# 没有小标题的旧项目页：整份发
sed -i '/^### /d' "$CREW_DIR/PROJECT.md"; card W4; "$CREW" spawn W4 codex > "$T/o"; ! grep -q 没抄 "$T/o" || fail "旧项目页不该说少抄"
for n in $ALL; do grep -q "^- 给$n的\$" "$B/W4.brief.md" || fail "旧项目页应整份发，少了 $n"; done
fi

if part coordgate; then
# 每个场景都是单独的协作目录，终端只跑 cat。接管和自动取消另见 coord 段。
main_run() { TMUX_PANE=$P CLAUDE_CODE_SESSION_ID=main "$CREW" "$@" >"$T/o" 2>&1; }
refuse() {
  local why=$1; shift
  if main_run "$@"; then fail "不应放行 $*"; fi
  grep -q -- "$why" "$T/o" || fail "$* 缺 $why: $(cat "$T/o")"
}
project() {
  export CREW_DIR="$T/project-$1"
  main_run init "$CREW_DIR" --pane "$P" --agent claude --repo "$T/repo"
  cp "$T/crew/PROJECT.md" "$CREW_DIR/"
}
ok() { main_run "$@" || fail "$* 应放行: $(cat "$T/o")"; }
open_round() { ok round "${1:-哪种读出更准}" --done "${2:-两种各跑一次}" "${MAIN[@]}"; }
due() { dec coord.rotationDue.kind | tr -d '"'; }
project phase
# 没写本轮卡不能开新工作，什么文件都不动
for c in 'spawn A codex --readonly' 'new X 新任务' 'send A 开工' 'direction new 新方向'; do refuse '还没有本轮卡.*crew round' $c; done
[[ ! -e $CREW_DIR/tasks/X.md ]] || fail "没有本轮卡不应动文件"
refuse '用法' round 只写问题; refuse '用法' round 问题 --done ' ' "${MAIN[@]}"; refuse '用法' round 问题 --done 答完; refuse '用法' round --answered 答案; refuse '没有 问9.*' round 问题 --done 答完 --for 问9 --then 往前走; refuse '用法' round --check U1 差不多
refuse '还没有本轮卡' round --answered 答案 --moved 没有
refuse '没有记账' decide 继续 --scope 没卡可对 --round 没变
ok decide 开始吧 --scope 没有卡时照常记账
[[ $(dec coord.round) == null ]] || fail "用法写错不应留下本轮卡"
open_round; [[ $(dec coord.round.question) == '"哪种读出更准"' ]] || fail "本轮卡应落盘"
refuse '已有本轮卡.*哪种读出更准' round 换个问题 --done 随便 "${MAIN[@]}"
refuse 'phase 已取消' spawn A codex --phase 拟定方案; refuse 'phase 已取消' discuss D --members claude,codex --phase 拟定方案
if CREW_TASK=A "$CREW" round 我来写 --done x >"$T/o" 2>&1; then fail "子会话不能写本轮卡"; fi
card A; card B; card Next; card L
ok spawn L claude --lead --readonly
ok spawn A codex --readonly
ok spawn B claude --readonly
node -e 'const f=process.argv[1],s=require(f); Object.assign(s.coord.health,{sent:10,received:14,closed:6,compacted:true}); require("fs").writeFileSync(f, JSON.stringify(s))' "$CREW_DIR/crew.json"
CREW_TASK=A "$CREW" send up 到线 >/dev/null
main_run status
[[ $(dec coord.rotationDue) == null ]] && ! grep -q '建议轮换\|必须轮换' "$T/o" || fail "计数和旧压缩标记均不触发轮换"
CREW_TASK=A "$CREW" ask 还要收尾吗 >/dev/null
n=$(tmux list-windows -t "$S" | wc -l)
ok round --answered 第一种更准 --moved 没有; grep -q '主会话必须轮换.*哪种读出更准' "$T/o" || fail "答完应立即要求轮换: $(cat "$T/o")"
refuse '必须轮换.*已答完' spawn Next codex
[[ ! -e $CREW_DIR/worktrees/Next && ! -e $CREW_DIR/results/Next.md && ! -e $CREW_DIR/tasks/Next.brief.md ]] || fail "被拦的派工不应留下开工文件"
[[ $(tmux list-windows -t "$S" | wc -l) == "$n" ]] || fail "拒绝前已开窗口"
refuse '必须轮换' round 下一个问题 --done 答完 "${MAIN[@]}"
refuse '必须轮换' new Late 测试
refuse '必须轮换' discuss D --members claude,codex
refuse '必须轮换' judge 先裁决
refuse '必须轮换' direction new 换方向
refuse '必须轮换' reopen A 新任务
refuse '必须轮换' send A 再开一轮
main_run reply A1 收尾
main_run send --finish B 先收尾
main_run decide 明白 --scope 收尾
main_run rebrief B
echo 改了目标 >> "$CREW_DIR/tasks/B.md"
refuse '不能变更任务卡' rebrief B
main_run pending coord; grep -q '必须轮换' "$T/o" || fail "到期原因应保留在 pending"
main_run status; grep -q '必须轮换' "$T/o" || fail "到期原因应保留在 status"
CREW_TASK=L card L-1
CREW_TASK=L "$CREW" spawn L-1 codex --readonly >/dev/null || fail "不能把主会话限制加给负责人"
fill_report A 完成; CREW_TASK=A "$CREW" done >/dev/null; main_run close A
[[ $(dec asks.A1.state) == '"answered"' && $(dec tasks.A.state) == '"closed"' ]] || fail "收尾答疑应落盘"
[[ $(logq '"type":"rotation-due"') == 1 && $(logq '主会话必须轮换') == 1 ]] || fail "轮换应落一次账并跟来信提醒一次"

project correction
open_round
# 每条决定都要对照本轮卡；没对照不记账，判断写进日志
refuse '没有记账.*先对照本轮卡' decide 继续 --scope 没对照
grep -q '本轮要回答：哪种读出更准｜算答完：两种各跑一次' "$T/o" || fail "拦下时应把本轮卡摆出来"
[[ $(dec 'seq?.U') == null ]] || fail "没对照不能记账"
ok decide 继续 --scope 没换方向 --case 继续：原问法 --round 没变
[[ $(dec coord.rotationDue) == null && $(logq '"type":"decide".*"round":"没变"') == 1 ]] || fail "没变不触发轮换，但要留日志"
refuse '没有记账' decide 换 --scope 失败 --case F8换问法：原问法
refuse '没有记账' decide 换 --scope 失败 --round typo
refuse '没有记账' decide 换 --scope 失败 --rotate phase
if CREW_TASK=A "$CREW" decide 换 --scope 失败 --round 变了 >"$T/o" 2>&1; then fail "只有主会话能对照"; fi
[[ $(dec coord.rotationDue) == null && $(dec seq.U) == 1 ]] || fail "失败的决定不能记账或触发"
main_run decide 重新想 --scope 独立重评 --case 换问法：原问法
grep -q '主会话必须轮换.*U2.*换问法' "$T/o" || fail "纠正后应立即提示"
refuse '必须轮换' new More 继续

project overlap
open_round
ok decide 换个方式 --scope 又变又要重评 --case 换问法：原问法 --round 变了
[[ $(due) == rethink ]] || fail "换问法一律按独立重评交接"
project changed
open_round; ok decide 那就定了 --scope 方案定稿，转正式执行 --round 变了
[[ $(due) == phase ]] && grep -q '主会话必须轮换.*U1 改了本轮要回答的问题' "$T/o" || fail "问题变了应要求轮换: $(cat "$T/o")"
refuse '必须轮换' new More 继续
ok decide 对了 --scope 到期后记账不用再对照

project route
printf '\n## 路线 L：到这里结束\n交接测试\n' >> "$CREW_DIR/PROJECT.md"
open_round; card L; ok spawn L codex --lead --readonly
ok close L
ok close L --archive
[[ $(dec coord.rotationDue) == null ]] || fail "常驻角色关窗、归档路线都不算答完"

project batch
open_round; card A; card B
for id in A B; do
  ok spawn "$id" claude --readonly
  fill_report "$id" 完成; CREW_TASK=$id "$CREW" done >/dev/null
  ok close "$id"
  grep -q '本轮要回答：哪种读出更准.*crew round --answered' "$T/o" || fail "关任务时应问一句答完没有"
done
[[ $(dec coord.rotationDue) == null ]] || fail "任务都做完、问题没答完，不能触发轮换"
ok new More 接着答

# 别的窗口记的决定：主会话对照完才能开新工作
project elsewhere
open_round; card L; ok spawn L claude --lead --readonly
CREW_TASK=L card L-1; CREW_TASK=L "$CREW" spawn L-1 codex --readonly >/dev/null
CREW_TASK=L "$CREW" decide '不是这个意思，换个问法' --scope 改问为什么 --case 换问法：原来的问法 >/dev/null
CREW_TASK=L-1 "$CREW" decide 用绿色 --scope 图的颜色 >/dev/null
[[ $(dec coord.rotationDue) == null && $(dec 'coord.round.checks.U1.from') == '"L"' && $(dec 'coord.round.checks.U2.from') == '"L-1"' ]] || fail "应登记待对照，不替主会话判断"
[[ $(logq '"type":"queued","to":"coord".*L 记录用户决定.*U1.*换问法.*crew round --check U1') == 1 && $(logq '"type":"queued","to":"coord".*L-1 记录用户决定.*crew round --check U2') == 1 ]] || fail "应通知主会话对照: $(grep 记录用户决定 "$(logx)")"
refuse '还没对照本轮卡' new More 继续; grep -q 'U1（L）.*换个问法' "$T/o" && grep -q -- '--check U1,U2' "$T/o" || fail "应列出要对照的决定: $(cat "$T/o")"
for c in 'send L 开工' 'spawn L-9 codex'; do refuse '还没对照本轮卡' $c; done
ok pending coord; grep -q '待对照 U1（L）' "$T/o" || fail "pending 应列出待对照"
ok status; grep -q '待对照 U2（L-1）' "$T/o" || fail "status 应列出待对照"
CREW_TASK=L card L-2; CREW_TASK=L "$CREW" spawn L-2 codex --readonly >/dev/null || fail "待对照不拦负责人派工"
refuse 'U9 不在待对照里' round --check U2,U9 没变; [[ $(dec 'coord.round.checks.U2') != null ]] || fail "写错一个就都不改"
ok round --check U2 没变; refuse '还没对照本轮卡' new More 继续
"$CREW" init "$CREW_DIR" --pane "$P" --agent claude >/dev/null; refuse '还没对照本轮卡' new More 继续
ok round --check U1 重评; [[ $(due) == rethink && $(logq '"type":"round","action":"check"') == 2 ]] || fail "对照出要重评，应要求轮换并留日志"

project question
open_round
for n in 1 2; do
  main_run direction new "问题$n"
  sed -i 's/^## \(怪事\|要弄明白什么\|盯的数\|和别的方向不同在哪\)$/&\n有内容/; s/^## 现在猜的原因$/&\n- 猜1：在背/' "$CREW_DIR/directions/F$n.md"
  ok decide "做$n" --scope "问题$n" --round 没变
done
way() { card "$1"; sed -i '/^不涉及$/d; s/^- 方向：$/&'"$2"'/; s/^- 猜测：$/&'"$3"'/; s/^- 结果一：$/&有 → 做甲/; s/^- 结果二：$/&没有 → 做乙/' "$CREW_DIR/tasks/$1.md"; }
# 一个问题可以同时查两个方向：各自的开始都由用户决定，那条决定已经对照过
ok direction F1 --start --by U1; ok direction F2 --start --by U2
way W1 F1 猜1; way W2 F2 猜1; ok spawn W1 claude --readonly; ok spawn W2 claude --readonly
# 决定停一个方向时换过一次就够，照决定去停不再触发
ok decide 停掉F1 --scope 停F1，转问F2 --round 变了
at=$(dec coord.rotationDue.at); ok direction F1 --stop --by U3
[[ $(dec directions.F1.state) == '"stopped"' && $(dec coord.rotationDue.at) == "$at" && $(logq '"type":"rotation-due"') == 1 ]] || fail "照决定停方向不应再触发"
project cleanup
open_round
ok direction new 旧问题; sed -i 's/^## \(怪事\|要弄明白什么\|盯的数\|和别的方向不同在哪\)$/&\n有内容/; s/^## 现在猜的原因$/&\n- 猜1：在背/' "$CREW_DIR/directions/F1.md"
ok decide 做 --scope 做F1 --round 没变; ok direction F1 --start --by U1
ok decide 停掉 --scope 停F1 --round 没变; ok direction F1 --stop --by U2
[[ $(dec coord.rotationDue) == null ]] || fail "只是停方向，不触发轮换"

research_pair() {
  local id
  project "$1"
  open_round
  main_run direction new 新问题
  sed -i 's/^## \(怪事\|要弄明白什么\|盯的数\|和别的方向不同在哪\)$/&\n有内容/; s/^## 现在猜的原因$/&\n- 猜1：原判断\n- 猜2：新判断/' "$CREW_DIR/directions/F1.md"
  ok decide 试试 --scope 问题一 --round 没变
  main_run direction F1 --start --by U1
  for id in R1 R2; do
    card "$id"
    sed -i '/^不涉及$/d; s/^- 方向：$/&F1/; s/^- 猜测：$/&猜1/; s/^- 结果一：$/&有 → 做甲/; s/^- 结果二：$/&没有 → 做乙/' "$CREW_DIR/tasks/$id.md"
    ok spawn "$id" claude --readonly
  done
}
research_pair misses
for id in R1 R2; do
  fill_report "$id" 暂无答案
  sed -i 's/^- 看到的是：$/&没答案/; s/^- 那个数：$/&没动/' "$CREW_DIR/results/$id.md"
  CREW_TASK=$id "$CREW" done >/dev/null
  main_run close "$id"
  if [[ $id == R1 ]]; then [[ $(dec coord.rotationDue) == null ]] || fail "一次没答案不应触发"; fi
done
[[ $(dec coord.rotationDue.kind) == '"rethink"' ]] && grep -q 'F1 连着 2 次没答案' "$T/o" || fail "整批交付同时卡住，须按独立重评交接"

research_pair research
sed -i 's/猜1/猜2/' "$CREW_DIR/tasks/R2.md"
refuse 'F1/猜2.*先对照本轮卡' rebrief R2
[[ $(dec tasks.R2.way.guess) == '"猜1"' && $(dec coord.rotationDue) == null ]] || fail "没对照前原任务不能换猜测"
refuse '还没对照本轮卡.*哪种读出更准' new More 继续
ok round --check F1/猜2 没变; ok rebrief R2; [[ $(dec tasks.R2.way.guess) == '"猜2"' ]] || fail "对照过就能换猜测"
card R3; sed -i '/^不涉及$/d; s/^- 方向：$/&F1/; s/^- 猜测：$/&猜3/; s/^- 结果一：$/&有 → 做甲/; s/^- 结果二：$/&没有 → 做乙/' "$CREW_DIR/tasks/R3.md"; sed -i 's/^- 猜2：新判断$/&\n- 猜3：再一个/' "$CREW_DIR/directions/F1.md"
refuse 'F1/猜3.*先对照本轮卡' spawn R3 claude; [[ ! -e $CREW_DIR/worktrees/R3 && ! -e $CREW_DIR/results/R3.md ]] || fail "没对照前不应留下开工文件"
ok round --check F1/猜3 变了; [[ $(due) == phase ]] || fail "不是本轮的问题就要轮换"
main_run decide 换一个 --scope 纠正 --case "F1 退回：先前判断"
[[ $(dec coord.rotationDue.kind) == '"rethink"' ]] || fail "交接前遇到方向纠正应改为独立重评"
main_run rotate coord
grep -q '独立重评的原始证据' "$T/o" || fail "重评交接不应把旧判断写成接班结论"

# 连着没推进主线就刹车；协调会话自己批资源
project stall
next() { node -e 'const f=process.argv[1],s=require(f); s.coord.rotation={key:"R9",phase:"waiting",from:"x",requestedAt:new Date().toISOString()}; require("fs").writeFileSync(f, JSON.stringify(s))' "$CREW_DIR/crew.json"; ok rotate coord --accept R9; } # 直接跳到等接管
answer() { ok round --answered "$1" --moved "$2"; next; }
open_round 检查一; answer 查了一 没有; open_round 检查二; ok rotate coord --due phase; next
refuse '连着 2 轮没推进主线' round 检查三 --done 查完 "${MAIN[@]}"; grep -q '检查二 → 没答完' "$T/o" || fail "应摆出那几轮: $(cat "$T/o")"
[[ $(dec coord.round) == null ]] || fail "拦下时不应写卡"
ok round 检查三 --done 查完 "${MAIN[@]}" --stuck 缺数据，这轮先下载
# 自己批：标明不是用户原话，不用对照本轮卡；不能顶替用户
ok decide --self 下载样例数据 --scope 2GB，放数据盘；推进问1
grep -q '^> 【协调会话代批，非用户原话】下载样例数据$' "$CREW_DIR/DECISIONS.md" || fail "应标明不是用户原话"
card D1; ok spawn D1 codex --readonly --allow U1; grep -q '协调会话代批，非用户原话】下载样例数据' "$CREW_DIR/tasks/D1.brief.md" || fail "自己批的应能放开任务"
fill_report D1 '用户说「下载样例数据」'; if CREW_TASK=D1 "$CREW" done >"$T/o" 2>&1; then fail "自己批的不能当用户原话引用"; fi
refuse '用法.*--self' decide --self 批了; refuse '用法.*--self' decide --self 批了 --scope 问1 --round 变了
if CREW_TASK=D1 "$CREW" decide --self 我自己批 --scope 用卡 >"$T/o" 2>&1; then fail "只有协调会话能自己批"; fi
answer 查了三 没有; ok round 检查四 --done 查完 "${MAIN[@]}" --stuck 还缺; answer 查了四 没有
refuse '连着 4 轮.*' round 检查五 --done 查完 "${MAIN[@]}" --stuck 再来
ok decide --self 接着做 --scope 问1; refuse '不是用户说的话' round 检查五 --done 查完 "${MAIN[@]}" --by U2
refuse '没有 U8' round 检查五 --done 查完 "${MAIN[@]}" --by U8
ok decide 照你说的改 --scope 先做问2; ok round 检查五 --done 查完 "${MAIN[@]}" --by U3; answer 查了五 第一种能用
sed -i 's/问1：哪种读出能用（U3）/问1：读出的颜色好不好看/' "$CREW_DIR/PROJECT.md"
open_round 推进后重新数; grep -q '写法和上次不同' "$T/o" || fail "同号换内容应提醒: $(cat "$T/o")"
ok mainline; grep -q '第一种能用' "$T/o" && grep -q 照你说的改 "$T/o" && ! grep -q '「【' "$T/o" || fail "主线应只列用户原话: $(cat "$T/o")"
"$CREW" init "$CREW_DIR" --pane "$P" --agent claude >/dev/null; [[ $(dec coord.trail.length) == 5 ]] || fail "重绑应保留轨迹"
"$CREW" rules | grep -q '问2：换个物体还行不行' || fail "规则卡应带主线"
sed -i '/^- 问[12]：/d' "$CREW_DIR/PROJECT.md"; node -e 'const f=process.argv[1],s=require(f); delete s.coord.round; require("fs").writeFileSync(f, JSON.stringify(s))' "$CREW_DIR/crew.json"
refuse '项目页没有“主线待答问题”' round 检查六 --done 查完 "${MAIN[@]}"
python3 - "$CREW_DIR/PROJECT.md" <<'PY'
import sys; p=sys.argv[1]; s=open(p).read(); open(p,'w').write(s.replace('## 当前范围\n','## 当前范围\n'+'长'*1600+'\n',1))
PY
ok status; grep -q '当前范围.*1600 字' "$T/o" || fail "一行写太长也应提醒"
export CREW_DIR="$T/crew"
echo "主会话强制轮换: 通过"
fi

if part coord; then
# 协调会话自己换新会话。窗口里是 cat：打进去的字会原样回显，会话编号由测试给
"$CREW" init "$CREW_DIR" --pane "$P" --agent claude >/dev/null
co() { local sid=$1; shift; TMUX_PANE=$P CLAUDE_CODE_SESSION_ID=$sid "$CREW" "$@" > "$T/o" 2>&1; }
F=$CREW_DIR/results/coord.progress.md
phase() { node -e 'const s=require(process.argv[1]); console.log(s.coord.rotation?.phase||"无")' "$CREW_DIR/crew.json"; }
until_() { local i; for i in $(seq 120); do "$@" && return 0; sleep 0.2; done; return 1; }
is() { [[ $(phase) == "$1" ]]; }
seen() { tmux capture-pane -p -J -t "$P" | grep -q -- "$1"; }
fresh() { tmux send-keys -t "$P" C-u; sleep 0.2; tmux send-keys -t "$P" -R; tmux clear-history -t "$P"; } # 先清掉没回车的字，不然 cat 过后又回显
# 接管输出：用户交代的事照做但不顶替主线；只有等用户的任务在跑不能停；反例是主线全等用户时停下
accept_tip() {
  local w
  for w in '用户交代过.*这一轮就做，不用等用户再催' '不算本轮要回答的主线问题，除非它本身能回答那个问题' '本轮问题要选不等用户说话也能答的' \
    '接管后先别停：停下来等消息之前，要已经派出至少一个不靠用户就能往前走的主线任务' '只有等用户开口的任务在跑，不算' '主线剩下的事都要用户定时，说清在等什么再停下' '不硬造任务' '只有要改主线才问用户'; do
    grep -q -- "$w" "$T/o" || fail "接管输出缺 $w: $(cat "$T/o")"
  done
}
co old round 选哪个方案 --done 方案定稿 "${MAIN[@]}"; card T1; co old spawn T1 codex || fail "$(cat "$T/o")"
if CLAUDE_CODE_SESSION_ID=x TMUX_PANE=%99999 "$CREW" rotate coord > "$T/o" 2>&1; then fail "别的窗口不能替协调会话换"; fi
if CREW_TASK=T1 "$CREW" rotate coord > "$T/o" 2>&1; then fail "子会话不能换协调会话"; fi
co old decide 定稿 --scope 进入实现 --round 变了
grep -q '主会话必须轮换.*U1' "$T/o" || fail "正式派工前应主动要求轮换"
if co old new First 测试; then fail "不能等到 ready 才拦派工"; fi
echo 旧交接 > "$F"; sleep 0.1
co old rotate coord; grep -q 'R1 已登记' "$T/o" && grep -q '本轮卡要写明本轮要回答：选哪个方案' "$T/o" || fail "登记: $(cat "$T/o")"
co old rotate coord; grep -q '未重复发起' "$T/o" || fail 重复登记
if co old rotate coord --ready R1; then fail "旧交接应拒绝"; fi; grep -q '之前写的' "$T/o" || fail "$(cat "$T/o")"
seq 41 > "$F"; if co old rotate coord --ready R1; then fail "超过 40 行应拒绝"; fi
co old decide 可以 --scope 交接前照常记账; echo 新交接 > "$F"; echo 接着补小检查 > "$CREW_DIR/results/coord.suggest.md"
# 交接后消息排队；等空下来，清空，再发接班说明
co old rotate coord --ready R1 || fail "$(cat "$T/o")"
CREW_TASK=T1 "$CREW" ask 交接时的问题 | grep -q 交接中 || fail "交接中应排队"
if co old new T9 x; then fail "交接后旧会话不能再操作"; fi; grep -q 'cancel R1' "$T/o" || fail "$(cat "$T/o")"
"$CREW" status | grep -q 'coord · R1' || fail "status 应显示"
until_ is waiting || fail "没清空: $(phase)"; until_ seen '接班 R1' || fail 没发接班说明
tmux capture-pane -p -J -t "$P" > "$T/pane"; grep -q '^/clear' "$T/pane" || fail 没输入清空命令
! grep -q 交接时的问题 "$T/pane" || fail "接管前不该送消息"
if co old rotate coord --accept R1; then fail "旧会话不能接管"; fi; grep -q 还是旧会话 "$T/o" || fail "$(cat "$T/o")"
if co new new T9 x; then fail "接管前新会话不能操作"; fi
co new pending coord && grep -q '交接时的问题' "$T/o" || fail 待办
grep -q '上一轮（已结束.*选哪个方案' "$T/o" || fail "换会话期间旧卡应标明已结束: $(cat "$T/o")"
tmux capture-pane -p -J -t "$P" > "$T/pane"; grep -q 'crew mainline' "$T/pane" && ! grep -q coord.suggest "$T/pane" || fail "接班说明应先让看主线，不提建议"
co new mainline || fail "接管前应能看主线"
for w in '- 问1：哪种读出能用' '现在知道：第一种能跑' '「定稿」' '选哪个方案 → 没答完.*刚结束的一轮'; do grep -q -- "$w" "$T/o" || fail "主线里缺 $w: $(cat "$T/o")"; done
co new rotate coord --accept R1 || fail "$(cat "$T/o")"; is 无 || fail 没结束
grep -q '问2：换个物体还行不行' "$T/o" && grep -q '写好本轮卡后会告诉你' "$T/o" && ! grep -q coord.suggest "$T/o" || fail "接管时应给主线、压住建议: $(cat "$T/o")"
[[ $(dec 'coord.trail[0].user') == '"U1"' ]] || fail "用户改的一轮应记下编号"
grep -q '上一轮已结束.*本轮卡' "$T/o" || fail "接管后应说明写本轮卡: $(cat "$T/o")"
accept_tip
until_ seen 交接时的问题 || fail "接管后应送出排队的消息"
co new rotate coord --accept R1; grep -q 未重复 "$T/o" || fail 重复接管
if co new new T9 x; then fail "到期换来的新会话要先写自己的本轮卡"; fi; grep -q '还没有本轮卡' "$T/o" || fail "$(cat "$T/o")"
co new round 接班后做什么 --done 全部跑完 --for 问2 --then 知道换物体行不行
grep -q 'coord.suggest.md' "$T/o" || fail "写好本轮卡后才给上一任的建议: $(cat "$T/o")"
co new new T9 x || fail "接管后应能操作"
if co old new Old 旧; then fail "原窗格里旧会话的迟到命令也要拦"; fi
[[ $(dec coord.rotationDue) == null && $(dec coord.round.question) == '"接班后做什么"' ]] || fail "接班后才解除限制"
card Live; co new spawn Live codex --readonly || fail "$(cat "$T/o")"
co new rotate coord --due rethink
# 正在忙、有草稿都等；等过了头自动取消，说明原因，对话没动
fresh; tmux send-keys -t "$P" -l '❯ 用户的草稿'
co new rotate coord; echo 交接二 > "$F"; co new rotate coord --ready R2; sleep 2.5; is ready || fail "有草稿应等着: $(phase)"
! seen /clear || fail "有草稿不能清空"
until_ is 无 || fail "到时应取消"; fresh
if co new new TooEarly 旧; then fail "超时取消不能开新工作"; fi
until_ seen '没换成.*输入框里有字' || fail "应说明没换成的原因"
# 空下来以后又开始新一轮：取消
fresh; co new rotate coord; echo 交接三 > "$F"; co new rotate coord --ready R3; until_ grep -q '"R3","action":"idle"' "$CREW_DIR/log.jsonl" || fail 没等到空闲; tmux send-keys -t "$P" -l 'esc to interrupt'
until_ is 无 || fail "新一轮对话应取消"; ! seen /clear || fail "不该清空"; fresh
until_ seen '新一轮对话' || fail "应说明取消原因"
# 用户叫停；重新 init 也算作废
co new rotate coord; co new rotate coord --cancel R4; is 无 || fail 取消
co new rotate coord; "$CREW" init "$CREW_DIR" --pane "$P" --agent claude >/dev/null; is 无 || fail "重新绑定应清掉轮换"

# 到期独立于轮换进度，收发不加计数门槛。取消、重新绑定都不能解锁。
co new pending coord; grep -q '主会话必须轮换.*独立重评' "$T/o" || fail "重新绑定不应清除重评"
co new rotate coord; co new status; grep -q 'R6 在写交接' "$T/o" || fail "交接时应显示进度"
if co new spawn T9 claude; then fail "写交接时不能派工"; fi
co new rotate coord --cancel R6
co new pending coord; grep -q '主会话必须轮换' "$T/o" || fail "取消不应清除轮换要求"
co new close T1 || fail "到期后可以收尾"

# 模拟 Codex /new 的工作树菜单。cat 把终端按键逐字转给假界面，不接入模型。
cat > "$T/menu.py" <<'PY'
import subprocess, sys, tty
tty.setcbreak(0)
keys = subprocess.Popen(['cat'], stdout=subprocess.PIPE).stdout
assert keys.readline().strip() == b'/new'
print('Where should the new conversation run?\n\n› 1. Use current Git worktree\n  2. Create new Git worktree\n\n  enter select · esc back', flush=True)
assert keys.read(1) == b'1'
print('\033[2J\033[H', end='', flush=True)
brief = keys.readline().decode()
assert brief.startswith('[crew 接班 ')
with open(sys.argv[1], 'w') as f:
    f.write(brief)
keys.read()
PY
CP=$(tmux new-window -d -P -F '#{pane_id}' -t "$S:" -n codex "exec python3 '$T/menu.py' '$T/brief'")
inherited=%99999
cx() { local sid=$1; shift; CODEX_THREAD_ID=$sid TMUX_PANE=$inherited "$CREW" "$@" >"$T/o" 2>&1; }
cx before init "$CREW_DIR" --pane "$CP" --agent codex
if cx before new Before 接班前; then fail "换平台重绑也不能开新工作"; fi
# 后台继承的窗格号也可能恰好属于在途任务。主线程和接班说明可核实，普通子会话不能借此取得主身份。
inherited=$(dec tasks.Live.pane | tr -d '"')
cx other pending; grep -q '^Live 交接待办' "$T/o" || fail "未绑定的线程仍按窗格认任务"
CREW_TASK=Live cx before pending; grep -q '^Live 交接待办' "$T/o" || fail "显式子任务身份优先"
cx before pending; grep -q '^coord 交接待办' "$T/o" || fail "过期窗格不应盖过登记的主线程"
cx before rotate coord; echo 接班 > "$F"; cx before rotate coord --ready R7
if cx other rotate coord --accept R7; then fail "仍处于 ready 不能提前接管"; fi
until_ test -s "$T/brief" || fail "Codex /new 没有回到输入框，或接班说明发错了"
grep -q '独立重评' "$T/brief" || fail "独立重评的要求应带到新会话"
[[ $(logq 'worktree-current') == 1 ]] || fail "应只选一次当前工作树"
token=$(sed -n 's/.*CREW_HANDOFF=\([a-f0-9]*\).*/\1/p' "$T/brief")
[[ -n $token ]] && ! grep -q "$token" "$CREW_DIR/crew.json" || fail "接班码只应出现在发给该窗格的说明里"
if CREW_HANDOFF=$token cx before rotate coord --accept R7; then fail "旧线程拿接班码也不能接管"; fi
if CREW_HANDOFF=wrong cx after rotate coord --accept R7; then fail "错误的接班码不能替代过期的窗格号"; fi
if CREW_TASK=Live CREW_HANDOFF=$token cx after rotate coord --accept R7; then fail "子任务不能带码接管主会话"; fi
CREW_HANDOFF=$token cx after rotate coord --accept R7 || fail "新线程带完整前缀应能接管: $(cat "$T/o")"
is 无 && [[ $(dec coord.health.received) == 0 && $(dec coord.rotationDue) == null ]] || fail "接管后应清掉轮换和计数"
if CREW_HANDOFF=$token cx before rotate coord; then fail "接班码不允许旧会话发起下一轮"; fi
if cx before new Late 旧; then fail "Codex 旧线程的迟到命令不应执行"; fi
if cx before send up 迟到; then fail "旧线程不能借用在途任务的身份"; fi
grep -q '旧会话停止操作' "$T/o" || fail "旧线程应按已离任的主会话处理"
if cx after new After 接班后; then fail "独立重评后要重新写本轮卡"; fi
cx after round 重新判断 --done 有结论 "${MAIN[@]}"; cx after new After 接班后 || fail "接管后新线程应可继续"
# 没到期、自己要求换的：问题没变，本轮卡接着用
sleep 0.3; cx after rotate coord || fail "$(cat "$T/o")"
node -e 'const f=process.argv[1],s=require(f); Object.assign(s.coord.rotation,{phase:"waiting",from:"after"}); require("fs").writeFileSync(f, JSON.stringify(s))' "$CREW_DIR/crew.json"
CODEX_THREAD_ID=third TMUX_PANE=$CP "$CREW" rotate coord --accept R8 >"$T/o" 2>&1 || fail "$(cat "$T/o")"
grep -q '本轮卡接着用.*重新判断' "$T/o" && [[ $(dec coord.round.question) == '"重新判断"' ]] || fail "没到期就换，本轮卡应留着: $(cat "$T/o")"
accept_tip
echo "协调会话换会话: 通过"
fi

if part names; then
# 窗口名“任务号-短名”
B=$CREW_DIR/tasks
wname() { tmux -u display -p -t "$(dec "tasks['$1'].pane" | tr -d '"')" '#{window_name}'; }
is() { [[ $(wname "$1") == "$2" ]] || fail "$1 的窗口应叫 $2，实际 $(wname "$1")"; }
row() { "$CREW" status > "$T/st"; grep -q "^$1  *$2 " "$T/st" || fail "status 里 $1 应写 $2: $(grep "^$1 " "$T/st")"; }
named() { sed -i "s/^## 窗口名（可选）\$/&\n$2/" "$B/$1.md"; }
# 1. 卡里写了用卡里的，会让 tmux 认错的字符去掉；没写取标题；不写平台
card N1; named N1 '“审: 读出.代码”'; "$CREW" spawn N1 codex --readonly > "$T/o"; is N1 N1-审读出代码; row N1 审读出代码
"$CREW" new N2 '审 N1：折角的代码' >/dev/null; sed -i 's/^## \(目标\|主线对应\|只做\|不做\|完成标准\|停下来问\)$/&\nx/; s/^## 方向$/&\n不涉及/' "$B/N2.md"
"$CREW" spawn N2 claude --readonly >/dev/null; is N2 N2-审N1; row N2 审N1
card N3; sed -i '1s/.*/# N3：……/' "$B/N3.md"; "$CREW" spawn N3 claude --readonly >/dev/null || fail "取不出短名也不应拦"; is N3 N3
# 2. 打印的“看它”命令原样粘贴就能用，改名以后也一样
look=$(sed -n 's/.*\(tmux select-window -t [^；）]*\).*/\1/p' "$T/o"); [[ -n $look ]] || fail "应打印看它的命令: $(cat "$T/o")"
bash -c "$look"; [[ $(tmux -u display -p -t "$S:" '#{window_name}') == N1-审读出代码 ]] || fail "“看它”命令没切到 N1"
# 3. 中途改名：上级和自己能改，别人不能；非 UTF-8 环境也不会变成下划线；空的、太长的
CREW_TASK=N1 "$CREW" name N1 '改 "读出": 代码' >/dev/null; is N1 N1-改读出代码; row N1 改读出代码
LC_ALL=C LANG=C "$CREW" name N1 写判据 >/dev/null; is N1 N1-写判据; LC_ALL=C LANG=C "$CREW" status | grep -q '^N1  *写判据 ' || fail "LC_ALL=C 时 status 的短名不对"
CREW_TASK=N2 "$CREW" name N1 乱改 2>/dev/null && fail "别的任务不能改"; "$CREW" name N1 '：“”.' 2>/dev/null && fail "没有能用的字应报错"; is N1 N1-写判据
"$CREW" name N1 '#(touch '"$T"'/bad)#{pane_id}' >/dev/null; [[ ! -e $T/bad && $(wname N1) != *[#%{]* ]] || fail "短名不能被 tmux 当格式"
"$CREW" name N1 一二三四五六七八 > "$T/o"; short=$(sed -n 's/.*超过 6 个汉字，改成了“\(.*\)”.*/\1/p' "$T/o"); [[ -n $short && $short != 一二三四五六七八 ]] || fail "太长应截短并说明: $(cat "$T/o")"; is N1 "N1-$short"; row N1 "$short"; bash -c "$look"; [[ $(tmux display -p -t "$S:" '#{window_id}') == "$(dec tasks.N1.window | tr -d '"')" ]] || fail "改名后“看它”命令应仍有效"
"$CREW" name N1 >/dev/null; is N1 N1-审读出代码
# 4. 改名不影响收消息和关闭；用户手工改的名，status 照窗口写
"$CREW" name N1 写判据 >/dev/null; "$CREW" send N1 你好 | grep -q 已送达 || fail "改名后应照常收消息"
tmux rename-window -t "$(dec tasks.N2.window | tr -d '"')" N2-手工改的; row N2 手工改的
# 5. 关了再接续：卡没改就沿用改过的名，卡改了用卡上的；关着时也能先改
"$CREW" close N1 >/dev/null; tmux -u list-windows -t "$S" -F '#W' | grep -q '^N1-' && fail "改名后应能关掉窗口"; row N1 写判据
"$CREW" spawn N1 codex --readonly >/dev/null; is N1 N1-写判据; "$CREW" close N1 >/dev/null
sed -i 's/^“审: 读出.代码”$/跑实验/' "$B/N1.md"; "$CREW" spawn N1 codex --readonly >/dev/null; is N1 N1-跑实验; "$CREW" close N1 >/dev/null
"$CREW" name N1 先定名 | grep -q 先记下 || fail "没窗口应说明"; "$CREW" spawn N1 claude --readonly >/dev/null; is N1 N1-先定名
# 6. 改这个功能之前启动的任务：没有登记短名，窗口是旧名字
node -e 'const f=process.argv[1],fs=require("fs"),s=JSON.parse(fs.readFileSync(f));for(const k of ["short","cardShort","binding"])delete s.tasks.N2[k];fs.writeFileSync(f,JSON.stringify(s))' "$CREW_DIR/crew.json"
W2=$(dec tasks.N2.window | tr -d '"'); tmux set-option -wu -t "$W2" @crew_window; tmux rename-window -t "$W2" N2-claude; row N2 claude
"$CREW" name N2 >/dev/null; is N2 N2-审N1; row N2 审N1
# 手工改掉了前缀也认得出；列不出窗口要报错，不能只改记录
tmux rename-window -t "$W2" 手工名; row N2 手工名; "$CREW" name N2 核对 >/dev/null; is N2 N2-核对
mkdir "$T/mock"; printf '#!/bin/sh\ncase "$*" in *list-windows*) exit 1;; esac\nexec %s "$@"\n' "$(command -v tmux)" > "$T/mock/tmux"; chmod +x "$T/mock/tmux"
PATH="$T/mock:$PATH" "$CREW" name N2 新名 >/dev/null 2>&1 && fail "列不出窗口应报错"; is N2 N2-核对; row N2 核对
# 编号被别的会话的窗口占了，名字也像：不改别人的窗口，status 也不说窗口在
tmux new-session -d -s "$S-b" -n N2-claude -c "$T" cat; own_tmux "$S-b"
node -e 'const [f,pane,window]=process.argv.slice(1),fs=require("fs"),s=JSON.parse(fs.readFileSync(f));Object.assign(s.tasks.N2,{pane,window});fs.writeFileSync(f,JSON.stringify(s))' "$CREW_DIR/crew.json" $(tmux display -p -t "$S-b:" '#{pane_id} #{window_id}')
out=$("$CREW" name N2 新名 2>&1) && fail "认不准的窗口不应改名"; grep -q '核对不出' <<< "$out" || fail "应说明没改: $out"; is N2 N2-claude
row N2 核对; grep -q '^N2 .*窗口对不上' "$T/st" || fail "认不准的窗口 status 应说明"
tmux kill-session -t "$S-b"
# 7. 讨论组：成员用议题卡的短名，用讨论编号一起改
"$CREW" new ND 用哪种头 --discuss >/dev/null; sed -i 's/^## \(议题\|主线对应\|要产出\)$/&\nx/' "$B/ND.md"; named ND 选哪种头
"$CREW" discuss ND --members claude,agy | grep -q 'ND-A-选哪种头' || fail "讨论启动应报窗口名"; is ND-A ND-A-选哪种头; is ND-B ND-B-选哪种头
"$CREW" name ND 比两种头 >/dev/null; is ND-A ND-A-比两种头; is ND-B ND-B-比两种头; row ND-B 比两种头
"$CREW" name ND >/dev/null; is ND-A ND-A-选哪种头
# 还没批准的讨论没有成员：说清楚去哪儿写短名；写了以后批准启动就用它
"$CREW" lead N1 >/dev/null; "$CREW" new N1-D2 待批准 --discuss >/dev/null; sed -i 's/^## \(议题\|主线对应\|要产出\)$/&\nx/' "$B/N1-D2.md"
CREW_TASK=N1 "$CREW" discuss N1-D2 --members codex,claude >/dev/null
out=$("$CREW" name N1-D2 新短名 2>&1) && fail "没启动的讨论改名应报错"; grep -q '还没启动.*窗口名' <<< "$out" || fail "没启动的讨论改名应说清去哪儿写: $out"
named N1-D2 比两种问法; "$CREW" discuss N1-D2 --approve >/dev/null; CREW_TASK=N1 "$CREW" discuss N1-D2 --members codex,claude >/dev/null; is N1-D2-A N1-D2-A-比两种问法
# 以前关掉的成员没登记短名：从议题卡标题取，不把讨论编号当名字
"$CREW" close ND >/dev/null; sed -i '/^选哪种头$/d' "$B/ND.md"
node -e 'const f=process.argv[1],fs=require("fs"),s=JSON.parse(fs.readFileSync(f));for(const k of ["short","cardShort"])delete s.tasks["ND-A"][k];fs.writeFileSync(f,JSON.stringify(s))' "$CREW_DIR/crew.json"; row ND-A 用哪种头
fi

if part preflight; then
  card T6
  python3 - "$CREW_DIR/tasks/T6.md" <<'PYT6CARD'
import sys
p = sys.argv[1]
s = open(p, encoding='utf-8').read()
start = s.index('## 只做')
end = s.index('\n## 不做', start)
s = s[:start] + '## 只做\n在协作目录建立 `research_T6/research_plan.md`。\n\n## 不做' + s[end + len('\n## 不做'):]
open(p, 'w', encoding='utf-8').write(s)
PYT6CARD
  out=$("$CREW" spawn T6 codex --readonly)
  printf '%s\n' "$out" | grep -Fq '只读派工预检' || fail "派工前应提示任务卡额外产物"
  grep -Fq "只写 $CREW_DIR/results/T6.md 和 $CREW_DIR/results/T6.progress.md" "$CREW_DIR/tasks/T6.brief.md" || fail "提示不得扩大开工包写入范围"
  printf '%s\n' "$out" | grep -Fq 'research_T6/research_plan.md' || fail "提示应点明具体冲突产物"
  card T8
  python3 - "$CREW_DIR/tasks/T8.md" <<'PYT6REPORT'
import sys
p = sys.argv[1]
s = open(p, encoding='utf-8').read()
start = s.index('## 只做')
end = s.index('\n## 不做', start)
s = s[:start] + '## 只做\n将结论写入 `results/T8.md`，核对输入 `source.md`。\n\n## 不做' + s[end + len('\n## 不做'):]
open(p, 'w', encoding='utf-8').write(s)
PYT6REPORT
  out=$("$CREW" spawn T8 codex --readonly)
  printf '%s\n' "$out" | grep -Fq '只读派工预检' && fail "正常报告产物不应提示"
  card T7
  python3 - "$CREW_DIR/tasks/T7.md" <<'PYT6WRITABLE'
import sys
p = sys.argv[1]
s = open(p, encoding='utf-8').read()
start = s.index('## 只做')
end = s.index('\n## 不做', start)
s = s[:start] + '## 只做\n在工作目录生成 `research_T7/plan.md`。\n\n## 不做' + s[end + len('\n## 不做'):]
open(p, 'w', encoding='utf-8').write(s)
PYT6WRITABLE
  out=$("$CREW" spawn T7 codex)
  printf '%s\n' "$out" | grep -Fq '只读派工预检' && fail "普通可写任务不应触发只读提示"
  card TL
  python3 - "$CREW_DIR/tasks/TL.md" <<'PYT6LEAD'
import sys
p = sys.argv[1]
s = open(p, encoding='utf-8').read()
start = s.index('## 只做')
end = s.index('\n## 不做', start)
s = s[:start] + '## 只做\n更新 `PROJECT.md` 中路线 TL，建立 `tasks/TL-1.md` 和 `tasks/TL-D1.md`，写入 `research_TL/private.md`。\n\n## 不做' + s[end + len('\n## 不做'):]
open(p, 'w', encoding='utf-8').write(s)
PYT6LEAD
  out=$("$CREW" spawn TL codex --readonly --lead)
  printf '%s\n' "$out" | grep -Fq 'research_TL/private.md' || fail "只读 leader 的越界文件应继续提示"
  printf '%s\n' "$out" | grep -Fq 'tasks/TL-1.md' && fail "只读 leader 的下级任务卡应按既有白名单放行"
  printf '%s\n' "$out" | grep -Fq 'tasks/TL-D1.md' && fail "只读 leader 的讨论卡应按既有白名单放行"
  grep -Fq "项目页 $CREW_DIR/PROJECT.md 里“路线 TL”一节" "$CREW_DIR/tasks/TL.brief.md" || fail "只读 leader 的路线节权限应保留"
  grep -Fq "$CREW_DIR/tasks/TL-*.md" "$CREW_DIR/tasks/TL.brief.md" || fail "只读 leader 的讨论卡权限应保留"
  card T9
  python3 - "$CREW_DIR/tasks/T9.md" <<'PYT6DISCUSS'
import sys
p = sys.argv[1]
s = open(p, encoding='utf-8').read()
start = s.index('## 只做')
end = s.index('\n## 不做', start)
s = s[:start] + '## 只做\n写 `tasks/T9-D1.md` 并建立 `tasks/T8-D1.md`。\n\n## 不做' + s[end + len('\n## 不做'):]
open(p, 'w', encoding='utf-8').write(s)
PYT6DISCUSS
  out=$("$CREW" spawn T9 codex --readonly)
  printf '%s\n' "$out" | grep -Fq '只读派工预检' || fail "普通只读任务写其他任务卡时应提示"
  printf '%s\n' "$out" | grep -Fq 'tasks/T8-D1.md' || fail "普通只读任务应提示其他任务讨论卡"
  printf '%s\n' "$out" | grep -Fq 'tasks/T9-D1.md' && fail "普通只读任务自己的讨论卡应放行"
  grep -Fq '自己发起、卡号以 T9-D 开头并接数字的讨论卡' "$CREW_DIR/tasks/T9.brief.md" || fail "普通只读任务的讨论卡例外应保留在开工包"
  grep -Fq "$CREW_DIR/tasks/T9-D<n>.md" "$CREW_DIR/tasks/T9.brief.md" && fail "占位写法不应作为字面路径写进开工包"
  echo "通过：提示 T2 类产物冲突；TL 下级卡和讨论卡可用；普通只读任务仅可写自己的讨论卡"
fi
echo "mechanics${ONLY:+ $ONLY}: 全部通过"
