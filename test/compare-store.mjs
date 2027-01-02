// 三种存法的对照：一整份文件（旧项目）、了结的单独存（新项目），这两种就是 lib/store.mjs；SQLite WAL 只在这里有，没接进 crew。
// 不在 npm test 里：要 Node 22.5 以上自带的 node:sqlite。用法：node test/compare-store.mjs [临时目录]　　默认用系统临时目录，跑完删掉。数据全是编的，不碰任何协作目录。
//
// 每次操作都重新打开、重新读，和命令行一样；两边都等数据落盘（文件 fsync，SQLite synchronous=FULL）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync, backup } from 'node:sqlite';
import { whole as everything } from '../lib/cold.mjs';
import { commit, readState, recover, withLock } from '../lib/store.mjs';

const SELF = fileURLToPath(import.meta.url);
const task = (i, n) => ({ title: `任务 ${i}`, agent: 'claude', state: i > n - 10 ? 'running' : 'closed', starts: 1, rounds: 1, at: '2026-01-01T00:00:00Z', note: '字'.repeat(560) }); // 约 2KB，和真实协作目录里一条差不多
const line = (i) => ({ ts: '2026-01-01T00:00:00Z', type: 'send', id: `T${i % 600}`, from: 'coord', text: 'x'.repeat(160), seq: i, actor: 'coord' });

// ---------- 几种存法做同一件事：任务交付（状态 + 两条事件 + 一条待送消息） ----------
const files = {
  name: '一整份文件',
  make(dir, n, events, split = false) {
    const tasks = {}; for (let i = 1; i <= n; i++) tasks[`T${i}`] = task(i, n);
    const cold = { tasks: { unknown: 0 } };
    if (split) {
      fs.mkdirSync(path.join(dir, 'closed/tasks'), { recursive: true });
      for (const [id, t] of Object.entries(tasks)) if (t.state === 'closed') { fs.writeFileSync(path.join(dir, `closed/tasks/${id}.json`), JSON.stringify(t, null, 2) + '\n'); cold.tasks.unknown++; delete tasks[id]; }
    }
    fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify({ ...(split ? { version: 2, active: tasks, cold } : { version: 1, tasks }), mail: {}, rev: 1, eventSeq: events, seq: { M: 0 } }, null, 2) + '\n');
    const fd = fs.openSync(path.join(dir, 'log.jsonl'), 'w');
    for (let i = 1; i <= events; i += 1000) fs.writeSync(fd, Array.from({ length: Math.min(1000, events - i + 1) }, (_, k) => JSON.stringify(line(i + k)) + '\n').join(''));
    fs.closeSync(fd);
  },
  deliver(dir, id) {
    return commit(dir, (s, tx) => {
      const t = s.tasks[id]; t.state = 'done'; t.rounds++;
      const m = `M${++s.seq.M}`; s.mail[m] = { to: 'coord', text: '交付', state: 'queued', at: 'x' };
      tx.log({ type: 'done', id }); tx.log({ type: 'queued', id, queueId: m });
    });
  },
  active: (dir) => Object.entries(readState(dir).tasks).filter(([, t]) => t.state !== 'closed').length,
  history: (dir, id) => fs.readFileSync(path.join(dir, 'log.jsonl'), 'utf8').split('\n').filter((l) => l.includes(`"${id}"`)).map(JSON.parse).filter((e) => e.id === id).length,
  facts(dir) { recover(dir); const s = everything(readState(dir)); const L = fs.readFileSync(path.join(dir, 'log.jsonl'), 'utf8').trim().split('\n'); return { rounds: Object.values(s.tasks).reduce((a, t) => a + t.rounds, 0), events: L.length, seq: s.eventSeq, mail: Object.keys(s.mail).length }; },
  async copy(dir, to) { fs.cpSync(dir, to, { recursive: true, verbatimSymlinks: true }); fs.rmSync(path.join(to, '.state.lock'), { force: true }); },
};
const split = { ...files, name: '了结的单独存', make: (dir, n, events) => files.make(dir, n, events, true) };
// 等锁的时间要最先设：切到 WAL 这一步也会碰上别人的锁，放在后面时多个进程同时打开会报 database is locked
const open = (dir) => { const db = new DatabaseSync(path.join(dir, 'crew.db')); db.exec('PRAGMA busy_timeout=20000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL'); return db; };
const using = (dir, fn) => { const db = open(dir); try { return fn(db); } finally { db.close(); } };
const sqlite = {
  name: 'SQLite WAL',
  make(dir, n, events) {
    using(dir, (db) => {
      db.exec(`CREATE TABLE tasks(id TEXT PRIMARY KEY, state TEXT, rounds INT, data TEXT);
        CREATE INDEX live ON tasks(state) WHERE state<>'closed';
        CREATE TABLE events(seq INTEGER PRIMARY KEY, id TEXT, data TEXT); CREATE INDEX by_task ON events(id);
        CREATE TABLE mail(id INTEGER PRIMARY KEY AUTOINCREMENT, dst TEXT, state TEXT, data TEXT); BEGIN`);
      const a = db.prepare('INSERT INTO tasks VALUES(?,?,1,?)'); for (let i = 1; i <= n; i++) { const t = task(i, n); a.run(`T${i}`, t.state, JSON.stringify(t)); }
      const b = db.prepare('INSERT INTO events VALUES(?,?,?)'); for (let i = 1; i <= events; i++) { const e = line(i); b.run(i, e.id, JSON.stringify(e)); }
      db.exec('COMMIT');
    });
  },
  deliver(dir, id, stop = () => {}) {
    using(dir, (db) => {
      db.exec('BEGIN IMMEDIATE'); stop();
      db.prepare("UPDATE tasks SET state='done', rounds=rounds+1 WHERE id=?").run(id); stop();
      const { lastInsertRowid: m } = db.prepare("INSERT INTO mail(dst,state,data) VALUES('coord','queued','交付')").run(); stop();
      const e = db.prepare('INSERT INTO events(id,data) VALUES(?,?)'); e.run(id, '{"type":"done"}'); stop(); e.run(id, JSON.stringify({ type: 'queued', queueId: `M${m}` })); stop();
      db.exec('COMMIT'); stop();
    });
  },
  active: (dir) => using(dir, (db) => db.prepare("SELECT id,data FROM tasks WHERE state<>'closed'").all().length),
  history: (dir, id) => using(dir, (db) => db.prepare('SELECT data FROM events WHERE id=?').all(id).length),
  facts: (dir) => using(dir, (db) => { const one = (q) => Object.values(db.prepare(q).get())[0]; assert.equal(one('PRAGMA integrity_check'), 'ok'); return { rounds: one('SELECT sum(rounds) FROM tasks'), events: one('SELECT count(*) FROM events'), seq: one('SELECT max(seq) FROM events'), mail: one('SELECT count(*) FROM mail') }; }),
  async copy(dir, to) { fs.mkdirSync(to); const db = open(dir); try { await backup(db, path.join(to, 'crew.db')); } finally { db.close(); } },
};
const SIDES = { files, split, sqlite };

