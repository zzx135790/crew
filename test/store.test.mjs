// 状态、事件、文件一次提交：在每一个写入动作上用 SIGKILL 中断，看下一条命令能不能补齐，有没有写两遍、盖掉别人的内容。
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { commit, readState, recover, unfinished, withLock, procToken, procAlive, conflictDir } from '../lib/store.mjs';

const KILL = fileURLToPath(new URL('kill-at.cjs', import.meta.url));
const STORE = fileURLToPath(new URL('../lib/store.mjs', import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-store.'));
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));
let k = 0;
const fresh = (extra = {}) => {
  const dir = path.join(root, String(++k)); fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify({ version: 1, tasks: { T1: { state: 'running', starts: 2, instance: 'i2' } }, ...extra }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'log.jsonl'), '{"type":"old"}\n');
  fs.writeFileSync(path.join(dir, 'page.md'), '旧内容\n'); fs.chmodSync(path.join(dir, 'page.md'), 0o640);
  fs.writeFileSync(path.join(dir, 'gone.md'), '要挪走的\n');
  return dir;
};
const lines = (dir) => fs.readFileSync(path.join(dir, 'log.jsonl'), 'utf8').split('\n').filter(Boolean);
const text = (dir, f) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), 'utf8') : null);
// 一次提交动到每一种东西：改状态、两条事件、换文件、新建文件、追加、挪走
const WORK = `
import { commit } from ${JSON.stringify(STORE)};
const dir = process.argv[1];
commit(dir, (s, tx) => {
  s.tasks.T1.state = 'done';
  tx.log({ type: 'done', id: 'T1' }); tx.log({ type: 'queued', to: 'coord' });
  tx.swap(dir + '/page.md', '新内容\\n'); tx.swap(dir + '/sub/new.md', '新建的\\n');
  tx.append(dir + '/book.md', '## U1\\n', '# 账本\\n');
  tx.swap(dir + '/kept.md', '要挪走的\\n'); tx.remove(dir + '/gone.md');
}, { actor: 'T1' });`;
const go = (dir, vars = {}) => spawnSync(process.execPath, ['--require', KILL, '--input-type=module', '-e', WORK, dir], { encoding: 'utf8', env: { ...process.env, ...vars } });
function check(dir, where) {
  const s = readState(dir);
  const done = s.tasks.T1.state === 'done';
  const L = lines(dir).map((l) => JSON.parse(l)).filter((e) => e.type !== 'recovered');
  assert.deepEqual(L.map((e) => e.type), done ? ['old', 'done', 'queued'] : ['old'], where);
  assert.equal(text(dir, 'page.md'), done ? '新内容\n' : '旧内容\n', where);
  assert.equal(fs.statSync(path.join(dir, 'page.md')).mode & 0o777, 0o640, where);
  assert.equal(text(dir, 'sub/new.md'), done ? '新建的\n' : null, where);
  assert.equal(text(dir, 'book.md'), done ? '# 账本\n## U1\n' : null, where);
  assert.equal(text(dir, 'kept.md'), done ? '要挪走的\n' : null, where);
  assert.equal(text(dir, 'gone.md'), done ? null : '要挪走的\n', where);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => /^\.txn|\.tmp$|\.lock/.test(f)), [], where);
  return done;
}

test('在每一个写入动作之前、写到一半时中断：要么都算，要么都不算，补完不重复', () => {
  const count = path.join(root, 'count');
  const clean = fresh();
  assert.equal(go(clean, { CREW_KILL_COUNT: count }).status, 0);
  assert.ok(check(clean));
  const steps = JSON.parse(fs.readFileSync(count, 'utf8'));
  assert.ok(steps.length > 12, steps.join('；'));
  const seen = new Set();
  for (let n = 1; n <= steps.length; n++) {
    for (const half of ['', '1']) {
      const dir = fresh();
      const r = go(dir, { CREW_KILL_AT: n, CREW_KILL_HALF: half });
      if (half && r.status === 0) continue; // 这一步不是写文件，没有“一半”
      assert.equal(r.signal, 'SIGKILL', `${steps[n - 1]} ${r.stderr}`);
      const where = `停在第 ${n} 步 ${steps[n - 1]}${half && '（写了一半）'}`;
      assert.deepEqual(recover(dir).failed, [], where);
      commit(dir, () => {}); // 没有 .txn 时 recover 不拿锁；下一次提交收拾剩下的锁和临时文件
      seen.add(check(dir, where));
    }
  }
  assert.deepEqual([...seen].sort(), [false, true], '提交点前后都要试到');
});

test('补的时候再被中断，还能接着补，不重复', () => {
  const dir = fresh();
  const count = path.join(root, 'count2');
  go(fresh(), { CREW_KILL_COUNT: count });
  const at = JSON.parse(fs.readFileSync(count, 'utf8')).findIndex((x) => x.startsWith('appendFileSync')) + 1; // 已提交，事件还没写
  assert.equal(go(dir, { CREW_KILL_AT: at }).signal, 'SIGKILL');
  const again = `import { recover } from ${JSON.stringify(STORE)}; recover(process.argv[1]);`;
  // 每断一次，收锁就多排一号、多一步，所以每次往后挪两步才会有进展
  for (let n = 1; unfinished(dir).length; n += 2) {
    assert.ok(n < 80);
    spawnSync(process.execPath, ['--require', KILL, '--input-type=module', '-e', again, dir], { env: { ...process.env, CREW_KILL_AT: n } });
  }
  commit(dir, () => {});
  assert.ok(check(dir, '反复中断'));
});

