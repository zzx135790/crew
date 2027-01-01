// 主线：项目页里的待答问题、每一轮为它推进了什么。由程序从原件抄给每一任主会话，不经上一任转述，
// 免得每次接班只看到上一步的细节，越走越窄。
import { findSection } from './text.mjs';

export const QUESTIONS = '主线待答问题';
export const STALL = 2; // 连着这么多轮没推进主线，开下一轮要先说清卡在哪；再翻一倍还没推进就问用户
const KEEP = 20; // 轨迹最多留几轮
const NONE = '没有';

// 协调会话自己批的，不是用户说的话
export const SELF_TAG = '【协调会话代批，非用户原话】';
export const isSelf = (u) => /^\s*【[^】]*代批/.test(u?.quote || '');

const plain = (md) => (md || '').replace(/<!--[\s\S]*?-->/g, '').trim();
const cut = (s, n) => { const x = s.replace(/\s+/g, ' ').trim(); return x.length > n ? `${x.slice(0, n)}…` : x; };

// “- 问1：……”一行一个；下面缩进的“现在知道：……”是进展，不算问题本身
export function mainQuestions(secs) {
  return [...plain(findSection(secs, QUESTIONS)).matchAll(/^[-*]\s*(问\d+)\s*[：:]\s*(\S.*)$/gm)].map(([, id, text]) => ({ id, text: text.trim() }));
}

// 上一轮结束（新会话接管）时记一笔。用户的话改变了这一轮的，记下编号：那不是主会话自己跑偏
export function endRound(coord, at) {
  const { round: r, rotationDue: due } = coord;
  if (!r) return;
  const { question, main, mainText, answer, moved, by, user } = r;
  (coord.trail ||= []).push({ question, main, mainText, answer, moved, by, user, why: due?.reason, at: r.at, ended: at });
  coord.trail = coord.trail.slice(-KEEP);
  delete coord.round;
}

// 最近连着几轮没推进主线。没写推进了什么的（中途换题、重评）也算没推进；用户插过手的从那里重新数
export function stalled(trail = []) {
  let n = 0;
  for (const r of [...trail].reverse()) {
    if (r.moved || r.user) break;
    n++;
    if (r.by) break;
  }
  return n;
}
export const movedText = (v) => (v === NONE ? null : v);

// 能不能开这一轮；不能就抛错。checkUser 核对 --by 的编号是用户说的
export function guardMainline({ questions, trail, main, stuck, by, page, checkUser }) {
  if (!questions.length) {
    throw new Error(`项目页没有“${QUESTIONS}”，没有写本轮卡。先在 ${page} 加一节“## ${QUESTIONS}”，从用户的目标里拆出 3–5 个问题，一行一个“- 问1：……（U编号）”。你来拆，写好告诉用户一声，不用等确认`);
  }
  const q = questions.find((x) => x.id === main);
  if (!q) throw new Error(`项目页没有 ${main}，没有写本轮卡。现有：\n${questions.map((x) => `  ${x.id}：${x.text}`).join('\n')}`);
  const n = stalled(trail);
  const last = () => trail.slice(-n).map((r) => `  ${trailLine(r)}`).join('\n');
  if (n >= 2 * STALL) {
    if (!by) throw new Error(`已经连着 ${n} 轮没推进主线，没有写本轮卡：\n${last()}\n这时该考虑改主线，由用户定。用大白话告诉用户卡在哪、你建议怎么改、不改会怎样；用户答了先 crew decide 记账，再加 --by U编号`);
    checkUser(by);
  } else if (n >= STALL && !stuck) {
    throw new Error(`已经连着 ${n} 轮没推进主线，没有写本轮卡：\n${last()}\n先停下来想：真正卡在哪。缺下载、训练、用卡、打开数据这类资源的，你自己批（crew decide --self）；不要再补一个小检查。想清楚后加 --stuck "卡在哪；这一轮换什么做法"`);
  }
  return q;
}

// 同一个编号换了内容，编号看不出来，摆给主会话看
export function rewritten(trail = [], q) {
  const old = [...trail].reverse().find((r) => r.main === q.id)?.mainText;
  return old && old !== q.text ? `注意：${q.id} 的写法和上次不同。\n  上次：${old}\n  现在：${q.text}\n意思变了就是改主线，要用户定；只是写得更清楚就不用管。` : '';
}

const trailLine = (r) => `${r.main ? `［${r.main}］` : ''}${cut(r.question, 80)} → ${r.answer ? cut(r.answer, 120) : `没答完（${cut(r.why || '原因没记', 60)}）`}｜主线推进：${r.moved ? cut(r.moved, 120) : '没有'}`;

// 只有问题和刹车，随规则卡、接管成功一起给
export function mainlineBrief(secs, coord) {
  const qs = mainQuestions(secs);
  const n = stalled(coord.trail);
  return [
    qs.length ? qs.map((q) => `- ${q.id}：${q.text}`).join('\n') : `- 项目页还没有“${QUESTIONS}”，开新工作前先写`,
    ...(n ? [`- 已经连着 ${n} 轮没推进主线`] : []),
  ].join('\n');
}

// 接手者先看的全部高层信息
export function mainlineText(secs, coord, decisions = {}) {
  const said = Object.entries(decisions).filter(([, u]) => !isSelf(u)).slice(-8);
  const trail = [...(coord.trail || [])].slice(-8).map(trailLine);
  const { round: r, rotationDue: due } = coord;
  if (r) trail.push(due ? `${trailLine({ ...r, why: due.reason })}（刚结束的一轮）` : `正在做：${r.main ? `［${r.main}］` : ''}${r.question}`);
  const n = stalled([...(coord.trail || []), ...(r && due ? [r] : [])]);
  return `主线（crew 从原件直接抄，没有经过上一任主会话转述）

## 目标
${plain(findSection(secs, '目标')) || '项目页没写'}

## ${QUESTIONS}
${plain(findSection(secs, QUESTIONS)) || '项目页没写。开新工作前先从目标里拆出来'}

## 用户最近的决定（原话；全部在 DECISIONS.md）
${said.map(([k, u]) => `- ${k}${u.no ? '（没同意）' : ''}：「${cut(u.quote, 200)}」｜${cut(u.scope, 160)}`).join('\n') || '还没有'}

## 前几轮各为主线做了什么
${trail.map((x) => `- ${x}`).join('\n') || '还没有记录'}${n ? `\n已经连着 ${n} 轮没推进主线。` : ''}`;
}
