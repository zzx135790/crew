// log.jsonl 的统一读法。文件里新旧两种写法都有：旧版没有编号（seq）、也没记是谁干的；读出来是同一种样子，缺的写 null。
export const SCHEMA = 1;
// id 不是任务编号的那些事件
const NOT_TASK = new Set(['decide', 'decide-link', 'reindex', 'direction', 'direction-new', 'recovered']);
const TO_TASK = new Set(['queued', 'delivered', 'unsent', 'uncertain', 'resolved', 'adopted', 'redraw', 'esc-dialog', 'rules', 'reply']);
const taskOf = (e) => { const id = NOT_TASK.has(e.type) ? null : TO_TASK.has(e.type) ? e.to : e.id; return typeof id === 'string' && id !== 'coord' ? id : null; };

export function parseEvents(text) {
  const out = [];
  text.split('\n').forEach((raw, i) => {
    if (!raw.trim()) return;
    let e = null;
    try { e = JSON.parse(raw); } catch {}
    const line = i + 1;
    if (!e || typeof e !== 'object' || Array.isArray(e)) { out.push({ schemaVersion: SCHEMA, seq: null, type: 'unreadable', at: null, actor: null, taskId: null, starts: null, instance: null, messageId: null, line, payload: { raw } }); return; }
    const { seq, type, ts, actor, starts, instance, queueId, ...payload } = e;
    out.push({ schemaVersion: SCHEMA, seq: seq ?? null, type: type ?? null, at: ts ?? null, actor: actor ?? payload.by ?? null, taskId: taskOf(e), starts: starts ?? null, instance: instance ?? null, messageId: queueId ?? null, line, payload });
  });
  return out;
}

// 编号应当从 1 起不断、不重、不倒，最后一个和 crew.json 里的一致。旧版留下的没有编号，不算断
export function checkEvents(events, last = 0) {
  const out = [];
  for (const e of events) if (e.type === 'unreadable') out.push(`第 ${e.line} 行读不出来（写到一半断了，或被改坏）`);
  const seen = new Map(); let high = 0;
  for (const e of events) {
    if (e.seq === null) continue;
    if (seen.has(e.seq)) out.push(`编号 ${e.seq} 有两条（第 ${seen.get(e.seq)}、${e.line} 行）`);
    else if (e.seq < high) out.push(`编号 ${e.seq} 排在 ${high} 后面（第 ${e.line} 行）`);
    seen.set(e.seq, e.line); high = Math.max(high, e.seq);
  }
  const miss = [];
  for (let n = 1; n <= Math.max(last, high); n++) if (!seen.has(n)) { if (miss.at(-1)?.[1] === n - 1) miss.at(-1)[1] = n; else miss.push([n, n]); }
  for (const [a, b] of miss) out.push(`缺编号 ${a === b ? a : `${a}–${b}`}`);
  if (high > last) out.push(`最后一条是 ${high}，crew.json 只记到 ${last}：crew.json 可能是从旧备份恢复的`);
  return out;
}

const about = (e, id) => e.taskId === id || [e.actor, e.payload.id, e.payload.to, e.payload.from, e.payload.parent, e.payload.other].includes(id);
export const filterEvents = (events, { task, types, after }) => events.filter((e) => (after === undefined || (e.seq !== null && e.seq > after)) && (!types || types.includes(e.type)) && (!task || about(e, task)));
