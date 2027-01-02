// 了结的记录单独放（lib/cold.mjs）：查法不变、改了会放回来、断在哪一步都不丢、能换回一整份。
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { backupStore, commit, createState, joinStore, readState, recover, splitStore } from '../lib/store.mjs';
import { coldCounts, coldFiles, coldTotal, whole } from '../lib/cold.mjs';
import { headOf } from '../lib/ledger.mjs';
import { ledgerIssues } from '../lib/ledger-seen.mjs';
import { neededBy, needsOf, phaseOf, supersededBy } from '../lib/tasks.mjs';

const at = (f) => fileURLToPath(new URL(f, import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-cold.'));
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));
let n = 0;
const plain = (x) => JSON.parse(JSON.stringify(x));
const fresh = (s = {}) => { const dir = path.join(root, String(++n)); fs.mkdirSync(dir); createState(dir, { version: 2, tasks: {}, ...s }); return dir; };
const disk = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'crew.json'), 'utf8'));
const cold = (dir, kind) => { const d = path.join(dir, 'closed', kind); return fs.existsSync(d) ? fs.readdirSync(d).sort() : []; };
const nudge = (dir) => commit(dir, (s) => { s.n = (s.n || 0) + 1; });
const even = (dir) => { for (const r of coldFiles(dir, readState(dir))) assert.equal(r.files, r.recorded, r.kind); };
const closed = (result = 'completed') => ({ state: 'closed', result, starts: 1 });

test('关闭的下一次提交搬走；按编号照样查得到，数目对，没有的仍是没有', () => {
  const dir = fresh({ tasks: { T1: closed(), T2: { state: 'running' } } });
  commit(dir, (s) => { s.tasks.T2.state = 'closed'; s.tasks.T3 = { state: 'closed' }; });
  assert.deepEqual(Object.keys(disk(dir).active), ['T3'], '这次才有的先留着，下一次再搬');
  nudge(dir);
  const s = readState(dir);
  assert.deepEqual([disk(dir).active, cold(dir, 'tasks'), Object.keys(s.tasks)], [{}, ['T1.json', 'T2.json', 'T3.json'], []]);
  assert.deepEqual(plain([s.tasks.T1, s.tasks.T2?.state, s.tasks.T9, 'T1' in s.tasks, 'T9' in s.tasks]), [closed(), 'closed', null, true, false]);
  assert.deepEqual(Object.keys(whole(s).tasks), ['T1', 'T2', 'T3']);
  assert.deepEqual([coldCounts(s, 'tasks'), coldTotal(s, 'tasks')], [{ completed: 1, unknown: 2 }, 3]); even(dir);
  assert.ok(!('tasks' in disk(dir)), '旧版 crew 找不到 tasks 就会报错，不会当成没有历史');
});

test('改了搬走的：放回来，再搬走时盖掉旧的那份；只看不改的不动', () => {
  const dir = fresh({ tasks: { T1: closed() } }); nudge(dir);
  commit(dir, (s) => { assert.equal(s.tasks.T1.starts, 1); s.n++; });
  assert.deepEqual(disk(dir).active, {});
  commit(dir, (s) => { Object.assign(s.tasks.T1, { state: 'running', starts: 2 }); });
  assert.deepEqual([disk(dir).active.T1.starts, coldTotal(readState(dir), 'tasks')], [2, 0]); even(dir);
  commit(dir, (s) => { s.tasks.T1.state = 'closed'; }); nudge(dir);
  assert.equal(readState(dir).tasks.T1.starts, 2); assert.equal(coldTotal(readState(dir), 'tasks'), 1); even(dir);
  commit(dir, (s) => { whole(s).tasks.T1.note = '从全部里改的也算'; });
  assert.equal(readState(dir).tasks.T1.note, '从全部里改的也算');
});

