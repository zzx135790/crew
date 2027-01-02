// 方向：一件说不通的事一页（directions/F<n>.md），研究任务都挂在某个方向上。纯函数，读写文件在 cli.mjs。
//
// 页上的内容由负责人写；状态、每次试的结果和有没有卡住记在 crew.json，由程序写，不靠人标。
import { sections, firstLine } from './core.mjs';
import { parseFields, isBlank } from './table.mjs';

export const LIMIT = 3; // 同时在做的方向最多几个
export const MISSES = 2; // 连着几次没答案就停下来问用户
export const SEEN = ['结果一', '结果二', '没答案'];
export const VERDICTS = ['继续', '退回', '换问法'];
export const TRIED = '试过什么';
export const SAID = '用户怎么说';
export const RULES = '只管这个方向的约束';
const GUESSES = '现在猜的原因';
const MUST = ['怪事', '要弄明白什么', '盯的数', '和别的方向不同在哪']; // 开始之前必须写好的节
const CARD = ['方向', '猜测', '结果一', '结果二'];
const ARROW = /→|->|=>|⇒/;
const isNone = (s) => /^[-*\s]*(无|没有)[。.]?$/.test(s || '');

// 正文里明说的方向：“给 F1、F2 写代码”“方向 F1”。光写 F1 不算，那可能是指标名
const F = 'F\\d+(?![A-Za-z0-9_-])';
export const named = (text, word) => [...new Set([...text.matchAll(new RegExp(`${word}[\\s：:]*(${F}(?:\\s*[、，,和]\\s*${F})*)`, 'g'))].flatMap((m) => m[1].match(/F\d+/g)))];
const FOR = '给(?:方向)?';
// 给方向提想法的叩门人只认这一种写法：“不涉及（给 F1 提想法）”。“给 F1 提想法的人写工具”这类不算
const IDEA = new RegExp(`^[-*\\s]*不涉及\\s*[（(]\\s*给(?:方向)?\\s*${F}(?:\\s*[、，,和]\\s*${F})*\\s*提(?:新)?(?:想法|猜测)\\s*(?:[）)，,；;]|$)`);

// ---------- 任务卡“方向”一节 ----------
// state：absent 没有这一节（旧卡）；off 不涉及；scout 找新方向；bad 没写好，issues 说明缺什么；ok 挂在 dir 上，验证 guess
// ids：约束要一起抄进开工包的方向（“不涉及（给 F1 写代码）”也算）；idea：给某个方向提想法的，角色是叩门人
export function cardDirection(cardSections) {
  const text = cardSections['方向'];
  if (text === undefined) return { state: 'absent', issues: [], ids: [] };
  const { fields, twice } = parseFields(text, CARD);
  if (twice.length) return { state: 'bad', issues: [`写了两次：${[...new Set(twice)].join('、')}`], ids: [] };
  const head = (fields['方向'] || text).trim();
  if (/^[-*\s]*不涉及/.test(head)) return { state: 'off', issues: [], ids: named(text, FOR), ...(IDEA.test(head) ? { idea: true } : {}) };
  if (/^[-*\s]*找新方向/.test(head)) return { state: 'scout', issues: [], ids: named(text, FOR) };
  const dir = (head.match(/^F\d+(?![A-Za-z0-9_])/) || [])[0];
  const guess = ((fields['猜测'] || '').match(/^猜\s*(\d+)/) || [])[1];
  const does = (k) => (fields[k] || '').split(ARROW).slice(1).join(' ').trim();
  const issues = [];
  if (!dir) issues.push('“方向”要写编号（F1）');
  if (!guess) issues.push('“猜测”要写方向页上的编号（猜1）');
  for (const k of ['结果一', '结果二']) {
    if (isBlank(fields[k])) issues.push(`“${k}”没写`);
    else if (isBlank(fields[k].split(ARROW)[0]) || isBlank(does(k))) issues.push(`“${k}”要写成“看到什么 → 我们改做什么”`);
  }
  const same = (s) => s.replace(/[\s。.，,；;]/g, '');
  if (!issues.length && same(does('结果一')) === same(does('结果二'))) issues.push('两种结果都做同一件事，那这个任务做不做都一样');
  return { state: issues.length ? 'bad' : 'ok', issues, dir, guess: `猜${guess}`, ids: dir ? [dir] : [] };
}

