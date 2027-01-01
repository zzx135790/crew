// 状态、事件、文件一次提交：在每一个写入动作上用 SIGKILL 中断，看下一条命令能不能补齐，有没有写两遍、盖掉别人的内容。
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { commit, createState, readState, recover, unfinished, withLock, procToken, procAlive, conflictDir } from '../lib/store.mjs';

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

// 下面几项是审查时找到的：都是“断过一次、之后又有人动过”的情形
const stuck = (dir, file) => { // 让 file 一直写不上：把它所在目录换成只读的
  const d = path.join(dir, path.dirname(file)); fs.chmodSync(d, 0o555); return () => fs.chmodSync(d, 0o755);
};
test('有一样一直写不上：做好的不再做第二遍，后来的改动不被盖掉、不写重', { skip: process.getuid?.() === 0 && '用 root 跑时目录只读不起作用' }, () => {
  const dir = fresh(); fs.mkdirSync(path.join(dir, 'ro')); fs.writeFileSync(path.join(dir, 'book.md'), '# 账本\n');
  let free; const said = [];
  commit(dir, (s, tx) => {
    tx.log({ type: 'x' }); tx.swap(path.join(dir, 'page.md'), '第一版\n'); tx.append(path.join(dir, 'book.md'), '## U1\n> 同意\n');
    tx.swap(path.join(dir, 'ro/b.md'), '乙\n'); tx.swap(path.join(dir, 'late.md'), '排在后面的\n'); tx.remove(path.join(dir, 'gone.md')); free = stuck(dir, 'ro/b.md');
  }, { tell: (x) => said.push(x) });
  assert.match(said.join(), /还有几样没写齐[^]*ro\/b\.md 没写上/); assert.equal(unfinished(dir).length, 1); assert.equal(text(dir, 'late.md'), '排在后面的\n'); assert.ok(text(dir, 'gone.md'), '前面没写好，先不删');
  // 之后有人接着改：改回原文、给那条补字、换成别的内容
  fs.writeFileSync(path.join(dir, 'page.md'), '旧内容\n'); fs.writeFileSync(path.join(dir, 'book.md'), '# 账本\n## U1\n> 同意（补一句）\n'); fs.writeFileSync(path.join(dir, 'late.md'), '又改了\n');
  for (let i = 0; i < 2; i++) { const r = recover(dir); assert.deepEqual([r.notes, r.failed.length], [[], 1]); }
  free(); assert.deepEqual(recover(dir), { recovered: 1, notes: [], failed: [] });
  assert.deepEqual([text(dir, 'page.md'), text(dir, 'book.md'), text(dir, 'late.md'), text(dir, 'ro/b.md'), text(dir, 'gone.md')], ['旧内容\n', '# 账本\n## U1\n> 同意（补一句）\n', '又改了\n', '乙\n', null]);
  assert.equal(lines(dir).length, 2); assert.deepEqual(fs.readdirSync(dir).filter((f) => /^\.txn|\.tmp$/.test(f)), []);
});

test('日志最后一行没有换行时断在写日志之前：补的事件另起一行，不和它粘在一起', () => {
  for (const old of ['{"type":"old"}', '{', '{"type":"old"}\n']) {
    const dir = fresh(); fs.writeFileSync(path.join(dir, 'log.jsonl'), old);
    const s = readState(dir); s.rev = 1; s.eventSeq = 1; const line = '{"type":"new","seq":1}';
    fs.writeFileSync(path.join(dir, '.txn-0000000001.json'), JSON.stringify({ rev: 1, pid: 1, logSize: old.length, events: [line], files: [] })); fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify(s));
    assert.equal(recover(dir).recovered, 1); assert.deepEqual(lines(dir), [old.trim(), line]);
  }
});

test('一次提交往同一个文件加两段，断在第二段中间，补完不重复；原来是空文件也一样', () => {
  for (const was of ['# 索引\n', '']) {
    const dir = fresh(); const f = path.join(dir, 'INDEX.md'); fs.writeFileSync(f, was); let txn;
    commit(dir, (s, tx) => { tx.append(f, '- 甲的结论\n'); tx.append(f, '- 乙的结论也很长很长\n'); });
    assert.equal(text(dir, 'INDEX.md'), `${was}- 甲的结论\n- 乙的结论也很长很长\n`);
    fs.writeFileSync(f, was); const s = readState(dir); s.rev = 9; fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify(s));
    txn = { rev: 9, pid: 1, logSize: 0, events: [], files: [{ op: 'append', file: f, size: was.length ? Buffer.byteLength(was) : 0, head: '', text: '- 甲的结论\n- 乙的结论也很长很长\n' }] };
    fs.writeFileSync(path.join(dir, '.txn-0000000009.json'), JSON.stringify(txn)); fs.writeFileSync(f, Buffer.concat([Buffer.from(was), Buffer.from(txn.files[0].text).subarray(0, 25)]));
    recover(dir); assert.equal(text(dir, 'INDEX.md'), `${was}- 甲的结论\n- 乙的结论也很长很长\n`);
  }
});