test('删掉搬走的：那一份也删；删了又建的是新的；整个换掉一类当场报错', () => {
  const dir = fresh({ plans: { T1: { title: '甲', aborted: {} }, T2: { title: '乙', aborted: {} } } }); nudge(dir);
  assert.deepEqual(cold(dir, 'plans'), ['T1.json', 'T2.json']);
  commit(dir, (s) => { delete s.plans.T1; assert.equal(s.plans.T1, undefined); assert.ok(!('T1' in s.plans)); delete s.plans.T2; s.plans.T2 = { title: '新的' }; });
  const s = readState(dir);
  assert.deepEqual([s.plans.T1, plain(s.plans.T2), cold(dir, 'plans').includes('T1.json'), coldTotal(s, 'plans')], [undefined, { title: '新的' }, false, 0]); even(dir);
  assert.throws(() => commit(dir, (x) => { x.plans = {}; }), /不能整个换掉 plans/);
  commit(dir, (x) => { x.plans.T3 = { aborted: {} }; }); nudge(dir); assert.equal(coldTotal(readState(dir), 'plans'), 1);
  commit(dir, (x) => { delete x.plans.T3; }); assert.deepEqual([cold(dir, 'plans').includes('T3.json'), coldTotal(readState(dir), 'plans')], [false, 0], '只删一条历史、没改别的，也要算数');
});

test('哪些搬、哪些留：没答的提问和刚答复没送到的留着；决定留最近的；讨论和它的前后关系一起', () => {
  const decisions = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`U${i + 1}`, { quote: `第 ${i + 1} 条` }]));
  const dir = fresh({
    asks: { A1: { state: 'open' }, A2: { state: 'answered' }, A3: { state: 'answered', notifiedAt: 'x' }, A4: { state: 'closed' } },
    questions: { Q1: { state: 'open' }, Q2: { state: 'answered' } }, discussions: { D1: { phase: 'closed' }, D2: { phase: 'open' } }, links: { D1: { needs: ['D2'] } }, decisions,
  });
  nudge(dir); const s = readState(dir);
  assert.deepEqual([cold(dir, 'asks'), cold(dir, 'questions'), cold(dir, 'discussions'), cold(dir, 'links')], [['A3.json', 'A4.json'], ['Q2.json'], ['D1.json'], ['D1.json']]);
  assert.deepEqual([Object.keys(s.decisions).length, Object.keys(s.decisions)[0], s.decisions.U1.quote], [50, 'U11', '第 1 条']);
  assert.deepEqual(Object.keys(whole(s).decisions).slice(0, 3), ['U1', 'U2', 'U3']); even(dir);
});

test('账本对过一次就记住：连历史一起对过的，平时看也算对过；多出来、改过的认得出来', () => {
  const entry = (i) => ({ quote: `第 ${i} 条`, scope: '全部', at: '2026-01-01 08:00', by: 'coord' });
  const decisions = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`U${i + 1}`, entry(i + 1)]));
  const dir = fresh({ decisions }); nudge(dir); const book = path.join(dir, 'DECISIONS.md');
  const write = (k, d) => fs.appendFileSync(book, `\n${headOf(k, d)}`);
  for (const [k, d] of Object.entries(decisions)) write(k, d);
  const s = readState(dir); const reads = (fn) => { const real = fs.readFileSync; let n = 0; fs.readFileSync = (f, ...r) => { if (f === book) n++; return real(f, ...r); }; try { return [fn().map((x) => x.id), n]; } finally { fs.readFileSync = real; } };
  assert.equal(coldTotal(s, 'decisions'), 10);
  assert.deepEqual([reads(() => ledgerIssues(dir, whole(s))), reads(() => ledgerIssues(dir, s)), reads(() => ledgerIssues(dir, s))], [[[], 1], [[], 0], [[], 0]]);
  write('U61', entry(61)); assert.deepEqual([reads(() => ledgerIssues(dir, s)), reads(() => ledgerIssues(dir, s))], [[['U61'], 1], [['U61'], 1]], '有出入的每次都对');
});