// 任务状态里记的“这一轮按什么算”：开工包重发之前，改卡不改它
export const keepWay = ({ state, dir, guess, ids, idea }) => ({ state, dir, guess, ids, ...(idea ? { idea } : {}) });
export const sameWay = (a, b) => JSON.stringify(keepWay(a)) === JSON.stringify(keepWay(b));
export const wayName = (w) => ({ ok: `${w.dir} ${w.guess}`, off: `不涉及${w.ids.length ? `（给 ${w.ids.join('、')}）` : ''}`, scout: '找新方向', absent: '没有这一节', bad: `没写好（${(w.issues || []).join('；')}）` }[w.state]);

// ---------- 方向页 ----------

const OUT = /[（(]\s*排除\s*(?:[：:](?:[^（）()]|[（(][^（）()]*[）)])*)?[）)]$/; // 行尾的“（排除：T3）”

// issues：开始之前还缺什么；guesses 的 out 是已经排除
export function readPage(md) {
  const s = sections(md);
  const guesses = (s[GUESSES] || '').split('\n').map((l) => l.match(/^\s*(?:[-*]\s+)?猜\s*(\d+)\s*[：:]\s*(.+?)\s*$/)).filter((m) => m && !isBlank(m[2]))
    .map((m) => ({ id: `猜${m[1]}`, text: m[2], out: OUT.test(m[2]) }));
  const twice = guesses.map((g) => g.id).filter((x, i, all) => all.indexOf(x) !== i);
  const issues = MUST.filter((k) => isBlank(s[k])).map((k) => `“${k}”没写`);
  if (!guesses.some((g) => !g.out)) issues.push(`“${GUESSES}”里要有一条还没排除的，写成“- 猜1：……”`);
  if (twice.length) issues.push(`编号重复：${[...new Set(twice)].join('、')}`);
  return { odd: firstLine(s['怪事']), question: firstLine(s['要弄明白什么']), number: firstLine(s['盯的数']), guesses, issues,
    guessText: s[GUESSES] || '', rules: isBlank(s[RULES]) || isNone(s[RULES]) ? '' : s[RULES] };
}

