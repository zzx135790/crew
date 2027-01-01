// 状态、事件和要一起改的文件：一次提交，要么都算，要么都不算。
//
// 提交分四步：①把事件和文件改动写进 .txn-<rev>.json；②换上 crew.json（rev 加一），这一步就是提交点；
// ③把事件追加到 log.jsonl、把文件换上；④删掉 .txn。进程断在 ② 之前，什么都没发生；断在 ② 之后，
// 下一条 crew 命令照 .txn 把剩下的补完。做好一样就在 .txn-<rev>.done 里记一样，补的时候跳过；正好断在“做了还没记”之间的，
// 再看内容认出来。所以不会写两遍，也不会盖掉别人后来改的文件。
//
// crew.json 仍是 version 1：旧版 crew 读得懂，只是不认识新加的几项（rev、eventSeq、mail…），写回时原样带着。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const sha = (x) => createHash('sha256').update(x).digest('hex');
export const fileDigest = (f) => (fs.existsSync(f) ? sha(fs.readFileSync(f)) : null);

// ---------- 谁拿着锁 ----------
// 记下进程号、启动时间、所在的进程空间和主机。进程号会被重用，所以要对启动时间；容器里的进程号在外面没有意义，所以要对进程空间
// 已经退出、只是父进程还没回收的（僵尸）不会再做任何事，算不在了：返回 null。查不到启动时间返回空
function startOf(pid) {
  try {
    const s = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const f = s.slice(s.lastIndexOf(')') + 2).split(' ');
    return /^[ZXx]/.test(f[0]) ? null : f[19];
  } catch {}
  if (process.platform === 'linux') return '';
  const r = spawnSync('ps', ['-o', 'stat=,lstart=', '-p', String(pid)], { encoding: 'utf8' });
  const [, stat, start] = (r.status === 0 && r.stdout.trim().match(/^(\S+)\s+(.*)$/)) || [];
  return !stat ? '' : stat.startsWith('Z') ? null : start.replace(/\W+/g, '_');
}
let space;
const where = () => {
  if (space) return space;
  let ns = '';
  try { ns = fs.readlinkSync('/proc/self/ns/pid').replace(/\D+/g, ''); } catch {}
  return (space = `${ns || '-'}@${os.hostname()}`);
};
let mine;
export const procToken = (pid = process.pid) => (pid === process.pid ? (mine ||= `${pid}:${startOf(pid)}:${where()}`) : `${pid}:${startOf(pid)}:${where()}`);
// true 还在，false 确定不在了，null 判断不了（别的主机或容器）
export function procAlive(token) {
  const [pid, start, at] = String(token).split(':');
  if (!/^\d+$/.test(pid) || at !== where()) return null;
  try { process.kill(Number(pid), 0); } catch (e) { if (e.code !== 'EPERM') return false; }
  const now = startOf(pid);
  return now === null ? false : !start || !now ? true : now === start;
}

// ---------- 锁 ----------
// 锁是一个符号链接，内容就是持有者，一次系统调用写成，没有“占了锁还没写名字”的空当。
// 持有者已经不在的锁立刻收回；还在的不抢。旧版 crew 的锁是空目录，看不出是谁的，沿用它原来的规则：超过 60 秒才收回
const STALE = 60000;
const held = new Set();
const heldBy = (lock) => { try { return fs.readlinkSync(lock); } catch (e) { if (e.code === 'EINVAL') return ''; if (e.code === 'ENOENT') return null; throw e; } };
const ageOf = (lock) => { try { return Date.now() - fs.lstatSync(lock).mtimeMs; } catch { return 0; } };
const nonce = () => randomBytes(4).toString('hex');
const gone = (owner, lock) => { const a = procAlive(owner); return a === false || (a === null && ageOf(lock) > STALE); };

