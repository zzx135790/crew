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

export function prepareRotation(s, id, by, now) {
  const t = s.tasks[id];
  if (!t || t.state === 'closed' || t.group) throw new Error('只能轮换未关闭的普通任务或负责人');
  if (t.rotation) return null;
  s.seq ||= {};
  const key = 'R' + (s.seq.R = (s.seq.R || 0) + 1);
  t.rotation = { key, by, phase: 'preparing', requestedAt: now };
  return key;
}

export function rotationAt(t, key, ...allowed) {
  const r = t?.rotation;
  if (!r || key !== r.key) throw new Error('轮换编号不符或已结束，请看 crew status');
  if (!allowed.includes(r.phase)) throw new Error(`${r.key} 当前阶段为“${phases[r.phase]}”，不能执行该操作`);
  return r;
}

export function guardTransition(st, actor, command, args) {
  const own = actor === 'coord' && st.coord?.rotation;
  if (own && own.phase !== 'preparing' && !(command === 'rotate' && args[0] === 'coord')) {
    throw new Error(`协调会话正在换新会话（${own.key} ${coordPhases[own.phase]}），尚不可执行 ${command}。旧会话还有事要办，先 crew rotate coord --cancel ${own.key}；新会话先 --accept ${own.key}`);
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

export function healthLine(h, color) {
  if (!h) return '';
  const high = h.sent + h.received >= 25 || h.rebrief >= 3 || h.closed >= 6 || h.changes >= 3;
  const line = `本次 收${h.received} 发${h.sent}｜重发开工包 ${h.rebrief}｜关闭下级 ${h.closed}｜依据变更 ${h.changes}`;
  if (!high) return line;
  const warn = `[建议轮换，${line}]`;
  return color ? `\x1b[33m${warn}\x1b[0m` : warn;
}