// 加在某一节最后一条后面，其余一个字不动
export function appendTo(md, heading, line) {
  const lines = md.replace(/\n*$/, '\n').split('\n');
  const at = lines.findIndex((l) => l.replace(/\s+$/, '') === `## ${heading}`);
  if (at < 0) throw new Error(`没有“## ${heading}”一节`);
  let end = lines.findIndex((l, i) => i > at && /^##\s/.test(l));
  if (end < 0) end = lines.length;
  while (end > at + 1 && !lines[end - 1].trim()) end--;
  lines.splice(end, 0, line);
  return lines.join('\n');
}

// 用户对交上来的东西说了什么，写成一行；「」和箭头会和行的写法混，换掉
export function caseLine({ what, quote, uid, verdict }) {
  const flat = (s) => s.replace(/「/g, '“').replace(/」/g, '”').replace(/<!--|-->/g, '');
  return `- ${flat(what).replace(/\s+/g, ' ').replace(/→/g, '，').trim()} → 「${flat(quote).trim().replace(/\s*\n\s*/g, ' / ')}」（${uid}，${verdict}）`;
}

// 只找本方向里值得翻原件的旧猜测。文字接近不能证明条件相同，也不能据此禁止新实验。
export function relatedGuesses(guesses, current) {
  const prior = current.match(/[（(]复查\s*(猜\d+)\s*[：:]([^（）()]+)[）)]$/);
  const clean = text => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const pairs = s => {
    const chars = [...s];
    return new Set(chars.slice(1).map((c, i) => chars[i] + c));
  };
  const proposed = clean(prior ? current.slice(0, prior.index) : current);
  const a = pairs(proposed);
  return guesses.filter(g => g.out).map(g => {
    const old = clean(g.text.replace(OUT, ''));
    const b = pairs(old);
    const shared = [...a].filter(x => b.has(x)).length;
    const score = old === proposed ? 1 : shared < 4 ? 0 : 2 * shared / (a.size + b.size);
    const change = prior?.[1] === g.id ? prior[2].trim() : '';
    return { id: g.id, text: g.text, score: change ? 2 : score, change };
  }).filter(g => g.score >= 0.6).sort((a, b) => b.score - a.score).slice(0, 3);
}

// 判例必须与决定编号、原话都匹配。方向页的归纳和 AI 裁决本身都不是决定。
export function linkedCases(md, decisions) {
  const text = sections(md)[SAID] || '';
  return text.split('\n').filter(line => {
    const match = line.match(/^- (.+?) → 「.*」（(U\d+)，(继续|退回|换问法)）$/);
    if (!match) return false;
    const [, what, uid, verdict] = match;
    const quote = decisions?.[uid]?.quote;
    return quote && line === caseLine({ what, uid, verdict, quote });
  });
}

// ---------- 每次试的结果 ----------

const ANY = SEEN.join('|');
const ONE = new RegExp(`^(${ANY})(?=$|[\\s\\p{P}])(?![\\s、/|｜，,；;或和（(]*(?:${ANY}))`, 'u'); // 只选了一个，后面可以用标点隔开加说明

// 报告“方向结果”一节
export function readOutcome(text) {
  const { fields, twice } = parseFields(text, ['看到的是', '那个数']);
  const seen = ((fields['看到的是'] || '').match(ONE) || [])[1];
  const moved = (fields['那个数'] || '').replace(/\s+/g, ' ').trim();
  const issues = [];
  if (!seen) issues.push(`“看到的是”写${SEEN.join('、')}，三选一；要加说明就用逗号隔开`);
  if (isBlank(moved)) issues.push('“那个数”没写：动了写“从 x 到 y”，没变写“没动”，没量写“没量”');
  if (twice.length) issues.push(`写了两次：${twice.join('、')}`);
  return { seen, moved, issues };
}

// 记一次结果。上次开始之后头一回连着 MISSES 次没答案就卡住，记下当时账本编到 U 几（u），返回 true。
// 之后在跑的任务照样记结果，但不改 stuck：只有用户定了，--start、--pause、--stop 才清掉它
export function addTry(d, t, u) {
  (d.tries ||= []).push(t);
  if (d.state !== 'active' || d.stuck) return false;
  const last = d.tries.filter((x) => !d.since || x.at > d.since).slice(-MISSES);
  if (last.length < MISSES || last.some((x) => x.seen !== '没答案')) return false;
  d.stuck = { ids: last.map((x) => x.id), u };
  return true;
}

// 在 crew.json 里只留最近几条，再早的只记个数：判断卡没卡住只看最近 MISSES 次
const KEPT = 10;
export function trimTries(d) {
  const more = d.tries.length - KEPT;
  if (more > 0) { d.tries.splice(0, more); d.earlier = (d.earlier || 0) + more; }
}
export const triesOf = (d) => (d.tries || []).length + (d.earlier || 0);

// ---------- 总表 ----------

const STATE = { queued: '排队', active: '在做', paused: '放一放', stopped: '停了' };
const ORDER = ['active', 'queued', 'paused'];
export const stateName = (d) => (d.stuck ? `卡住，等用户定${d.q ? `（${d.q}）` : ''}` : STATE[d.state]);
const cell = (s, n = 60) => { const t = [...(s || '没写').replace(/\s+/g, ' ').replace(/\|/g, '｜')]; return t.length > n ? `${t.slice(0, n).join('')}…` : t.join(''); };

// all：[{ id, d, page（读不到时为 null）, running: [任务号] }]
export function directionTable(all) {
  const shown = ORDER.flatMap((k) => all.filter((x) => x.d.state === k));
  const stopped = all.filter((x) => x.d.state === 'stopped').map((x) => x.id);
  const row = ({ id, d, page, running }) => {
    const last = (d.tries || []).at(-1);
    return `| ${[`${id} ${cell(d.title, 20)}`, `${stateName(d)}${running.length ? `，在跑 ${running.join('、')}` : ''}`,
      cell(page?.odd), cell(page?.guesses.find((g) => !g.out)?.text), cell(page?.number),
      last ? `${triesOf(d)} 次，最近 ${last.id}：${last.seen}，那个数${cell(last.moved, 30)}` : '还没试'].join(' | ')} |`;
  };
  return [`方向（在做 ${all.filter((x) => x.d.state === 'active').length}/${LIMIT}）：`, '',
    '| 方向 | 状态 | 怪事 | 现在猜 | 盯的数 | 试过 |', '|---|---|---|---|---|---|', ...shown.map(row),
    ...(stopped.length ? ['', `停了的：${stopped.join('、')}`] : [])].join('\n');
}
