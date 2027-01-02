// 总表对没对过。逐份重读已关闭任务的卡和报告才知道表写没写齐，历史多了每次 status 都这样读就越来越慢。
// 对齐的时候记下当时的样子，没变就不再读：表的文件、已关闭任务的个数、还在 crew.json 里的已关闭任务的卡和报告。
// open 是写了取代、但旧任务还没进表的条数，不是 0 就不能只补一行：旧任务进表那天要回头给它标上。
// 已经单独存的任务，事后直接改它的报告这里看不出来，由 crew table、crew status --all 发现。
// 只是省事用的，丢了就从头对。
import fs from 'node:fs';
import path from 'node:path';

const seenPath = (dir) => path.join(dir, '.table-seen.json');
const stamp = (f) => { try { const x = fs.statSync(f); return [x.ino, x.size, x.mtimeMs, x.ctimeMs].join('.'); } catch { return '-'; } };
const taskStamp = (t) => `${stamp(t.card)} ${stamp(t.report)}`;
const filesNow = (files) => files.map((f) => `${f} ${stamp(f)}`).join('\n');

// 现在的样子。files 是总览和各分页，count(s) 是已关闭任务的总数
export const look = (s, files, count) => ({ closed: count(s), files: filesNow(files), hot: Object.fromEntries(Object.entries(s.tasks).filter(([, t]) => t.state === 'closed').map(([id, t]) => [id, taskStamp(t)])) });
export const fits = (x, now) => x.closed === now.closed && x.files === now.files && Object.entries(now.hot).every(([id, v]) => x.hot[id] === v);
// 还和对过的时候一样就返回那份记录（已经搬走的任务不再带着），否则 null
export function same(dir, now) {
  let x; try { x = JSON.parse(fs.readFileSync(seenPath(dir), 'utf8')); } catch { return null; }
  return fits(x, now) ? { ...now, open: x.open } : null;
}
export function mark(dir, now) {
  const tmp = `${seenPath(dir)}.${process.pid}.tmp`;
  try { fs.writeFileSync(tmp, JSON.stringify(now)); fs.renameSync(tmp, seenPath(dir)); } catch {}   // 只读的目录写不了，下次再对
}
export const forget = (dir) => { try { fs.rmSync(seenPath(dir), { force: true }); } catch {} };
// 对过以后只多关了这一个，该是什么样。x 是关之前的记录
export const plusOne = (x, id, t) => ({ ...x, closed: x.closed + 1, hot: { ...x.hot, [id]: taskStamp(t) } });