// ---------- 子进程：反复交付，或者停在第 k 步 ----------
if (process.argv[2] === '--deliver') {
  const [, , , side, dir, id, times, at] = process.argv;
  let k = 0;
  const stop = at ? () => { if (++k === Number(at)) process.kill(process.pid, 'SIGKILL'); } : undefined;
  for (let i = 0; i < Number(times); i++) SIDES[side].deliver(dir, id, stop);
  process.exit(0);
}

const root = fs.mkdtempSync(path.join(path.resolve(process.argv[2] || os.tmpdir()), 'compare-'));
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));
const fresh = (side, n, events) => { const d = fs.mkdtempSync(path.join(root, `${side}-`)); SIDES[side].make(d, n, events); return d; };
const ms = (fn, n) => { const t = []; for (let i = 0; i < n; i++) { const a = process.hrtime.bigint(); fn(i); t.push(Number(process.hrtime.bigint() - a) / 1e6); } t.sort((a, b) => a - b); return `${t[Math.floor(n / 2)].toFixed(1)}/${t[Math.min(n - 1, Math.floor(n * 0.95))].toFixed(1)}`; };
const size = (d) => (fs.readdirSync(d, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).reduce((a, f) => a + fs.lstatSync(path.join(f.parentPath || f.path, f.name)).size, 0) / 1e6).toFixed(1);