test('前后依赖和取代：搬走以后，从对方那边仍查得到；改掉关系以后不再算', () => {
  const dir = fresh({ tasks: { T1: closed(), T2: closed(), T3: { state: 'running' } }, links: { T2: { needs: ['T1'], supersedes: [{ id: 'T3', scope: '全部' }] } } });
  nudge(dir); nudge(dir); const s = readState(dir);
  assert.deepEqual([needsOf(s, 'T2'), neededBy(s, 'T1'), supersededBy(s, 'T3').map((x) => [x.id, x.scope]), phaseOf(s, 'T1').phase], [['T1'], ['T2'], [['T2', '全部']], 'completed']);
  assert.deepEqual([cold(dir, 'links'), Object.keys(disk(dir).links)], [['T1.json', 'T2.json'], ['T3']]); even(dir);
  commit(dir, (x) => { x.links.T2.needs = []; }); assert.deepEqual(neededBy(readState(dir), 'T1'), []);
});

test('编号里有特殊字符的照样存取；读坏的那一份报错，说清是哪一份，什么都不改', () => {
  const dir = fresh({ tasks: { 'D1-A.b 甲%': closed(), T2: closed() } }); nudge(dir);
  assert.equal(readState(dir).tasks['D1-A.b 甲%'].result, 'completed'); assert.deepEqual(Object.keys(whole(readState(dir)).tasks).length, 2);
  fs.writeFileSync(path.join(dir, 'closed/tasks/T2.json'), '{半截'); const before = fs.readFileSync(path.join(dir, 'crew.json'), 'utf8');
  assert.throws(() => commit(dir, (s) => { s.n = 9; s.tasks.T2.x = 1; }), /closed\/tasks\/T2\.json 读不出来.*什么都没改/);
  assert.equal(fs.readFileSync(path.join(dir, 'crew.json'), 'utf8'), before); nudge(dir);   // 不碰它的命令照常
});

test('一次最多搬 200 个，几次就搬完；换存法时分批搬到完，断了接着搬', () => {
  const tasks = Object.fromEntries(Array.from({ length: 450 }, (_, i) => [`T${i + 1}`, closed()]));
  const dir = fresh({ tasks }); const left = () => Object.keys(disk(dir).active).length;
  nudge(dir); assert.equal(left(), 250); nudge(dir); nudge(dir); assert.equal(left(), 0); even(dir);
  const old = fresh({ tasks }); fs.writeFileSync(path.join(old, 'crew.json'), JSON.stringify({ version: 1, tasks }));
  splitStore(old); assert.equal(Object.keys(disk(old).active).length, 0); even(old); assert.ok(disk(old).rev >= 3, '不是一次搬完');
  const half = fresh({ tasks }); nudge(half); assert.equal(Object.keys(disk(half).active).length, 250); assert.equal(splitStore(half), null);
  assert.equal(Object.keys(disk(half).active).length, 0); even(half); const rev = disk(half).rev; splitStore(half); assert.equal(disk(half).rev, rev, '没有可搬的就不写');
});

const OLD = { version: 1, coord: { pane: '%0' }, seq: { U: 60 }, tasks: { T1: closed(), T2: { state: 'running' }, T3: closed('aborted') }, plans: { T4: { title: '丁', aborted: {} }, T5: { title: '戊' } }, links: { T3: { needs: ['T1'] }, T5: { needs: ['T2'] } }, asks: { A1: { state: 'closed' } } };
test('旧项目：不换就一直是一整份；换过去再换回来，内容一个字不差；原来的留一份', () => {
  const dir = path.join(root, String(++n)); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify(OLD));
  nudge(dir); assert.deepEqual([disk(dir).version, disk(dir).tasks.T1, fs.existsSync(path.join(dir, 'closed'))], [1, closed(), false]);
  const before = disk(dir); const kept = splitStore(dir);
  assert.deepEqual([JSON.parse(fs.readFileSync(kept, 'utf8')), disk(dir).version, Object.keys(disk(dir).active), splitStore(dir)], [before, 2, ['T2'], null]); even(dir);
  nudge(dir); assert.equal(joinStore(dir), true); assert.equal(joinStore(dir), false);
  const { rev, eventSeq, n: count, ...after } = disk(dir); const { rev: r0, n: c0, ...was } = before;
  assert.deepEqual(after, was); assert.ok(!fs.existsSync(path.join(dir, 'closed')));
});