// 收回一把死锁。先占“收回这一把”的资格再核对一遍内容：每把锁的内容都不重复，所以核对之后不会误删别人刚拿到的锁。
// 占了资格又死掉的，往后排一号，不去动它那张：死人不会再动手，所以号最大的那个就是唯一在收的。锁一撤，收这一把的旧号就都作废，一起清掉；
// 收别的锁的号不能碰：碰了就会有两个进程同时在收那一把。返回 false：别人正在收，等它
function reclaim(lock, owner) {
  const base = `${lock}.steal-${sha(owner).slice(0, 12)}-`;
  for (let n = 1; ; n++) {
    try { fs.symlinkSync(`${procToken()}:${nonce()}`, base + n); } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const other = heldBy(base + n);
      if (other === null || !gone(other, base + n)) return false;
      continue;
    }
    if (heldBy(lock) === owner) fs.unlinkSync(lock);
    const dir = path.dirname(lock); const old = path.basename(base);
    for (const f of fs.readdirSync(dir)) if (f.startsWith(old)) fs.rmSync(path.join(dir, f), { force: true });
    return true;
  }
}

export function withLock(lock, fn, { wait = 20000 } = {}) {
  if (held.has(lock)) throw new Error(`程序错误：同一条命令里重复拿同一把锁 ${lock}`);
  const me = `${procToken()}:${nonce()}`;
  const until = Date.now() + wait;
  for (;;) {
    try { fs.symlinkSync(me, lock); break; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    const owner = heldBy(lock);
    if (owner === null) continue;
    if (owner === '') {
      if (ageOf(lock) > STALE) { try { fs.rmdirSync(lock); continue; } catch {} }
    } else if (gone(owner, lock) && reclaim(lock, owner)) continue;
    if (Date.now() > until) {
      throw new Error(`锁等待超时: ${lock}（${owner ? `进程 ${owner.split(':')[0]} 还拿着` : '旧版 crew 或别的程序占着，看不出是谁'}）`);
    }
    sleep(50);
  }
  held.add(lock);
  // die 直接退出、不走 finally：退出时也要放锁
  const free = () => { held.delete(lock); if (heldBy(lock) === me) fs.rmSync(lock, { force: true }); };
  process.once('exit', free);
  try { return fn(); } finally { process.off('exit', free); free(); }
}
// 拿着锁要很久时续一下时间：别的主机或容器里的会话只能按时间判断
export const touchLock = (lock) => { const now = new Date(); try { fs.lutimesSync(lock, now, now); } catch {} };

// ---------- 写文件 ----------
// CREW_FSYNC=0 只给自测和对比用：断电时可能丢最后几次写入
const durable = process.env.CREW_FSYNC !== '0';
function sync(f) {
  if (!durable) return;
  const fd = fs.openSync(f, 'r');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
function replace(file, text, mode, pid = process.pid) {
  const tmp = `${file}.${pid}.tmp`;
  try {
    fs.writeFileSync(tmp, text, mode === undefined ? {} : { mode });
    sync(tmp);
    fs.renameSync(tmp, file);
  } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
}
const json = (x) => JSON.stringify(x, null, 2) + '\n';
const NO_DIR_SYNC = new Set(['EINVAL', 'ENOTSUP', 'ENOSYS', 'EISDIR', 'EPERM', 'EACCES']);   // 有的文件系统不支持对目录做这个，不是出错

export const statePath = (dir) => path.join(dir, 'crew.json');
export const logPath = (dir) => path.join(dir, 'log.jsonl');
export const conflictDir = (dir) => path.join(dir, 'conflicts');
const lockPath = (dir) => path.join(dir, '.state.lock');
export function readState(dir) {
  const raw = fs.readFileSync(statePath(dir), 'utf8');
  try { return JSON.parse(raw); } catch (e) {
    throw new Error(`${statePath(dir)} 读不出来（${e.message}），什么都没改。${raw.trim() ? '先把它另存一份，再从备份恢复' : '它是空的：刚建协作目录时断的就删掉它重新 crew init，不是就从备份恢复'}`);
  }
}
// 第一次建：写全了才露出来，已经有了就报错，不盖
export function createState(dir, s) {
  const tmp = `${statePath(dir)}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, json(s)); sync(tmp);
    try { fs.linkSync(tmp, statePath(dir)); } catch (e) {
      if (e.code === 'EEXIST') throw e;
      fs.copyFileSync(tmp, statePath(dir), fs.constants.COPYFILE_EXCL); // 不支持硬链接的文件系统
    }
  } finally { fs.rmSync(tmp, { force: true }); }
}

// ---------- 没写完的提交 ----------
const TXN = /^\.txn-(\d+)\.json$/;
export const unfinished = (dir) => fs.readdirSync(dir).filter((f) => TXN.test(f)).sort();

// 事件里哪些已经在日志里。只看这次提交之前的位置以后，不翻整个历史
function appendEvents(dir, lines, from, fresh) {
  if (!lines.length) return;
  const f = logPath(dir);
  let todo = lines; let lead = '';
  const size = fs.existsSync(f) ? fs.statSync(f).size : 0;
  if (size) {
    const base = fresh ? size : Math.min(from, size);
    const at = Math.max(0, base - 1);   // 多看前面一个字节：原来最后一行就没写换行的，要另起一行
    const fd = fs.openSync(f, 'r');
    const buf = Buffer.alloc(size - at);
    try { fs.readSync(fd, buf, 0, buf.length, at); } finally { fs.closeSync(fd); }
    const end = buf.lastIndexOf(10);
    if (!fresh) {
      const there = new Set(buf.subarray(0, end + 1).toString('utf8').split('\n'));
      todo = lines.filter((l) => !there.has(l));
    }
    const torn = buf.subarray(end + 1);
    if (torn.length && !fresh && at + end + 1 >= base && todo.some((l) => Buffer.from(l).subarray(0, torn.length).equals(torn))) fs.truncateSync(f, at + end + 1);   // 上次写到一半的就是这几条，截掉重写
    else if (torn.length) lead = '\n';   // 不知道是谁写坏的半行：另起一行，留着它，导出时会报
  }
  if (todo.length) fs.appendFileSync(f, lead + todo.join('\n') + '\n');
  sync(f);
}

// 返回 null 表示做好了；返回文字表示文件已被别人改过，没有盖，要写的内容另存了一份
function applyFile(dir, { rev, pid }, x) {
  const has = fs.existsSync(x.file);
  if (x.op === 'remove') {   // 已经换成别的内容的，是别人新写的，留着
    if (has && fileDigest(x.file) === x.before) fs.rmSync(x.file);
    return null;
  }
  if (x.op === 'append') {
    const text = Buffer.from(x.text);
    if (!has) { fs.mkdirSync(path.dirname(x.file), { recursive: true }); replace(x.file, (x.head || '') + x.text, undefined, pid); return null; }
    const now = fs.readFileSync(x.file);
    const known = x.size !== null && now.length >= x.size;
    const from = known ? x.size : 0;
    const tail = now.subarray(from);
    if (tail.includes(text)) return null;
    if (known && tail.length && tail.length < text.length && text.subarray(0, tail.length).equals(tail)) fs.truncateSync(x.file, from);
    fs.appendFileSync(x.file, text);
    sync(x.file);
    return null;
  }
  const real = has ? fs.realpathSync(x.file) : x.file;
  const now = fileDigest(real);
  if (now === sha(x.text)) return null;
  if (now === x.before) {
    fs.mkdirSync(path.dirname(real), { recursive: true });
    replace(real, x.text, x.mode, pid);
    return null;
  }
  fs.mkdirSync(conflictDir(dir), { recursive: true });
  const kept = path.join(conflictDir(dir), `${rev}-${path.basename(x.file)}`);
  fs.writeFileSync(kept, x.text);
  return `${x.file} 在 crew 写它之前刚被别的会话改过，没有盖掉；crew 本来要写的整份在 ${kept}，对照着补进去，补完删掉那一份`;
}

// 把一次提交剩下的做完。出错就留着 .txn，下一条命令再补；返回要告诉人的话。
// 做好的记下来：后面哪样一直写不上时，前面做好的可能已经被人接着改过，再做一遍会盖掉或者写重
const donePath = (dir, name) => path.join(dir, name.replace(/json$/, 'done'));
function finish(dir, name, txn, fresh) {
  const notes = []; const failed = [];
  const mark = donePath(dir, name);
  const did = new Set(!fresh && fs.existsSync(mark) ? fs.readFileSync(mark, 'utf8').split('\n') : []);
  const ok = (k) => fs.appendFileSync(mark, `${k}\n`);
  if (!fresh) for (const x of txn.files) fs.rmSync(`${fs.existsSync(x.file) ? fs.realpathSync(x.file) : x.file}.${txn.pid}.tmp`, { force: true });   // 上次换到一半留下的
  const last = txn.files.length - 1;
  if (!did.has('log')) try { appendEvents(dir, txn.events, txn.logSize, fresh); if (last >= 0) ok('log'); } catch (e) { failed.push(`事件没写进 log.jsonl：${e.message}`); }
  for (const [i, x] of txn.files.entries()) {
    if (did.has(String(i))) continue;
    if (x.op === 'remove' && failed.length) continue;   // 前面的没写好就不删：要删的往往正是前面那份的原件
    try { const n = applyFile(dir, txn, x); if (n) notes.push(n); if (i < last || failed.length) ok(i); } catch (e) { failed.push(`${x.file} 没写上：${e.message}`); }
  }
  if (!failed.length) for (const f of [path.join(dir, name), mark]) fs.rmSync(f, { force: true });
  return { notes, failed };
}

// 要在状态锁里用。没提交成的直接扔掉，提交成了的补完
function settle(dir) {
  const out = { recovered: 0, notes: [], failed: [] };
  for (const f of fs.readdirSync(dir)) if (/^(crew\.json|\.txn-\d+\.json)\.\d+\.tmp$|^\.state\.lock\.steal-/.test(f)) fs.rmSync(path.join(dir, f), { force: true });
  const names = unfinished(dir);
  for (const f of fs.readdirSync(dir)) if (/^\.txn-\d+\.done$/.test(f) && !names.includes(f.replace(/done$/, 'json'))) fs.rmSync(path.join(dir, f), { force: true });
  if (!names.length) return out;
  const rev = readState(dir).rev || 0;
  for (const name of names) {
    if (Number(name.match(TXN)[1]) > rev) { for (const f of [path.join(dir, name), donePath(dir, name)]) fs.rmSync(f, { force: true }); continue; }
    const r = finish(dir, name, JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')), false);
    if (!r.failed.length) out.recovered++;
    out.notes.push(...r.notes); out.failed.push(...r.failed);
  }
  return out;
}
// 只读命令也用：看到没写完的提交就先补完
export const recover = (dir) => (unfinished(dir).length ? withLock(lockPath(dir), () => settle(dir)) : { recovered: 0, notes: [], failed: [] });

// crew.json、账本、日志是几个文件，一个一个读时正好有人在提交，就会读到一半新一半旧。
// 读的前后 crew.json 没换过、也没有写到一半的提交，才算读齐；老赶不上就拿着锁读
export function settled(dir, fn) {
  const stamp = () => { const x = fs.statSync(statePath(dir)); return [x.ino, x.size, x.mtimeMs, ...unfinished(dir)].join(); };
  for (let i = 0; i < 20; i++) {
    if (unfinished(dir).length) { sleep(10); continue; }
    const before = stamp(); const r = fn(readState(dir));
    if (stamp() === before) return r;
  }
  return held.has(lockPath(dir)) ? fn(readState(dir)) : withLock(lockPath(dir), () => fn(readState(dir)));
}

// 写的时候拿着状态锁，碰上管道之类会一直卡住，所以先认清是普通文件
function plain(file) {
  if (!fs.existsSync(file)) return false;
  if (!fs.statSync(file).isFile()) throw new Error(`${file} 不是普通文件`);
  return true;
}

// ---------- 提交 ----------
// fn(s, tx) 改 s，返回值原样带回。tx：
//   log(事件)            和状态一起提交的事件
//   swap(文件, 内容)     整个换掉（没有就新建）
//   append(文件, 内容, 新建时的开头)
//   remove(文件)         排在它前面的都写好了才删
//   undo / done          fn 里已经做了的外部动作（开窗口等）怎么撤；提交之后、放锁之前要做的
// fn 抛错，或者状态没换上，就当什么都没发生。提交之后事件或文件没写齐不算失败：tell 说明，下一条命令接着补
export function commit(dir, fn, { check, before, actor = 'crew', now = () => new Date().toISOString(), tell = () => {} } = {}) {
  return withLock(lockPath(dir), () => {
    const old = settle(dir);
    for (const n of [...old.notes, ...old.failed]) tell(n);
    const raw = fs.readFileSync(statePath(dir), 'utf8');
    const s = JSON.parse(raw);
    check?.(s);
    const events = []; const files = [];
    const tx = {
      undo: [], done: [],
      log(e) {
        s.eventSeq = (s.eventSeq || 0) + 1;
        const t = e.id && s.tasks?.[e.id];
        events.push(JSON.stringify({ ts: now(), ...e, ...(t && e.starts === undefined ? { starts: t.starts, ...(t.instance ? { instance: t.instance } : {}) } : {}), seq: s.eventSeq, actor }));
        return s.eventSeq;
      },
      swap(file, text) {
        const has = plain(file);
        const real = has ? fs.realpathSync(file) : file;
        if (!has) fs.mkdirSync(path.dirname(file), { recursive: true });
        else fs.accessSync(real, fs.constants.W_OK);
        fs.accessSync(path.dirname(real), fs.constants.W_OK);
        const same = files.find((x) => x.op === 'swap' && x.file === file);
        if (same) { same.text = text; return; }
        files.push({ op: 'swap', file, before: fileDigest(real), text, ...(has ? { mode: fs.statSync(real).mode & 0o7777 } : {}) });
      },
      append(file, text, head = '') {
        const has = plain(file);
        fs.accessSync(has ? file : path.dirname(file), fs.constants.W_OK);
        const same = files.find((x) => x.op === 'append' && x.file === file);
        if (same) { same.text += text; return; }   // 一次提交里往同一个文件加两段的，合成一段写：断在中间也认得出写了多少
        files.push({ op: 'append', file, size: has ? fs.statSync(file).size : null, head, text });
      },
      remove(file) { files.push({ op: 'remove', file, before: fileDigest(file) }); },
    };
    const each = (list) => { for (const f of list) { try { f(); } catch {} } };
    let r; let name = null; let txn;
    try {
      if (old.recovered) tx.log({ type: 'recovered', commits: old.recovered, ...(old.notes.length ? { conflicts: old.notes } : {}) });
      r = fn(s, tx);
      before?.(s, tx);
      if (events.length || files.length || json(s) !== raw) {
        s.rev = (s.rev || 0) + 1;
        if (events.length || files.length) {
          const log = logPath(dir);
          txn = { rev: s.rev, at: now(), actor, pid: process.pid, logSize: fs.existsSync(log) ? fs.statSync(log).size : 0, events, files };
          name = `.txn-${String(s.rev).padStart(10, '0')}.json`;
          replace(path.join(dir, name), json(txn));
        }
        replace(statePath(dir), json(s));
      }
    } catch (e) {
      each([() => name && fs.rmSync(path.join(dir, name), { force: true }), ...tx.undo.reverse()]);
      throw e;
    }
    // 到这里状态已经换上了，后面的错只提示，不能再当成没写成去撤
    try { sync(dir); } catch (e) { if (!NO_DIR_SYNC.has(e.code)) tell(`状态已经写好，但没能确认落盘（${e.message}），这时断电可能丢掉这一次`); }
    if (txn) {
      const left = finish(dir, name, txn, true);
      for (const n of left.notes) tell(n);
      if (left.failed.length) tell(`状态已经写好，还有几样没写齐，下一条 crew 命令会接着补：${left.failed.join('；')}`);
    }
    each(tx.done);
    return r;
  });
}
