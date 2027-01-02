// 实验总表：把交付报告开头“实验登记”一节的固定字段汇总成表。纯函数，读写文件在 bin/crew。
//
// 协作目录里有 EXPERIMENTS.md（总览）才启用；experiments/<问题组>.md 是分页。
// 程序只写两样东西：crew:begin 到 crew:end 之间的块，和旧行“任务”格里的【crew：…】标记。
// 其余文字（人工写的旧行、说明）逐字保留；去掉标记就是原文。

export const FIELDS = ['问题组', '想回答什么', '对象', '一句话结果', '能信到哪', '取代了谁'];
export const OBJECT_KEYS = ['模型', '层', 'L 几', '数据', '种子数'];
const ID = '[A-Za-z][A-Za-z0-9_-]{0,31}';

const BEGIN = '<!-- crew:begin 下面由 crew 从交付报告生成，手改会被覆盖。要改就改报告开头的“实验登记”，再运行 crew table -->';
const END = '<!-- crew:end -->';
const EMPTY = '（还没有）';
const HEAD = '| 任务 | 想回答什么 | 对象 | 结果 | 能信到哪 | 取代了谁 | 报告 |';
const SEP = '|---|---|---|---|---|---|---|';
const BLOCK_TITLE = '## 程序新增的实验';
const OVERVIEW_NOTE = '上面人工写的内容可能还没算进下面这些实验，判断“做过没有”时要一起看。';

// ---------- 任务卡：是不是实验 ----------

// 返回 true / false；null = 卡上没有这一节（旧卡）；'' = 有这一节但没写；'bad' = 写了但认不出
export function experimentFlag(cardSections) {
  const text = cardSections['是不是实验'];
  if (text === undefined) return null;
  const s = text.replace(/^[-*\s]+/, '');
  if (!s) return '';
  if (/^(不是|否|非)/.test(s)) return false;
  return /^是(?!不是|否)/.test(s) ? true : 'bad';
}

// ---------- 报告：实验登记 ----------

