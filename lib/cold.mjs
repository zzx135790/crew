// 已经了结的记录单独放：closed/<类>/<编号>.json，一份一个。crew.json 只留还在办的和最近的决定，所以日常读写不随历史变多。
//
// 只有 crew.json 里 version 是 2 的项目这样存（新建的都是；旧项目用 crew store split 换，crew store join 换回）。
// 读的时候看起来和原来一样：s.tasks['T1'] 先找 crew.json，没有再去读那一份。但 Object.keys(s.tasks) 之类只列得出还在办的，
// 要连历史一起列，用 whole(s)。
//
// 什么时候算数，仍然只看 crew.json 换上的那一刻：
// - 搬出去：先把那一份写好，再换上去掉了它的 crew.json。断在中间，crew.json 里还有它，以 crew.json 为准，多出来的那份没人看。
//   只搬上一次提交时就在 crew.json 里的，否则写了一半的提交会盖掉唯一的一份。
// - 改了已经搬出去的（接续、换上级）：改过的放回 crew.json，原来那份不动，下一次提交再搬。
// - 删掉：crew.json 换上以后再删那一份，断了由下一条命令补（和别的文件改动一样走 .txn）。
import fs from 'node:fs';
import path from 'node:path';
import { json, replaceMany } from './files.mjs';

const ROOT = 'closed';
const RECENT = 50;       // 决定留最近这么多条在 crew.json：接续说明里要列最近几条，常被引用的也多是它们
const PER_COMMIT = 200;  // 一次提交最多搬这么多，免得哪一条命令突然很慢
const ended = (s, id) => s.tasks[id]?.state === 'closed' || !!s.plans[id]?.aborted || s.discussions[id]?.phase === 'closed';
// 每一类怎样算了结。links 跟着它的任务走；asks 里答复了还没确认送到的，待办里还要列，先留着
const SETTLED = {
  links: (l, id, s) => ended(s, id),
  tasks: (t) => t.state === 'closed',
  plans: (p) => !!p.aborted,
  asks: (a) => a.state === 'closed' || (a.state === 'answered' && !!a.notifiedAt),
  questions: (q) => q.state !== 'open',
  discussions: (d) => d.phase === 'closed',
  decisions: null,
};
const KINDS = Object.keys(SETTLED);
// 搬出去的按什么分开数：status 要写各有多少个，不能为了数数去翻每一份
const TALLY = { tasks: (t) => t.result || 'unknown', plans: () => 'aborted' };
const labelOf = (kind, x) => (TALLY[kind] ? TALLY[kind](x) : 'all');

const coldDir = (dir, kind) => path.join(dir, ROOT, kind);
const coldFile = (dir, kind, id) => path.join(coldDir(dir, kind), `${encodeURIComponent(id)}.json`);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const split = (key) => { const at = key.indexOf('/'); return [key.slice(0, at), key.slice(at + 1)]; };
const byId = new Intl.Collator('en', { numeric: true }).compare;

const boxes = new WeakMap();
// 把 s 里这几类换成“先看手头的，没有再去读那一份”
export function wrap(dir, s) {
  const box = { dir, hot: {}, loaded: new Map(), gone: new Set() };
  box.load = (kind, id) => {
    const key = `${kind}/${id}`;
    if (!box.loaded.has(key)) {
      const f = coldFile(dir, kind, id); let text = null;
      try { text = fs.readFileSync(f, 'utf8'); } catch (e) { if (!['ENOENT', 'ENAMETOOLONG'].includes(e.code)) throw e; }
      let value;
      try { value = text === null ? null : JSON.parse(text); } catch (e) { throw new Error(`${f} 读不出来（${e.message}），什么都没改。从备份恢复这一份`); }
      box.loaded.set(key, text === null ? null : { text, value });
    }
    return box.loaded.get(key);
  };
  const cold = (kind, k) => (typeof k === 'string' && !(k in Object.prototype) && k !== 'toJSON' && !box.gone.has(`${kind}/${k}`) ? box.load(kind, k)?.value : undefined);
  for (const kind of KINDS) {
    const hot = box.hot[kind] = s[kind] || {};
    const view = new Proxy(hot, {
      get: (o, k) => (has(o, k) ? o[k] : cold(kind, k) ?? Reflect.get(o, k)),
      has: (o, k) => Reflect.has(o, k) || cold(kind, k) !== undefined,
      deleteProperty(o, k) { if (typeof k === 'string') box.gone.add(`${kind}/${k}`); return Reflect.deleteProperty(o, k); },
      set(o, k, v) { box.gone.delete(`${kind}/${String(k)}`); o[k] = v; return true; },
    });
    // 整个换掉或删掉会丢下搬出去的那些，一律当成程序错误
    Object.defineProperty(s, kind, { enumerable: true, configurable: true, get: () => view, set() { throw new Error(`程序错误：不能整个换掉 ${kind}`); } });
  }
  box.had = Object.fromEntries(KINDS.map((k) => [k, new Set(Object.keys(box.hot[k]))]));
  boxes.set(s, box);
  return s;
}

// 连历史一起：返回的 s 里这几类是普通对象，全部列得出来。记录本身还是同一份，在提交里改了照样算
export function whole(s) {
  const box = boxes.get(s);
  if (!box) return s;
  const { cold, ...out } = s; // 都列出来了，就没有“单独存了几个”要另外加
  for (const kind of KINDS) {
    const d = coldDir(box.dir, kind);
    const ids = fs.existsSync(d) ? fs.readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => decodeURIComponent(f.slice(0, -5))).sort(byId) : [];
    out[kind] = {};
    for (const id of ids) if (!has(box.hot[kind], id) && s[kind][id]) out[kind][id] = s[kind][id];
    Object.assign(out[kind], box.hot[kind]);
  }
  out.decisions = Object.fromEntries(Object.entries(out.decisions).sort(([a], [b]) => byId(a, b)));
  return out;
}
// 搬出去的有几个，按 TALLY 分开。没分开存的是空
export const coldCounts = (s, kind) => s.cold?.[kind] || {};
export const coldTotal = (s, kind) => Object.values(coldCounts(s, kind)).reduce((a, b) => a + b, 0);
export const closedCount = (s) => Object.values(s.tasks).filter((t) => t.state === 'closed').length + coldTotal(s, 'tasks');

