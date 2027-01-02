// 本轮卡。coord.round = { question, done, main, then, at, ways, checks }：主会话这一轮要回答什么、怎样算答完。答完或问题变了才换会话。
// checks 是还没对照过的事：别的窗口记的决定（键是 U 编号）、任务卡上本轮没见过的方向或猜测（键是 F1/猜2）。
export const ROUND = ['没变', '变了', '重评'];
export const ROUND_USE = 'crew round "这一轮要回答的问题" --done "怎样算答完" --for 问1 --then "答完后问1能往前走到哪"';
export const ANSWER_USE = 'crew round --answered "答案" --moved "主线那个问题现在多知道了什么，没有就写 没有"';
export const roundLine = (r) => `本轮要回答：${r.question}｜算答完：${r.done}${r.main ? `｜为了${r.main}：${r.then}` : ''}`;
// 到期以后旧卡还留着给交接用，显示时说明它已经结束，免得接班的当成现在的问题
export const roundNow = ({ round, rotationDue }) => (rotationDue ? `上一轮（已结束，接管后写新的本轮卡）：${round.question}` : roundLine(round));
export const checkUse = (ids) => `crew round --check ${ids.join(',')} ${ROUND.join('|')}`;

// 只在 cmd 会开新工作时调用
export function guardRound(coord, cmd) {
  if (!coord.round) {
    if (cmd === 'round') return;
    throw new Error(`还没有本轮卡，已拦下 ${cmd}。先写这一轮要回答什么、怎样算答完：${ROUND_USE}`);
  }
  const open = Object.entries(coord.round.checks || {});
  if (open.length) {
    throw new Error(`有 ${open.length} 件事还没对照本轮卡，已拦下 ${cmd}。${roundLine(coord.round)}\n${open.map(([k, c]) => `  ${k}（${c.from}）：${c.text.length > 160 ? c.text.slice(0, 160) + '…（全文 crew round）' : c.text}`).join('\n')}\n逐条看它改没改这个问题：${checkUse(open.map(([k]) => k))}`);
  }
}

// 只比对任务卡明写的方向和猜测，不猜任务标题的意思。返回要对照的键，null 是见过的
export function unseenWay(round, way) {
  const seen = round?.ways;
  if (way?.state !== 'ok' || !seen || !Object.keys(seen).length) return null;
  const known = seen[way.dir];
  return known && (!known.length || known.includes(way.guess)) ? null : `${way.dir}/${way.guess}`;
}
// 不写猜测：用户刚定了开始这个方向，它的下一个猜测不用再对照
export function seeWay(round, { state, dir, guess }) {
  if (!round || state !== 'ok') return;
  const known = (round.ways ||= {})[dir] || [];
  round.ways[dir] = guess ? [...new Set([...known, guess])] : [];
}

// 扩展加的命令里，哪些算开新工作：到期没换会话、交接中都要拦
export const isCheck = (args) => args.length === 1 && /^J\d+$/.test(args[0]);
export function startsWork(cmd, args) {
  if (cmd === 'round') return args.length > 0 && !['--answered', '--check', '--require'].includes(args[0]);
  if (cmd === 'direction') return args[0] === 'new' || args.includes('--start') || args.includes('--owner');
  return cmd === 'judge' && !isCheck(args) && args[0] !== '--reply';
}
