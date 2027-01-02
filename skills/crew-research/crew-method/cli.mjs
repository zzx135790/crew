// crew 的研究扩展：方向、实验总表、守门者和叩门人、主线和本轮卡。接口见 crew 的 lib/extension.mjs，这里只接、不改 crew。
// 状态仍记在 crew.json 原来的键里（directions、judge、judgments、coord.round、coord.trail），旧项目不用搬。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bind } from './core.mjs';
import { addTry, trimTries, appendTo, cardDirection, caseLine, directionTable, keepWay, LIMIT, linkedCases, MISSES, named, readOutcome, readPage, relatedGuesses, SAID, sameWay, stateName, TRIED, triesOf, VERDICTS, wayName } from './direction.mjs';
import { build as buildTable, cycleOf, dropCycles, experimentFlag, FIELDS, hasTaskRow, linksOf, readRecord } from './table.mjs';
import { fits, forget, look, mark, plusOne, same } from './table-seen.mjs';
import { endRound, guardMainline, mainlineBrief, mainlineText, mainQuestions, movedText, QUESTIONS, rewritten } from './mainline.mjs';
import { ANSWER_USE, checkUse, guardRound, isCheck, ROUND, ROUND_USE, roundLine, roundNow, seeWay, startsWork, unseenWay } from './round.mjs';
import { ownSections, roleOf, ROLES } from './roles.mjs';

export const api = 1;

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OFF = { state: 'off', issues: [], ids: [] };
const NAME = 'crew-research';