const clean = (v) => v.replace(/<!--|-->/g, '').replace(/【crew：/g, '【').replace(/\|/g, '｜').replace(/\s+/g, ' ').trim();
// 一个字、一个数都没有（“…”“**”“｜”），或只是占位词
export const isBlank = (v) => !/[\p{L}\p{N}]/u.test(v || '') || /^(x+|待填|待补|待定|TODO|TBD|未填)[。.]?$/i.test(v);
// 只用于“取代了谁”：“无”后面可以跟说明
const isNone = (v) => /^(无|没有)([。.，,；;（(\s]|$)/.test(v);

// “- 字段：值”，值可以换行接着写；子条目用“；”接起来
export function parseFields(text, names = FIELDS) {
  const re = new RegExp(`^\\s*(?:[-*]\\s+)?\\**(${names.join('|')})\\**\\s*[：:]\\**\\s*(.*)$`);
  const out = {}; const twice = [];
  let cur = null;
  for (const line of (text || '').split('\n')) {
    const m = line.match(re);
    if (m) {
      cur = m[1];
      if (cur in out) twice.push(cur);
      out[cur] = m[2].trim();
    } else if (cur && line.trim()) {
      const item = line.match(/^\s*[-*]\s+(.*)$/);
      out[cur] += `${out[cur] ? (item ? '；' : ' ') : ''}${(item ? item[1] : line).trim()}`;
    }
  }
  return { fields: out, twice };
}

// “模型=…；层=…；L 几=…；数据=…；种子数=…”
export function parseObject(v) {
  const out = {};
  let cur = null;
  for (const part of (v || '').split(/[；;]/)) {
    const m = part.match(/^\s*\**(模型|层|L\s*几|数据|种子数)\**\s*[=＝：:]\s*(.*)$/);
    if (m) { cur = m[1].replace(/^L\s*几$/, 'L 几'); out[cur] = m[2].trim(); }
    else if (cur && part.trim()) out[cur] += `；${part.trim()}`;
  }
  return out;
}

// “无”，或“T76（只 L3 那组）、T71-15”。返回 null 表示认不出
export function parseSupersedes(v) {
  if (isNone(v)) return [];
  const parts = ['']; let depth = 0;
  for (const c of v) {
    if ('（('.includes(c)) depth++;
    if ('）)'.includes(c)) depth--;
    if (depth === 0 && '、，,；;'.includes(c)) parts.push('');
    else parts[parts.length - 1] += c;
  }
  const out = [];
  for (const p of parts.map((x) => x.replace(/[`*]/g, '').replace(/[。.]$/, '').trim()).filter(Boolean)) {
    const m = p.match(new RegExp(`^(${ID})\\s*(?:[（(](.*)[）)])?$`));
    if (!m) return null;
    out.push({ old: m[1], note: clean(m[2] || '').replace(/】/g, '］') });
  }
  return out.length ? out : null;
}

// 问题组的文件名：去掉空白和引号，免得在命令行里难写；“加 3D 有没有帮助”和“加3D有没有帮助”是同一组
export const slugOf = (name) => name.replace(/[\s"'“”‘’「」『』《》`*]/g, '');
const badSlug = (s) => !s || s.length > 40 || s.startsWith('.') || /[/\\:?<>#%()[\]\x00-\x1f]/.test(s);
export const findGroup = (slugs, name) => slugs.find((s) => slugOf(s).toLowerCase() === slugOf(name).toLowerCase());

// 解析并检查一份登记。issues 为空才算齐；groups 是现有分页名；known(旧任务号) 判断取代的对象是否存在（可省）
export function readRecord(id, text, { groups = [], known = null } = {}) {
  const { fields: raw, twice } = parseFields(text);
  const fields = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, clean(v)])); // 查的就是最后写进表的值
  const issues = twice.map((k) => `“${k}”写了两遍`);
  const miss = FIELDS.filter((k) => isBlank(fields[k]) || (k !== '取代了谁' && /^(无|没有)[。.]?$/.test(fields[k])));
  if (miss.length) issues.push(`缺：${miss.join('、')}`);
  const have = (k) => !miss.includes(k);

  let object = '';
  if (have('对象')) {
    const o = parseObject(fields['对象']);
    const lack = OBJECT_KEYS.filter((k) => isBlank(o[k]));
    if (lack.length) issues.push(`“对象”里缺：${lack.join('、')}（写成“${OBJECT_KEYS.map((k) => `${k}=…`).join('；')}”，不适用的写“不涉及”）`);
    object = OBJECT_KEYS.filter((k) => o[k]).map((k) => `${k}=${o[k]}`).join('；');
  }

  let group = null; let slug = null; let fresh = false;
  if (have('问题组')) {
    const m = fields['问题组'].match(/^新开\s*[：:]\s*(.*)$/);
    fresh = !!m;
    group = m ? m[1] : fields['问题组'];
    slug = findGroup(groups, group) || null;
    if (!slug && badSlug(slugOf(group))) issues.push(`“问题组”不能当文件名：${group || '（空）'}（最多 40 字，不能有 / \\ : ? # % 括号等）`);
    else if (!slug && !fresh) issues.push(`没有“${group}”这个问题组。现有：${groups.join('、') || '（还没有）'}；确实要新开就写“新开：${group}”`);
    else slug ||= slugOf(group);
  }

  let supersedes = [];
  if (have('取代了谁')) {
    supersedes = parseSupersedes(fields['取代了谁']);
    if (!supersedes) { issues.push('“取代了谁”写“无”，或者写任务号，只取代一部分时在括号里写明，如“T76（只 L3 那组）、T71-15”'); supersedes = []; }
    if (supersedes.some((s) => s.old === id)) issues.push('“取代了谁”不能写自己：重做同一个任务时，原来那行会直接更新');
    const again = [...new Set(supersedes.map((s) => s.old).filter((o, i, all) => all.indexOf(o) !== i))];
    if (again.length) issues.push(`“取代了谁”里 ${again.join('、')} 写了两遍，合成一条，如“${again[0]}（只 A 组；只 B 组）”`);
    const lost = known ? supersedes.filter((s) => s.old !== id && !known(s.old)).map((s) => s.old) : [];
    if (lost.length) issues.push(`“取代了谁”里的 ${lost.join('、')} 根本没有：总表里没有，crew 里也没有这个任务，核对编号`);
  }
  const val = (k) => fields[k] || '';
  return { issues, record: { id, group, slug, fresh, question: val('想回答什么'), object, result: val('一句话结果'), trust: val('能信到哪'), supersedes, supersedesText: val('取代了谁') } };
}

// ---------- 表格 ----------

export function naturalCompare(a, b) {
  const x = a.match(/\d+|\D+/g) || []; const y = b.match(/\d+|\D+/g) || [];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    if (x[i] === y[i]) continue;
    const num = /^\d/.test(x[i]) && /^\d/.test(y[i]);
    if (num && +x[i] !== +y[i]) return +x[i] - +y[i];
    return x[i] < y[i] ? -1 : 1;
  }
  return x.length - y.length;
}

const cellsOf = (row) => row.split(/(?<!\\)\|/);
const isRow = (l) => l.startsWith('|');
const isSep = (l) => /^\|[\s:|-]+\|\s*$/.test(l);
const MARK_RE = new RegExp(` 【crew：(${ID}) 已被 (${ID}) 取代(?:：([^】]*))?】`, 'g');
const markText = (m) => ` 【crew：${m.old} 已被 ${m.by} 取代${m.note ? `：${m.note}` : ''}】`;
const token = (id) => new RegExp(`(?<![A-Za-z0-9_-])${id}(?![A-Za-z0-9_-])`);

export const stripMarks = (text) => text.split('\n').map((l) => (isRow(l) ? l.replace(MARK_RE, '') : l)).join('\n');
const marksIn = (text) => text.split('\n').filter(isRow).flatMap((l) => [...l.matchAll(MARK_RE)].map((m) => ({ old: m[1], by: m[2], note: m[3] || '' })));

// 逐个处理有“任务”列的表里的数据行：fn(任务格) 返回新的任务格
function mapTaskCells(text, fn) {
  const lines = text.split('\n');
  let col = -1;
  return lines.map((l, i) => {
    if (!isRow(l)) { col = -1; return l; }
    if (lines[i + 1] !== undefined && isSep(lines[i + 1])) { col = cellsOf(l).findIndex((c) => c.trim() === '任务'); return l; }
    if (col < 0 || isSep(l)) return l;
    const cells = cellsOf(l);
    if (cells[col] === undefined) return l;
    cells[col] = fn(cells[col]);
    return cells.join('|');
  }).join('\n');
}

export function hasTaskRow(text, id) {
  let hit = false;
  mapTaskCells(stripMarks(text), (c) => { hit ||= token(id).test(c); return c; });
  return hit;
}

function applyMarks(text, marks) {
  return mapTaskCells(text, (cell) => {
    const mine = marks.filter((m) => token(m.old).test(cell));
    const core = cell.trimEnd();
    return core + mine.map(markText).join('') + cell.slice(core.length);
  });
}

// ---------- 程序块 ----------

function splitBlock(text, where) {
  const lines = text.split('\n');
  const at = (re) => lines.flatMap((l, i) => (re.test(l) ? [i] : []));
  const b = at(/^\s*<!-- crew:begin\b/); const e = at(/^\s*<!-- crew:end -->/);
  if (!b.length && !e.length) return null;
  if (b.length !== 1 || e.length !== 1 || e[0] < b[0]) throw new Error(`${where} 里的 crew:begin / crew:end 不成对，先手动改好（各一行，begin 在前）`);
  return { pre: lines.slice(0, b[0]), inner: lines.slice(b[0] + 1, e[0]), post: lines.slice(e[0] + 1) };
}

// 有块就原位替换；没有块、又有内容要写，就在文件末尾加一节
function putBlock(text, blk, content, extra = []) {
  if (blk) return [...blk.pre, BEGIN, ...content, END, ...extra, ...blk.post].join('\n');
  return `${text.replace(/\n*$/, '\n')}\n${[BLOCK_TITLE, BEGIN, ...content, END].join('\n')}\n`;
}

const rowOf = (r) => `| ${[r.id, r.question, r.object, r.result, (r.undelivered ? '**未交付就关闭。**' : '') + r.trust, r.supersedesText, r.report].join(' | ')} |`;

// 一页的程序块：rows 是程序写的行（去掉标记），extra 是别人写进去的
function blockRows(text, where) {
  const blk = splitBlock(text, where);
  const rows = []; const extra = [];
  for (const line of blk ? blk.inner : []) {
    if (!line.trim() || [HEAD, SEP, EMPTY].includes(line)) continue;
    const bare = stripMarks(line);
    const id = isRow(bare) ? (cellsOf(bare)[1] || '').trim() : '';
    if (new RegExp(`^${ID}$`).test(id)) rows.push({ id, line: bare }); else extra.push(line);
  }
  return { blk, rows, extra };
}

// ---------- 取代关系 ----------

// 将写进表的全部取代 [{old, by, note}]：records 里的任务用这次的登记；不在 records 里、原行要保留的任务（正在重做、登记有问题），
// 用它以前标过的。任务自己在 records 里时，它以前的标记会被替换，不算。查循环和写标记都用这一份
export function linksOf({ overview, pages, records }) {
  const now = new Set(records.map((r) => r.id));
  const kept = new Set([...pages].flatMap(([slug, text]) => blockRows(text, `experiments/${slug}.md`).rows.map((x) => x.id)).filter((id) => !now.has(id)));
  const old = [overview, ...pages.values()].flatMap(marksIn).filter((m) => kept.has(m.by)).map((m) => ({ ...m, kept: true }));
  const byKey = new Map([...old, ...records.flatMap((r) => r.supersedes.map((s) => ({ ...s, by: r.id })))].map((m) => [`${m.old} ${m.by}`, m]));
  return [...byKey.values()].sort((a, b) => naturalCompare(a.old, b.old) || naturalCompare(a.by, b.by));
}

// 从 id 出发，只沿“整个取代”（没写范围）走，能不能绕回自己。能就返回说明，不能返回空串
export function cycleOf(id, links) {
  const seen = new Set();
  const walk = (at, trail) => {
    for (const m of links.filter((x) => x.by === at && !x.note)) {
      if (m.old === id) return [...trail, m];
      if (seen.has(m.old)) continue;
      seen.add(m.old);
      const hit = walk(m.old, [...trail, m]);
      if (hit) return hit;
    }
    return null;
  };
  const loop = walk(id, []);
  if (!loop) return '';
  const old = loop.filter((m) => m.kept).map((m) => m.by);
  return `互相取代，又都没写范围（${[...loop.map((m) => m.by), id].join(' → ')}），会变成谁都不算数：只留一边，或者在括号里写明各取代哪一部分`
    + (old.length ? `。其中 ${old.join('、')} 用的是表里保留的旧标记（正在重做，或新登记还没写进表），它的新登记写进表后会重新算` : '');
}

// 挑出能写进表的登记，会绕成圈的剔掉。剔掉的保留原来的行和标记，又可能和别的登记成圈，所以查到没有为止。loops：剔掉的任务号 → 说明
export function dropCycles({ overview, pages, records }) {
  const loops = new Map();
  for (let ok = records; ;) {
    const links = linksOf({ overview, pages, records: ok });
    for (const r of ok) { const loop = cycleOf(r.id, links); if (loop) loops.set(r.id, loop); }
    const rest = ok.filter((r) => !loops.has(r.id));
    if (rest.length === ok.length) return { records: ok, loops };
    ok = rest;
  }
}

// ---------- 重新生成 ----------

// 重新生成。pages：Map(分页名 → 原文)；records：登记齐全的已关闭实验。同样的输入，输出逐字节相同。
// 程序块里有、但 records 里没有的行（任务正在重做、报告被改坏或删了）原样留着，不会悄悄丢掉。
// 被取代的编号存不存在由调用方先查（readRecord 的 known）；这里只管它有没有表行。
// 所以表已经对齐、也没有写了取代却没处标的（open 为 0），再来一个只传它一个就行，结果和全部重算一样。
export function build({ overview, pages, records }) {
  const notes = [];
  const recs = new Set(records.map((r) => r.id));
  const kept = [];
  const work = new Map();
  for (const [slug, text] of pages) {
    const { blk, rows, extra } = blockRows(text, `experiments/${slug}.md`);
    kept.push(...rows.filter((x) => !recs.has(x.id)).map((x) => ({ ...x, slug })));
    if (extra.length) notes.push(`experiments/${slug}.md 的程序块里有 ${extra.length} 行不是程序写的，已原样移到块的下面`);
    work.set(slug, { text, blk, extra });
  }
  const created = [];
  for (const r of records) {
    if (work.has(r.slug)) continue;
    created.push(r.slug);
    work.set(r.slug, { text: `# ${r.group}\n\n总览见 ../EXPERIMENTS.md。人工说明写在程序块之外，不会被覆盖。\n`, blk: null, extra: [] });
  }

  const marks = linksOf({ overview, pages, records });
  const next = new Map(); const lines = [];
  for (const slug of [...work.keys()].sort()) {
    const { text, blk, extra } = work.get(slug);
    const rows = [...records.filter((r) => r.slug === slug).map((r) => ({ id: r.id, line: rowOf(r) })), ...kept.filter((k) => k.slug === slug)]
      .sort((a, b) => naturalCompare(a.id, b.id));
    const page = blk || rows.length ? putBlock(text, blk, rows.length ? [HEAD, SEP, ...rows.map((r) => r.line)] : [EMPTY], extra) : text;
    next.set(slug, page);
    const title = (page.match(/^#\s+(.+?)\s*$/m) || [])[1] || slug;
    if (rows.length) lines.push(`- [${title}](experiments/${slug}.md)：${rows.map((r) => r.id).join('、')}`);
  }
  // 被取代的任务有表行才标、才列进总览；没有表行的只提醒，等它进了表再标
  const texts = [overview, ...next.values()];
  const inTable = new Set(marks.map((m) => m.old).filter((id) => texts.some((t) => hasTaskRow(t, id))));
  const placed = marks.filter((m) => inTable.has(m.old));
  if (placed.length) lines.push(`- 已被取代的旧实验：${placed.map((m) => `${m.old}（被 ${m.by}${m.note ? `，${m.note}` : ''}）`).join('、')}`);
  const oblk = splitBlock(overview, 'EXPERIMENTS.md');
  const oextra = (oblk ? oblk.inner : []).filter((l) => l.trim() && ![OVERVIEW_NOTE, EMPTY].includes(l) && !/^- (\[.*\]\(experiments\/.*\.md\)|已被取代的旧实验)：/.test(l));
  if (oextra.length) notes.push(`EXPERIMENTS.md 的程序块里有 ${oextra.length} 行不是程序写的，已原样移到块的下面`);
  const top = oblk || lines.length ? putBlock(overview, oblk, lines.length ? [OVERVIEW_NOTE, '', ...lines] : [EMPTY], oextra) : overview;
  for (const m of marks) if (!inTable.has(m.old)) notes.push(`${m.by} 写了取代 ${m.old}：${m.old} 有这个任务，但还没进总表，没有旧行可标`);

  // 输入的分页和总览里还没写齐的任务，给 crew status 提醒用
  const written = (r) => stripMarks(pages.get(r.slug) || '').split('\n').includes(rowOf(r))
    && overview.split('\n').some((l) => { const at = l.indexOf(`](experiments/${r.slug}.md)：`); return l.startsWith('- [') && at > 0 && token(r.id).test(l.slice(l.indexOf('：', at))); });
  return {
    overview: applyMarks(stripMarks(top), marks), pages: new Map([...next].map(([slug, t]) => [slug, applyMarks(stripMarks(t), marks)])),
    created, kept: kept.map((k) => k.id), notes, open: marks.length - placed.length, unwritten: records.filter((r) => !written(r)).map((r) => r.id),
  };
}