// 提交前：改过的放回 crew.json。返回后 s 就是这次要写的样子（除了搬出去的）
export function pullBack(s) {
  const box = boxes.get(s);
  if (!box) return;
  for (const [key, x] of box.loaded) {
    const [kind, id] = split(key);
    if (x && !box.gone.has(key) && !has(box.hot[kind], id) && json(x.value) !== x.text) box.hot[kind][id] = x.value;
  }
}

// 该搬还没搬的。只算读进来时就在 crew.json 里的
export function due(s) {
  const { hot, had } = boxes.get(s); const out = [];
  for (const kind of KINDS) {
    const ids = Object.keys(hot[kind]);
    for (const id of SETTLED[kind] ? ids : ids.sort(byId).slice(0, -RECENT)) if (had[kind].has(id) && (!SETTLED[kind] || SETTLED[kind](hot[kind][id], id, s))) out.push([kind, id]);
  }
  return out;
}
// 换上 crew.json 之前：了结了的写成单独的一份，从 s 里去掉。返回换上之后要删的文件
export function sweep(dir, s) {
  if (!boxes.has(s)) wrap(dir, s);
  const box = boxes.get(s); const { hot, had } = box;
  const out = due(s).slice(0, PER_COMMIT);
  // 谁依赖它、谁取代了它，原来靠把所有关系翻一遍。关系搬走以后翻不到了，在对方那里留个名字（查的时候仍以关系本身为准）
  for (const [kind, id] of out) {
    if (kind !== 'links') continue;
    const l = hot.links[id];
    for (const to of new Set([...(l.needs || []), ...(l.supersedes || []).map((x) => x.id)])) {
      if (s.links[to]?.by?.includes(id)) continue;   // 记过了就不把它拿回来，免得一条链上的挨个重搬
      if (!has(hot.links, to)) hot.links[to] = s.links[to] || {};
      (hot.links[to].by ||= []).push(id);
    }
  }
  const count = (kind, x, n) => {
    const of = ((s.cold ||= {})[kind] ||= {}); const k = labelOf(kind, x);
    of[k] = (of[k] || 0) + n;
    if (!of[k]) delete of[k];
  };
  // 原来在外面、这次放回来或删掉的，数目减掉
  const remove = [];
  for (const key of new Set([...KINDS.flatMap((kind) => Object.keys(hot[kind]).map((id) => `${kind}/${id}`)), ...box.gone])) {
    const [kind, id] = split(key);
    if (!had[kind].has(id)) { const x = box.load(kind, id); if (x) count(kind, JSON.parse(x.text), -1); }
    if (!has(hot[kind], id) && fs.existsSync(coldFile(dir, kind, id))) remove.push(coldFile(dir, kind, id));
  }
  const texts = out.map(([kind, id]) => [`${kind}/${id}`, { value: hot[kind][id], text: json(hot[kind][id]) }]);
  if (texts.length) replaceMany(texts.map(([key, { text }]) => [coldFile(dir, ...split(key)), text]), (i) => path.join(dir, `.closed-${i}.${process.pid}.tmp`));
  for (const [key, x] of texts) {
    const [kind, id] = split(key);
    delete hot[kind][id];
    box.loaded.set(key, x);
    count(kind, x.value, 1);
  }
  return remove;
}

// 有没有删掉已经搬出去的
export const erased = (s) => { const b = boxes.get(s); return !!b && [...b.gone].some((key) => { const [kind, id] = split(key); return !has(b.hot[kind], id) && fs.existsSync(coldFile(b.dir, kind, id)); }); };

// 换回一整份：全部放回 s，去掉只有分开存时才有的东西
export function rejoin(s) {
  const all = whole(s);
  for (const kind of KINDS) Object.defineProperty(s, kind, { value: all[kind], enumerable: true, writable: true, configurable: true });
  for (const [id, l] of Object.entries(s.links)) { delete l.by; if (!Object.keys(l).length) delete s.links[id]; }
  for (const kind of KINDS) if (!['tasks', 'asks'].includes(kind) && !Object.keys(s[kind]).length) delete s[kind];
  delete s.cold; boxes.delete(s);
}
// 一整份的项目里还有 closed/：换存法断在中间留下的，或者有人把旧的 crew.json 恢复回来了。挪到 history/ 下，不删。不是 crew 建的同名目录不动
export function setAside(dir) {
  const from = path.join(dir, ROOT);
  if (!KINDS.some((kind) => fs.existsSync(path.join(from, kind)))) return null;
  const to = path.join(dir, 'history', `${ROOT}-${Date.now()}`);
  fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(from, to);
  return to;
}
// 记的数目和实际的份数。给人核对用
export const coldFiles = (dir, s) => KINDS.map((kind) => {
  const d = coldDir(dir, kind); const hot = new Set(Object.keys(boxes.get(s).hot[kind]));
  return { kind, hot: hot.size, recorded: coldTotal(s, kind), files: fs.existsSync(d) ? fs.readdirSync(d).filter((f) => f.endsWith('.json') && !hot.has(decodeURIComponent(f.slice(0, -5)))).length : 0 };
});
