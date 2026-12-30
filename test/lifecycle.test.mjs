import test from 'node:test';
import assert from 'node:assert/strict';
import { guardActor, prepareRotation, guardTransition, rotationAt } from '../lib/lifecycle.mjs';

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
