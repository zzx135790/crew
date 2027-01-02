// 真实命令 + 独立 tmux（cat 代替 agent）：断过以后、窗口编号被别人用了以后、启动到一半上级没了——接着用 crew 会不会误伤、卡死或者悄悄漏掉。
// 每一步都断一遍的在 crash.mjs，这里是它试不到的：断和重跑之间外面也变了。
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bin, dir, env, events, fill, info, mux, run, state, text, tmp, withProject, crew, as, CARD, REPORT } from './fixture.mjs';

const KILL = fileURLToPath(new URL('kill-at.cjs', import.meta.url));
const no = (re, fn) => assert.throws(fn, (e) => { assert.match(e.stderr + e.stdout, re); return true; });
const edit = (fn) => { const s = state(); fn(s); fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify(s, null, 2) + '\n'); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, what) => { for (let i = 0; i < 200; i++) { if (fn()) return; await wait(50); } assert.fail(`等不到：${what}`); };
const both = (who, args, vars = {}) => { const r = spawnSync(process.execPath, [...(vars.CREW_KILL_AT || vars.CREW_KILL_COUNT ? ['--require', KILL] : []), bin, ...args], { cwd: tmp, encoding: 'utf8', env: { ...env, CREW_DIR: dir, ...(who ? { CREW_TASK: who, CREW_INSTANCE: state().tasks[who].instance } : {}), ...vars } }); return { ...r, all: r.stdout + r.stderr }; };
const now = { CREW_TEST_STRANDED_MS: '0' };   // 排着没人送的马上接着送
const make = (id, ...more) => { crew(null, 'new', id, id, ...more); fill(`tasks/${id}.md`, CARD); };
const start = (id, ...more) => crew(null, 'spawn', id, 'claude', '--kind', 'long', ...more);
const screen = (pane) => mux('capture-pane', '-p', '-J', '-S', '-200', '-t', pane).replace(/\n/g, '');
const alive = (pane) => mux('list-panes', '-a', '-F', '#{pane_id}').split('\n').includes(pane);
const other = (cmd = 'cat') => mux('new-window', '-d', '-t', 'probe:', '-P', '-F', '#{pane_id}', cmd);
const mail = (to) => Object.values(state().mail || {}).filter((m) => m.to === to);

// 第一次 init 断在任何一步，再运行一次都能接着建好。用法：node test/aftermath.mjs [init|rest]，不写就都跑
const only = process.argv[2];
if (only !== 'rest') {
  const count = path.join(tmp, 'n'); mux('-f', '/dev/null', 'new-session', '-d', '-s', 'boot', 'cat'); const pane = mux('list-panes', '-t', 'boot', '-F', '#{pane_id}');
  const call = (at, args, vars = {}) => new Promise((done) => {
    const p = spawn(process.execPath, [...(vars.CREW_KILL_AT || vars.CREW_KILL_COUNT ? ['--require', KILL] : []), bin, ...args], { cwd: tmp, env: { ...env, CREW_DIR: at, ...vars } }); let all = '';
    for (const o of [p.stdout, p.stderr]) o.on('data', (d) => { all += d; }); p.on('close', (status, signal) => done({ status, signal, all }));
  });
  const init = (at, vars) => call(at, ['init', at, '--pane', pane, '--agent', 'other'], { ...vars, CREW_DIR: '' });
  assert.equal((await init(path.join(tmp, 'i0'), { CREW_KILL_COUNT: count })).status, 0); const n = JSON.parse(fs.readFileSync(count, 'utf8')).length; assert.ok(n > 8);
  const todo = Array.from({ length: n * 2 }, (_, i) => [1 + (i >> 1), String(i % 2)]);
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let x = todo.shift(); x; x = todo.shift()) {
      const at = path.join(tmp, `i${x.join('-')}`); const where = `init 断在第 ${x[0]} 步${x[1] === '1' ? '写到一半' : ''}`;
      await init(at, { CREW_KILL_AT: String(x[0]), CREW_KILL_HALF: x[1] });
      const r = await init(at); assert.equal(r.status, 0, `${where}：${r.all}`); const c = await call(at, ['decide', '--check']); assert.equal(c.status, 0, `${where}：${c.all}`);
    }
  }));
  mux('kill-session', '-t', 'boot'); console.log(`aftermath init（${n} 步）: 全部通过`);
}

