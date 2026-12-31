import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCli, coordReminder, healthFor, healthLine, guardActor, prepareRotation, guardTransition, rotationAt, guardRound, unseenWay, seeWay } from '../lib/lifecycle.mjs';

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

test('主会话不因消息数、关窗数或压缩而轮换，子会话仍有原来的建议', () => {
  const health = { ...healthFor(), sent: 100, received: 100, closed: 10, compacted: true };
  assert.equal(coordReminder({ health }), null);
  assert.doesNotMatch(healthLine(health, false, false), /建议轮换|压缩/);
  assert.match(healthLine(health), /建议轮换/);
});

test('没有本轮卡、或有决定没对照，都不能开新工作，收尾和记账照常', () => {
  const card = { question: '哪种读出更准', done: '两种各跑一次' };
  const start = [['new', 'W'], ['spawn', 'W', 'claude'], ['send', 'W', '开工'], ['direction', 'F1', '--start', '--by', 'U3'], ['discuss', 'D', '--members', 'claude,codex']];
  const rest = [['status'], ['close', 'W'], ['decide', '原话'], ['send', '--finish', 'W', '收尾'], ['reply', 'A1', '答复'], ['rotate', 'coord'], ['round'], ['round', '--check', 'U3', '没变']];
  for (const [cmd, ...args] of start) {
    assert.throws(() => guardRound({}, cmd, args), /还没有本轮卡.*crew round/, cmd);
    guardRound({ round: card }, cmd, args);
    assert.throws(() => guardRound({ round: { ...card, checks: { U3: { from: 'T1', text: '换个问法' } } } }, cmd, args), /哪种读出更准.*U3.*换个问法.*--check U3/s, cmd);
  }
  for (const [cmd, ...args] of rest) {
    guardRound({}, cmd, args);
    guardRound({ round: { ...card, checks: { U3: { from: 'T1', text: '换个问法' } } } }, cmd, args);
  }
  guardRound({}, 'round', ['新问题', '--done', '答完']); // 开卡本身不需要先有卡
});

test('本轮没见过的方向或猜测要先对照，见过的和新开始的方向不再问', () => {
  const way = (dir, guess) => ({ state: 'ok', dir, guess });
  const r = {};
  assert.equal(unseenWay(r, way('F1', '猜1')), null); // 第一个就算本轮的
  seeWay(r, way('F1', '猜1'));
  assert.equal(unseenWay(r, way('F1', '猜1')), null);
  assert.equal(unseenWay(r, { state: 'off' }), null);
  assert.equal(unseenWay(r, way('F1', '猜2')), 'F1/猜2');
  assert.equal(unseenWay(r, way('F2', '猜1')), 'F2/猜1');
  seeWay(r, { state: 'ok', dir: 'F2' }); // 用户定了开始 F2，那条决定已经对照过
  assert.equal(unseenWay(r, way('F2', '猜3')), null);
  seeWay(r, way('F2', '猜3'));
  assert.equal(unseenWay(r, way('F2', '猜1')), 'F2/猜1');
});

test('主会话到期后可以收尾，不能用其他派工入口绕过，负责人和子会话不受影响', () => {
  const s = { coord: { rotationDue: { reason: '换问法' } }, tasks: {} };
  for (const [cmd, ...args] of [
    ['new', 'W'], ['spawn', 'W', 'claude'], ['lead', 'W'], ['lead', 'W', '--other', '--off'], ['reopen', 'W', '新工作'],
    ['direction', 'new', '新方向'], ['direction', 'F1', '--start', '--by', 'U3'],
    ['discuss', 'D', '--members', 'claude,codex'], ['discuss', 'D', '--approve'], ['discuss', 'D', '--more', '继续'],
    ['judge', '新议题'], ['judge', '--again', 'J1', '请重评'], ['send', 'W', '开工'], ['round', '新问题', '--done', '答完'],
  ]) {
    assert.throws(() => guardTransition(s, 'coord', cmd, args), /换问法.*rotate coord/, cmd);
    guardTransition(s, 'T1', cmd, args);
  }
  for (const [cmd, ...args] of [
    ['status'], ['pending'], ['rules'], ['reply', 'A1', '答复'], ['decide', '原话'], ['ask', '--user'],
    ['close', 'W'], ['send', '--finish', 'W', '收尾'], ['lead', 'W', '--off'], ['judge', 'J1'],
    ['direction', 'F1', '--stop', '--by', 'U2'], ['direction', 'F1', '--compare', '猜2'],
    ['discuss', 'D', '--reject', '先不做'], ['rotate', 'coord'], ['rotate', 'coord', '--cancel', 'R1'],
    ['round'], ['round', '--answered', '第一种'], ['round', '--check', 'U3', '重评'],
  ]) guardTransition(s, 'coord', cmd, args);
  s.coord.rotation = { key: 'R1', phase: 'preparing' };
  guardTransition(s, 'coord', 'close', ['W']);
  assert.throws(() => guardTransition(s, 'coord', 'spawn', ['W']), /R1/);
  s.coord.rotation.phase = 'ready';
  assert.throws(() => guardTransition(s, 'coord', 'reply', ['A1']), /尚不可/);
});
