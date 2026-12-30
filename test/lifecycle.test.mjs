import test from 'node:test';
import assert from 'node:assert/strict';
import { guardActor } from '../lib/lifecycle.mjs';

test('轮换后拒绝迟到命令与缺号写入，未升级任务兼容旧前缀', () => {
  const t = { instance: 'new' };
  guardActor('T3', {}, undefined);
  guardActor('T3', t, undefined);
  assert.throws(() => guardActor('T3', t, 'old'), /过期/);
  t.strictInstance = true;
  assert.throws(() => guardActor('T3', t, undefined), /缺失/);
  guardActor('T3', t, 'new');
});