export default (core) => {
bind(core);
const {
  sections, findSection, firstLine, uncomment, isSelf, fill, read, parse, idList, useRoles, skillFile, cardNumbers, questionPreview,
  crewDir, readState, whole, closedCount, updateState, withLock, log, digest, fingerprint, nowIso, localTime, die, me, caller,
  projectFor, mainAgent, isLead, task, nextId, requireRotation, askUser, coordSuggest,
  rotationAt, switchRotation, verifiedPane, checkIdle, tmux, paneInfo, pendingLines, mailFor, oldMail,
} = core;
const tpl = (name, vars) => fill(path.join(HERE, 'templates', name), vars);
// 任务登记的是别的方法：它的卡和报告不归这里管
const elsewhere = (t) => !!t.method && t.method !== NAME;
// 本轮卡是不是强制的。以前一直强制，那些项目照旧；新启用的默认不强制，crew round --require on 打开
const strict = (st) => (st.coord?.roundMode ? st.coord.roundMode === 'strict' : st.method === undefined);
const ideaFile = () => skillFile('research-idea') || '技能 research-idea 的 SKILL.md（这台机器没装，先告诉上级）';
const digFile = () => skillFile('research-dig') || '技能 research-dig 的 SKILL.md（这台机器没装，先告诉上级）';
useRoles(ROLES);

// 项目页“协作约定”写了守门者是谁，但它没用 --judge 登记：开工包会按别的角色发。返回它的任务号
function wrongJudge(dir, st) {
  const text = findSection(projectFor(dir, null).secs, '协作约定') || '';
  const id = text.match(/^[-*\s]*(?:守门者|总\s*idea\s*者)[*\s]*[：:][*\s]*([A-Za-z0-9][\w-]*)/m)?.[1];
  const t = st.tasks[id];
  return t && t.state !== 'closed' && st.judge !== id ? id : null;
}
function wrongJudgeText(st, id) {
  const t = st.tasks[id]; const lead = t.role === 'lead';
  const head = `项目页“协作约定”写守门者是 ${id}，但它登记的是${lead ? '路线负责人' : '普通任务'}，开工包按${lead ? '负责人发，会叫它去问自己' : '普通任务发'}。`;
  if (st.judge) return `${head}登记的守门者是 ${st.judge}：是它就改项目页那一行，不是就先 crew close ${st.judge} 再换`;
  return `${head}改法请用户选：
    只当守门者：让它先写好进度，再 ${lead ? `crew lead ${id} --off，` : ''}crew close ${id}，crew spawn ${id} <平台> --readonly --judge${t.allow ? `（原来的特许 ${t.allow} 不再带）` : ''}。开的是新会话，不接着旧上下文
    ${lead ? '还要带路线' : '手上的事还要接着做'}：另建一个任务用 --readonly --judge 启动，把项目页那一行改成新编号`;
}
// 协作目录里有 EXPERIMENTS.md（总览）才启用，没有就什么都不做；分页是 experiments/<问题组>.md。
// 任务卡“是不是实验”写“是”的任务，报告开头要有“实验登记”：done 查缺项，close 写进分页，table 从报告重新生成
const EXP_SECTION = '实验登记';
const overviewPath = (dir) => path.join(dir, 'EXPERIMENTS.md');
const pagesDir = (dir) => path.join(dir, 'experiments');
const hasTable = (dir) => fs.existsSync(overviewPath(dir));
function pageNames(dir) {
  const d = pagesDir(dir);
  return fs.existsSync(d) ? fs.readdirSync(d).filter((f) => f.endsWith('.md') && !f.startsWith('.')).sort() : [];
}
const readPages = (dir) => new Map(pageNames(dir).map((f) => [f.slice(0, -3), read(path.join(pagesDir(dir), f))]));
const cardFlag = (t) => (fs.existsSync(t.card) ? experimentFlag(sections(read(t.card))) : null);
const experimentForm = (pages) => tpl('report-experiment.md', { GROUPS: [...pages.keys()].join('、') || '（还没有）' });
// “取代了谁”里的编号存不存在：crew 里有这个任务，或者总表里有它的行
const knownIn = (st, { overview, pages }) => (old) => !!st.tasks[old] || [overview, ...pages.values()].some((x) => hasTaskRow(x, old));
const recordOf = (dir, id, t, opt) => {
  const text = fs.existsSync(t.report) ? sections(read(t.report))[EXP_SECTION] : undefined;
  const { issues, record } = readRecord(id, text, opt);
  return { issues: text === undefined ? [`报告里没有“${EXP_SECTION}”一节`] : issues, record: { ...record, undelivered: !!t.undelivered, report: path.relative(dir, t.report) } };
};
// 已关闭实验的登记（还没查互相取代）。problems：该进总表、但登记有问题写不进去的（卡上整节都没有的旧卡不算）
function tableRecords(dir, st, files) {
  const problems = []; const closed = [];
  for (const [id, t] of Object.entries(whole(st).tasks)) {
    if (t.state !== 'closed' || t.group) continue;
    const flag = cardFlag(t);
    if (flag === true) closed.push([id, t]);
    else if (flag === '' || flag === 'bad') problems.push({ id, text: `${id}：${flagIssue(t.card, flag)}` });
  }
  // 新开的组先收齐：后来的实验写组名就能对上
  const groups = [...files.pages.keys()];
  for (const [id, t] of closed) { const { issues, record } = recordOf(dir, id, t, { groups }); if (!issues.length && record.fresh) groups.push(record.slug); }
  const all = closed.map(([id, t]) => ({ id, t, ...recordOf(dir, id, t, { groups, known: knownIn(st, files) }) }));
  for (const { id, t, issues } of all) if (issues.length) problems.push({ id, text: `${id}：${issues.join('；')}（${t.report}）` });
  return { records: all.filter((x) => !x.issues.length).map((x) => x.record), problems, groups };
}
const flagIssue = (card, flag) => `任务卡“是不是实验”一节${flag ? '认不出，要以“是”或“不是”开头' : '是空的，要写“是”或“不是”'}（${card}）`;
const readTable = (dir) => ({ overview: read(overviewPath(dir)), pages: readPages(dir) });
// 只补一行：关它之前表对过，关了以后别的都没动，这份登记也没毛病。不满足就返回 null，从头算
function justOne(dir, st, files, now, { id, was }) {
  const t = st.tasks[id];
  if (was.open !== 0 || t?.state !== 'closed' || !fits(plusOne(was, id, t), now)) return null;
  const { issues, record } = recordOf(dir, id, t, { groups: [...files.pages.keys()], known: knownIn(st, files) });
  return issues.length || dropCycles({ ...files, records: [record] }).loops.size ? null : { records: [record], problems: [] };
}
// 按报告算出总表该是什么样，不落盘。add：刚关掉的那个实验和关之前对过的记录。stale：和现在的文件不一样、要写的 [文件, 现在的内容, 该有的内容]
const lookNow = (dir, st) => look(st, [overviewPath(dir), ...pageNames(dir).map((f) => path.join(pagesDir(dir), f))], closedCount);
function planTable(dir, add) {
  const before = lookNow(dir, readState(dir)); // 先记样子再读内容：中间有人改了，下次就对不上，会重读
  const files = readTable(dir);
  const st = readState(dir);
  const { records: filled, problems } = (add && justOne(dir, st, files, before, add)) || tableRecords(dir, st, files);
  const { records, loops } = dropCycles({ ...files, records: filled });
  for (const [id, text] of loops) problems.push({ id, text: `${id}：${text}（${st.tasks[id].report}）` });
  const r = buildTable({ ...files, records });
  const stale = [...[...r.pages].map(([slug, text]) => [path.join(pagesDir(dir), `${slug}.md`), files.pages.get(slug), text]), [overviewPath(dir), files.overview, r.overview]]
    .filter(([, before, text]) => text !== before);
  before.open = r.open;
  if (problems.length) forget(dir); else if (!stale.length) mark(dir, before);
  return { ...r, records, problems, stale, before };
}
// 文件还是 before 才写（before 为 undefined 是新建），返回写成没有。人可能正在改同一个文件，不能拿旧内容盖掉。
// 核对和改名是两步，中间仍有极短的空隙，文件系统没有更严的办法
function replaceIf(f, before, text) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  if (before === undefined) {
    try { fs.writeFileSync(f, text, { flag: 'wx' }); return true; } catch (e) { if (e.code === 'EEXIST') return false; throw e; }
  }
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  const same = fs.existsSync(f) && read(f) === before;
  if (same) fs.renameSync(tmp, f); else fs.rmSync(tmp);
  return same;
}
function syncTable(dir, add) {
  return withLock(path.join(dir, '.table.lock'), () => {
    const changed = new Set(); const created = new Set();
    for (let i = 0; i < 5; i++) {
      const r = planTable(dir, add);
      r.created.forEach((s) => created.add(s));
      // 有一个文件刚被别人改过，就整个重读重算
      if (!r.stale.every(([f, before, text]) => replaceIf(f, before, text) && changed.add(path.relative(dir, f)))) continue;
      if (changed.size) log(dir, { type: 'table', changed: [...changed] });
      // 刚写完的也记成对过：表的样子取现在的，再读一遍确认就是刚才写的那些
      if (r.stale.length && !r.problems.length) {
        const { files } = lookNow(dir, readState(dir)); const now = readTable(dir);
        if (now.overview === r.overview && now.pages.size === r.pages.size && [...r.pages].every(([k, text]) => now.pages.get(k) === text)) mark(dir, { ...r.before, files });
      }
      return { ...r, changed: [...changed], created: [...created] };
    }
    throw new Error('总表文件一直有人在改，这次没写完，没有盖掉别人的内容');
  });
}
function cmdTable() {
  const dir = crewDir();
  if (!hasTable(dir)) die(`这个项目没有实验总表（${overviewPath(dir)}）。要启用就先建这个文件`);
  const r = syncTable(dir);
  console.log(`实验总表：从报告生成 ${r.records.length} 行${r.kept.length ? `；${r.kept.join('、')} 的报告现在读不出登记（正在重做或登记不齐），保留原来的行` : ''}。`
    + (r.changed.length ? `改动 ${r.changed.join('、')}` : '没有变化'));
  if (r.created.length) console.log(`新建分页：${r.created.map((s) => `experiments/${s}.md`).join('、')}。在总览里给它补两三句现状`);
  for (const n of r.notes) console.log(`提醒：${n}`);
  for (const p of r.problems) console.log(`没写进总表：${p.text}`);
  if (r.problems.length) process.exitCode = 1;
}
// 任务卡挂到了本轮没见过的方向或猜测：是不是还在答同一个问题，程序判断不了，登记下来让主会话对照
function checkWay(round, way) {
  const key = unseenWay(round, way);
  if (key) (round.checks ||= {})[key] = { from: '任务卡', text: `要做 ${way.dir} 的${way.guess}，本轮做过的是 ${Object.entries(round.ways).map(([d, g]) => [d, ...g].join(' ')).join('、')}`, way: { state: way.state, dir: way.dir, guess: way.guess } };
  return key;
}
const wayHeld = (key) => `${key} 是本轮没做过的方向或猜测，先对照本轮卡：${checkUse([key])}，再重试原命令。`;
// 在建 worktree、写文件之前先检查一次，启动窗口时在状态锁内再查。没对照过的只登记，不运行启动回调。
function dispatchFor(dir, st, way) {
  if (!mainAgent(st) || !strict(st)) return fn => updateState(dir, fn);
  const dispatch = fn => {
    let held = null;
    const result = updateState(dir, (s, tx) => {
      held = checkWay(s.coord.round, way);
      if (held || !fn) return;
      const made = fn(s, tx);
      if (way) seeWay(s.coord.round, way);
      return made;
    });
    if (held) throw new Error(`未启动。${wayHeld(held)}`);
    return result;
  };
  if (unseenWay(st.coord.round, way)) dispatch();
  return dispatch;
}
const ideaOf = (way) => (way.idea ? `方向 ${way.ids.join('、')} 的叩门人，只管这份提案` : '全项目的叩门人');
// 项目页写它是守门者、登记的却是负责人：说给它自己听
const selfJudge = (crew) => `**项目页写你是守门者，crew 里登记的却是负责人。** 凡是写着“问守门者”的，不要去问自己；项目页硬约束里“想法这条线”“守门者”两小节你也要守。先用 \`${crew} ask "项目页写我是守门者，登记的是负责人，请改登记"\` 告诉协调会话。`;
// 开工包里“先查总表”的一行；没有总表的项目不加
function tableNote(dir) {
  if (!hasTable(dir)) return '';
  const data = path.join(dir, 'DATA.md');
  return `- 说某个实验“做过”或“没做过”之前，先查实验总表 ${overviewPath(dir)} 和它链接的 experiments/ 分页${fs.existsSync(data) ? `（有哪些数据查 ${data}）` : ''}，再翻那一行列出的报告核对。表里没有不等于没做过，查不到就说没查清。\n`;
}
// 重发开工包、打回时，按现在的卡重定这一轮算在哪个方向：没改就原样返回 t.way（卡住了也不拦），改了要和新开一样过一遍检查。
// 旧卡缺节返回 undefined。换到本轮没做过的方向或猜测时仅登记待对照，返回 { held } 让调用方提交后停止。
function newWay(dir, st, id) {
  const t = st.tasks[id];
  const way = cardWay(t);
  if (t.way ? sameWay(way, t.way) && !loose(t) : way.state === 'absent') return t.way;
  if (caller() === 'coord' && (st.coord.rotationDue || st.coord.rotation)) throw new Error('主会话轮换接管前不能把在途任务改挂到新方向或猜测');
  const bad = wayIssue(dir, st, id, way, cardFlag(t) === true);
  if (bad) throw new Error(`${bad}（${t.card}）`);
  if (mainAgent(st) && strict(st) && way.state === 'ok') {
    const held = checkWay(st.coord.round, way);
    if (held) return { held };
    seeWay(st.coord.round, way);
  }
  return keepWay(way);
}
// 开工后卡上补标了是实验，却没挂方向：结果会没处记
const loose = (t) => !elsewhere(t) && !!t.way && t.way.state !== 'ok' && cardFlag(t) === true;
// 休眠只留下原窗格和一个占位进程。沿用同一次轮换的暂停收件、身份核实和接班回执。
function parkJudge(dir, id, key) {
  if (me() !== 'coord') throw new Error('只有协调会话可以安排休眠');
  updateState(dir, (s, tx) => {
    if (s.judge !== id) throw new Error('只有指定的守门者可以休眠');
    const t = task(s, id);
    const r = rotationAt(t, key, 'ready', 'asleep');
    if (r.phase === 'asleep') return;
    if (judgeOpen(s, id) || pendingLines(s, id).length || mailFor(s, id).length || oldMail(dir, id).length) {
      throw new Error('还有待办或待送消息，先取消轮换并处理');
    }
    const shell = `echo '[crew] ${id} 已休眠，等待裁决请求 ${key}。'; exec sleep infinity`;
    const p = verifiedPane(t);
    checkIdle(t, p);
    tmux('respawn-pane', '-k', '-t', p.pane, '-c', t.workdir, shell);
    const next = paneInfo(t.pane);
    if (!next || next.command !== digest(shell) || next.tag !== p.tag) throw new Error('无法确认休眠进程，请核对目标');
    t.binding = next;
    r.parked = next.command;
    r.phase = 'asleep';
    tx.log({ type: 'rotation', action: 'sleep', id, key });
  });
  console.log(`${id} ${key} 已休眠，收到裁决请求时会在原 pane 唤醒`);
}
// 关闭实验时更新总表。任务已经关掉了，这里出错只提示，不影响关闭
function tableOnClose(dir, id, flag, was) {
  if (flag === false) return;
  if (flag !== true) { console.log(`  任务卡没写清是不是实验，没进实验总表。是实验就在卡上补“## 是不是实验”写“是”，报告补“${EXP_SECTION}”，再运行 crew table`); return; }
  try {
    const r = syncTable(dir, was && { id, was });
    const rec = r.records.find((x) => x.id === id);
    const bad = r.problems.find((p) => p.id === id);
    if (rec) console.log(`  已写进实验总表 experiments/${rec.slug}.md${r.created.includes(rec.slug) ? '（新建的问题组，在总览里给它补两三句现状）' : ''}${rec.supersedes.length ? `；取代 ${rec.supersedes.map((s) => s.old).join('、')}` : ''}。结论改变了总览里的覆盖表或现状时，同一轮改总览`);
    if (bad) console.log(`  没写进实验总表：${bad.text}。补好报告后运行 crew table`);
    for (const n of r.notes) console.log(`  提醒：${n}`);
  } catch (e) { console.log(`  实验总表没更新：${e.message}。改好后运行 crew table`); }
}
// 对照的结果：变了、重评都要换主会话
function turnRound(coord, verdict, what) {
  if (verdict === '变了') requireRotation(coord, 'phase', `${what} 改了本轮要回答的问题`, nowIso());
  if (verdict === '重评') requireRotation(coord, 'rethink', `${what}，须独立重评`, nowIso());
}
// 强制与否。关掉是去掉一道检查，要写用户哪句话定的；打开不用
function requireCard(dir, on, by) {
  const was = strict(readState(dir));
  if (was === on) { console.log(`本轮卡本来就${on ? '是强制的' : '不强制'}，没有改`); return; }
  updateState(dir, (s, tx) => {
    const u = s.decisions?.[by];
    if (!on && (!u || isSelf(u) || u.no || u.replacedBy)) throw new Error('关掉本轮卡的强制要写用户哪句话定的：先 crew decide 记账，再加 --by U编号');
    s.coord.roundMode = on ? 'strict' : 'free';
    tx.log({ type: 'round', action: 'require', on, ...(by ? { by } : {}) });
  });
  console.log(on ? `本轮卡改成强制：没写、或有事没对照完，不能派工、开讨论、开方向。${ROUND_USE}` : '本轮卡不再强制。写了照样记，问题变了照样能登记换会话');
}
// 本轮卡：这一轮要回答什么、怎样算答完。只登记主会话自己的判断，每次判断都进日志
function cmdRound(argv) {
  const usage = `用法: ${ROUND_USE}\n      ${ANSWER_USE}\n      ${checkUse(['U编号'])}\n      crew round --require on|off [--by U编号]（没写本轮卡能不能开新工作）\n      crew round（只看）`;
  const dir = crewDir();
  if (!argv.length) {
    const { round: r } = readState(dir).coord;
    console.log(r ? [roundLine(r), ...checkLines(r, true)].join('\n') : `还没有本轮卡。${ROUND_USE}`);
    return;
  }
  if (me() !== 'coord') die('本轮卡只由主会话写');
  const { pos, opt } = parse(argv, [], ['done', 'for', 'then', 'stuck', 'by', 'answered', 'moved', 'check', 'require']);
  const text = (v) => (v || '').replace(/\s+/g, ' ').trim();
  const keys = Object.keys(opt).filter((k) => !['stuck', 'by'].includes(k)).sort().join();
  if (keys === 'require' && !pos.length && opt.stuck === undefined && ['on', 'off'].includes(opt.require)) return requireCard(dir, opt.require === 'on', opt.by);
  if ((opt.stuck !== undefined || opt.by !== undefined) && keys !== 'done,for,then') die(usage);
  const need = (s) => { if (!s.coord.round) throw new Error(`还没有本轮卡。${ROUND_USE}`); return s.coord.round; };
  if (keys === 'done,for,then' && pos.length === 1 && text(pos[0]) && text(opt.done) && text(opt.then)) {
    const round = { question: text(pos[0]), done: text(opt.done), main: opt.for, then: text(opt.then), at: nowIso(), ...(text(opt.stuck) ? { stuck: text(opt.stuck) } : {}), ...(opt.by ? { by: opt.by } : {}) };
    const page = path.join(dir, 'PROJECT.md');
    const questions = mainQuestions(projectFor(dir, null).secs);
    const { note, suggest } = updateState(dir, (s, tx) => {
      if (s.coord.round) throw new Error(`已有本轮卡。${roundLine(s.coord.round)}\n答完了：${ANSWER_USE}。问题变了：crew rotate coord --due phase。换了主会话再写新卡`);
      const q = guardMainline({ questions, trail: s.coord.trail || [], main: opt.for, stuck: round.stuck, by: opt.by, page, checkUser: (u) => {
        const d = s.decisions?.[u];
        if (!d) throw new Error(`决定账本里没有 ${u}。用户说的话先 crew decide 记账`);
        if (isSelf(d)) throw new Error(`${u} 是协调会话自己批的，不是用户说的话`);
        if (d.replacedBy) throw new Error(`${u} 已被 ${d.replacedBy} 取代`);
        if (Date.parse(d.iso || 0) < Date.parse(s.coord.trail.at(-1).at)) throw new Error(`${u} 是这几轮之前说的，要有用户新说的`);
      } });
      round.mainText = q.text;
      const out = { note: rewritten(s.coord.trail, q), suggest: s.coord.suggest };
      delete s.coord.suggest;
      delete s.coord.work; // 旧版的阶段名
      s.coord.round = round;
      tx.log({ type: 'round', action: 'open', question: round.question, done: round.done, main: round.main, then: round.then, stuck: round.stuck, by: round.by });
      return out;
    });
    console.log(`已写本轮卡。${roundLine(round)}${note ? `\n${note}` : ''}${suggest ? `\n上一任没被采纳的建议在 ${coordSuggest(dir)}，只供参考；和本轮的问题无关就不用做。` : ''}`);
  } else if (keys === 'answered,moved' && !pos.length && text(opt.answered) && text(opt.moved)) {
    updateState(dir, (s, tx) => {
      const r = need(s);
      r.answer = text(opt.answered);
      r.moved = movedText(text(opt.moved));
      requireRotation(s.coord, 'phase', `本轮的问题已答完（${r.question}）`, nowIso());
      tx.log({ type: 'round', action: 'answered', answer: text(opt.answered), moved: text(opt.moved) });
    });
    console.log('已记下答案。主线有推进的，把项目页那个问题下面的“现在知道”改成最新。处理完手头事项，告知用户并运行 crew rotate coord。');
  } else if (keys === 'check' && pos.length === 1 && ROUND.includes(pos[0]) && idList(opt.check).length) {
    const ids = idList(opt.check);
    updateState(dir, (s, tx) => {
      const r = need(s);
      const bad = ids.filter((k) => !r.checks?.[k]);
      if (bad.length) throw new Error(`${bad.join('、')} 不在待对照里，什么都没改。待对照：${Object.keys(r.checks || {}).join('、') || '无'}`);
      for (const k of ids) {
        if (pos[0] !== '没变' && /^U/.test(k) && !isSelf(s.decisions?.[k])) r.user = k;
        if (pos[0] === '没变' && r.checks[k].way) seeWay(r, r.checks[k].way);
        delete r.checks[k];
      }
      turnRound(s.coord, pos[0], ids.join('、'));
      tx.log({ type: 'round', action: 'check', ids, verdict: pos[0] });
    });
    console.log(`${ids.join('、')} 已对照：${pos[0]}`);
  } else die(usage);
}
const checkLines = (r, full) => {
  const open = Object.entries(r.checks || {});
  return open.length ? [...open.map(([k, c]) => `待对照 ${k}（${c.from}）｜${full ? c.text : questionPreview(c.text, `coord.round.checks['${k}']`)}`), `  ${checkUse(open.map(([k]) => k))}`] : [];
};
// decide --case 的值：“F1 退回：当时交上来的是什么”；没写方向的记进 directions/cases.md
function caseOf(dir, st, v) {
  const m = v.trim().match(new RegExp(`^(?:(F\\d+)[\\s，,：:]*)?(${VERDICTS.join('|')})\\s*[：:]\\s*([^]+)$`));
  if (!m) die(`--case 写成“F1 ${VERDICTS[1]}：当时交上来的是什么”，没有记账。F1 是哪个方向，还不属于哪个方向就不写；中间那个词是${VERDICTS.join('、')}之一`);
  if (m[1] && !st.directions?.[m[1]]) die(`没有方向 ${m[1]}，没有记账（crew direction 看有哪些）`);
  if (m[1] && !fs.existsSync(directionPath(dir, m[1]))) die(`方向页不见了，没有记账：${directionPath(dir, m[1])}。先找回来`);
  return { dir: m[1] || null, verdict: m[2], what: m[3], file: m[1] ? directionPath(dir, m[1]) : path.join(dir, 'directions', 'cases.md') };
}
// 实验报告的登记缺什么；不是实验、或齐了，返回空串
function experimentGaps(dir, st, id, rep) {
  const t = st.tasks[id];
  const flag = hasTable(dir) ? cardFlag(t) : null;
  if (flag === null || flag === false) return '';
  if (flag !== true) return `${flagIssue(t.card, flag)}。任务卡由上级改，用 crew ask 请上级补`;
  const files = readTable(dir);
  if (rep[EXP_SECTION] === undefined) return `任务卡标了是实验，报告里还没有“${EXP_SECTION}”一节（${t.report}）。把下面这段加在“## 结论”前面，逐项填：\n${experimentForm(files.pages)}`;
  const check = ({ records, groups }) => {
    const opt = { groups, known: knownIn(st, files) };
    const { issues, record } = recordOf(dir, id, t, opt);
    // 已交付、还没关闭的也算进来，免得两个互相取代的都交付了
    const waiting = Object.entries(st.tasks).filter(([k, x]) => k !== id && x.state === 'done' && !x.group && cardFlag(x) === true).map(([k, x]) => recordOf(dir, k, x, opt).record);
    const all = [...records, ...waiting, record];
    let links;
    // 程序块坏了就读不出旧标记：不拦交付，写表时会报错，修好后再查
    try { links = linksOf({ ...files, records: all }); } catch { links = linksOf({ overview: '', pages: new Map(), records: all }); }
    const loop = cycleOf(id, links);
    return loop ? [...issues, loop] : issues;
  };
  // 总表对过、没变，以前的组和取代关系表里都有，不用逐份重读。查出问题再从头查一遍，说法以报告为准
  if (same(dir, lookNow(dir, st))?.open === 0 && !check({ records: [], groups: [...files.pages.keys()] }).length) return '';
  const issues = check(tableRecords(dir, st, files));
  return issues.length ? `报告开头的“${EXP_SECTION}”没填好（${t.report}）：\n${issues.map((x) => `  ${x}`).join('\n')}` : '';
}
// 总表和报告对不上的地方，一直提醒到写齐为止
function tableWarnings(dir, st) {
  try {
    if (same(dir, lookNow(dir, st))) return [];
    const { problems, unwritten, stale } = planTable(dir);
    const files = stale.map(([f]) => path.relative(dir, f)).join('、');
    return [...problems.map((p) => `已关闭的实验没写进总表，${p.text}；补好后运行 crew table`),
      ...(stale.length ? [`实验总表和报告对不上${unwritten.length ? `，还没写齐的已关闭实验：${unwritten.join('、')}` : ''}（要更新 ${files}）。运行 crew table`] : [])];
  } catch (e) { return [`实验总表更新不了：${e.message}。改好后运行 crew table`]; }
}
function judgeOpen(s, id) {
  return Object.values(s.judgments || {}).some(j => j.to === id && j.state === 'open') ||
    Object.values(s.questions || {}).some(q => q.from === id && q.state === 'open');
}
function cmdJudge([op, ...args]) {
  const dir = crewDir();
  const who = me();
  if (/^J\d+$/.test(op) && !args.length) {
    const j = readState(dir).judgments?.[op];
    if (!j) die('没有这条裁决请求');
    console.log(`${op} ${j.from} → ${j.to}｜${j.text}`);
    for (const e of j.turns) console.log(`${e.by} ${e.at}｜${e.text}`);
    return;
  }
  const reply = op === '--reply';
  const again = op === '--again';
  const key = reply || again ? args.shift() : null;
  const text = (reply || again ? args : [op, ...args]).join(' ').trim();
  if (!text || (reply || again ? !/^J\d+$/.test(key) : op.startsWith('--'))) die('用法: crew judge "问题｜原件路径" 或 judge --reply/--again J编号 "内容"');
  const event = updateState(dir, (s, tx) => {
    const put = (e) => {
      tx.log({ type: 'judge', ...e, by: who });
      tx.post(e.to, `[crew ${who} ${e.action} ${e.key}]`, text);
      tx.done.push(() => console.log(`已登记 ${e.key} ${e.action}，用 crew judge ${e.key} 核对`));
      return e;
    };
    const id = s.judge;
    if (!id) throw new Error('项目未配置 --judge，照项目页约定询问上级或用户');
    const t = task(s, id);
    if (reply ? who !== id : who !== 'coord' && !isLead(s, who)) throw new Error('只有负责人或协调者可以提交，只有守门者可以答复');
    const at = nowIso();
    if (!key) {
      const k = nextId(s, 'J');
      (s.judgments ||= {})[k] = { from: who, to: id, text, state: 'open', at, turns: [] };
      return put({ key: k, to: id, action: '裁决请求' });
    }
    const j = s.judgments?.[key];
    if (!j || j.to !== id || (again && who !== j.from)) throw new Error('裁决编号或原请求方不符');
    if (reply && t.judged && t.judged !== key) throw new Error('跨议题先请协调会话轮换守门者');
    if (reply !== (j.state === 'open')) throw new Error('该议题已处理或仍在等答复，未重复登记');
    if (reply) t.judged = key;
    j.turns.push({ by: who, text, at });
    j.state = reply ? 'answered' : 'open';
    const to = reply ? (j.from !== 'coord' && !isLead(s, j.from) ? 'coord' : j.from) : id;
    return put({ key, to, action: reply ? 'AI 裁决' : '复议' });
  });
  if (!reply) {
    const r = readState(dir).tasks[event.to]?.rotation;
    if (r?.phase === 'asleep') switchRotation(dir, event.to, r.key, false, true);
  }
}
// 一件说不通的事一页 directions/F<n>.md，研究任务都要挂在一个方向上。状态和每次试的结果记在 crew.json 的 directions 里；
// 开始、放一放、停掉、卡住以后接着做，都要写是用户哪句话定的
const directionPath = (dir, f) => path.join(dir, 'directions', `${f}.md`);
const pageOf = (dir, f) => (fs.existsSync(directionPath(dir, f)) ? readPage(read(directionPath(dir, f))) : null);
const cardWay = (t) => (elsewhere(t) ? OFF : cardDirection(fs.existsSync(t.card) ? sections(read(t.card)) : {}));
// 这一轮算在哪个方向，按启动或重发开工包时核过的算（t.way），之后改卡不影响。有这条规则之前启动的任务没记，看现在的卡
const wayOf = (t) => t.way || cardWay(t);
const uNum = (u) => Number(String(u).slice(1));
// 开工后会改变任务做法的只有这几样：盯的数、自己那条猜测、约束。“试过什么”天天在加，不算
function directionBasis(dir, way) {
  return way.ids.length ? digest(way.ids.map((f) => { const p = pageOf(dir, f); return JSON.stringify([f, p?.number, p?.rules, p?.guesses.find((g) => g.id === way.guess)]); }).join('\n')) : null;
}
// 这张卡能不能启动；能就返回空串。marked：卡上标了是实验
function wayIssue(dir, st, id, way, marked) {
  const form = '做实验、分析结果、按一个猜测找论文的，写四行（方向、猜测、结果一、结果二，写法见卡里的注释）；写代码、审查、整理、带路线的只写“不涉及”；专门去找新方向的只写“找新方向”';
  if (way.state === 'absent') return `任务卡没有“## 方向”一节。${form}`;
  if (way.state === 'bad') return `任务卡“## 方向”一节没写好：${way.issues.join('；')}。\n${form}`;
  const gone = way.ids.filter((f) => !st.directions?.[f]);
  if (gone.length) return `没有方向 ${gone.join('、')}（crew direction 看有哪些；新的先 crew direction new <名称>）`;
  if (way.state !== 'ok') return marked ? '任务卡标了是实验，要挂在一个方向上，不能写“不涉及”或“找新方向”' : '';
  const d = st.directions[way.dir];
  if (d.state !== 'active') return `方向 ${way.dir} 现在是“${stateName(d)}”，不能开研究任务。用户说了要做，就 crew direction ${way.dir} --start --by U<n>`;
  // 上一轮就在验证这条猜测、没交付就断掉的，可以接着做完；交付过的再启动、在跑的换去验证别的猜测，都算新的一次
  const last = st.tasks[id];
  const again = last?.way?.dir === way.dir && last.way.guess === way.guess && !last.delivered;
  if (d.stuck && !again) return `方向 ${way.dir} 连着 ${MISSES} 次没答案，不能再开新任务，也不能让在跑的换猜测。${stuckHelp(st, way.dir)}`;
  const [g, dup] = (pageOf(dir, way.dir)?.guesses || []).filter((x) => x.id === way.guess);
  if (!g) return `方向页 ${directionPath(dir, way.dir)} 的“现在猜的原因”里没有${way.guess}`;
  if (dup) return `方向页 ${directionPath(dir, way.dir)} 里有两条${way.guess}，先改成不同的编号`;
  return g.out ? `方向 ${way.dir} 的${way.guess}已经排除了：${g.text}` : '';
}
function stuckHelp(st, f) {
  const d = st.directions[f]; const q = st.questions?.[d.q];
  const act = (u) => `crew direction ${f} --start、--pause 或 --stop，加 --by ${u}`;
  if (q?.state === 'open') return `已经问了用户（${d.q}）。用户定了以后先记账，再 ${act('U<n>')}`;
  if (q && uNum(q.answer) > d.stuck.u) return `用户已经答了 ${d.q}：照 ${q.answer} 说的 ${act(q.answer)}`;
  return `挑一次成功和一次失败的录像去问用户：crew direction ${f} --ask "哪里想不通" --good 文件 --bad 文件`;
}
const stuckText = (st, f) => `方向 ${f} 连着 ${MISSES} 次没答案（${st.directions[f].stuck.ids.join('、')}），先不开新任务，在跑的照常做完。${stuckHelp(st, f)}`;
// 负责人撤销或关闭：它带的方向转给协调会话。返回转了哪几个
function handOver(s, id) {
  const mine = Object.entries(s.directions || {}).filter(([, d]) => d.owner === id);
  for (const [, d] of mine) d.owner = 'coord';
  return mine.map(([f]) => f);
}
// 开工包：方向页列进必读；别的方向有自己的约束，碰到了要先读
function directionNote(dir, st, way) {
  const own = way.ids.map((f) => `- ${directionPath(dir, f)} —— 方向 ${f} 的页。${way.idea ? '先看“怪事”“只管这个方向的约束”“用户怎么说”，其余留到“最后查”再看' : '先看“试过什么”和“用户怎么说”，别重做、别再犯'}\n`).join('');
  if (way.state === 'ok') {
    const near = comparison(dir, st, way.dir, way.guess, true);
    return own + (near ? `- ${near}\n` : '');
  }
  const others = Object.keys(st.directions || {}).filter((f) => st.directions[f].state !== 'stopped' && !way.ids.includes(f) && pageOf(dir, f)?.rules);
  return own + (others.length ? `- 手上的事碰到下面哪个方向，就先读那一页的“只管这个方向的约束”，同样不得违反：${others.map((f) => `${f} ${st.directions[f].title}（${directionPath(dir, f)}）`).join('、')}\n` : '');
}
const directionRules = (dir, st, way) => way.ids.map((f) => [f, pageOf(dir, f)?.rules]).filter(([, r]) => r)
  .map(([f, r]) => `\n\n**只管方向 ${f}（${st.directions?.[f]?.title}）的约束，同样不得违反：**\n${r}`).join('');
