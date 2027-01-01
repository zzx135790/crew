// 真实命令 + 独立 tmux（cat 代替 agent）：不确定的消息谁能处置、怎么处置；旧版留下的消息收编；排着没人送的接着送。
// 送到一半被杀的每一步在 crash.mjs 里试，这里直接把记录摆成那个样子
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { procToken } from '../lib/store.mjs';
import { bin, dir, env, events, fill, run, state, mux, withProject, crew, as, CARD } from './fixture.mjs';

const KILL = fileURLToPath(new URL('kill-at.cjs', import.meta.url));
const no = (re, fn) => assert.throws(fn, (e) => { assert.match(e.stderr + e.stdout, re); return true; });
const edit = (fn) => { const s = state(); const r = fn(s); fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify(s, null, 2) + '\n'); return r; };
const screen = (id) => mux('capture-pane', '-p', '-J', '-S', '-200', '-t', id === 'coord' ? state().coord.pane : state().tasks[id].pane).replace(/\n/g, '');
const times = (id, what) => screen(id).split(what).length - 1;
const until = (fn, what) => { for (let i = 0; i < 300; i++) { if (fn()) return; spawnSync('sleep', ['0.05']); } assert.fail(`等不到：${what}`); };
const ago = (ms) => new Date(Date.now() - ms).toISOString();
// cat 会把收到的一行再显示一遍，所以送达一次在屏幕上是两份
const ONCE = 2;
const put = (to, text, more) => edit((s) => { s.counters ||= {}; const mid = `M${900 + Object.keys(s.mail || {}).length + (put.n = (put.n || 0) + 1)}`; (s.mail ||= {})[mid] = { to, text, by: 'coord', at: ago(60000), state: 'queued', attempt: 0, ...more }; return mid; });

