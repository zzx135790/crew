// 账本对没对过。逐条对一遍要读整本账，决定多了每次 status 都对就越来越慢。对得上的记下当时的样子，文件和决定都没变就不再对；
// 记账时文件正好只多了那一段，就接着算对过。只是省事用的，丢了、对不上就从头对。crew decide --check 不看它，每次都从头对
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { replace } from './files.mjs';
import { compareLedger } from './ledger.mjs';
import { coldTotal, whole } from './cold.mjs';

const bookOf = (dir) => path.join(dir, 'DECISIONS.md');
const seenPath = (dir) => path.join(dir, '.ledger-seen.json');
const stamp = (f) => { try { const x = fs.statSync(f); return [x.ino, x.size, x.mtimeMs, x.ctimeMs].join(); } catch { return 'none'; } };
const sum = (d) => createHash('sha256').update(JSON.stringify([d.quote, d.scope, d.at, d.by, d.under, d.replaces])).digest('hex').slice(0, 12);
const total = (s) => Object.keys(s.decisions || {}).length + coldTotal(s, 'decisions');

function seen(dir, s) {
  let x; try { x = JSON.parse(fs.readFileSync(seenPath(dir), 'utf8')); } catch { return false; }
  // 搬出去单独存的不再看：没人会去手改，数目对得上就行
  return x.stamp === stamp(bookOf(dir)) && x.total === total(s) && Object.entries(s.decisions || {}).every(([k, d]) => x.sums[k] === sum(d));
}
function mark(dir, s) {
  const x = { stamp: stamp(bookOf(dir)), total: total(s), sums: Object.fromEntries(Object.entries(s.decisions || {}).map(([k, d]) => [k, sum(d)])) };
  try { replace(seenPath(dir), JSON.stringify(x)); } catch {}   // 只读的目录写不了，下次再对
}
export function checkLedger(dir, s) {
  const f = bookOf(dir); const at = stamp(f);
  const issues = compareLedger(fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '', whole(s).decisions);
  if (!issues.length && stamp(f) === at) mark(dir, s);
  return issues;
}
export const ledgerIssues = (dir, s) => (seen(dir, s) ? [] : checkLedger(dir, s));
// 有一种看不出来：记账写进去的那一瞬间正好有人手改账本、字节数又没变。要认出来就得每次记账读整本账；crew decide --check 仍然会报
// 记账时在状态锁里用，改 s 之前调。返回 null 表示没对过；否则返回提交之后要调的，参数是写进账本的那一段
export function carryOn(dir, s) {
  if (!fs.existsSync(bookOf(dir)) || !seen(dir, s)) return null;
  const { size } = fs.statSync(bookOf(dir));
  return (text) => { if (fs.statSync(bookOf(dir)).size === size + Buffer.byteLength(text)) mark(dir, s); };
}
