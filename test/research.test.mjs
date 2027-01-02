// 研究扩展里不碰文件和 tmux 的部分：角色、本轮卡。方向、总表、主线各有自己的单测。
import test from 'node:test';
import assert from 'node:assert/strict';
import * as text from '../lib/text.mjs';
import { isSelf } from '../lib/ledger.mjs';
import { startsWork as core } from '../lib/lifecycle.mjs';
import { pickConstraints, sectionsFor, SECTIONS, useRoles } from '../lib/constraints.mjs';
import { bind } from '../skills/crew-research/crew-method/core.mjs';
import { cardDirection, keepWay } from '../skills/crew-research/crew-method/direction.mjs';
import { guardRound, seeWay, startsWork, unseenWay } from '../skills/crew-research/crew-method/round.mjs';
import { ownSections, roleOf, ROLES } from '../skills/crew-research/crew-method/roles.mjs';

bind({ ...text, isSelf });
useRoles(ROLES);
const want = (who) => sectionsFor({ who, own: ownSections(who) });
const opens = (cmd, args) => core(cmd, args) || startsWork(cmd, args);

test('没有本轮卡、或有决定没对照，都不能开新工作，收尾和记账照常', () => {
  const card = { question: '哪种读出更准', done: '两种各跑一次' };
  const start = [['new', 'W'], ['spawn', 'W', 'claude'], ['send', 'W', '开工'], ['direction', 'F1', '--start', '--by', 'U3'], ['discuss', 'D', '--members', 'claude,codex'],
    ['direction', 'new', '新方向'], ['judge', '新议题'], ['judge', '--again', 'J1', '请重评']];
  const rest = [['status'], ['close', 'W'], ['decide', '原话'], ['send', '--finish', 'W', '收尾'], ['reply', 'A1', '答复'], ['rotate', 'coord'], ['round'], ['round', '--check', 'U3', '没变'], ['round', '--require', 'on'],
    ['judge', 'J1'], ['judge', '--reply', 'J1', '继续'], ['direction', 'F1', '--stop', '--by', 'U2'], ['direction', 'F1', '--compare', '猜2']];
  for (const [cmd, ...args] of start) {
    assert.ok(opens(cmd, args), cmd);
    assert.throws(() => guardRound({}, cmd), /还没有本轮卡.*crew round/, cmd);
    guardRound({ round: card }, cmd);
    assert.throws(() => guardRound({ round: { ...card, checks: { U3: { from: 'T1', text: '换个问法' } } } }, cmd), /哪种读出更准.*U3.*换个问法.*--check U3/s, cmd);
  }
  for (const [cmd, ...args] of rest) assert.ok(!opens(cmd, args), `${cmd} ${args}`);
  assert.ok(opens('round', ['新问题', '--done', '答完']));
  guardRound({}, 'round'); // 开卡本身不需要先有卡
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

test('硬约束：守门者、叩门人各收自己的，旧叫法还认', () => {
  assert.deepEqual(SECTIONS, ['所有人', '协调会话', '想法这条线', '守门者', '叩门人', '负责人', '执行任务', '拿到卡的任务']);
  const text = '### 所有人\n- 甲\n### 想法这条线（总 idea 者、方向的 idea 者都守；讨论想法的讨论组也发）\n- 乙\n### 总 idea 者（T147，全项目一个），另加\n- 丙\n### 方向的 idea 者（每个方向自己的，由负责人派），另加\n- 丁';
  const idea = pickConstraints(text, want('idea'));
  assert.deepEqual([idea.left, idea.odd], [['守门者'], []]);
  assert.match(idea.text, /甲[^]*乙[^]*丁/);
  assert.deepEqual(pickConstraints(text, want('judge')).left, ['叩门人']);
  assert.deepEqual(pickConstraints(text, want('task')).left, ['想法这条线', '守门者', '叩门人']);
});

test('只有卡上写明提想法、找新方向的才算叩门人', () => {
  const role = (x) => roleOf({ st: {}, id: 'T1', way: keepWay(cardDirection({ 方向: x })) });
  for (const x of ['不涉及（给 F1 提想法）', '- 不涉及（给 F1、F2 提猜测）', '不涉及(给方向 F1 提新想法)', '找新方向']) assert.equal(role(x), 'idea', x);
  for (const x of ['不涉及', '不涉及（给 F1 写代码）', '不涉及（给 F1 提想法的人写工具）', '不涉及（整理 F1 提过的想法）']) assert.equal(role(x), null, x);
  assert.equal(roleOf({ st: {}, id: 'T1' }), null);
  assert.equal(roleOf({ st: { judge: 'T1' }, id: 'T1', way: { state: 'scout' } }), 'judge');
  assert.equal(roleOf({ st: {}, id: 'T1', role: 'lead', way: { state: 'scout' } }), null);
});