test('中断期间别人改过的文件不盖，另存一份并说明', () => {
  const dir = fresh();
  const count = path.join(root, 'count3');
  go(fresh(), { CREW_KILL_COUNT: count });
  const at = JSON.parse(fs.readFileSync(count, 'utf8')).findIndex((x) => x.startsWith('appendFileSync')) + 1;
  go(dir, { CREW_KILL_AT: at });
  fs.writeFileSync(path.join(dir, 'page.md'), '别人写的\n');
  fs.writeFileSync(path.join(dir, 'gone.md'), '别人重写的\n');
  const r = recover(dir);
  assert.equal(text(dir, 'page.md'), '别人写的\n');
  assert.equal(text(dir, 'gone.md'), '别人重写的\n');
  assert.match(r.notes.join(), /page\.md.*没有盖掉/);
  assert.equal(fs.readFileSync(path.join(conflictDir(dir), '1-page.md'), 'utf8'), '新内容\n');
});

test('日志末尾有别人写坏的半行：留着，新事件另起一行', () => {
  const dir = fresh();
  fs.appendFileSync(path.join(dir, 'log.jsonl'), '{"type":"ba');
  commit(dir, (s, tx) => { tx.log({ type: 'new' }); });
  assert.deepEqual(lines(dir).map((l) => { try { return JSON.parse(l).type; } catch { return l; } }), ['old', '{"type":"ba', 'new']);
});

test('日志写不进去：状态已经提交，不算失败，下一次补上', () => {
  const dir = fresh();
  const real = fs.appendFileSync; const said = [];
  fs.appendFileSync = (f, ...r) => { if (String(f).endsWith('log.jsonl')) throw new Error('ENOSPC 模拟'); return real(f, ...r); };
  try { commit(dir, (s, tx) => { s.x = 1; tx.log({ type: 'a' }); }, { tell: (t) => said.push(t) }); } finally { fs.appendFileSync = real; }
  assert.match(said.join(), /ENOSPC 模拟/);
  assert.equal(readState(dir).x, 1);
  commit(dir, (s, tx) => { tx.log({ type: 'b' }); });
  assert.deepEqual(lines(dir).map((l) => JSON.parse(l).type), ['old', 'a', 'recovered', 'b']);
});

test('出错、撤销、没有变化', () => {
  const dir = fresh(); const undone = [];
  const before = text(dir, 'crew.json');
  assert.throws(() => commit(dir, (s, tx) => { s.x = 1; tx.undo.push(() => undone.push(1)); tx.undo.push(() => undone.push(2)); throw new Error('不行'); }), /不行/);
  assert.deepEqual(undone, [2, 1]);
  commit(dir, () => {});
  assert.equal(text(dir, 'crew.json'), before, '没有变化就不写');
  assert.throws(() => commit(dir, (s, tx) => tx.swap(dir, 'x')), /不是普通文件/);
  assert.throws(() => commit(dir, () => commit(dir, () => {})), /重复拿同一把锁/);
});

test('锁：死掉的立刻收回，活着的不抢，旧版空目录锁照旧等', async () => {
  const dir = fresh(); const lock = path.join(dir, 'x.lock');
  const dead = spawnSync(process.execPath, ['--input-type=module', '-e', `import { withLock } from ${JSON.stringify(STORE)}; withLock(process.argv[1], () => process.kill(process.pid, 'SIGKILL'));`, lock]);
  assert.equal(dead.signal, 'SIGKILL');
  assert.ok(fs.lstatSync(lock).isSymbolicLink());
  const t = Date.now();
  assert.equal(withLock(lock, () => 7), 7);
  assert.ok(Date.now() - t < 2000, '不用等 60 秒');
  const child = spawn(process.execPath, ['--input-type=module', '-e', `import { withLock } from ${JSON.stringify(STORE)}; withLock(process.argv[1], () => { console.log('ok'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000); });`, lock], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((r) => child.stdout.once('data', r));
  assert.throws(() => withLock(lock, () => {}, { wait: 300 }), /锁等待超时.*还拿着/);
  child.kill('SIGKILL'); await new Promise((r) => child.once('exit', r));
  withLock(lock, () => {});
  fs.mkdirSync(lock);
  assert.throws(() => withLock(lock, () => {}, { wait: 300 }), /锁等待超时.*旧版 crew/);
  fs.utimesSync(lock, new Date(Date.now() - 61000), new Date(Date.now() - 61000));
  withLock(lock, () => {});
  fs.symlinkSync(`${process.pid}:1:别处@远端:aa`, lock); // 别的主机或容器：判断不了死活，不抢新的
  assert.throws(() => withLock(lock, () => {}, { wait: 300 }), /锁等待超时/);
  fs.unlinkSync(lock);
  assert.equal(procAlive(procToken()), true);
  assert.equal(procAlive(procToken().replace(/:\d+:/, ':1:')), false, '进程号一样、启动时间不同，是别的程序');
});

test('12 个进程各提交 15 次：编号不断不重，一次不丢', async () => {
  const dir = fresh();
  const code = `import { commit } from ${JSON.stringify(STORE)}; for (let i = 0; i < 15; i++) commit(process.argv[1], (s, tx) => { s.n = (s.n || 0) + 1; tx.log({ type: 'n', n: s.n }); });`;
  const codes = await Promise.all(Array.from({ length: 12 }, () => new Promise((r) => spawn(process.execPath, ['--input-type=module', '-e', code, dir], { stdio: 'inherit', env: { ...process.env, CREW_FSYNC: '0' } }).on('exit', r))));
  assert.deepEqual(new Set(codes), new Set([0]));
  const L = lines(dir).map((l) => JSON.parse(l)).filter((e) => e.type === 'n');
  assert.deepEqual(L.map((e) => e.seq), Array.from({ length: 180 }, (_, i) => i + 1));
  assert.deepEqual(L.map((e) => e.n), L.map((e) => e.seq));
  assert.equal(readState(dir).rev, 180);
});
