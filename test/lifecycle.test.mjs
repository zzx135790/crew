import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCli, healthFor, healthLine, guardActor, prepareRotation, guardTransition, rotationAt } from '../lib/lifecycle.mjs';

test('轮换后拒绝迟到命令与缺号写入，未升级任务兼容旧前缀', () => {
  const t = { instance: 'new' };
  guardActor('T3', {}, undefined);
  guardActor('T3', t, undefined);
  assert.throws(() => guardActor('T3', t, 'old'), /过期/);
  t.strictInstance = true;
  assert.throws(() => guardActor('T3', t, undefined), /缺失/);
  guardActor('T3', t, 'new');
});

test('准备和交接互斥，子任务仍可交付', () => {
  const s = { tasks: { T: { state: 'running' }, X: { state: 'running', parent: 'T' } } };
  assert.equal(prepareRotation(s, 'T', 'coord', 'now'), 'R1');
  assert.equal(prepareRotation(s, 'T', 'coord', 'now'), null);
  assert.throws(() => rotationAt(s.tasks.T, 'R2', 'preparing'), /编号/);
  for (const cmd of ['close', 'done', 'rebrief', 'lead', 'reopen']) {
    assert.throws(() => guardTransition(s, 'coord', cmd, ['T']), /轮换/);
  }
  rotationAt(s.tasks.T, 'R1', 'preparing').phase = 'ready';
  guardTransition(s, 'X', 'done', []);
  assert.throws(() => guardTransition(s, 'T', 'spawn', ['X']), /交接/);
  guardTransition(s, 'T', 'rotate', ['T', '--ready', 'R1']);
  assert.throws(() => rotationAt(s.tasks.T, 'R1', 'preparing'), /阶段/);
});

test('三平台显式启动新对话，保留模型和档位', () => {
  for (const agent of ['claude', 'codex', 'agy']) {
    const args = buildCli(agent, { first: '读新开工包', sid: 'new', model: 'model-x', effort: 'high', dir: '/crew', workdir: '/repo', id: 'T' });
    assert.ok(args.includes('读新开工包') && args.includes('model-x') && args.some(a => a.includes('high')));
    assert.ok(!args.some(a => /resume|continue/.test(a)));
    if (agent === 'claude') assert.equal(args[args.indexOf('--session-id') + 1], 'new');
  }
});

test('健康度只按当前实例提醒，缺失记录不猜历史', () => {
  assert.equal(healthLine(), '');
  const h = healthFor();
  assert.doesNotMatch(healthLine(h), /建议轮换/);
  for (const values of [{ received: 16, sent: 9 }, { changes: 3 }, { rebrief: 3 }, { closed: 6 }]) {
    assert.match(healthLine({ ...h, ...values }), /建议轮换/);
    assert.match(healthLine({ ...h, ...values }, true), /\x1b\[33m/);
  }
});