// 往方向页写：先补上以前没写成的结果，再加这次的评价（没有就不加）
function writePage(dir, tx, f, d, said) {
  let text = read(directionPath(dir, f));
  for (const l of d.unwritten || []) text = appendTo(text, TRIED, l);
  tx.swap(directionPath(dir, f), said ? appendTo(text, SAID, said) : text);
  delete d.unwritten;
}
// 把交付的结果记进它的方向，和关闭写在同一次状态更新里（closeTask）。页写不上也照关、照记，那一行先存着，下次写这页时补
function recordTry(dir, s, tx, id, t) {
  const way = wayOf(t);
  if (way.state !== 'ok') return null;
  const f = way.dir; const d = s.directions?.[f];
  if (!d) return { msg: `没记进方向 ${f}：没有登记这个方向` };
  if (t.state !== 'done') return { msg: `没交付就关了，没有记进方向 ${f}` };
  let rep = {}; try { rep = sections(read(t.report)); } catch {}
  const now = readOutcome(rep['方向结果']);
  const got = now.issues.length ? t.delivered : now; // 交付后报告被改坏，就按交付时的记
  if (!got?.seen) return { msg: `没记进方向 ${f}：报告的“方向结果”没填好（${now.issues.join('；')}）` };
  const { seen, moved } = got;
  const line = `- ${localTime().slice(0, 10)} ${id}，${way.guess}：${seen}。${firstLine(rep['结论'])}｜那个数：${moved}｜${path.relative(dir, t.report)}`;
  const stuck = addTry(d, { id, run: t.starts || 1, guess: way.guess, seen, moved, at: nowIso() }, s.seq?.U || 0);
  if (s.version === 2) trimTries(d); // 全的在方向页“试过什么”和 log.jsonl 里
  (d.unwritten ||= []).push(line);
  let err = '';
  try { writePage(dir, tx, f, d); } catch (e) { err = `，但方向页没写上：${e.message}。下次写这一页时自动补：\n  ${line}`; }
  return { dir: f, seen, moved, stuck, msg: `结果已记进方向 ${f}（${seen}，那个数${moved}）${err}${stuck ? `\n  ${stuckText(s, f)}` : ''}` };
}
function allDirections(dir, st) {
  return directionTable(Object.entries(st.directions || {}).map(([id, d]) => ({
    id, d, page: pageOf(dir, id), running: Object.entries(st.tasks).filter(([, t]) => t.state !== 'closed' && !t.group && wayOf(t).dir === id).map(([k]) => k),
  })));
}
// --by 写的这条决定能不能用来改方向 x 的状态；不能就抛错。
// 不从原话的字眼猜用户同没同意：“别停，继续”和“停掉 F1，开始 F2”都会判反。没同意的，记账时用 --no 标明
function checkBy(s, x, uid) {
  const u = s.decisions?.[uid]; const q = s.questions?.[x.q];
  if (!u) throw new Error(`决定账本里没有 ${uid}。用户说的话先 crew decide 记账`);
  if (u.no) throw new Error(`${uid} 记的是用户没有同意。用户其实是选了放一放、换猜测或换方向的，另记一条：不带 --no，--scope 写明更正 ${uid}`);
  if (isSelf(u)) throw new Error(`${uid} 是代批，不是用户说的话；做哪几个方向、卡住以后怎么办，由用户定`);
  if (u.replacedBy) throw new Error(`${uid} 已被 ${u.replacedBy} 取代，用那一条`);
  if (q?.state === 'open') throw new Error(`${x.q} 用户还没答。答了先记账：crew decide "原话" --for ${x.q} --scope "…"`);
  // 一句话只管一次：上次改状态、卡住之前说的，都不能再拿来用
  const before = Math.max(x.after || 0, x.stuck?.u || 0);
  if (uNum(uid) <= before) throw new Error(`${uid} 是${x.stuck ? '卡住' : '上次改状态'}之前的话，要有用户新说的`);
  if (q && uNum(q.answer) > before && uid !== q.answer && !cardNumbers(u.scope).has(q.answer)) throw new Error(`${x.q} 的答复是 ${q.answer}，要用那一条。用户后来改了主意，就另记一条，--scope 写明更正 ${q.answer}`);
}
function comparison(dir, st, f, id, brief = false) {
  const page = pageOf(dir, f);
  const guess = page?.guesses.find(g => g.id === id);
  if (!guess) {
    if (brief) return '';
    throw new Error(`方向 ${f} 没有 ${id}`);
  }
  const related = relatedGuesses(page.guesses.filter(g => g.id !== id), guess.text);
  const lines = [];
  if (guess.out) lines.push(`${f} ${id} 已排除，不能按原编号启动。`);
  for (const g of related) {
    const note = g.change ? `已写明复查条件“${g.change}”，请核实新证据是否改变前提。`
      : '条件相同就先查旧结果，换名称没有增加证据。';
    lines.push(`相近旧证据 ${g.id} ${g.text.slice(0, 150)}。${note}`);
  }
  if (brief) return lines.join(' ');
  if (!related.length) lines.push('未匹配到相近旧猜测，仍需核对方向页“试过什么”。');
  for (const file of [directionPath(dir, f), directionPath(dir, 'cases')]) {
    if (!fs.existsSync(file)) continue;
    const cases = linkedCases(read(file), st.decisions).slice(-3);
    if (cases.length) lines.push(`${file} 最近判例，适用范围请核对 DECISIONS.md`, ...cases);
  }
  lines.push('只提供线索。列出旧证据、改变的条件和区分新旧解释的检验，不据此授权。');
  return lines.join('\n');
}
function cmdDirection(argv) {
  const { pos, opt } = parse(argv, ['start', 'pause', 'stop']);
  const usage = '用法: crew direction；crew direction new <名称>；crew direction F<n> --start|--pause|--stop --by U<n> [--owner <ID|coord>]；crew direction F<n> --ask "哪里想不通" --good 文件 --bad 文件';
  const keys = Object.keys(opt);
  const dir = crewDir();
  const st = readState(dir);
  const who = me();
  if (!pos.length) {
    if (keys.length) die(usage);
    console.log(Object.keys(st.directions || {}).length ? allDirections(dir, st) : '还没有方向。建一个：crew direction new <名称>');
    return;
  }
  if (opt.compare !== undefined) {
    if (pos.length !== 1 || keys.length !== 1 || !/^F\d+$/.test(pos[0]) || !/^猜\d+$/.test(opt.compare)) die('用法: crew direction F<n> --compare 猜<n>');
    if (!st.directions?.[pos[0]]) die(`没有方向 ${pos[0]}`);
    console.log(comparison(dir, st, pos[0], opt.compare));
    return;
  }
  if (who !== 'coord' && !isLead(st, who)) die('只有协调会话和路线负责人能建方向、改方向；把想法发给上级');
  if (pos[0] === 'new') {
    const title = pos.slice(1).join(' ').trim();
    if (!title || keys.length) die(usage);
    const f = updateState(dir, (s, tx) => {
      const k = nextId(s, 'F');
      if (fs.existsSync(directionPath(dir, k))) throw new Error(`${directionPath(dir, k)} 已经有了，但没登记过；先挪走再建`);
      (s.directions ||= {})[k] = { title, state: 'queued', owner: who, createdAt: nowIso(), tries: [] };
      tx.swap(directionPath(dir, k), tpl('direction.md', { ID: k, TITLE: title }));
      tx.log({ type: 'direction-new', id: k, by: who, title });
      return k;
    });
    console.log(`${f} 建好了，先排队：${directionPath(dir, f)}\n写好这一页再给用户看；用户说了要做，运行 crew direction ${f} --start --by U<n>`);
    return;
  }
  const f = pos[0];
  const d = st.directions?.[f];
  if (!d) die(`没有方向 ${f}（crew direction 看有哪些）`);
  const to = ['start', 'pause', 'stop'].filter((k) => opt[k]);
  if (pos.length > 1 || keys.some((k) => !['start', 'pause', 'stop', 'by', 'owner', 'ask', 'good', 'bad'].includes(k))) die(usage);
  if (opt.owner && opt.owner !== 'coord' && !isLead(st, opt.owner)) die(`${opt.owner} 不是在任的路线负责人，不能带方向`);
  if (opt.ask !== undefined) {
    if (keys.length !== 3 || !opt.good || !opt.bad || !opt.ask.trim()) die(usage);
    const files = [opt.good, opt.bad].map((x) => path.resolve(x));
    for (const x of files) if (!fs.existsSync(x) || !fs.statSync(x).isFile() || !fs.statSync(x).size) die(`打不开，或者是空的：${x}`);
    if (files[0] === files[1]) die('成功的和失败的要是两次');
    const text = `方向 ${f}（${d.title}）${d.stuck ? `连着 ${MISSES} 次没答案` : '想不通'}：${opt.ask.trim()}｜成功的一次 ${files[0]}｜失败的一次 ${files[1]}｜看完请定：换个猜测、放一放，还是换方向`;
    const qid = askUser(dir, st, who, text, '', (s, k) => {
      const x = s.directions[f];
      if (s.questions[x.q]?.state === 'open') throw new Error(`已经问过了：${x.q}，等用户回答`);
      x.q = k;
    });
    console.log(`用户选了哪个都这样记：crew decide "原话" --for ${qid} --scope "${f} 换猜测"（或放一放、换方向）。选放一放也是答复，不加 --no。`);
    return;
  }
  if (opt.good || opt.bad || to.length > 1 || (!to.length && (opt.by || !opt.owner)) || (to.length && !opt.by)) die(usage);
  const uid = to.length ? opt.by : null;
  let note = '';
  updateState(dir, (s, tx) => {
    const x = s.directions[f];
    if (uid) {
      checkBy(s, x, uid);
      if (to[0] === 'start') {
        const page = pageOf(dir, f);
        if (!page) throw new Error(`没有方向页 ${directionPath(dir, f)}`);
        if (page.issues.length) throw new Error(`方向页还没写好（${directionPath(dir, f)}）：${page.issues.join('；')}`);
        const busy = Object.entries(s.directions).filter(([k, v]) => k !== f && v.state === 'active').map(([k, v]) => `${k} ${v.title}`);
        if (busy.length >= LIMIT) throw new Error(`已经有 ${busy.length} 个方向在做（${busy.join('、')}），最多 ${LIMIT} 个。先请用户定放下哪个`);
        const guess = digest(page.guessText);
        // 开始它的那条决定（--by）记账时已经对照过本轮卡
        if (mainAgent(s) && (opt.owner || x.owner) === 'coord') seeWay(s.coord.round, { state: 'ok', dir: f });
        if (x.guess === guess) note = '\n  提醒：“现在猜的原因”和上次开始时一样。用户定的是换个猜测的话，先改方向页，再派任务';
        Object.assign(x, { since: nowIso(), guess });
      }
      Object.assign(x, { state: { start: 'active', pause: 'paused', stop: 'stopped' }[to[0]], by: uid, after: s.seq.U });
      delete x.q; delete x.stuck;
    }
    if (opt.owner) x.owner = opt.owner;
    tx.log({ type: 'direction', id: f, by: who, ...(uid ? { to: to[0], u: uid } : {}), ...(opt.owner ? { owner: opt.owner } : {}) });
    if (opt.owner && opt.owner !== who) tx.post(opt.owner, `[crew 方向 ${f}]`, `由你带：${d.title}｜${directionPath(dir, f)}｜先读这一页，内容由你维护`);
  });
  const now = readState(dir);
  const running = Object.entries(now.tasks).filter(([, t]) => t.state !== 'closed' && !t.group && wayOf(t).dir === f).map(([k]) => k);
  console.log(`${f} ${d.title}：${stateName(now.directions[f])}，负责人 ${now.directions[f].owner}${uid && to[0] !== 'start' && running.length ? `\n  还有任务在跑：${running.join('、')}，要停就逐个告诉它们` : ''}${note}`);
}
function cmdMainline() {
  const dir = crewDir();
  const { coord, decisions } = whole(readState(dir)); // 用户最近说的可能已经单独存了
  console.log(mainlineText(projectFor(dir, null).secs, coord, decisions));
}