test('换存法以后又把换之前的 crew.json 恢复回来：照一整份用，单独存的挪到 history/ 下，不删', () => {
  const dir = path.join(root, String(++n)); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify(OLD)); const kept = splitStore(dir);
  commit(dir, (s) => { s.tasks.T2.state = 'closed'; }); nudge(dir); fs.copyFileSync(kept, path.join(dir, 'crew.json')); nudge(dir);
  const [aside] = fs.readdirSync(path.join(dir, 'history')).filter((f) => f.startsWith('closed-'));
  assert.deepEqual([readState(dir).tasks.T2.state, fs.existsSync(path.join(dir, 'closed')), fs.existsSync(path.join(dir, 'history', aside, 'tasks/T2.json'))], ['running', false, true]);
});

test('旧项目里人自己放的 closed/ 不动；分开存时留下的才挪，挪到哪说一声', () => {
  const dir = path.join(root, String(++n)); fs.mkdirSync(path.join(dir, 'closed'), { recursive: true }); fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify(OLD)); fs.writeFileSync(path.join(dir, 'closed/笔记.md'), 'x');
  const said = []; const poke = (fn = (s) => { s.n = 1; }, more = {}) => commit(dir, fn, { tell: (x) => said.push(x), ...more });
  poke(); assert.ok(fs.existsSync(path.join(dir, 'closed/笔记.md'))); assert.deepEqual(said, []);
  fs.mkdirSync(path.join(dir, 'closed/tasks')); assert.throws(() => poke(undefined, { check: () => { throw new Error('不许写'); } }), /不许写/); assert.ok(fs.existsSync(path.join(dir, 'closed')), '被拒绝的命令什么都不动');
  poke((s) => { s.n = 2; }); assert.ok(!fs.existsSync(path.join(dir, 'closed'))); assert.match(said.join(), /挪到了 .*history\/closed-/);
});

test('更新的 crew 写的项目：读不了就说清楚，不动它', () => {
  const dir = fresh(); fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify({ version: 3 })); const before = fs.readFileSync(path.join(dir, 'crew.json'), 'utf8');
  assert.throws(() => readState(dir), /更新的 crew/); assert.throws(() => nudge(dir), /更新的 crew/); assert.equal(fs.readFileSync(path.join(dir, 'crew.json'), 'utf8'), before);
});

