// 决定账本：DECISIONS.md 给人看、给人核对，crew.json 的 decisions 给程序用，两边一次提交。
// 有人直接改了文件、恢复了其中一份备份、或者旧版记账写到一半断了，两边就会不一样。这里只管比对和按指定的一边补齐，以哪边为准由人定。
import { createHash } from 'node:crypto';
import { isSelf } from './mainline.mjs';

const quoted = (q) => String(q).split('\n').map((l) => `> ${l}`).join('\n');
export const headOf = (k, d) => `## ${k} · ${d.at} · 记录：${d.by}\n${quoted(d.quote)}\n- 范围：${d.scope}\n`;
export const REFUSED = /^(没有同意（不同意或暂缓）|回答 \S+：没有同意（不同意或暂缓）)/;

// 一段一段拆开。起头的说明和注释不算；认不出写法的也列出来，不跳过
export function parseLedger(text) {
  const out = [];
  const marks = [...text.matchAll(/^## .*$/gm)];
  marks.forEach((m, i) => {
    const end = marks[i + 1]?.index ?? text.length;
    const raw = text.slice(m.index, end);
    const id = raw.match(/^## (U\d+)(?![\w-])/)?.[1];
    if (!id) return; // 人自己加的小标题
    const x = raw.match(/^## U\d+ · (.+?) · 记录：(\S+)[ \t]*\n((?:>.*\n)+)- 范围：([^]*)$/);
    const rest = x ? x[4].split('\n') : [];
    const stop = rest.findIndex((l, j) => j && (/^- /.test(l) || !l.trim()));
    const tail = (stop < 0 ? [] : rest.slice(stop)).join('\n');
    const line = (k) => tail.match(new RegExp(`^- ${k}：(.*)$`, 'm'))?.[1].trim();
    out.push({ id, start: m.index, end, raw, ...(x ? { entry: {
      at: x[1], by: x[2], quote: x[3].trimEnd().split('\n').map((l) => l.replace(/^> ?/, '')).join('\n'), scope: rest.slice(0, stop < 0 ? undefined : stop).join('\n').trimEnd(),
      for: [...tail.matchAll(/^- 回答：(Q\d+)（/gm)].map((y) => y[1]).join(',') || null,
      ...(line('任务卡') ? { card: line('任务卡') } : {}), ...(line('依据委托') ? { under: line('依据委托').match(/U\d+/g)?.join(',') } : {}), ...(line('取代') ? { replaces: line('取代').match(/U\d+/g)?.join(',') } : {}),
    } } : {}) });
  });
  return out;
}

const norm = (s) => String(s ?? '').replace(/[ \t]+$/gm, '').trim();
const FIELDS = { quote: '原话', scope: '范围', at: '时间', by: '记录人' };
const digest = (...x) => createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 12);

// 返回 [{ id, kind, fields?, text, digest }]。digest 把修复绑在看过的那个样子上
export function compareLedger(text, decisions = {}) {
  const seen = new Map();
  for (const x of parseLedger(text)) seen.set(x.id, [...(seen.get(x.id) || []), x]);
  const out = [];
  const add = (id, kind, what, more) => out.push({ id, kind, text: `${id} ${what}`, digest: digest(seen.get(id)?.map((x) => x.raw) || null, decisions[id] || null), ...more });
  for (const id of new Set([...Object.keys(decisions), ...seen.keys()])) {
    const d = decisions[id]; const list = seen.get(id) || [];
    if (!list.length) add(id, 'not-in-ledger', '只在 crew.json 里，账本没有这一段');
    else if (list.length > 1) add(id, 'duplicate', `账本里有 ${list.length} 段同号的`);
    else if (!list[0].entry) add(id, 'unreadable', '账本里这一段的写法认不出来（少了时间、原话行或“范围”行）');
    else if (!d) add(id, 'not-in-state', '只在账本里，crew.json 没有', { ledger: list[0].entry });
    else {
      const fields = Object.keys(FIELDS).filter((k) => norm(d[k]) !== norm(list[0].entry[k]));
      if (fields.length) add(id, 'differs', `两边的${fields.map((k) => FIELDS[k]).join('、')}不一样`, { fields, ledger: list[0].entry });
    }
  }
  return out;
}

// 按一边补另一边。返回 { text, record } 里要换的那个；不能自动补的抛错
export function repairLedger(text, decisions, id, from, at) {
  const issue = compareLedger(text, decisions).find((x) => x.id === id);
  if (!issue) throw new Error(`${id} 两边一样，不用补`);
  const byHand = '打开 DECISIONS.md 改好那一段，再 crew decide --check';
  if (issue.kind === 'duplicate' || issue.kind === 'unreadable') throw new Error(`${issue.text}，程序不猜哪段是真的。${byHand}`);
  const d = decisions[id];
  if (d && issue.ledger && isSelf(d) !== isSelf(issue.ledger)) throw new Error(`${id} 一边标着协调会话代批，一边写成用户原话。这不能自动改：请用户确认是不是 TA 说的，再${byHand}`);
  if (from === 'ledger') {
    if (!issue.ledger) throw new Error(`账本里没有 ${id}，只能 --from state`);
    const e = issue.ledger;
    return { record: { ...(d || {}), ...e, for: d?.for ?? e.for, ...(REFUSED.test(e.scope) ? { no: true } : {}), repaired: { at, from } } };
  }
  if (!d) throw new Error(`crew.json 里没有 ${id}，只能 --from ledger`);
  const head = headOf(id, d);
  if (issue.kind === 'not-in-ledger') return { text: `${text.replace(/\n*$/, '\n')}\n${head}- 补记：${at} 账本里缺这一段，按 crew.json 补回\n` };
  // 后面人手加的补充行留着，只换编号、原话、范围这几行
  const old = parseLedger(text).find((x) => x.id === id);
  const keep = old.raw.split('\n'); const scope = keep.findIndex((l) => l.startsWith('- 范围：'));
  const next = keep.findIndex((l, i) => i > scope && (/^- /.test(l) || !l.trim()));
  return { text: text.slice(0, old.start) + head + (next < 0 ? '' : keep.slice(next).join('\n')) + text.slice(old.end) };
}

// 这条现在还能不能当授权用。不能就返回原因
export function grantIssue(decisions, id) {
  const d = decisions?.[id];
  if (!d) return `${id} 不在账本里`;
  if (d.no) return `${id} 记的是用户没有同意，不能当授权`;
  if (d.replacedBy) return `${id} 已被 ${d.replacedBy} 取代，不能再当授权`;
  for (const u of (d.under || '').split(',').filter(Boolean)) {
    const why = grantIssue(decisions, u);
    if (why) return `${id} 是代批，依据的 ${why}`;
  }
  return '';
}
// 写给子任务看的：代批连同它依据的委托一起给，范围一字不改
export function grantText(decisions, id) {
  const d = decisions[id];
  const off = grantIssue(decisions, id);
  if (off) return `${id}「${d.quote}」现在不能用：${off}`;
  const under = (d.under || '').split(',').filter(Boolean);
  const basis = !isSelf(d) ? '' : under.length
    ? `；依据用户的委托 ${under.map((u) => `${u}「${decisions[u]?.quote}」（范围：${decisions[u]?.scope}）`).join('、')}，超出委托范围的不算`
    : '；没写依据哪条用户委托';
  return `${id}「${d.quote}」（范围：${d.scope}${basis}）`;
}