// ---------- 接到 crew 上 ----------
function spawn({ id, opt, who, parent, role }) {
  if (!opt.judge) return {};
  if (opt.clean) die('守门者要看得到方向和以前的裁决，不能用 --clean');
  if (opt.kind !== undefined && opt.kind !== 'review') die(`守门者固定是 review，不能写成 ${opt.kind}，没有启动。去掉 --kind 重试`);
  if (who !== 'coord' || parent !== 'coord' || role || !opt.readonly || opt.dir || opt.gpu || opt.allow) die('守门者只能由协调会话用 --readonly 独立派出，不兼任负责人、不分 GPU 或特许');
  return { kind: 'review', noGrants: '守门者不带特许', fresh: true, entry: { judge: true }, view: (s) => ({ ...s, judge: id }),
    check(s) {
      const now = s.judge || Object.keys(s.launching || {}).find((k) => s.launching[k].judge);
      if (now && now !== id) throw new Error(`已有守门者 ${now}`);
    } };
}
function spawnCard({ dir, st, id, prev, card, cardPath, opt, role }) {
  const flag = hasTable(dir) ? experimentFlag(card) : false;
  const way = cardDirection(card);
  const oldCard = !!prev && !prev.way && way.state === 'absent'; // 有方向规则之前启动过的任务：接续时只提醒
  const marked = experimentFlag(card) === true;                  // 没有总表的项目，卡里写了是实验也算
  const bad = (s) => (oldCard ? '' : wayIssue(dir, s, id, way, marked));
  return {
    missing: flag === '' ? ['是不是实验'] : [],
    issue: bad(st) || (opt.clean && way.state === 'ok' && `挂在方向 ${way.dir} 上的任务要先读方向页，和 --clean 只给任务材料冲突。独立做的写“不涉及”，结果由你记回方向页；要挂方向就去掉 --clean`) || (flag === 'bad' ? '任务卡“是不是实验”一节以“是”或“不是”开头' : ''),
    way, rec: oldCard ? {} : { way: keepWay(way) },
    check(s) { const late = bad(s); if (late) throw new Error(`${late}（${cardPath}）`); },
    warn: (after, mode) => [
      wrongJudge(dir, after) === id && wrongJudgeText(after, id),
      mode !== 'readonly' && roleOf({ st: after, id, role, way }) === 'idea' && '任务卡写的是提想法或找新方向，按叩门人发了开工包；叩门人只读，应该加 --readonly',
      flag === null && `任务卡没有“## 是不是实验”一节，按不是处理，不会写进实验总表；是实验就补上这一节写“是”，再 crew rebrief ${id}`,
      oldCard && `任务卡没有“## 方向”一节，结果不会记进任何方向。是做实验、分析结果的任务，就照 ${path.join(HERE, 'templates', 'task-direction.md')} 补上，再 crew rebrief ${id}`,
    ].filter(Boolean),
  };
}
function brief({ dir, st, id, info, card, kind, crew }) {
  const way = wayOf(info);
  const need = info.handoff ? { ...way, ids: info.handoff.ids } : way;
  const lead = info.role === 'lead';
  const d = way.state === 'ok' && st.directions?.[way.dir];
  return {
    intro: kind === 'judge' ? tpl('brief-judge.md', { CREW: crew, IDEAS: ideaFile() })
      : kind === 'idea' ? tpl('brief-idea.md', { WHAT: ideaOf(way), IDEAS: ideaFile() })
      : lead && wrongJudge(dir, st) === id ? `\n${selfJudge(crew)}\n` : '',
    only: kind === 'idea' ? /^(目标|已作废)/ : null, rest: '其余各节写完想法、到“最后查”再按需看',
    reads: directionNote(dir, st, need) + tableNote(dir),
    rules: directionRules(dir, st, need),
    report: hasTable(dir) && experimentFlag(card) === true
      ? `   - 本任务是实验：报告开头要有“${EXP_SECTION}”一节，${FIELDS.join('、')}逐项填。缺项 crew done 不让交付；crew close 会把它写进实验总表（换行并成一行，半角竖线换成全角，其余不改），旧结论被你取代的，旧行会标出来；\n` : '',
    notes: d ? tpl('brief-direction.md', { ID: way.dir, TITLE: d.title, GUESS: way.guess, QUESTION: pageOf(dir, way.dir)?.question || '见方向页。', CREW: crew }) : '',
    lead: lead ? tpl('brief-lead.md', { ID: id, CREW: crew, IDEAS: ideaFile(), DIG: digFile() }) : '',
    writes: lead ? `${path.join(dir, 'directions')}/ 里自己负责的方向页` : '',
  };
}
function handoff(dir, s, id) {
  const ids = [...new Set([...wayOf(s.tasks[id]).ids, ...Object.keys(s.directions || {}).filter((f) => s.directions[f].owner === id)])];
  const refs = ids.map((f) => {
    const d = s.directions?.[f];
    if (!d) throw new Error(`交接方向 ${f} 缺少登记，请核对原任务`);
    return [f, d.owner, d.state, fingerprint(directionPath(dir, f))];
  });
  return { ids, refs };
}
function retarget(dir, s, id, how) {
  const t = s.tasks[id];
  if (how === 'rebrief' && t.state === 'done' && t.way && !elsewhere(t) && !sameWay(cardWay(t), t.way)) throw new Error(`${id} 已经交付，结果是按“${wayName(t.way)}”交的。要改挂方向就 crew reopen ${id} "原因"，会一起重写开工包`);
  const to = newWay(dir, s, id);
  if (to?.held) return { held: wayHeld(to.held) };
  if (to === t.way) return {};
  t.way = to;
  return { changed: '任务卡的“方向”一节改了' };
}
function discuss({ dir, st, init, card, cardPath, askFirst }) {
  const from = init === 'coord' ? null : st.tasks[init];
  const ids = [...new Set([...named(uncomment(read(cardPath)), '方向'), ...(from ? wayOf(from).ids : [])])].filter((f) => st.directions?.[f]);
  const way = { state: 'off', issues: [], ids };
  const starter = from && roleOf({ st, id: init, role: from.role, way: wayOf(from) });
  const ideas = askFirst || ids.length > 0 || !!starter
    || /想法|idea|问法|猜测|新方向/i.test([read(cardPath).split('\n')[0], findSection(card, '议题'), findSection(card, '要产出')].join('\n'));
  return { way, sections: ideas ? ['想法这条线'] : [], reads: directionNote(dir, st, way) + tableNote(dir), rules: directionRules(dir, st, way) };
}
function done({ dir, st, id, t, rep }) {
  if (loose(t)) die(`任务卡标了是实验，却没有挂方向（${t.card}），结果没处记。用 crew ask 请上级把“方向”一节写好，再 crew rebrief ${id}`);
  if (t.way && !sameWay(cardWay(t), t.way)) die(`任务卡的“方向”一节和开工时对不上（${t.card}）：开工时是“${wayName(t.way)}”，现在是“${wayName(cardWay(t))}”。用 crew ask 请上级改回去；确实要改的，上级改好卡再 crew rebrief ${id}`);
  const way = wayOf(t);
  const got = way.state === 'ok' ? readOutcome(rep['方向结果']) : null;
  const wayGap = !got?.issues.length ? ''
    : rep['方向结果'] === undefined ? `任务卡挂在方向 ${way.dir} 上，报告里还没有“方向结果”一节（${t.report}）。把下面这段加在“## 结论”前面，逐项填：\n${tpl('report-direction.md', { ID: way.dir })}`
    : `报告的“方向结果”没填好（${t.report}）：${got.issues.join('；')}`;
  return {
    gaps: [experimentGaps(dir, st, id, rep), wayGap].filter(Boolean).join('\n'),
    ...(got && !wayGap ? { delivered: { seen: got.seen, moved: got.moved }, note: `｜方向 ${way.dir} ${way.guess}：${got.seen}，那个数${got.moved}` } : {}),
  };
}
function close(dir, s, tx, id, t) {
  if (s.judge === id) {
    if (judgeOpen(s, id)) throw new Error('还有未决裁决或用户问题，不能关闭守门者');
    delete s.judge;
  }
  if (t.group) return {};
  const tried = recordTry(dir, s, tx, id, t);
  const ways = t.role === 'lead' ? handOver(s, id) : [];
  let rethink = '';
  if (tried?.stuck) {
    const { owner } = s.directions[tried.dir];
    if (mainAgent(s) && owner === 'coord') {
      if (strict(s)) requireRotation(s.coord, 'rethink', `${tried.dir} 连着 ${MISSES} 次没答案，须独立重评`, nowIso());
      else rethink = '想换个没有旧判断的会话重新想，就 crew rotate coord --due rethink';
    }
    const to = isLead(s, owner) ? owner : 'coord';
    if (to !== me()) tx.post(to, `[crew ${tried.dir} 卡住]`, stuckText(s, tried.dir));
  }
  const { round, rotationDue } = s.coord;
  const live = mainAgent(s) && round && !rotationDue;
  if (live) round.closed = (round.closed || 0) + 1;
  const flag = hasTable(dir) ? cardFlag(t) : false;
  // 关的不是实验，表不用动：原来对过的接着算对过。是实验就先作废，写齐了再记
  const was = hasTable(dir) ? same(dir, lookNow(dir, s)) : null; const plain = !flag && flag !== '';
  if (hasTable(dir) && !plain) forget(dir);
  return {
    fields: hasTable(dir) && t.state !== 'done' ? { undelivered: true } : {},
    events: tried?.seen ? [{ type: 'direction-try', id, direction: tried.dir, seen: tried.seen, moved: tried.moved }] : [],
    text: [tried?.msg, rethink, ways.length && `它带的方向 ${ways.join('、')} 转给协调会话；重新启动后还由它带，就 crew direction ${ways[0]} --owner ${id}`].filter(Boolean).join('\n  '),
    after() {
      if (was && plain) mark(dir, plusOne(was, id, t));
      if (hasTable(dir)) tableOnClose(dir, id, flag, was);
      if (live) console.log(`  ${roundLine(round)}。答完了就 ${ANSWER_USE}，没答完接着做${round.closed >= 3 ? `\n  这一轮已经关了 ${round.closed} 个任务还没答完。回头看主线：剩下的事真能推进${round.main || '主线'}吗？不能就就此收住，如实写答到哪` : ''}`);
    },
  };
}
function decide({ dir, st, who, opt, quote, self }) {
  if (opt.rotate !== undefined) die('--rotate 已改成 --round 变了 或 --round 重评，没有记账');
  if (opt.round !== undefined && (who !== 'coord' || !ROUND.includes(opt.round))) die(`只有主会话记新决定时写 --round ${ROUND.join('|')}，没有记账`);
  if (self && (opt.case !== undefined || opt.round !== undefined)) die('--self 是你自己批的，不能带 --case、--round，没有记账');
  const judged = opt.case === undefined ? null : caseOf(dir, st, opt.case);
  // 换问法、退回某个方向，本来就要独立重评。本轮卡强制的项目直接登记，别的项目只提醒
  const back = mainAgent(st) && (judged?.verdict === '换问法' || (!!judged?.dir && judged.verdict === '退回'));
  const redo = back && strict(st);
  const verdict = redo ? '重评' : opt.round;
  if (verdict === '没变' && !st.coord.round) die(`还没有本轮卡，没有可对照的，没有记账。去掉 --round；要开新工作先 ${ROUND_USE}`);
  if (strict(st) && mainAgent(st) && st.coord.round && !st.coord.rotationDue && !verdict && !(self && who === 'coord')) {
    die(`没有记账。先对照本轮卡，再加 --round ${ROUND.join('|')}\n  ${roundLine(st.coord.round)}\n  没变：还在答这个问题。变了：要答的问题、或怎样算答完，换了。重评：问题没换，但要抛开现在的判断重新想`);
  }
  if (who === 'coord' && !judged && !verdict) return null;
  const what = judged ? `${judged.dir || ''}${judged.verdict}` : '';
  return {
    apply(s, tx, k, { scope }) {
      if (judged) {
        const line = caseLine({ ...judged, quote, uid: k });
        if (judged.dir) writePage(dir, tx, judged.dir, s.directions[judged.dir], line);
        else tx.swap(judged.file, appendTo(fs.existsSync(judged.file) ? read(judged.file) : tpl('cases.md', {}), SAID, line));
      }
      if (s.coord.round && ['变了', '重评'].includes(verdict) && !self) s.coord.round.user = k;
      turnRound(s.coord, verdict, redo ? `${k} ${what}` : k);
      // 别的窗口记的决定，记的人看不到主会话在答什么：交给主会话对照
      const held = who !== 'coord' && !!s.coord.round && !s.coord.rotationDue;
      if (held) (s.coord.round.checks ||= {})[k] = { from: who, text: `「${quote}」范围：${scope}${what ? `｜${what}` : ''}` };
      return {
        log: { ...(verdict ? { round: verdict } : held ? { round: '待对照' } : {}), ...(judged ? { case: judged.verdict, ...(judged.dir ? { direction: judged.dir } : {}) } : {}) },
        what, toCheck: held ? `｜看它改没改本轮的问题：${checkUse([k])}` : '',
      };
    },
    done: (judged ? `\n也记进了 ${judged.file} 的“${SAID}”。` : '') + (back && !redo ? '\n想抛开现在的判断重新想，就 crew rotate coord --due rethink。' : ''),
  };
}
const openJudgments = (st) => Object.entries(st.judgments || {}).filter(([, j]) => j.state === 'open');
function pending(st, id) {
  const { round } = st.coord;
  return {
    head: [
      ...(id === 'coord' && round ? [roundNow(st.coord), ...checkLines(round)] : []),
      ...openJudgments(st).filter(([, j]) => [j.from, j.to, 'coord'].includes(id)).map(([k, j]) => `${k} 待裁决 ${j.from} → ${j.to}｜${questionPreview(j.text, `judgments.${k}.text`)}`),
    ],
    tail: Object.entries(st.directions || {}).filter(([, d]) => d.owner === id).map(([k, d]) => `${k} 负责方向｜${d.title}｜${stateName(d)}`),
  };
}
function status(dir, st) {
  const { round } = st.coord;
  return {
    head: st.judge ? [`守门者 ${st.judge}｜待裁决 ${openJudgments(st).map(([k]) => k).join('、') || '无'}`] : [],
    body: Object.keys(st.directions || {}).length ? [`${allDirections(dir, st)}\n`] : [],
    coord: round ? [roundNow(st.coord), ...checkLines(round)] : [],
  };
}
function warnings(dir, st) {
  const wrong = wrongJudge(dir, st);
  return [...(wrong ? [wrongJudgeText(st, wrong)] : []), ...(hasTable(dir) ? tableWarnings(dir, st) : [])];
}
// 接管后先看主线；没有这一节、也没写过本轮卡的项目不提
function coordTaken(dir, st) {
  const { secs } = projectFor(dir, null);
  const { round, suggest } = st.coord;
  if (!strict(st) && !round && !mainQuestions(secs).length) return {};
  const head = `${QUESTIONS}：\n${mainlineBrief(secs, st.coord)}\n${round ? `本轮卡接着用。${roundLine(round)}\n` : ''}`;
  if (!strict(st)) return { head };
  return { head, next: `${round ? '' : `上一轮已结束。从主线待答问题里选现在最该答的一条，不要顺着上一任的最后一步往下做。开新工作前先写本轮卡：${ROUND_USE}\n`}${suggest ? '上一任另留了建议，还没被采纳；写好本轮卡后会告诉你在哪。\n' : ''}用户交代过、还没做的事，这一轮就做，不用等用户再催；它不算本轮要回答的主线问题，除非它本身能回答那个问题。本轮问题要选不等用户说话也能答的。接管后先别停：停下来等消息之前，要已经派出至少一个不靠用户就能往前走的主线任务；只有等用户开口的任务在跑，不算。主线剩下的事都要用户定时，说清在等什么再停下，不硬造任务。缺下载、训练、用卡这类资源的自己批；只有要改主线才问用户。` };
}
function coordRules({ dir, st, crew }) {
  return tpl('rules-coord.md', { CREW: crew, MAINLINE: mainlineBrief(projectFor(dir, null).secs, st.coord), BOOK: path.join(HERE, '..', 'references', 'coord-research.md'), IDEAS: ideaFile(),
    ROUND: tpl(strict(st) ? 'rules-round.md' : 'rules-round-free.md', { CREW: crew }) });
}
// 登记成这个方法：项目页补上扩展要用的小节。按旧记录认出来的项目本来就有，只把强制的本轮卡固定下来
function enable(dir, s, tx, { implied }) {
  if (implied) { s.coord.roundMode = 'strict'; return ''; }
  const page = path.join(dir, 'PROJECT.md');
  if (fs.existsSync(page) && findSection(projectFor(dir, null).secs, QUESTIONS) == null) tx.append(page, `\n${tpl('project.md', {})}`);
  return `项目页末尾加了“${QUESTIONS}”一节，先从目标里拆出 3–5 个问题。本轮卡现在不强制；要“没写本轮卡不能开新工作”，就 crew round --require on。\n实验总表要先建 ${overviewPath(dir)} 才启用。规则见 ${path.join(HERE, '..', 'references', 'coord-research.md')}`;
}
function leaveIssue(s) {
  const open = Object.entries(s.directions || {}).filter(([, d]) => d.state !== 'stopped').map(([f]) => f);
  const judged = openJudgments(s).map(([k]) => k);
  if (open.length) return `方向 ${open.join('、')} 还没停掉，换了方法就没人管它们。请用户定了再 crew direction F<n> --stop --by U<n>`;
  return judged.length ? `裁决 ${judged.join('、')} 还没答复，答了再换` : '';
}

