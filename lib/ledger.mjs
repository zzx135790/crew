// 决定账本：DECISIONS.md 给人看、给人核对，crew.json 的 decisions 给程序用，两边一次提交。
// 有人直接改了文件、恢复了其中一份备份、或者旧版记账写到一半断了，两边就会不一样。这里只管比对和按指定的一边补齐，以哪边为准由人定。
import { createHash } from 'node:crypto';

// 协调会话自己批的，不是用户说的话
export const SELF_TAG = '【协调会话代批，非用户原话】';
export const isSelf = (u) => /^\s*【[^】]*代批/.test(u?.quote || '');

const ids = (s) => String(s || '').split(',').filter(Boolean);
const line1 = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const quoted = (q) => String(q).split('\n').map((l) => `> ${l}`).join('\n');
// 范围有好几行的，后面几行缩进两格：里面有“- ”开头的也不会和下面的“依据委托”那几行混在一起
const indent = (t) => String(t).split('\n').map((l, i) => (i ? `  ${l}` : l)).join('\n');
export const headOf = (k, d) => `## ${k} · ${d.at} · 记录：${d.by}\n${quoted(d.quote)}\n- 范围：${indent(d.scope)}\n`;
// 范围下面的几行。记账和按 crew.json 补账本用同一份；别处来的话都压成一行，免得里面的“## U9”被当成另一条决定
const basisOf = (d, decisions) => (d.under ? `- 依据委托：${ids(d.under).join('、')}（${ids(d.under).map((u) => `「${line1(decisions[u]?.quote)}」`).join('')}）\n` : '')
  + (d.replaces ? `- 取代：${ids(d.replaces).join('、')}\n` : '');
export const tailOf = (d, decisions, questions = {}) => basisOf(d, decisions)
  + (d.heard ? `- 会话：${d.heard.agent} ${d.heard.id}\n` : '')
  + ids(d.for).map((q) => `- 回答：${q}（${questions[q] ? `${questions[q].from} 问：${line1(questions[q].text)}` : '问题原文没找到'}）\n`).join('')
  + (d.card ? `- 任务卡：${d.card}\n` : '');
export const REFUSED = /^(没有同意（不同意或暂缓）|回答 \S+：没有同意（不同意或暂缓）)/;