await withProject(async () => {
  for (const id of ['T1', 'T2']) { crew(null, 'new', id, id); fill(`tasks/${id}.md`, CARD); crew(null, 'spawn', id, 'claude', '--kind', 'long', '--readonly', ...(id === 'T1' ? ['--lead'] : [])); }
  as('T1', 'new', 'T1-1', '下级'); fill('tasks/T1-1.md', CARD); as('T1', 'spawn', 'T1-1', 'claude', '--kind', 'search', '--readonly');

  // 1. 不确定的消息：列事实；无关的会话不能处置；没写看到什么、看的是旧情况都不算
  const a = put('T1-1', '不确定甲', { state: 'uncertain', attempt: 2, why: 'interrupted', since: ago(1000) });
  assert.match(crew(null, 'status'), new RegExp(`${a}.*crew send --resolve ${a}`));
  assert.match(as('T1', 'send', '--resolve', a), /第 2 次投递[\s\S]*不确定甲[\s\S]*sent --attempt 2[\s\S]*retry --attempt 2/);
  no(/由它自己、它的上级或协调会话核实/, () => as('T2', 'send', '--resolve', a, 'sent', '--attempt', '2', '--evidence', 'x'));
  no(/用法/, () => as('T1', 'send', '--resolve', a, 'sent', '--attempt', '2'));
  no(/现在是第 2 次投递不确定，你核实的是第 1 次/, () => as('T1', 'send', '--resolve', a, 'retry', '--attempt', '1', '--evidence', '没有'));
  assert.equal(state().mail[a].state, 'uncertain'); assert.equal(times('T1-1', '不确定甲'), 0, '核实之前不会自己重发');
  // 没收到：上级重发，恰好一次；收到了：自己销掉，不再打
  as('T1', 'send', '--resolve', a, 'retry', '--attempt', '2', '--evidence', '窗口里没有这条');
  assert.equal(state().mail?.[a], undefined); assert.equal(times('T1-1', '不确定甲'), ONCE);
  const r = events().find((e) => e.type === 'resolved' && e.queueId === a); assert.deepEqual([r.as, r.by, r.attempt, r.evidence], ['retry', 'T1', 2, '窗口里没有这条']);
  assert.equal(events().find((e) => e.type === 'delivered' && e.queueId === a).attempt, 3);
  const b = put('T1-1', '不确定乙', { state: 'uncertain', attempt: 1, why: 'error', since: ago(1000) });
  as('T1-1', 'send', '--resolve', b, 'sent', '--attempt', '1', '--evidence', '我看到了');
  assert.equal(state().mail?.[b], undefined); assert.equal(times('T1-1', '不确定乙'), 0);
  no(/已经送达或处置过了/, () => crew(null, 'send', '--resolve', b, 'sent', '--attempt', '1', '--evidence', 'x'));
  // 后面排着的不被它挡住
  const c = put('T2', '不确定丙', { state: 'uncertain', attempt: 1, why: 'error', since: ago(1000) });
  crew(null, 'send', 'T2', '后面的照常送'); assert.equal(times('T2', '后面的照常送'), ONCE); assert.equal(state().mail[c].state, 'uncertain');
  crew(null, 'send', '--resolve', c, 'sent', '--attempt', '1', '--evidence', 'x');

  // 别的进程占着收件锁送一长串时，看和处置都不用等
  const w = put('T2', '不确定戊', { state: 'uncertain', attempt: 1, why: 'error' }); const lock = path.join(dir, 'outbox/T2.lock');
  fs.symlinkSync(procToken(), lock); crew(null, 'send', '--resolve', w); crew(null, 'send', '--resolve', w, 'sent', '--attempt', '1', '--evidence', 'x'); fs.unlinkSync(lock);

  // 2. 送它的进程没了：改记不确定，不重发，并告诉收件人的上级
  const d = put('T1-1', '不确定丁', { state: 'sending', attempt: 1, sender: '1:1:x', since: ago(60000) });
  assert.match(as('T1', 'send', '--resolve', d), /打字途中送它的进程没了/);
  until(() => times('T1', `${d} 送到一半断了`), 'T1 收到通知'); assert.equal(times('T1-1', '不确定丁'), 0);
  as('T1', 'send', '--resolve', d, 'sent', '--attempt', '1', '--evidence', 'x');

  // 3. 旧版留在 outbox/ 里的：收进来、送一次、文件删掉；收编途中在每一步被杀，也不丢不重
  const box = path.join(dir, 'outbox/T2'); fs.mkdirSync(box, { recursive: true });
  const count = path.join(dir, '../count');
  const old = (n) => fs.writeFileSync(path.join(box, `${Date.now() - 1000}-${n}.txt`), `旧消息 ${n}#`);
  const go = (vars) => spawnSync(process.execPath, ['--require', KILL, bin, 'send', 'T2', '触发'], { cwd: path.dirname(dir), env: { ...env, CREW_DIR: dir, CREW_TEST_STRANDED_MS: '0', ...vars }, encoding: 'utf8' });
  old('0'); assert.equal(go({ CREW_KILL_COUNT: count }).status, 0);
  assert.equal(times('T2', '旧消息 0#'), ONCE); assert.deepEqual(fs.readdirSync(box), []);
  const steps = JSON.parse(fs.readFileSync(count, 'utf8')); const end = steps.findIndex((x, i) => x.startsWith('tmux send-keys') && i > 0);
  assert.ok(end > 5, steps.join('；'));
  const mute = path.join(dir, 'outbox/coord.lock'); fs.symlinkSync(procToken(), mute); // 每次都会通知协调会话，先占住它的收件锁，免得一条条送
  for (let n = 1; n <= end; n++) { // 每次都先补齐再试下一步，步数才对得上
    old(`k${n}`); assert.equal(go({ CREW_KILL_AT: String(n) }).signal, 'SIGKILL', steps[n - 1]);
    const z = put('T2', '看一眼', { state: 'sending', attempt: 1, sender: '1:1:x' });
    run(bin, ['send', '--resolve', z], { CREW_DIR: dir, CREW_TEST_STRANDED_MS: '99999999' }); // 只看，顺带收编；别让后台开始送
    const where = `停在第 ${n} 步之前（${steps[n - 1]}）`;
    assert.deepEqual(fs.readdirSync(box), [], where);
    assert.equal(Object.values(state().mail).filter((m) => m.text === `旧消息 k${n}#`).length, 1, `${where}：应恰好有一份`);
  }
  assert.ok(!screen('T2').includes('旧消息 k')); assert.ok(Object.values(state().mail).filter((m) => m.to === 'T2').every((m) => ['queued', 'uncertain'].includes(m.state)));
  edit((s) => { s.mail = {}; }); fs.unlinkSync(mute);

  // 4. 排上了、没人在送：随便谁下一次用 crew，都顺手接着送；窗口没了的留着，不丢
  const e = put('T1', '没人送的');
  run(bin, ['status'], { CREW_DIR: dir, CREW_TEST_STRANDED_MS: '0' }); until(() => !state().mail?.[e], '补送'); assert.equal(times('T1', '没人送的'), ONCE);
  mux('kill-pane', '-t', state().tasks.T2.pane);
  assert.match(crew(null, 'send', 'T2', '窗口没了'), /消息留着没丢/); assert.equal(Object.values(state().mail).filter((m) => m.to === 'T2' && m.state === 'queued').length, 1);
});
console.log('mail: 全部通过');