console.log(`Node ${process.version}，SQLite ${process.versions.sqlite}，${root}\n`);
console.log('规模（毫秒，中位/95 分位）：任务数｜历史事件｜方案｜占盘 MB｜交付一次｜列活跃任务｜查一个任务的历史');
for (const [n, events] of [[10, 100], [100, 2500], [612, 15000], [1000, 25000], [5000, 50000], [50000, 50000]]) {
  for (const side of Object.keys(SIDES)) {
    const S = SIDES[side]; const d = fresh(side, n, events); const k = n > 9999 ? 5 : 15;
    S.deliver(d, `T${n}`); // 先热一次：刚编的数据还没落盘，头一次要等它
    const w = ms(() => S.deliver(d, `T${n}`), k); const a = ms(() => S.active(d), k); const h = ms(() => S.history(d, `T${Math.min(n, 5)}`), k);
    console.log(`${n}｜${events}｜${S.name}｜${size(d)}｜${w}｜${a}｜${h}`);
    fs.rmSync(d, { recursive: true });
  }
}

console.log('\n中断：在每一步之前或之后 SIGKILL，重新打开看是不是全有或全无，再做一次看能不能接着用');
for (const side of Object.keys(SIDES)) {
  const out = []; const KILL = path.join(path.dirname(SELF), 'kill-at.cjs');
  for (let at = 1; ; at++) {
    const d = fresh(side, 10, 0);
    const r = spawnSync(process.execPath, [...(side !== 'sqlite' ? ['--require', KILL] : []), SELF, '--deliver', side, d, 'T10', '1', ...(side !== 'sqlite' ? [] : [String(at)])], { encoding: 'utf8', env: { ...process.env, ...(side !== 'sqlite' ? { CREW_KILL_AT: String(at) } : {}) } });
    if (r.signal !== 'SIGKILL') { assert.equal(r.status, 0, r.stderr); break; }
    const was = SIDES[side].facts(d); was.rounds -= 10; was.events = side !== 'sqlite' && !was.seq ? 0 : was.events;
    SIDES[side].deliver(d, 'T10'); const now = SIDES[side].facts(d); now.rounds -= 10;
    const whole = (f) => f.rounds === f.mail && f.seq !== undefined && (f.mail === 0 ? !f.seq : f.seq >= 2 * f.mail && f.events === f.seq);
    assert.ok(whole(was) && whole(now) && now.mail === was.mail + 1, `${side} 第 ${at} 步 ${JSON.stringify([was, now])}`);
    out.push(was.mail);
    fs.rmSync(d, { recursive: true });
  }
  console.log(`${SIDES[side].name}：${out.length} 处，没发生 ${out.filter((x) => !x).length}，已发生 ${out.filter(Boolean).length}，没有一处只成一半`);
}

console.log('\n并发：12 个进程各交付 15 次，612 个任务、15000 条历史；期间备份一份');
for (const side of Object.keys(SIDES)) {
  const S = SIDES[side]; const d = fresh(side, 612, 15000); const t0 = Date.now();
  const all = Array.from({ length: 12 }, (_, i) => new Promise((ok, no) => { const p = spawn(process.execPath, [SELF, '--deliver', side, d, `T${i + 1}`, '15'], { stdio: 'inherit' }); p.on('close', (c) => (c ? no(new Error(`${side} 退出 ${c}`)) : ok())); }));
  let busy = true; const done = Promise.all(all).finally(() => { busy = false; });
  const whole = (f) => f.rounds - 612 === f.mail && f.events === f.seq && f.events === 15000 + 2 * f.mail;
  const tally = {};
  const take = async (how, copy) => { const to = `${d}-bak`; let ok = false; try { await copy(to); ok = whole(S.facts(to)); } catch {} fs.rmSync(to, { recursive: true, force: true }); (tally[how] ||= []).push(ok); };
  while (busy) {
    if (side === 'sqlite') await take('backup()', (to) => S.copy(d, to));
    else { await take('直接复制', (to) => S.copy(d, to)); await take('拿着状态锁复制', (to) => withLock(path.join(d, '.state.lock'), () => S.copy(d, to))); }
    await new Promise((r) => setTimeout(r, 30));
  }
  await done;
  const f = S.facts(d);
  assert.deepEqual([f.rounds, f.events, f.seq, f.mail], [612 + 180, 15360, 15360, 180]);
  console.log(`${S.name}：${Date.now() - t0} 毫秒（含备份占的时间），180 次一次不丢；边写边备份：${Object.entries(tally).map(([k, v]) => `${k} ${v.length} 份里 ${v.filter(Boolean).length} 份完整`).join('，')}`);
}