if (only !== 'init') await withProject(async () => {
  const repo = path.join(tmp, 'repo'); const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8', stdio: 'pipe' });
  git('checkout', '-q', '-B', 'main'); for (let i = 0; i < 6; i++) fs.writeFileSync(path.join(repo, `f${i}.slow`), 'x\n'); fs.writeFileSync(path.join(repo, '.gitattributes'), '*.slow filter=slow\n'); git('add', '.'); git('commit', '-qm', 'init');
  const slow = (s) => git('config', 'filter.slow.smudge', s ? `sh -c 'sleep ${s}; cat'` : 'cat');
  const whole = (id) => { const w = state().tasks[id].workdir; assert.equal(run('git', ['-C', w, 'status', '--porcelain']), '', '工作目录应是完整的'); assert.equal(fs.readdirSync(w).filter((f) => /slow$/.test(f)).length, 6); };

  // 1. 建 worktree 建到一半断了：不拿半个目录开工
  const cut = async (id, group) => {
    make(id); slow('1.5');  // 机器忙时也要来得及看到它还在建
    const p = spawn(process.execPath, [bin, 'spawn', id, 'claude', '--kind', 'long'], { cwd: tmp, detached: true, stdio: 'pipe', env: { ...env, CREW_DIR: dir } }); const end = new Promise((r) => p.on('close', r));
    const w = path.join(dir, 'worktrees', id); await until(() => fs.existsSync(path.join(w, 'f0.slow')), '开始检出'); process.kill(group ? -p.pid : p.pid, 'SIGKILL'); if (group) await end; else await new Promise((r) => (p.exitCode !== null || p.signalCode ? r() : p.on('exit', r))); return w;
  };
  let w = await cut('T1', true); assert.ok(fs.existsSync(w)); slow(); let r = both(null, ['spawn', 'T1', 'claude', '--kind', 'long']); assert.equal(r.status, 0, r.all); assert.match(r.all, /那个目录没建完，已重建/); whole('T1');
  w = await cut('T2', false); no(/上次启动留下的 git 还在建 .*T2，等它停下/, () => start('T2')); const busy = () => run('ps', ['-A', '-ww', '-o', 'args=']).split('\n').some((l) => l.includes('worktree add') && l.includes(w));
  await until(() => !busy(), '留下的 git 停下'); slow(); start('T2'); await wait(300); whole('T2');
  // 建完了、没来得及登记的接着用，不删：里面可能有东西
  crew(null, 'close', 'T2'); fs.writeFileSync(path.join(w, 'mine.txt'), '我的'); edit((s) => { s.plans = { T2: { title: 'T2', parent: 'coord', workdir: w } }; delete s.tasks.T2; }); start('T2'); assert.equal(fs.readFileSync(path.join(w, 'mine.txt'), 'utf8'), '我的');

  // 2. 窗口编号落到别人的窗口上（tmux 重启过）：不往里打字、不关它；对上以后接着送
  const b = state().tasks.T2; const x = other(); edit((s) => { s.tasks.T2.pane = x; });
  assert.match(crew(null, 'send', 'T2', '密件甲'), /归属不符/); assert.doesNotMatch(screen(x), /密件甲/); assert.match(crew(null, 'status'), /要处置：给 T2 的消息送不进去/);
  edit((s) => { s.tasks.T2.pane = b.pane; }); run(bin, ['status'], { CREW_DIR: dir, ...now }); await until(() => !mail('T2').length, '对上以后自动送'); assert.match(screen(b.pane), /密件甲/);
  const old = (s) => { const t = s.tasks.T2; delete t.binding; delete t.strictInstance; }; edit((s) => { old(s); s.tasks.T2.pane = x; }); assert.match(crew(null, 'send', 'T2', '密件乙'), /归属不符/); // 旧版没登记窗口的，看启动命令
  edit((s) => { s.tasks.T2.pane = b.pane; }); crew(null, 'send', 'T2', '密件丙'); assert.match(screen(b.pane), /密件乙.*密件丙/); assert.doesNotMatch(screen(x), /密件/);
  crew(null, 'close', 'T2', '--keep-window'); edit((s) => { s.tasks.T2.pane = x; }); r = both(null, ['close', 'T2']); assert.match(r.all, /没有关掉归属不明的窗格/); assert.ok(alive(x), '别人的窗口不能关');
  mux('set-option', '-wu', '-t', b.window, '@crew_window'); edit((s) => { s.tasks.T2.pane = b.pane; }); assert.match(crew(null, 'close', 'T2'), /已关掉它留下的窗口/); assert.ok(!alive(b.pane));

  // 3. 别的任务不能替它交付；上级可以。轮换过的只能它自己，关了再接续也一样
  make('T3'); start('T3', '--readonly'); fill('results/T1.md', REPORT); no(/只有 T1 自己和它的上级能交付 T1/, () => as('T3', 'done', 'T1'));
  edit((s) => { s.tasks.T3.strictInstance = true; }); crew(null, 'close', 'T3'); start('T3', '--readonly'); fill('results/T3.md', REPORT); no(/轮换后的任务只能由当前实例交付/, () => crew(null, 'done', 'T3')); no(/只能由当前实例交付/, () => as('T1', 'done', 'T3')); as('T3', 'done');

  // 4. 启动到一半，发起的负责人被关了：不开窗口，占的编号放掉。这里让 git 的钩子在建好 worktree 时去关它
  make('L1'); start('L1', '--readonly', '--lead'); as('L1', 'new', 'L1-1', '下级'); fill('tasks/L1-1.md', CARD); const hook = path.join(repo, '.git/hooks/post-checkout');
  fs.mkdirSync(path.dirname(hook), { recursive: true }); fs.writeFileSync(hook, `#!/bin/sh\nenv -u CREW_TASK -u CREW_INSTANCE CREW_DIR=${dir} ${bin} close L1 >/dev/null 2>&1\nexit 0\n`, { mode: 0o755 });
  const n = mux('list-panes', '-a').split('\n').length; no(/启动 L1-1 的 L1 刚被关闭或换了会话，L1-1 没有启动/, () => as('L1', 'spawn', 'L1-1', 'claude', '--kind', 'long')); fs.rmSync(hook);
  assert.deepEqual([state().tasks.L1.state, state().tasks['L1-1'], state().launching], ['closed', undefined, undefined]); assert.equal(mux('list-panes', '-a').split('\n').length, n - 1, '只少了 L1 自己的窗口'); assert.ok(!fs.existsSync(path.join(dir, 'worktrees/L1-1')));

  // 5. 换会话已经结束、送信的进程却断在中间：记下的“交接中”是老黄历，照样接着送，也不再这么显示
  const put = (to, body) => edit((s) => { s.seq.M = (s.seq.M || 0) + 1; (s.mail ||= {})[`M${s.seq.M}`] = { to, text: body, by: 'coord', at: new Date(Date.now() - 60000).toISOString(), state: 'queued', attempt: 0 }; });
  const why = (to, x) => fs.writeFileSync(path.join(dir, `outbox/${to}.status`), `${x} 2026-01-01T00:00:00Z\n`);
  put('T1', '交接后的'); why('T1', 'rotation'); assert.doesNotMatch(run(bin, ['status'], { CREW_DIR: dir, CREW_TEST_STRANDED_MS: '999999' }), /交接中/); run(bin, ['status'], { CREW_DIR: dir, ...now }); await until(() => !mail('T1').length, '交接后接着送'); assert.match(screen(state().tasks.T1.pane), /交接后的/);

  // 6. 窗口没了时排下的，接续以后送给新会话；旧版存成文件的也有人接着送，已关闭任务的等它接续
  mux('kill-pane', '-t', state().tasks.T1.pane); assert.match(crew(null, 'send', 'T1', '窗口没了时说的'), /目标窗口已不存在/); crew(null, 'close', 'T1');
  for (const k of ['T1', 'T3']) { fs.mkdirSync(path.join(dir, 'outbox', k), { recursive: true }); fs.writeFileSync(path.join(dir, 'outbox', k, '1700000000000-abcdef.txt'), `旧版给 ${k} 的`); }
  run(bin, ['status'], { CREW_DIR: dir, ...now }); await until(() => /旧版给 T3 的/.test(screen(state().tasks.T3.pane)), '旧版的消息'); assert.ok(fs.existsSync(path.join(dir, 'outbox/T1/1700000000000-abcdef.txt')));
  assert.match(start('T1'), /消息 +2 条待送/); await until(() => /窗口没了时说的.*旧版给 T1 的|旧版给 T1 的.*窗口没了时说的/.test(screen(state().tasks.T1.pane)), '接续后送到');

  // 7. 启动登记是别的主机或容器留下的，判断不了死活：说清楚，人核实以后能放掉；窗口其实开好了的补登记
  const far = (id, rec) => edit((s) => { s.launching = { [id]: { pid: '7:8:9@elsewhere', at: '2026-01-01T00:00:00Z', by: 'coord', tasks: { [id]: rec }, event: { type: 'spawn', id } } }; });
  make('T4'); far('T4', { instance: 'aa11', agent: 'claude', state: 'running', parent: 'coord', card: path.join(dir, 'tasks/T4.md') });
  no(/在别的主机或容器里，这里看不出还在不在[^]*crew close T4 --reason/, () => start('T4')); no(/看不出还在不在/, () => crew(null, 'close', 'T4')); no(/只有协调会话和启动它的 coord/, () => as('T1', 'close', 'T4', '--reason', 'x')); assert.ok(JSON.parse(crew(null, 'status', '--json')).alerts.some((a) => a.code === 'launch-unconfirmed' && a.id === 'T4'));
  r = both(null, ['close', 'T4', '--reason', '那个容器已经删了']); assert.match(r.all, /T4 上次启动断在半路，窗口没有开，可以重新启动/); assert.equal(events().findLast((e) => e.type === 'launch-released').reason, '那个容器已经删了'); start('T4', '--readonly');
  make('T5'); const rec = { ...state().tasks.T4, instance: 'bb22', card: path.join(dir, 'tasks/T5.md') }; const p5 = other(`env 'CREW_INSTANCE=bb22' 'CREW_TASK=T5' cat`); far('T5', rec); r = both(null, ['close', 'T5', '--reason', '看过了']); assert.match(r.all, /窗口已经开好，补上了登记/); assert.deepEqual([state().tasks.T5.pane, state().tasks.T5.state], [p5, 'running']);
  edit((s) => { s.launching = { T6: { pid: '7:8:9@elsewhere', at: new Date().toISOString(), by: 'coord', tasks: {}, event: {} } }; }); no(/T6 正在启动（/, () => crew(null, 'close', 'T6', '--reason', 'x')); edit((s) => { delete s.launching; }); // 刚开始的不许放

  // 8. 关讨论断在关窗口之前：再关一次就把留下的窗口关掉
  crew(null, 'new', 'D1', '用哪种', '--discuss'); fill('tasks/D1.md', ['议题', '主线对应', '要产出']); crew(null, 'discuss', 'D1', '--members', 'claude,agy'); const pp = ['D1-A', 'D1-B'].map((k) => state().tasks[k].pane);
  crew(null, 'close', 'D1', '--keep-window'); assert.ok(pp.every(alive)); assert.match(crew(null, 'close', 'D1'), /早已关闭，已关掉留下的窗口：D1-A、D1-B/); assert.ok(!pp.some(alive)); no(/讨论 D1 已经关闭了/, () => crew(null, 'close', 'D1'));

  // 9. 换会话换到一半、状态还没写就断了：取消以后开工包还是原来那份
  const ready = (id) => { crew(null, 'rotate', id); const k = state().tasks[id].rotation.key; fs.writeFileSync(path.join(dir, `results/${id}.progress.md`), '一半\n'); as(id, 'rotate', id, '--ready', k); return k; };
  const count = path.join(tmp, 'steps'); let k = ready('T4'); assert.equal(both(null, ['rotate', 'T4', '--switch', k], { CREW_KILL_COUNT: count }).status, 0); const at = JSON.parse(fs.readFileSync(count, 'utf8')).findIndex((l) => /^renameSync .*crew\.json$/.test(l)) + 1; assert.ok(at > 1);
  make('T7'); start('T7', '--readonly'); const brief = text('tasks/T7.brief.md'); k = ready('T7'); assert.equal(both(null, ['rotate', 'T7', '--switch', k], { CREW_KILL_AT: String(at) }).signal, 'SIGKILL'); assert.equal(state().tasks.T7.rotation.phase, 'ready'); crew(null, 'rotate', 'T7', '--cancel', k); assert.equal(text('tasks/T7.brief.md'), brief);
  assert.equal(info(state().tasks.T7.pane, '#{pane_dead}'), '0');
});
if (only !== 'init') console.log('aftermath: 全部通过');
