// 纯函数：解析 tmux 截屏和 markdown，便于单测。

// » 是 Codex ultra 档的提示符。它只认顶格的：输入框续行总有缩进，缩进后的 » 多半是草稿里的引号
const PROMPT_CHARS = '❯›»>';
const PROMPT_LINE = /^(\s*[❯›>]|»)(\s|$)/; // \s 含不换行空格
// 宁可多认：误认只是让消息晚一点送；漏认会把消息打进对话框，被当成用户的回答（2026-12-16 讨论完成通知被打进 Claude 的提问框）
const DIALOG_RE = /Enter to confirm|↑\/↓ (to )?Navigate|enter Confirm|enter continue|enter to (select|submit)|esc to cancel|Press enter to continue|Do you trust|Trust this folder\?/i;
const BUSY_RE = /esc to interrupt/i;
// agy 生成时底栏左边是 “esc to cancel”，右边隔一大段空白是模式和模型（2026-12-19 实测）。这是忙，不是对话框；
// 只认这种独占一行的样子，Claude 对话框里 “· esc to cancel” 那种照旧算对话框
const AGY_BUSY_LINE = /^\s*esc to cancel(\s{3,}\S.*)?\s*$/i;

export function stripAnsi(s) {
  return s.replace(/\x1b\][^\x07]*\x07/g, '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
}

export function lastLines(s, n) {
  const lines = s.replace(/\s+$/, '').split('\n');
  return lines.slice(-n).join('\n');
}

// 对话框的按键提示总在屏幕最底部；只看最后几行非空行，免得正文里恰好出现这些字（比如在讨论对话框本身）被误认
export function hasDialog(plain) {
  const tail = plain.split('\n').filter((l) => l.trim() && !AGY_BUSY_LINE.test(l)).slice(-6).join('\n');
  return DIALOG_RE.test(tail) || /enter select · esc back\s*$/i.test(tail);
}

// Codex 0.180.0 的 /new。只认屏幕末尾的完整菜单，窄窗口会折行或省去两项的说明。
// /fork、移除工作树、选择已移到第二项等情况均留给用户处理。
export function codexCurrentWorktree(plain) {
  const tail = lastLines(plain, 16).split('\n').map(s => s.trim()).filter(Boolean);
  const start = tail.findLastIndex(s => s.startsWith('Where should'));
  if (start < 0) return false;
  const menu = tail.slice(start).join(' ').replace(/\s+/g, ' ');
  return /^Where should the new conversation run\? › 1\. Use current Git worktree(?: Keep using the current working directory)? 2\. Create new Git worktree(?: Create a separate checkout of this repository in another directory)? enter select · esc back$/.test(menu);
}

export function dialogClosableByEsc(plain) {
  return /Esc to close|esc to dismiss/i.test(lastLines(plain, 25));
}

export function isBusy(plain) {
  const tail = lastLines(plain, 10);
  return BUSY_RE.test(tail) || tail.split('\n').some((l) => AGY_BUSY_LINE.test(l));
}

function applySgr(state, params) {
  const p = params === '' ? ['0'] : params.split(';');
  for (let i = 0; i < p.length; i++) {
    const v = p[i];
    if (v === '0' || v === '') { state.dim = false; state.fg = false; }
    else if (v === '2') state.dim = true;
    else if (v === '22') state.dim = false;
    else if (v === '39') state.fg = false;
    else if (v === '38') { state.fg = true; i += p[i + 1] === '5' ? 2 : 4; }
    else if (v === '48') { i += p[i + 1] === '5' ? 2 : 4; }
    else if (/^(3[0-7]|9[0-7])$/.test(v)) state.fg = true;
  }
}