test('边写边备份：每一份都是同一时刻的，一个任务不少；worktrees 和锁不带，别的都带', async () => {
  const dir = fresh(); const stop = path.join(root, 'stop');
  const WRITE = `import fs from 'node:fs'; for (let i = 1; !fs.existsSync(${JSON.stringify(stop)}); i++) { commit(dir, (s, tx) => { s.tasks['T' + i] = { state: 'closed' }; s.last = i; tx.log({ type: 'x', id: 'T' + i }); }); fs.mkdirSync(dir + '/notes/t' + i + '/a', { recursive: true }); fs.writeFileSync(dir + '/notes/t' + i + '/a/b', 'x'); await new Promise((r) => setTimeout(r, 3)); fs.rmSync(dir + '/notes/t' + i, { recursive: true }); }`;
  for (const [f, text] of [['results/T1.md', '报告'], ['worktrees/T1/a', '代码'], ['notes/worktrees/a', '人放的']]) { fs.mkdirSync(path.join(dir, path.dirname(f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); }
  fs.symlinkSync('T1.md', path.join(dir, 'results/newest')); fs.symlinkSync('999999999:0:x:y', path.join(dir, 'other.lock'));
  const writing = run(dir, WRITE, {}); const seen = new Set();
  while (!readState(dir).last) await new Promise((r) => setTimeout(r, 20));
  for (let k = 1; k <= 12; k++) {
    const to = path.join(root, `bak${n}-${k}`); backupStore(dir, to); await new Promise((r) => setTimeout(r, 20));
    const s = readState(to); const last = s.last || 0; seen.add(last); even(to);
    assert.deepEqual(Object.keys(whole(s).tasks).length, last, '任务一个不少');
    assert.equal(fs.existsSync(path.join(to, 'log.jsonl')) ? fs.readFileSync(path.join(to, 'log.jsonl'), 'utf8').trim().split('\n').length : 0, last, '日志和状态对得上');
    assert.deepEqual(fs.readdirSync(to).filter((f) => /lock|\.txn|worktrees/.test(f)), []);
    assert.deepEqual([fs.readFileSync(path.join(to, 'results/newest'), 'utf8'), fs.readFileSync(path.join(to, 'notes/worktrees/a'), 'utf8')], ['报告', '人放的']);
  }
  fs.writeFileSync(stop, ''); const r = await writing; assert.equal(r.status, 0, r.stderr); assert.ok(seen.size > 2, `要备份到写了一半的时候：${[...seen]}`);
  assert.deepEqual(fs.readdirSync(root).filter((f) => f.includes('partial')), []);
});

test('备份：大部分在拿锁之前就复制好，拿着锁只补变过的；这期间改的、删的、换成别的都对', () => {
  const dir = fresh({ tasks: { T1: closed() } }); const put = (f, x) => { fs.mkdirSync(path.join(dir, path.dirname(f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), x); };
  for (let i = 0; i < 60; i++) put(`results/${i}.md`, `报告 ${i}`); put('notes/a/b', '旧'); put('x', '文件'); put('y/z', '目录里的');
  const real = { copy: fs.copyFileSync, link: fs.symlinkSync, now: Date.now }; const during = []; let first = true;
  const locked = () => { try { fs.lstatSync(path.join(dir, '.state.lock')); return true; } catch { return false; } };
  fs.copyFileSync = (a, b, ...x) => { if (locked()) during.push(path.relative(dir, a)); return real.copy(a, b, ...x); };
  // 拿锁的那一下之前：改一份、删一份、加一份、目录换成文件、文件换成目录
  fs.symlinkSync = (to, at, ...x) => { if (first && String(at).startsWith(path.join(dir, '.state.lock'))) { first = false; put('results/3.md', '改过 3'); fs.rmSync(path.join(dir, 'results/4.md')); put('results/new.md', '新的'); for (const f of ['notes/a', 'x', 'y']) fs.rmSync(path.join(dir, f), { recursive: true }); put('notes/a', '成了文件'); put('x/w', '成了目录'); } return real.link(to, at, ...x); };
  Date.now = () => real.now() + 5000;   // 让上面写好的都算“早就没再动过”
  const to = path.join(root, `bak-two${n}`); let r; try { r = backupStore(dir, to); } finally { Object.assign(fs, { copyFileSync: real.copy, symlinkSync: real.link }); Date.now = real.now; }
  const all = (d, at = '') => fs.readdirSync(path.join(d, at), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? all(d, path.join(at, e.name)) : [`${path.join(at, e.name)}=${fs.readFileSync(path.join(d, at, e.name), 'utf8')}`])).sort();
  assert.equal(first, false); assert.deepEqual(all(to), all(dir)); assert.equal(r.files, all(dir).length);
  assert.deepEqual(during.sort(), ['notes/a', 'results/3.md', 'results/new.md', 'x/w'], '拿着锁只复制变过的');
});

// 在每一个写入动作之前、写到一半时中断，再照常用：要么是改之前的，要么是改之后的，一条不少
const KILL = at('kill-at.cjs');
const run = (dir, work, vars) => new Promise((done) => { const p = spawn(process.execPath, ['--require', KILL, '--input-type=module', '-e', `import { commit, joinStore, splitStore } from ${JSON.stringify(at('../lib/store.mjs'))}; const dir = process.argv[1]; ${work}`, dir], { env: { ...process.env, ...vars } }); let stderr = ''; p.stderr.on('data', (d) => { stderr += d; }); p.on('close', (status, signal) => done({ status, signal, stderr })); });
function cut(name, setup, work, view) {
  test(`中断：${name}`, async () => {
    const count = path.join(root, `count${++n}`); const clean = setup(); const before = view(clean);
    const r = await run(clean, work, { CREW_KILL_COUNT: count }); assert.equal(r.status, 0, r.stderr);
    const after = view(clean); assert.notDeepEqual(after, before); const steps = JSON.parse(fs.readFileSync(count, 'utf8')); const seen = new Set();
    const one = async ([half, i]) => {
      const dir = setup(); const where = `第 ${i} 步（${steps[i - 1]}）${half === '1' ? '写到一半' : '之前'}`;
      if ((await run(dir, work, { CREW_KILL_AT: String(i), CREW_KILL_HALF: half })).signal !== 'SIGKILL') return;
      recover(dir); const now = view(dir); seen.add(JSON.stringify(now));
      assert.ok([before, after].some((x) => JSON.stringify(x) === JSON.stringify(now)), `${where}\n${JSON.stringify(now)}`);
      nudge(dir); nudge(dir); assert.deepEqual(view(dir), now, `${where}，再提交两次`);
      const again = await run(dir, work, {}); assert.equal(again.status, 0, `${where}，重跑：${again.stderr}`); nudge(dir); assert.deepEqual(view(dir), after, `${where}，重跑`);
      if (disk(dir).version === 2) even(dir); else assert.ok(!fs.existsSync(path.join(dir, 'closed')), where);
      assert.deepEqual(fs.readdirSync(dir).filter((f) => /\.tmp$|^\.txn|lock/.test(f)), [], where);
    };
    const todo = ['0', '1'].flatMap((half) => steps.map((_, i) => [half, i + 1])); await Promise.all(Array.from({ length: 8 }, async () => { while (todo.length) await one(todo.shift()); }));
    assert.equal(seen.size, 2, '应有没算数的，也有算数的');
  });
}
const view = (dir) => { const s = whole(readState(dir)); return plain(Object.fromEntries(['tasks', 'plans', 'asks'].map((k) => [k, Object.fromEntries(Object.entries(s[k] || {}).sort())]).concat([['needs', neededBy(readState(dir), 'T1')]]))); };
const mixed = () => { const dir = fresh({ tasks: { T1: closed(), T2: { state: 'running' }, T3: closed() }, plans: { T4: { aborted: {} } }, links: { T3: { needs: ['T1'] } } }); nudge(dir); commit(dir, (s) => { s.tasks.T5 = closed(); }); return dir; };
cut('搬走一个、接续一个、删掉一个', mixed, `commit(dir, (s, tx) => { s.tasks.T2.state = 'closed'; Object.assign(s.tasks.T3, { state: 'running', starts: 2 }); delete s.plans.T4; if (!s.done) tx.log({ type: 'x' }); });`, view);
const legacy = () => { const dir = path.join(root, String(++n)); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify(OLD)); return dir; };
cut('换成分开存', legacy, 'splitStore(dir);', (dir) => ({ ...view(dir), v: disk(dir).version }));
cut('换回一整份', () => { const dir = legacy(); splitStore(dir); nudge(dir); return dir; }, 'joinStore(dir);', (dir) => ({ ...view(dir), v: disk(dir).version }));
