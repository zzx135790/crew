// 窗口名“任务号-短名”里的短名：说它在做什么，2 到 6 个汉字。
import { sections, findSection, firstLine } from './text.mjs';

export const MAX = 12; // 显示宽度，6 个汉字
const width = (s) => [...s].reduce((n, c) => n + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\u{20000}-\u{3ffff}]/u.test(c) ? 2 : 1), 0);
export const pad = (s, n) => s + ' '.repeat(Math.max(0, n - width(s)));

// 只留字、数字、- 和 _：空格、引号、冒号、点会让 tmux 认错窗口，# 会被它当成格式甚至命令。英文和数字之间断开的补一个 -，连着的几个 - 并成一个
export const clean = (s) => String(s).normalize('NFKC')
  .replace(/[^\p{L}\p{N}_-]+/gu, (m, at, all) => (/[A-Za-z0-9]/.test(all[at - 1] || '') && /[A-Za-z0-9]/.test(all[at + m.length] || '') ? '-' : ''))
  .replace(/[-_]{2,}/g, '-').replace(/^[-_]+|[-_]+$/g, '');

// 太长就在词的边上断开，末尾落单的“的”去掉；收拾完不到两个汉字宽的（后面紧跟一个很长的词）改成按字断
export function shorten(s) {
  const take = (parts) => { let out = ''; for (const p of parts) { if (width(out + p) > MAX) break; out += p; } return out; };
  const words = [...new Intl.Segmenter('zh', { granularity: 'word' }).segment(s)].map((x) => x.segment);
  if (width(s) <= MAX) return clean(s);
  const tidy = (x) => clean(clean(x).replace(/(?<=..)[的和与及]$/, ''));
  const out = tidy(take(words));
  return width(out) < 4 ? tidy(take([...s])) : out;
}

// 任务卡“窗口名”一节的第一行；没写就取标题开头一小句，去掉开头的任务号和括号里的话。什么都取不出就是空的，窗口只叫任务号。单独占一段的平台名不算短名
export function nameFromCard(md, id) {
  const own = clean(firstLine(findSection(sections(md), '窗口名')));
  if (own) return shorten(own);
  const title = (md.match(/^#\s+(.+)$/m)?.[1] || '').trim();
  const rest = (title.startsWith(id) && !/^[A-Za-z0-9_-]/.test(title.slice(id.length)) ? title.slice(id.length) : title)
    .replace(/（[^（）]*）|\([^()]*\)/g, ' ');
  let out = '';
  for (const part of rest.split(/[：:，,。；;、？?！!·|｜]/)) {
    if (/^(claude|codex|agy|antigravity)$/i.test(clean(part))) continue;
    out += clean(part); if (width(out) >= 4) break;
  }
  return shorten(out);
}

export const windowName = (id, short) => (short ? `${id}-${short}` : id);