// 输入框里用户真正打的字（默认样式的字符）。占位提示是暗色或灰色，会被忽略。
// 返回 null 表示没找到输入行。
export function inputText(escText) {
  const lines = escText.replace(/\s+$/, '').split('\n');
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 20); i--) {
    const plain = stripAnsi(lines[i]);
    if (!PROMPT_LINE.test(plain)) continue;
    const state = { dim: false, fg: false };
    const re = /\x1b\[([0-9;]*)m|\x1b\[[0-9;?]*[A-Za-z]|([\s\S])/g;
    let seenPrompt = false;
    let out = '';
    let m;
    while ((m = re.exec(lines[i]))) {
      if (m[1] !== undefined) { applySgr(state, m[1]); continue; }
      if (m[2] === undefined) continue;
      if (!seenPrompt) { if (PROMPT_CHARS.includes(m[2])) seenPrompt = true; continue; }
      if (!state.dim && !state.fg) out += m[2];
    }
    return out.replace(/[\s ]+/g, ' ').trim();
  }
  return null;
}

// 整个输入框确实是空的才返回 true，比 inputText 严：第一行空、下面有字，框没画全，找不到框，都返回 false。
// Claude 和 Codex 的输入框夹在屏幕最后两条横线之间，占位提示是暗色（2026-12-30 看过 15 个真窗口）。
// 只认顶格的横线：草稿里粘贴来的横线在续行里，前面总有缩进
// agy（2026-12-30 看过真窗口）：提示符是 >，占位提示带颜色而不是暗色，草稿是默认颜色；有后台任务时输入框下面还多一个面板、
// 多一条横线，所以取最后一个以提示符开头的框。以 ! 开头时提示符会换掉，认不出就算不空
export function boxEmpty(escText, agent = '') {
  const agy = agent === 'agy';
  const box = ruledBox(screenLines(escText, agy), agy);
  return !!box && !loudText(box, agy).trim();
}

// 每行的全部文字 plain，和其中真正打的字 loud（不算占位提示）
function screenLines(escText, agy) {
  const lines = [{ plain: '', loud: '' }];
  const state = { dim: false, fg: false };
  const re = /\x1b\[([0-9;]*)m|\x1b\[[0-9;?]*[A-Za-z]|([\s\S])/g;
  for (const m of escText.replace(/\x1b\][^\x07]*\x07/g, '').matchAll(re)) {
    if (m[1] !== undefined) applySgr(state, m[1]);
    else if (m[2] === '\n') lines.push({ plain: '', loud: '' });
    else if (m[2] !== undefined) { const l = lines[lines.length - 1]; l.plain += m[2]; if (!state.dim && !(agy && state.fg)) l.loud += m[2]; }
  }
  return lines;
}

const ruleRows = (lines) => lines.flatMap((l, i) => (/^[─━]{10,}/.test(l.plain) ? [i] : []));

function ruledBox(lines, agy) {
  const rules = ruleRows(lines);
  if (agy) while (rules.length > 2 && !/^>/.test(lines[rules.at(-2) + 1].plain)) rules.pop();
  const [top, bottom] = rules.slice(-2);
  if (bottom === undefined) return null;
  // Codex 不画横线时，两条横线可能都在历史里、中间是一行引文或旧消息；下方顶格的 › » 才是输入框
  if (!agy && lines.slice(bottom + 1).some((l) => /^[›»](\s|$)/.test(l.plain))) return null;
  const box = lines.slice(top + 1, bottom);
  return box.length > 0 && (agy ? /^>/ : /^\s*[❯›»]/).test(box[0].plain) ? box : null;
}
// 只去掉提示符本身：> 的框里，❯ › » 都是正文
const loudText = (box, agy) => box.map((l) => l.loud).join('').replace(agy ? /^>/ : /[❯›»]/, '');

// 刚打进去的 text 还在不在输入框里：'held' 还在，'mixed' 还在、但又多了别的字，'gone' 不在了，null 看不出来（对话框、找不到输入框）。
// Codex 有时不画横线（2027-01-01 在 0.180.0 见过），那就从最后一个提示符取到下一个空行。框放不下时只露出中间一段，所以按片段比
export function draftState(escText, text, agent = '') {
  if (hasDialog(stripAnsi(escText))) return null;
  const agy = agent === 'agy';
  const lines = screenLines(escText, agy);
  let box = ruledBox(lines, agy);
  if (!box) {
    const from = lines.findLastIndex((l) => PROMPT_LINE.test(l.plain));
    // 最后两条横线之间是输入框、提示符却认不出时，找到的只会是上方的历史消息。横线下面还有提示符（不画横线的 Codex）才往下取
    const rules = ruleRows(lines);
    if (from < 0 || (rules.length >= 2 && from < rules.at(-1))) return null;
    const to = lines.findIndex((l, i) => i > from && !l.plain.trim());
    box = lines.slice(from, to < 0 ? undefined : to);
  }
  const squeeze = (s) => s.replace(/\s+/g, '');
  const now = squeeze(loudText(box, agy || /^\s*>/.test(box[0].plain)));
  const sent = squeeze(text);
  if (!now) return 'gone';
  // 用户接着打的几个字可能碰巧也在消息里：不是从头开始的，至少要对上 20 个字
  if (sent.startsWith(now) || (now.length >= 20 && sent.includes(now))) return 'held';
  return now.includes(sent) || (now.length > 20 && sent.includes(now.slice(0, 20))) ? 'mixed' : 'gone';
}

// 启动对话框：返回从当前选中项移到目标项需要的步数（正数向下），找不到返回 null。
export function pickOption(plain, targets) {
  const lines = lastLines(plain, 30).split('\n');
  let t = -1;
  for (const re of targets) {
    t = lines.findIndex((l) => re.test(l));
    if (t >= 0) break;
  }
  if (t < 0) return null;
  for (let d = 0; d <= 8; d++) {
    for (const i of [t - d, t + d]) {
      if (i >= 0 && i < lines.length && /^\s*[❯›»>]\s*\S/.test(lines[i])) return t - i;
    }
  }
  return null;
}

// "## 标题" → 去掉 HTML 注释后的正文
const HEAD_RE = /^##\s+(.+?)\s*$/;

export function sections(md) {
  const out = {};
  let cur = null;
  const body = md.replace(/<!--[\s\S]*?-->/g, '');
  for (const line of body.split('\n')) {
    const h = line.match(HEAD_RE);
    if (h) { cur = h[1]; out[cur] = ''; continue; }
    if (cur !== null) out[cur] += line + '\n';
  }
  for (const k of Object.keys(out)) out[k] = out[k].trim();
  return out;
}

export function findSection(secs, prefix) {
  const key = Object.keys(secs).find((k) => k.startsWith(prefix));
  return key === undefined ? undefined : secs[key];
}

export function firstLine(s) {
  return (s || '').split('\n').map((l) => l.trim()).find(Boolean) || '';
}

// 把标题满足 match 的那一节原样切出来，before + section + after 就是原文。分节规则同 sections（开工包也用它）。
// 边界拿不准就报错，不猜：没有这一节、不止一节、节里有别的一二级标题写法、代码块或注释没配对，或者切完其余各节会变
export function cutSection(md, match) {
  const heads = []; let pos = 0;
  for (const line of md.split('\n')) {
    const h = line.match(HEAD_RE);
    if (h) heads.push({ at: pos, hit: match(h[1]) });
    pos += line.length + 1;
  }
  const hits = heads.flatMap((h, i) => (h.hit ? [i] : []));
  if (!hits.length) throw new Error('没有这一节');
  if (hits.length > 1) throw new Error(`这样的标题有 ${hits.length} 个`);
  const start = heads[hits[0]].at;
  const end = heads[hits[0] + 1]?.at ?? md.length;
  const [before, section, after] = [md.slice(0, start), md.slice(start, end), md.slice(end)];
  const open = (s) => (s.match(/^\s*(```|~~~)/gm) || []).length % 2 === 1 || s.split('<!--').length !== s.split('-->').length;
  const rest = Object.entries(sections(md)).filter(([k]) => !match(k));
  if (open(before) || open(section) || section.split('\n').slice(1).some((l) => /^\s*#{1,2}\s/.test(l))
    || JSON.stringify(rest) !== JSON.stringify(Object.entries(sections(before + after)))) {
    throw new Error('拿不准这一节到哪里结束（看看有没有没配对的代码块或注释、缩进或一级的标题），请手工移');
  }
  return { before, section, after };
}
