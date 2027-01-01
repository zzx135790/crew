// 没送到的消息都在 crew.json 的 mail 里，送到就移走，经过记在 log.jsonl。
//
// queued    排着，还没打进对方窗口；typed 有值表示字已在对方输入框里、没发出去，只补按回车，不重打
// sending   正在往窗口里打。开始打之前先记下，打完再记结果
// uncertain 打到一半进程没了或出了错：对方收没收到，程序看不出来。不自动重发，等有权限的会话去窗口看过再定
//
// 往窗口里打字没有回执，做不到“打进去”和“记下来”一起成；能做到的是不假装知道。
export const MAIL = { queued: '待送', sending: '正在送', uncertain: '不知道送到没有' };

export const mailFor = (s, to) => Object.entries(s.mail || {}).filter(([, m]) => m.to === to)
  .sort(([a, x], [b, y]) => (x.at === y.at ? Number(a.slice(1)) - Number(b.slice(1)) : x.at < y.at ? -1 : 1));
export const queueFor = (s, to) => mailFor(s, to).filter(([, m]) => m.state === 'queued');

const held = (s, mid, attempt) => {
  const m = s.mail?.[mid];
  if (!m || m.state !== 'sending' || m.attempt !== attempt) throw new Error(`${mid} 第 ${attempt} 次投递的记录被别处改过`);
  return m;
};

// 动手打字之前。返回第几次
export function beginSend(s, mid, sender, at) {
  const m = s.mail?.[mid];
  if (!m || m.state !== 'queued') return null;
  delete m.typed; delete m.why;
  Object.assign(m, { state: 'sending', attempt: (m.attempt || 0) + 1, sender, since: at });
  return m.attempt;
}
export function sent(s, mid, attempt) { held(s, mid, attempt); delete s.mail[mid]; }
export function stuckInBox(s, mid, attempt, typed) {
  const m = held(s, mid, attempt);
  delete m.sender;
  Object.assign(m, { state: 'queued', typed });
}
export function unsure(s, mid, why, at) {
  const m = s.mail[mid];
  delete m.sender; delete m.typed;
  Object.assign(m, { state: 'uncertain', why, since: at });
}

// 核实之后的处置。attempt 对不上，说明看的是上一次的情况
export function resolveMail(s, mid, attempt, as) {
  const m = s.mail?.[mid];
  if (!m) throw new Error(`没有待处理的消息 ${mid}：已经送达或处置过了（crew log 可查）`);
  if (m.state !== 'uncertain') throw new Error(`${mid} 现在是“${MAIL[m.state]}”，不用处置`);
  if (m.attempt !== attempt) throw new Error(`${mid} 现在是第 ${m.attempt} 次投递不确定，你核实的是第 ${attempt} 次。重新看过再处置`);
  if (as === 'sent') delete s.mail[mid];
  else { delete m.why; delete m.since; m.state = 'queued'; }
  return m;
}