test('状态已经换上以后再出错，只提示，不当成失败去撤', () => {
  for (const [code, want] of [['EIO', 1], ['EINVAL', 0]]) {
    const dir = fresh(); const said = []; let undone = false; const real = fs.fsyncSync;
    fs.fsyncSync = (fd) => { if (fs.fstatSync(fd).isDirectory()) throw Object.assign(new Error(code), { code }); return real(fd); };
    try { commit(dir, (s, tx) => { s.tasks.T1.state = 'done'; tx.log({ type: 'x' }); tx.undo.push(() => { undone = true; }); }, { tell: (x) => said.push(x) }); } finally { fs.fsyncSync = real; }
    assert.deepEqual([readState(dir).tasks.T1.state, undone, said.length], ['done', false, want], code);
  }
});

test('已经退出、只是父进程没回收的，算不在了：锁马上收回', { skip: process.platform !== 'linux' && '只在 Linux 上造得出来' }, async () => {
  // sh 起一个子进程后换成 sleep，子进程退了没人回收，就成了僵尸
  const p = spawn('sh', ['-c', 'sleep 0.3 & echo $!; exec sleep 20'], { stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    const pid = Number(String(await new Promise((r) => p.stdout.once('data', r))).trim()); const token = procToken(pid); assert.equal(procAlive(token), true);
    for (let i = 0; i < 50 && procAlive(token); i++) await new Promise((r) => setTimeout(r, 50));
    assert.match(fs.readFileSync(`/proc/${pid}/stat`, 'utf8'), /\) Z /); assert.equal(procAlive(token), false); assert.equal(procAlive(procToken(pid)), false);
    const lock = path.join(root, 'z.lock'); fs.symlinkSync(`${token}:abcd`, lock); const t0 = Date.now(); withLock(lock, () => {}); assert.ok(Date.now() - t0 < 1000);
  } finally { p.kill('SIGKILL'); }
});

test('收回死锁时不碰收别的锁的资格；别人正在收就等，到时间报错，不空转', () => {
  const dead = spawnSync(process.execPath, ['--input-type=module', '-e', `import { procToken } from ${JSON.stringify(STORE)}; process.stdout.write(procToken())`], { encoding: 'utf8' }).stdout;
  const lock = path.join(root, 'r.lock'); fs.symlinkSync(`${dead}:aa`, lock); fs.symlinkSync(`${procToken()}:bb`, `${lock}.steal-000000000000-1`); withLock(lock, () => {});
  assert.deepEqual(fs.readdirSync(root).filter((f) => f.startsWith('r.lock')), ['r.lock.steal-000000000000-1'], '只清掉自己收的这一把的');
  fs.symlinkSync(`${dead}:cc`, lock); fs.symlinkSync(`${procToken()}:dd`, `${lock}.steal-${createHash('sha256').update(`${dead}:cc`).digest('hex').slice(0, 12)}-1`);
  const cpu = process.cpuUsage(); assert.throws(() => withLock(lock, () => {}, { wait: 600 }), /锁等待超时/); assert.ok(process.cpuUsage(cpu).user < 300000, '等的时候要歇着');
});

test('第一次建 crew.json：写全了才露出来，已有的不盖；坏的说清楚怎么办', () => {
  const dir = path.join(root, 'init'); fs.mkdirSync(dir); createState(dir, { version: 1, tasks: {} }); assert.equal(readState(dir).version, 1);
  assert.throws(() => createState(dir, {}), { code: 'EEXIST' }); assert.deepEqual(fs.readdirSync(dir), ['crew.json']);
  fs.writeFileSync(path.join(dir, 'crew.json'), ''); assert.throws(() => readState(dir), /是空的：刚建协作目录时断的就删掉它/); fs.writeFileSync(path.join(dir, 'crew.json'), '{"a":'); assert.throws(() => readState(dir), /先把它另存一份，再从备份恢复/);
});
