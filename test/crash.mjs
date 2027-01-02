// 真实命令 + 真实 tmux（窗口里用 cat 代替 agent）：在一条命令的每一个写入动作和按键之前用 SIGKILL 中断它，再照常用 crew，看
//   1. 状态、事件、消息要么都有要么都没有，事件编号不断不重；
//   2. 消息最后要么送到一次，要么明写“不知道送到没有”，核实处置后也只有一次；
//   3. 没算数的命令重跑一遍就好。
// 用法：node test/crash.mjs <场景>。场景见下面的 CASES。
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { bin, dir, env, fill, mux, tmp, withProject, crew, as, state, CARD, REPORT } from './fixture.mjs';
import { commit, readState } from '../lib/store.mjs';
import { whole } from '../lib/cold.mjs';

const KILL = fileURLToPath(new URL('kill-at.cjs', import.meta.url));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const call = (where, task, args, vars = {}) => new Promise((resolve) => {
  const p = spawn(process.execPath, [...(vars.CREW_KILL_COUNT || vars.CREW_KILL_AT ? ['--require', KILL] : []), bin, ...args], {
    cwd: tmp, env: { ...env, CREW_DIR: where, CREW_TEST_STRANDED_MS: '0', ...(task ? { CREW_TASK: task } : {}), ...vars },
  });
  let out = ''; let err = '';
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
  p.on('close', (code, signal) => resolve({ code, signal, out, err }));
});
const load = (d) => whole(readState(d));
const log = (d) => fs.readFileSync(path.join(d, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const got = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
const times = (s, x) => s.split(x).length - 1;

const MARK = '唯一记号甲';
const CASES = {
  done: {
    prep() { fill('results/T1.md', REPORT); fs.appendFileSync(path.join(dir, 'results/T1.md'), `\n`); },
    run: ['T1', ['done']], mark: '[crew T1 交付',
    did: (s, L) => [s.tasks.T1.state === 'done', s.tasks.T1.rounds === 1, L.some((e) => e.type === 'done')],
  },
  ask: {
    run: ['T1', ['ask', `这一步怎么办 ${MARK}`]], mark: MARK,
    did: (s, L) => [Object.keys(s.asks || {}).length === 1, L.filter((e) => e.type === 'ask').length === 1],
  },
  reply: {
    prep() { crew('T1', 'ask', '怎么办'); },
    run: [null, ['reply', 'A1', `这样办 ${MARK}`]], mark: MARK, to: 'T1',
    did: (s, L) => [s.asks.A1.state === 'answered', L.some((e) => e.type === 'reply')],
  },
  decide: {
    prep() { crew('T1', 'ask', '--user', '要不要'); },
    run: [null, ['decide', `要做 ${MARK}`, '--for', 'Q1', '--scope', 'T1']], mark: MARK, to: 'T1',
    did: (s, L, d) => [s.questions.Q1.state !== 'open', !!s.decisions?.U1, L.some((e) => e.type === 'decide'), fs.readFileSync(path.join(d, 'DECISIONS.md'), 'utf8').includes(MARK)],
  },
  close: {
    prep() { fill('results/T1.md', REPORT); crew('T1', 'done'); },
    run: [null, ['close', 'T1']],
    did: (s, L, d) => [s.tasks.T1.state === 'closed', L.some((e) => e.type === 'close'), times(got(path.join(d, 'results/INDEX.md')), '**T1**') === 1],
  },
};

const windows = (d) => mux('list-panes', '-a', '-F', '#{pane_id} #{pane_start_command}').split('\n').filter((l) => l.includes(`'CREW_DIR=${d}'`));
Object.assign(CASES, {
  new: {
    run: [null, ['new', 'T2', '第二件', '--needs', 'T1']],
    did: (s, L, d) => [!!s.plans?.T2, !!s.links?.T2, L.some((e) => e.type === 'new' && e.id === 'T2'), fs.existsSync(path.join(d, 'tasks/T2.md'))],
  },
  // 派发：窗口开了没登记的要补上登记，没开成的要能重派；无论断在哪，最后只有一个窗口
  spawn: {
    prep() { crew(null, 'new', 'T2', '第二件'); fill('tasks/T2.md', CARD); },
    run: [null, ['spawn', 'T2', 'claude', '--kind', 'long']],
    did: (s, L) => [s.tasks.T2?.state === 'running', !s.plans?.T2, L.some((e) => e.type === 'spawn' && e.id === 'T2')],
    after(x, where) {
      const s = load(x.d); const open = windows(x.d);
      assert.equal(s.launching, undefined, where);
      assert.equal(open.length, 1, `${where}：应只有一个窗口 ${open}`);
      assert.ok(open[0].startsWith(`${s.tasks.T2.pane} `) && open[0].includes(s.tasks.T2.instance), `${where}：登记的应就是开着的那个`);
      assert.ok(fs.existsSync(path.join(x.d, 'worktrees/T2/f')) && got(s.tasks.T2.brief).includes(s.tasks.T2.instance), where);
      assert.equal(s.tasks.T2.starts, 1, where);
    },
  },
  discuss: {
    prep() {
      crew(null, 'new', 'D1', '用哪种头', '--discuss');
      fill('tasks/D1.md', ['议题', '要产出']);
    },
    run: [null, ['discuss', 'D1', '--members', 'claude,agy']],
    did: (s, L) => [!!s.discussions?.D1, !!s.tasks['D1-A'], !!s.tasks['D1-B'], L.some((e) => e.type === 'discuss')],
    after(x, where) {
      const s = load(x.d); const open = windows(x.d);
      assert.equal(s.launching, undefined, where);
      assert.deepEqual(open.map((l) => l.split(' ')[0]).sort(), [s.tasks['D1-A'].pane, s.tasks['D1-B'].pane].sort(), `${where}：应正好两个窗口`);
    },
  },
});

const name = process.argv[2];
const C = CASES[name];
if (!C) { console.error(`用法: node test/crash.mjs <${Object.keys(CASES).join('|')}>`); process.exit(2); }

await withProject(async () => {
  const repo = path.join(tmp, 'repo');
  fs.writeFileSync(path.join(repo, 'f'), 'x'); mux('run-shell', `cd ${repo} && git checkout -q -B main && git add f && git -c user.name=t -c user.email=t@t commit -qm init`);
  crew(null, 'new', 'T1', '中断测试'); fill('tasks/T1.md', CARD);
  crew(null, 'spawn', 'T1', 'claude', '--kind', 'search', '--readonly');
  C.prep?.();
  for (let i = 0; i < 40 && Object.keys(state().mail || {}).length; i++) await wait(250);

  // 每次用一份协作目录的副本和自己的两个窗口：窗口里的 cat 把收到的整行写进文件
  let k = 0;
  const copy = () => {
    const d = path.join(tmp, `c${++k}`); fs.cpSync(dir, d, { recursive: true, verbatimSymlinks: true });
    fs.cpSync(path.join(tmp, 'repo'), `${d}-repo`, { recursive: true }); // worktree 和分支也各用各的
    const closed = path.join(d, 'closed');
    for (const f of ['crew.json', ...(fs.existsSync(closed) ? fs.readdirSync(closed, { recursive: true }).filter((x) => x.endsWith('.json')).map((x) => path.join('closed', x)) : [])]) {
      fs.writeFileSync(path.join(d, f), fs.readFileSync(path.join(d, f), 'utf8').replaceAll(dir + '/', d + '/').replaceAll(`"${tmp}/repo"`, `"${d}-repo"`));
    }
    const pane = (who) => mux('new-window', '-d', '-t', 'probe:', '-P', '-F', '#{pane_id} #{window_id}', `: 'CREW_TASK=${who}'; exec cat >> ${d}/got-${who}`).split(' ');
    const [c] = pane('coord'); const [p, w] = pane('T1');
    commit(d, (s) => { s.coord.pane = c; Object.assign(s.tasks.T1, { pane: p, window: w }); delete s.tasks.T1.binding; });
    return { d, panes: { coord: c, T1: p } };
  };
  const [task, args] = C.run;
  const check = async (x, where) => {
    // 后台补发可能正在提交：等它写完再看；真没写完的，不会自己消失
    const txn = () => fs.readdirSync(x.d).filter((f) => /^\.txn-\d+\.json$/.test(f));
    for (let i = 0; i < 20 && txn().length; i++) await wait(250);
    assert.deepEqual(txn(), [], where);
    const s = load(x.d); const L = log(x.d);
    assert.deepEqual(L.filter((e) => e.seq).map((e) => e.seq), Array.from({ length: s.eventSeq }, (_, i) => i + 1), `${where}：事件编号应不断不重`);
    const did = C.did(s, L, x.d);
    assert.equal(new Set(did).size, 1, `${where}：应全有或全无 ${JSON.stringify(did)}`);
    for (let n = 1; n <= (s.seq?.M || 0); n++) {
      const mine = L.filter((e) => e.queueId === `M${n}`).map((e) => e.type);
      assert.equal(mine.filter((t) => t === 'queued').length, 1, `${where}：M${n} 应登记一次 ${mine}`);
      assert.equal(mine.filter((t) => t === 'delivered').length + (s.mail?.[`M${n}`] ? 1 : 0), 1, `${where}：M${n} 应恰好送达一次或还在队列里 ${mine}`);
    }
    return did[0];
  };
  const settle = async (x) => { // 等后台把能送的送完
    for (let i = 0; i < 120; i++) { if (Object.values(load(x.d).mail || {}).every((m) => m.state === 'uncertain')) return; await wait(250); }
    assert.fail(`${x.d} 一直没送完：${JSON.stringify(load(x.d).mail)}`);
  };
  const box = C.to || 'coord';

  const count = path.join(tmp, 'count');
  const clean = copy();
  const r0 = await call(clean.d, task, args, { CREW_KILL_COUNT: count });
  assert.equal(r0.code, 0, r0.err + r0.out);
  await settle(clean); assert.equal(await check(clean, '不中断'), true);
  if (C.mark) assert.equal(times(got(`${clean.d}/got-${box}`), C.mark), 1, '不中断时应送到一次');
  const steps = JSON.parse(fs.readFileSync(count, 'utf8'));

  const tally = { 没发生: 0, 已发生: 0, 不确定: 0 };
  const one = async (n) => {
    const where = `停在第 ${n} 步之前（${steps[n - 1]}）`;
    const x = copy();
    const r = await call(x.d, task, args, { CREW_KILL_AT: String(n) });
    assert.equal(r.signal, 'SIGKILL', `${where} ${r.err}`);
    const st = await call(x.d, null, ['status']); // 平常的下一条命令：先补完，再顺手接着送
    assert.equal(st.code, 0, `${where}：${st.err}`);
    await settle(x);
    let did = await check(x, where);
    const lost = Object.entries(load(x.d).mail || {});
    if (lost.length) {
      tally.不确定++;
      assert.match((await call(x.d, null, ['status'])).out, /不知道送到没有/, where);
      for (const [mid, m] of lost) {
        const f = `${x.d}/got-${m.to}`;
        const seen = got(f).includes(m.text);
        const view = await call(x.d, null, ['send', '--resolve', mid]);
        assert.match(view.out, new RegExp(`${mid} retry --attempt ${m.attempt}`), where);
        if (!seen) mux('send-keys', '-t', x.panes[m.to], 'C-u'); // 字还留在输入框里就先清掉
        const fix = await call(x.d, null, ['send', '--resolve', mid, seen ? 'sent' : 'retry', '--attempt', String(m.attempt), '--evidence', '看过窗口']);
        assert.equal(fix.code, 0, `${where}：${fix.err}`);
      }
      await settle(x);
      assert.deepEqual(load(x.d).mail, {}, where);
    }
    tally[did ? '已发生' : '没发生']++;
    if (!did || C.again) {
      const again = await call(x.d, task, args);
      assert.equal(again.code, 0, `${where}，重跑：${again.err}`);
      await settle(x); did = true;
    }
    await wait(300);
    assert.deepEqual(fs.readdirSync(x.d, { recursive: true }).filter((f) => /\.tmp$|\.steal-/.test(f) && !f.startsWith('rules/')), [], `${where}：不应留下临时文件`);
    const L = log(x.d);
    assert.deepEqual(C.did(load(x.d), L, x.d).every(Boolean), true, where);
    if (C.mark) assert.equal(times(got(`${x.d}/got-${box}`), C.mark), 1, `${where}：对方应恰好收到一次\n${got(`${x.d}/got-${box}`)}`);
    C.after?.(x, where);
    for (const p of [...Object.values(x.panes), ...windows(x.d).map((l) => l.split(' ')[0])]) try { mux('kill-pane', '-t', p); } catch {} // close 自己会关掉一个
    for (const f of [x.d, `${x.d}-repo`]) fs.rmSync(f, { recursive: true, force: true });
  };
  const todo = steps.map((_, i) => i + 1);
  await Promise.all(Array.from({ length: 8 }, async () => { while (todo.length) await one(todo.shift()); }));
  assert.ok(tally.没发生 && tally.已发生, JSON.stringify(tally));
  if (C.mark) assert.ok(tally.不确定, '应有停在打字途中的情况');
  console.log(`crash ${name}（${steps.length} 步：没发生 ${tally.没发生}，已发生 ${tally.已发生}，其中送到一半 ${tally.不确定}）: 全部通过`);
});
