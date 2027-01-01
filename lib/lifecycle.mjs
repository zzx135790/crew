import { randomBytes } from 'node:crypto';

// 独立于任务接续次数 starts 和交付轮次 rounds。用于拒绝过期命令，不作为授权凭据。
export const instanceTag = () => randomBytes(10).toString('hex');

export function guardActor(id, t, supplied) {
  if ((supplied || t?.strictInstance) && (!supplied || supplied !== t?.instance)) {
    throw new Error(`${id} 实例编号已过期或缺失。旧会话停止操作，接班者使用新开工包中的完整前缀`);
  }
}

export const phases = {
  preparing: '等旧会话交接', draining: '等当前消息投完', ready: '已交接，等上级切换', starting: '正在替换进程',
  waiting: '等新会话接管', failed: '启动失败，等重试', asleep: '按需休眠',
};

// 协调会话没有上级替它切换：交接后由后台进程等窗口空下来，输入平台自带的清空命令，进程和窗格都不动
export const coordPhases = {
  preparing: '在写交接', ready: '已交接，等窗口空下来', starting: '正在清空对话', waiting: '等新会话接管',
};
export const CLEAR = { claude: '/clear', codex: '/new', agy: '/clear' };

// 占下一个编号（A1、Q1、U1、R1…）。在 updateState 里用：后面的检查没过，这个号就没占
export const nextId = (s, kind) => `${kind}${(s.seq ||= {})[kind] = (s.seq[kind] || 0) + 1}`;

// holder 是任务或 s.coord。已经在轮换就返回 null
export function openRotation(s, holder, by, now) {
  if (holder.rotation) return null;
  const key = nextId(s, 'R');
  holder.rotation = { key, by, phase: 'preparing', requestedAt: now };
  return key;
}

export function prepareRotation(s, id, by, now) {
  const t = s.tasks[id];
  if (!t || t.state === 'closed' || t.group) throw new Error('只能轮换未关闭的普通任务或负责人');
  return openRotation(s, t, by, now);
}

// 不写 allowed 就只核对编号，阶段由调用处自己看
export function rotationAt(t, key, ...allowed) {
  const r = t?.rotation;
  if (!r || key !== r.key) throw new Error('轮换编号不符或已结束，请看 crew status');
  if (allowed.length && !allowed.includes(r.phase)) throw new Error(`${r.key} 当前阶段为“${phases[r.phase]}”，不能执行该操作`);
  return r;
}

// 是否到期和本次交接是否成功是两件事。取消、超时、重绑只影响后者。
export function requireRotation(coord, kind, reason, at) {
  // 收尾时又发现需要独立重评，交接时须按更严格的要求写。
  if (!coord.rotationDue || (kind === 'rethink' && coord.rotationDue.kind !== 'rethink')) {
    coord.rotationDue = { kind, reason, at };
  }
}

export function coordReminder(coord) {
  if (!coord.rotationDue || coord.rotation) return null;
  return `[crew 主会话必须轮换] ${coord.rotationDue.reason}。只收尾、答疑和记账。告知用户，运行 crew rotate coord，新会话接管后再开工。`;
}

// ---------- 本轮卡 ----------
// coord.round = { question, done, main, then, at, ways, checks }：主会话这一轮要回答什么、怎样算答完。答完或问题变了才换会话。
// checks 是还没对照过的事：别的窗口记的决定（键是 U 编号）、任务卡上本轮没见过的方向或猜测（键是 F1/猜2）。
export const ROUND = ['没变', '变了', '重评'];
export const ROUND_USE = 'crew round "这一轮要回答的问题" --done "怎样算答完" --for 问1 --then "答完后问1能往前走到哪"';
export const ANSWER_USE = 'crew round --answered "答案" --moved "主线那个问题现在多知道了什么，没有就写 没有"';
export const roundLine = (r) => `本轮要回答：${r.question}｜算答完：${r.done}${r.main ? `｜为了${r.main}：${r.then}` : ''}`;
// 到期以后旧卡还留着给交接用，显示时说明它已经结束，免得接班的当成现在的问题
export const roundNow = ({ round, rotationDue }) => (rotationDue ? `上一轮（已结束，接管后写新的本轮卡）：${round.question}` : roundLine(round));
export const checkUse = (ids) => `crew round --check ${ids.join(',')} ${ROUND.join('|')}`;