const KEY = /^- (依据委托|取代|会话|回答|任务卡|补记|备注)：/;
const deep = (l) => /^ {2}/.test(l);
// 一段一段拆开。起头的说明和注释不算；认不出写法的也列出来，不跳过。loose 是紧跟着范围、说不准算不算范围的那几行
export function parseLedger(text) {
  const out = [];
  const marks = [...text.matchAll(/(?<![^\n])## [^\n]*/g)];
  marks.forEach((m, i) => {
    const end = marks[i + 1]?.index ?? text.length;
    const raw = text.slice(m.index, end);
    const id = raw.match(/^## (U\d+)(?![\w-])/)?.[1];
    if (!id) return; // 人自己加的小标题
    const x = raw.replace(/\r\n/g, '\n').match(/^## U\d+ · ([^\n]+?) · 记录：(\S+)[ \t]*\n((?:>[^\n]*\n)+)- 范围：([^]*)$/);
    if (!x) { out.push({ id, start: m.index, end, raw }); return; }
    const lines = x[4].split('\n');
    const stop = lines.findIndex((l, j) => j && !deep(l) && (/^- /.test(l) || (!l.trim() && !deep(lines.slice(j).find((y) => y.trim()) || ''))));
    const tail = stop < 0 ? [] : lines.slice(stop);
    const key = tail.findIndex((l) => KEY.test(l));
    const line = (k) => tail.find((l) => l.startsWith(`- ${k}：`))?.slice(k.length + 3).trim();
    const heard = line('会话')?.match(/^(\S+) (\S+)$/);
    const list = (k) => line(k)?.match(/^U\d+(?:\s*[、,，]\s*U\d+)*/)?.[0].match(/U\d+/g).join(',');
    out.push({ id, start: m.index, end, raw, rest: x[4], tail, loose: tail.slice(0, key < 0 ? undefined : key).filter((l) => l.trim() && !/^(#|<!--|-->|---)/.test(l)), entry: {
      at: x[1], by: x[2], quote: x[3].trimEnd().split('\n').map((l) => l.replace(/^> ?/, '')).join('\n'),
      scope: lines.slice(0, stop < 0 ? undefined : stop).map((l, j) => (j ? l.replace(/^ {2}/, '') : l)).join('\n').trimEnd(),
      for: tail.map((l) => l.match(/^- 回答：(Q\d+)（/)?.[1]).filter(Boolean).join(',') || null,
      ...(heard ? { heard: { agent: heard[1], id: heard[2] } } : {}), ...(line('任务卡') ? { card: line('任务卡') } : {}), ...(list('依据委托') ? { under: list('依据委托') } : {}), ...(list('取代') ? { replaces: list('取代') } : {}),
    } });
  });
  return out;
}

const norm = (s) => String(s ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').trim();
// 旧版把多行范围原样写进去，不缩进，所以两种写法都认。后面接着的必须是另起的一项或空行，接着往下写的字算改过范围
function sameScope(rest, scope) {
  const have = norm(rest);
  return [indent(scope), scope].map(norm).some((want) => {
    if (!have.startsWith(want)) return false;
    const more = have.slice(want.length);
    return !more || /^\n(- |#|<!--)/.test(more) || (/^\n\n/.test(more) && !deep(more.replace(/^\n+/, '')));
  });
}
const FIELDS = {
  quote: ['原话', (d, x) => norm(d.quote) === norm(x.entry.quote)], scope: ['范围', (d, x) => sameScope(x.rest, d.scope)],
  at: ['时间', (d, x) => norm(d.at) === norm(x.entry.at)], by: ['记录人', (d, x) => norm(d.by) === norm(x.entry.by)],
  under: ['依据的委托', (d, x) => ids(d.under).sort().join() === ids(x.entry.under).sort().join()],
  replaces: ['取代的决定', (d, x) => ids(d.replaces).sort().join() === ids(x.entry.replaces).sort().join()],
};
const digest = (...x) => createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 12);

// 返回 [{ id, kind, fields?, text, digest }]。digest 把修复绑在看过的那个样子上
export function compareLedger(text, decisions = {}) {
  const seen = new Map();
  for (const x of parseLedger(text)) seen.set(x.id, [...(seen.get(x.id) || []), x]);
  const out = [];
  const add = (id, kind, what, more) => out.push({ id, kind, text: `${id} ${what}`, digest: digest(seen.get(id)?.map((x) => x.raw) || null, decisions[id] || null), ...more });
  for (const id of new Set([...Object.keys(decisions), ...seen.keys()])) {
    const d = decisions[id]; const list = seen.get(id) || []; const [x] = list;
    const side = () => ({ ledger: x.entry, ...(x.loose.length ? { loose: x.loose } : {}) });
    if (!list.length) add(id, 'not-in-ledger', '只在 crew.json 里，账本没有这一段');
    else if (list.length > 1) add(id, 'duplicate', `账本里有 ${list.length} 段同号的`);
    else if (!x.entry) add(id, 'unreadable', '账本里这一段的写法认不出来（少了时间、原话行或“范围”行）');
    else if (!d) add(id, 'not-in-state', '只在账本里，crew.json 没有', side());
    else {
      const fields = Object.keys(FIELDS).filter((k) => !FIELDS[k][1](d, x));
      if (fields.length) add(id, 'differs', `两边的${fields.map((k) => FIELDS[k][0]).join('、')}不一样`, { fields, ...side() });
    }
  }
  return out;
}

// 按一边补另一边。返回 { text, record } 里要换的那个；不能自动补的抛错
export function repairLedger(text, decisions, id, from, at, questions) {
  const issue = compareLedger(text, decisions).find((x) => x.id === id);
  if (!issue) throw new Error(`${id} 两边一样，不用补`);
  const byHand = '打开 DECISIONS.md 改好那一段，再 crew decide --check';
  if (issue.kind === 'duplicate' || issue.kind === 'unreadable') throw new Error(`${issue.text}，程序不猜哪段是真的。${byHand}`);
  const d = decisions[id];
  if (d && issue.ledger && isSelf(d) !== isSelf(issue.ledger)) throw new Error(`${id} 一边标着协调会话代批，一边写成用户原话。这不能自动改：请用户确认是不是 TA 说的，再${byHand}`);
  const every = parseLedger(text);
  if (from === 'ledger') {
    if (!issue.ledger) throw new Error(`账本里没有 ${id}，只能 --from state`);
    if (issue.loose) throw new Error(`${id} 的范围下面有几行说不准算不算范围：\n${issue.loose.map((l) => `  ${l}`).join('\n')}\n算，就在每行前面加两个空格；不算，就在第一行前面写“- 备注：”。再 crew decide --check`);
    const e = issue.ledger;
    // 账本少了一行，不能让收回过的授权又能用、或者让代批不再受它依据的委托管
    const lost = ['under', 'replaces'].filter((k) => ids(d?.[k]).some((u) => !ids(e[k]).includes(u)));
    if (lost.length) throw new Error(`crew.json 记着 ${id} ${lost.map((k) => `${k === 'under' ? '依据' : '取代'} ${d[k].split(',').join('、')}`).join('，')}，账本里没有。不能按账本去掉，用 --from state 补回账本`);
    const gone = [...Object.entries(decisions).map(([k, y]) => [k, y.replaces]), ...every.map((y) => [y.id, y.entry?.replaces])].find(([k, r]) => k !== id && ids(r).includes(id))?.[0];
    return { record: { ...(d || {}), ...e, for: d?.for ?? e.for, ...(REFUSED.test(e.scope) ? { no: true } : {}), ...(gone ? { replacedBy: d?.replacedBy || gone } : {}), repaired: { at, from } } };
  }
  if (!d) throw new Error(`crew.json 里没有 ${id}，只能 --from ledger`);
  if (issue.kind === 'not-in-ledger') return { text: `${text.replace(/\n*$/, '\n')}\n${headOf(id, d)}${tailOf(d, decisions, questions)}- 补记：${at} 账本里缺这一段，按 crew.json 补回\n` };
  // 后面人手加的补充行留着，只换编号、原话、范围、依据和取代这几行
  const old = every.find((x) => x.id === id); const scope = new Set(d.scope.split('\n').map((l) => l.trim()));
  const keep = old.tail.filter((l) => !/^- (依据委托|取代)：/.test(l) && !(old.loose.includes(l) && scope.has(l.trim())));
  return { text: text.slice(0, old.start) + headOf(id, d) + basisOf(d, decisions) + keep.join('\n') + text.slice(old.end) };
}

// 这条现在还能不能当授权用。不能就返回原因
export function grantIssue(decisions, id, seen = []) {
  const d = decisions?.[id];
  if (!d) return `${id} 不在账本里`;
  if (d.no) return `${id} 记的是用户没有同意，不能当授权`;
  if (d.replacedBy) return `${id} 已被 ${d.replacedBy} 取代，不能再当授权`;
  for (const u of ids(d.under)) {
    const why = seen.includes(u) || u === id ? `${u} 又依据它自己` : grantIssue(decisions, u, [...seen, id]);
    if (why) return `${id} 是代批，依据的 ${why}`;
  }
  return '';
}
// 写给子任务看的：代批连同它依据的委托一起给，范围一字不改。off 是另外查出来的、现在不能用的原因
export function grantText(decisions, id, off = grantIssue(decisions, id)) {
  const d = decisions[id];
  if (off) return `${id}${d ? `「${d.quote}」` : ''}现在不能用：${off}`;
  const under = ids(d.under);
  const basis = !isSelf(d) ? '' : under.length
    ? `；依据用户的委托 ${under.map((u) => `${u}「${decisions[u]?.quote}」（范围：${decisions[u]?.scope}）`).join('、')}，超出委托范围的不算`
    : '；没写依据哪条用户委托';
  return `${id}「${d.quote}」（范围：${d.scope}${basis}）`;
}