return {
  commands: { direction: cmdDirection, round: cmdRound, mainline: cmdMainline, judge: cmdJudge, table: cmdTable },
  flags: { spawn: ['--judge'], decide: ['--case', '--round', '--rotate'], rotate: ['--sleep'] },
  usage: fill(path.join(HERE, 'templates', 'usage.txt'), { LIMIT }).trimEnd(),
  looks: (cmd, args) => cmd === 'mainline' || (cmd === 'judge' && isCheck(args)),
  startsWork,
  guard(s, cmd) { if (strict(s)) guardRound(s.coord, cmd); },
  role: roleOf, ownSections,
  coordRules,
  wayOf, basis: directionBasis, basisName: '方向页',
  cardForm: (dir) => tpl('task-direction.md', {}) + (hasTable(dir) ? `\n${tpl('task-experiment.md', {})}` : ''),
  spawn, spawnCard, dispatch: dispatchFor,
  registered(s, key, L) { if (L.judge) s.judge = key; },
  reportForm: ({ dir, card, way }) => (hasTable(dir) && experimentFlag(card) === true ? `${experimentForm(readPages(dir)).trimEnd()}\n\n` : '') + (way.state === 'ok' ? tpl('report-direction.md', { ID: way.dir }) : ''),
  brief, retarget, discuss, done, close,
  leadIssue: (st, id) => (st.judge === id ? '守门者独立于路线负责人' : ''),
  leadNote: (dir, st, id) => (wrongJudge(dir, st) === id ? wrongJudgeText(st, id) : ''),
  leadOff(s, id) {
    const mine = handOver(s, id);
    return mine.length ? { log: { directions: mine }, toOwner: `方向 ${mine.join('、')} 改由协调会话带`, toCoord: `方向 ${mine.join('、')} 转给你了。` } : {};
  },
  rotateOps: { '--sleep': parkJudge },
  handoff,
  handoffIssue: (t) => (t.way && !sameWay(cardWay(t), t.way) ? '任务卡上的方向已变，轮换不能更改任务归属，请恢复原卡后核对' : ''),
  mayWake: (s, id) => s.judge === id && judgeOpen(s, id),
  accepted(t) { delete t.judged; },
  coordStage(st) { const r = st.coord.round; return r ? `本轮卡要写明${roundLine(r)}${r.answer ? `｜答案：${r.answer}` : ''}答到哪一步` : ''; },
  coordAccepted(s) { if (s.coord.rotationDue) endRound(s.coord, nowIso()); },
  coordTaken,
  focusUse: (st) => (strict(st) ? ROUND_USE : ''),
  firstLook: (crew) => `先运行 ${crew} mainline 看主线。`,
  decide,
  mustAskUser: (st, qs) => qs.filter((k) => Object.values(st.directions || {}).some((d) => d.q === k)),
  pending, status, warnings,
  next: (st) => ({ judge: openJudgments(st).map(([k]) => k) }),
  nextText: { judge: '等守门者裁决' },
  json: (dir, st) => ({
    judge: st.judge || null,
    directions: Object.entries(st.directions || {}).map(([id, d]) => ({ id, title: d.title, state: d.state, stuck: !!d.stuck, owner: d.owner, tries: triesOf(d), page: directionPath(dir, id) })),
    judgments: openJudgments(st).map(([id, j]) => ({ id, from: j.from, to: j.to, text: j.text })),
  }),
  coordJson: (coord) => ({ round: coord.round ? { question: coord.round.question, done: coord.round.done } : null }),
  taskJson: (t) => ({ direction: t.way?.dir ? { id: t.way.dir, guess: t.way.guess } : null }),
  enable, leaveIssue,
};
};
