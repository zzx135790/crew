// 写文件：写全、落了盘才换上，断在哪一步都是旧的一整份或新的一整份
import fs from 'node:fs';
import path from 'node:path';

// CREW_FSYNC=0 只给自测和对比用：断电时可能丢最后几次写入
const durable = process.env.CREW_FSYNC !== '0';
export function sync(f) {
  if (!durable) return;
  const fd = fs.openSync(f, 'r');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
const NO_DIR_SYNC = new Set(['EINVAL', 'ENOTSUP', 'ENOSYS', 'EISDIR', 'EPERM', 'EACCES']);   // 有的文件系统不支持对目录做这个，不是出错
export function syncDir(dir) { try { sync(dir); } catch (e) { if (!NO_DIR_SYNC.has(e.code)) throw e; } }
export function replace(file, text, mode, pid = process.pid) {
  const tmp = `${file}.${pid}.tmp`;
  try {
    fs.writeFileSync(tmp, text, mode === undefined ? {} : { mode });
    sync(tmp);
    fs.renameSync(tmp, file);
  } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
}
// 一次写很多份：先都写下去再逐个确认落盘，比写一份等一份快。tmp(i)：第 i 份先写在哪
export function replaceMany(list, tmp) {
  const dirs = new Set(list.map(([f]) => path.dirname(f)));
  try {
    for (const d of dirs) fs.mkdirSync(d, { recursive: true });
    for (const [i, [, text]] of list.entries()) fs.writeFileSync(tmp(i), text);
    for (const i of list.keys()) sync(tmp(i));
    for (const [i, [f]] of list.entries()) fs.renameSync(tmp(i), f);
    for (const d of new Set([...dirs].flatMap((d) => [d, path.dirname(d), path.dirname(path.dirname(d))]))) syncDir(d);
  } catch (e) { for (const i of list.keys()) fs.rmSync(tmp(i), { force: true }); throw e; }
}
export const json = (x) => JSON.stringify(x, null, 2) + '\n';
