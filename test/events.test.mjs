import test from 'node:test';
import assert from 'node:assert/strict';
import { checkEvents, filterEvents, parseEvents } from '../lib/events.mjs';

const log = (...rows) => rows.map((r) => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n') + '\n';

test('新旧两种写法读出来字段一样，缺的写 null，原来的内容都在 payload 里', () => {
  const [a, b, c] = parseEvents(log(
    { ts: 't1', type: 'done', id: 'T1', changed: [], to: 'coord' },
    { ts: 't2', type: 'queued', to: 'T1', text: 'x', queueId: 'M1', seq: 1, actor: 'coord' },
    { ts: 't3', type: 'decide', id: 'U1', by: 'T2', for: null, seq: 2, actor: 'T2' },
  ));
  const keys = ['schemaVersion', 'seq', 'type', 'at', 'actor', 'taskId', 'starts', 'instance', 'messageId', 'line', 'payload'];
  for (const e of [a, b, c]) assert.deepEqual(Object.keys(e), keys);
  assert.deepEqual([a.seq, a.taskId, a.payload], [null, 'T1', { id: 'T1', changed: [], to: 'coord' }]);
  assert.deepEqual([b.seq, b.taskId, b.messageId, b.actor], [1, 'T1', 'M1', 'coord']);
  assert.equal(c.taskId, null, '决定编号不是任务编号'); assert.equal(c.payload.id, 'U1');
});

test('断号、重号、倒着的、读不出来的、比状态里多的都报；旧版没编号的不算断', () => {
  const ok = parseEvents(log({ type: 'a' }, { type: 'b', seq: 1 }, { type: 'c', seq: 2 }));
  assert.deepEqual(checkEvents(ok, 2), []);
  assert.deepEqual(checkEvents(ok, 4), ['缺编号 3–4']);
  assert.match(checkEvents(ok, 1).join(), /最后一条是 2，crew\.json 只记到 1/);
  const bad = checkEvents(parseEvents(log({ seq: 1 }, '{"seq":2,"ty', { seq: 4 }, { seq: 3 }, { seq: 4 }, '[1]')), 4);
  assert.deepEqual(bad, ['第 2 行读不出来（写到一半断了，或被改坏）', '第 6 行读不出来（写到一半断了，或被改坏）', '编号 3 排在 4 后面（第 4 行）', '编号 4 有两条（第 3、5 行）', '缺编号 2']);
});

test('按任务、类型、起点筛；给了起点就不带没编号的', () => {
  const all = parseEvents(log({ type: 'done', id: 'T1' }, { type: 'done', id: 'T2', seq: 1 }, { type: 'queued', to: 'coord', seq: 2, actor: 'T1' }, { type: 'new', id: 'T3', parent: 'T1', seq: 3 }));
  assert.deepEqual(filterEvents(all, { task: 'T1' }).map((e) => e.line), [1, 3, 4]);
  assert.deepEqual(filterEvents(all, { types: ['done'] }).map((e) => e.line), [1, 2]);
  assert.deepEqual(filterEvents(all, { after: 1 }).map((e) => e.seq), [2, 3]);
  assert.deepEqual(filterEvents(all, { after: 0 }).map((e) => e.seq), [1, 2, 3]);
});
