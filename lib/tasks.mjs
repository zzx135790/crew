// 任务走到哪一步、前后依赖、取代关系。只读状态里已经记下的事实来推，不另存一份“进度”，免得两边对不上。
//
// s.plans[ID]  建了卡还没启动过的：{ title, card, parent, at, by, aborted? }。启动后移走
// s.launching[ID]  正在开窗口的：先占住，登记好再移走。开窗口的进程没了，下一条命令去找那个窗口
// s.tasks[ID]  启动过的。state 是 running / done / closed；关闭时 result 记 completed 或 aborted
// s.links[ID]  { needs: [前置 ID], supersedes: [{ id, scope, reason, at, by }], by?: [关系里提到它、已经单独存了的 ID] }
export const PHASES = {
  pending: '待执行', waiting: '等待前置', launching: '正在启动', running: '执行中', blocked: '阻塞',
  delivered: '已交付', completed: '已完成', aborted: '已中止', unknown: '已关闭，结果没记',
};
export const RESULTS = { completed: '已完成', aborted: '已中止' };
export const OVER = ['completed', 'aborted', 'unknown'];

export const known = (s, id) => !!(s.tasks[id] || s.plans?.[id] || s.discussions?.[id]);
export const needsOf = (s, id) => s.links?.[id]?.needs || [];
export const supersedesOf = (s, id) => s.links?.[id]?.supersedes || [];
// 谁的关系里提到它：还在办的翻一遍；已经了结、单独存了的，搬走时在它的 by 里留了名字（见 cold.mjs）
const linkers = (s, id) => [...new Set([...Object.keys(s.links || {}), ...(s.links?.[id]?.by || [])])];
export const supersededBy = (s, id) => linkers(s, id).flatMap((by) => supersedesOf(s, by).filter((x) => x.id === id).map((x) => ({ ...x, id: by })));
export const neededBy = (s, id) => linkers(s, id).filter((k) => needsOf(s, k).includes(id));

// 返回 { phase, why }。why 是给人看的原因，没有就是空
export function phaseOf(s, id) {
  const t = s.tasks[id];
  if (s.launching?.[id]) return { phase: 'launching', why: '' };
  const d = s.discussions?.[id];
  if (d && !t) {
    const phase = { requested: 'pending', approved: 'pending', discuss: 'running', summary: 'running', done: 'delivered' }[d.phase];
    return { phase: phase || d.result || 'unknown', why: '' };
  }
  if (!t) {
    const p = s.plans?.[id];
    if (p?.aborted) return { phase: 'aborted', why: p.aborted.reason || '' };
    const wait = unmet(s, id);
    return { phase: wait.length ? 'waiting' : 'pending', why: wait.map((w) => w.text).join('；') };
  }
  if (t.state === 'closed') return { phase: t.result || 'unknown', why: t.reason || '' };
  if (t.state === 'done') return { phase: 'delivered', why: '' };
  const open = (list) => Object.entries(list || {}).filter(([, x]) => x.from === id && x.state === 'open').map(([k]) => k);
  const asks = open(s.asks); const questions = open(s.questions);
  const why = [
    questions.length && `等用户决定 ${questions.join('、')}`, asks.length && `等上级答复 ${asks.join('、')}`,
    t.rotation && t.rotation.phase !== 'asleep' && `${t.rotation.key} 正在换会话`,
  ].filter(Boolean);
  return { phase: why.length ? 'blocked' : 'running', why: why.join('；') };
}

// 还没完成的前置。中止的、结果没记的都不算完成，要人来定
export function unmet(s, id) {
  return needsOf(s, id).map((n) => ({ id: n, ...phaseOf(s, n) })).filter((x) => x.phase !== 'completed')
    .map(({ id: n, phase }) => (known(s, n) || s.launching?.[n] ? { id: n, phase, stuck: ['aborted', 'unknown'].includes(phase), text: `${n} ${PHASES[phase]}` }
      : { id: n, phase, stuck: true, text: `${n} 现在没有登记（讨论申请没批，或撤销了）` }));
}
export const unmetHelp = (s, id) => {
  const wait = unmet(s, id);
  return wait.length ? `${id} 的前置还没完成：${wait.map((w) => w.text).join('、')}。${wait.some((w) => w.stuck)
    ? `中止的前置不会自动放行（没开成的也一样）：接续它，或确认不再需要后 crew relate ${id} remove needs ${wait.find((w) => w.stuck).id} --reason "…"${wait.some((w) => w.phase === 'unknown') ? '；“结果没记”的是旧版关的，核实后 crew close 前置ID --result completed --reason "依据"' : ''}` : '等它们关闭为已完成再派'}` : '';
};

// 开工时记下前置是第几次启动、第几次交付；之后前置又被接续、打回，用的就可能是旧结果。上级核对过（重发开工包、打回）就按那时的重记
export const needsNow = (s, id) => needsOf(s, id).map((n) => ({ id: n, starts: s.tasks[n]?.starts, rounds: s.tasks[n]?.rounds }));
export function staleNeeds(s, id) {
  const t = s.tasks[id];
  if (!t || t.state === 'closed') return [];
  return (t.needs || []).filter((n) => {
    const now = s.tasks[n.id];
    return phaseOf(s, n.id).phase !== 'completed' || now?.starts !== n.starts || now?.rounds !== n.rounds;
  }).map((n) => n.id);
}

// 负责人要等下级做完才会结束，所以也算它在等它们
const childrenOf = (s, id) => [...new Set([...Object.keys(s.tasks), ...Object.keys(s.plans || {})])].filter((k) => (s.tasks[k] || s.plans[k]).parent === id && !s.tasks[k]?.group && !OVER.includes(phaseOf(s, k).phase));
const reach = (next, from, to, seen = new Set()) => {
  if (from === to) return [to];
  if (seen.has(from)) return null;
  seen.add(from);
  for (const n of next(from)) { const p = reach(next, n, to, seen); if (p) return [from, ...p]; }
  return null;
};
function ancestors(s, id) {
  const out = [];
  for (let at = id; at && at !== 'coord' && out.length < 10;) {
    at = s.tasks[at]?.parent || s.plans?.[at]?.parent || (s.tasks[at]?.group && s.discussions?.[s.tasks[at].group]?.initiator);
    if (at && at !== 'coord') out.push(at);
  }
  return out;
}
// 能不能加这条关系；不能就说为什么
export function relationIssue(s, id, kind, other) {
  if (id === other) return `${id} 不能${kind === 'needs' ? '依赖' : '取代'}自己`;
  if (kind === 'needs' && ancestors(s, id).includes(other)) return `${other} 是 ${id} 的上级，要等下级做完才会结束，不能当它的前置`;
  const next = kind === 'needs' ? (x) => [...needsOf(s, x), ...childrenOf(s, x)] : (x) => supersedesOf(s, x).map((y) => y.id);
  const loop = reach(next, other, id);
  if (loop) return `会绕成一圈：${[id, ...loop].join(' → ')}${loop.some((x, i) => i && kind === 'needs' && !needsOf(s, loop[i - 1]).includes(x)) ? '（负责人要等下级做完才会结束，也算在等）' : ''}`;
  if (kind === 'needs' && s.tasks[other]?.group) return `${other} 是讨论成员，前置写讨论编号 ${s.tasks[other].group}`;
  return '';
}
