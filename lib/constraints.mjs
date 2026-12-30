// 硬约束按角色发。项目页“用户硬约束”一节里用 ### 小标题分角色，开工包只抄“所有人”加自己的。
// 宁可多发，不悄悄漏发：没有这些小标题的整份发，认不出的小标题发给所有人并提醒，省掉的小节在开工包里写明。
export const SECTIONS = ['所有人', '协调会话', '想法这条线', '守门者', '叩门人', '负责人', '执行任务', '拿到卡的任务'];
// 2026-12-30 改名前的叫法，旧项目页里还认
const OLD = { '总 idea 者': '守门者', '方向的 idea 者': '叩门人' };
const NAMES = [...SECTIONS, ...Object.keys(OLD)];
const bare = (s) => s.replace(/[\s*]/g, '').toLowerCase();

// 小标题后面可以跟括号或逗号写说明。说明里又点了别的角色的名（“执行任务（负责人也守）”），就说不准归谁，按认不出处理；“由负责人派”这种只说谁经手的不算
function nameOf(title) {
  const t = bare(title);
  const hit = NAMES.find((n) => t.startsWith(bare(n)) && /^($|[（(，,：:])/.test(t.slice(bare(n).length)));
  if (!hit) return null;
  const name = OLD[hit] || hit;
  const note = NAMES.reduce((x, n) => x.replaceAll(`由${bare(n)}`, ''), t.slice(bare(hit).length));
  const others = NAMES.filter((n) => note.includes(bare(n))).map((n) => OLD[n] || n).filter((n) => n !== name);
  return others.every((n) => name === '想法这条线' && ['守门者', '叩门人'].includes(n)) ? name : null;
}
function split(text) {
  const parts = [{ lines: [] }]; // 第一块是第一个小标题之前的文字
  for (const l of text.split('\n')) {
    const m = l.match(/^###\s+(.+?)[\s#]*$/);
    if (m) parts.push({ title: m[1], name: nameOf(m[1]), lines: [l] });
    else parts.at(-1).lines.push(l);
  }
  return parts;
}

// 会话的角色，开工包和规则卡共用。只在卡上声明了提想法、找新方向的才算叩门人
export function roleOf({ judge, role, group, way }) {
  if (group) return 'discuss';
  if (judge) return 'judge';
  if (role === 'lead') return 'lead';
  return way?.idea || way?.state === 'scout' ? 'idea' : 'task';
}
export const isReview = (id, title) => /审|复核|核对|核验|核查|review/i.test(title || '') || /-rev/i.test(id || '');

// 这个会话该拿哪几节；null 表示全部。who 是 roleOf 的结果；ideas 是讨论组在讨论想法
export function sectionsFor({ who, gpu, allow, review, ideas }) {
  if (who === 'task' && review) return null;
  const own = {
    judge: ['想法这条线', '守门者'], idea: ['想法这条线', '叩门人'], lead: ['负责人'],
    discuss: ideas ? ['想法这条线'] : [], task: ['执行任务'],
  }[who];
  // 特许是不是用卡，账本里没有单独的字段，所以执行任务带了任何特许都发
  return new Set(['所有人', ...own, ...(gpu || (who === 'task' && allow) ? ['拿到卡的任务'] : [])]);
}

// 返回抄进去的正文、没抄的小标题、认不出的小标题
export function pickConstraints(text, want) {
  const parts = split(text);
  if (!parts.some((p) => p.name)) return { text, left: [], odd: [] };
  const kept = parts.filter((p) => !p.name || !want || want.has(p.name));
  return {
    text: kept.map((p) => p.lines.join('\n').trim()).filter(Boolean).join('\n\n') || '（没有写给你这个角色的，见下）',
    left: parts.filter((p) => !kept.includes(p)).map((p) => p.name),
    odd: parts.filter((p) => p.title && !p.name).map((p) => p.title),
  };
}

export const leftNote = (left, projPath) => (left.length
  ? `\n\n没抄进来的小节：${left.join('、')}。是写给别的角色的，原文在 ${projPath} 的“用户硬约束”一节；你要做的事碰到了，先去读。` : '');