export function guardRound(coord, cmd, args) {
  if (!startsWork(cmd, args)) return;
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

function startsWork(cmd, args) {
  if (['new', 'spawn', 'reopen'].includes(cmd)) return true;
  if (cmd === 'round') return args.length > 0 && !['--answered', '--check'].includes(args[0]);
  if (cmd === 'send') return !['--finish', '--resolve'].includes(args[0]);
  if (cmd === 'lead') return args.length !== 2 || !args.includes('--off');
  if (cmd === 'direction') return args[0] === 'new' || args.includes('--start') || args.includes('--owner');
  if (cmd === 'discuss') return ['--members', '--more', '--approve'].some(k => args.includes(k));
  if (cmd === 'judge') return !(args.length === 1 && /^J\d+$/.test(args[0])) && args[0] !== '--reply';
  return false;
}

export function guardTransition(st, actor, command, args) {
  const own = actor === 'coord' && st.coord?.rotation;
  if (own && own.phase !== 'preparing' && !(command === 'rotate' && args[0] === 'coord')) {
    throw new Error(`协调会话正在换新会话（${own.key} ${coordPhases[own.phase]}），尚不可执行 ${command}。旧会话还有事要办，先 crew rotate coord --cancel ${own.key}；新会话先 --accept ${own.key}`);
  }
  if (actor === 'coord' && (own || st.coord?.rotationDue) && startsWork(command, args)) {
    const notice = own ? `${own.key} 正在交接，接管后再开工` : coordReminder(st.coord);
    throw new Error(`${notice} 已拦下 ${command}。${command === 'send' ? '现有任务的收尾通知用 crew send --finish <ID> "内容"。' : ''}`);
  }
  const t = st.tasks[actor];
  if (t?.rotation && t.rotation.phase !== 'preparing') {
    const control = command === 'rotate' && args[0] === actor && ['--ready', '--accept'].includes(args[1]);
    if (!control) throw new Error(`${actor} 正在交接，尚不可执行 ${command}`);
  }
  if (['done', 'rebrief', 'lead', 'close', 'reopen'].includes(command)) {
    const id = args.find(arg => !arg.startsWith('--')) || actor;
    const r = st.tasks[id]?.rotation;
    if (r && !(command === 'close' && actor === 'coord' && st.judge === id && r.phase === 'asleep')) {
      throw new Error(`${id} 正在轮换，不能 ${command}`);
    }
    if ((command === 'close' || (command === 'lead' && args.includes('--off'))) &&
        Object.values(st.tasks).some(child => child.parent === id && child.rotation)) {
      throw new Error('下级正在轮换，暂不能关闭或撤销负责人');
    }
  }
}

// 统一从首条提示开始。轮换和新建都不调用平台的历史会话恢复接口。
export function buildCli(agent, { first, sid, model, effort, dir, workdir, id }) {
  if (agent === 'claude') {
    return ['claude', first, '--dangerously-skip-permissions', '--session-id', sid, '-n', `crew-${id}`,
      ...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : []), '--add-dir', dir];
  }
  if (agent === 'codex') {
    return ['codex', '--dangerously-bypass-approvals-and-sandbox', '-C', workdir,
      ...(model ? ['-m', model] : []), ...(effort ? ['-c', `model_reasoning_effort="${effort}"`] : []), first];
  }
  return ['agy', '--dangerously-skip-permissions', '--add-dir', dir,
    ...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : []), '-i', first];
}

// 按实例观察负担，不据此结束会话。老任务没有记录就不倒算。
export function healthFor(basis) {
  return { sent: 0, received: 0, rebrief: 0, closed: 0, changes: 0, seen: basis };
}

export function healthLine(h, color, suggest = true) {
  if (!h) return '';
  const high = suggest && (h.sent + h.received >= 25 || h.rebrief >= 3 || h.closed >= 6 || h.changes >= 3);
  const line = `本次 收${h.received} 发${h.sent}｜重发开工包 ${h.rebrief}｜关闭下级 ${h.closed}｜依据变更 ${h.changes}`;
  if (!high) return line;
  const warn = `[建议轮换，${line}]`;
  return color ? `\x1b[33m${warn}\x1b[0m` : warn;
}
