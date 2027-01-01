import test from 'node:test';
import assert from 'node:assert/strict';
import { phaseOf, unmet, unmetHelp, needsNow, staleNeeds, relationIssue, supersededBy, neededBy } from '../lib/tasks.mjs';

const phase = (s, id) => phaseOf({ tasks: {}, ...s }, id).phase;

test('每一步的状态都从已记的事实推出来', () => {
  assert.equal(phase({ plans: { T1: {} } }, 'T1'), 'pending');
  assert.equal(phase({ plans: { T1: {}, T2: {} }, links: { T1: { needs: ['T2'] } } }, 'T1'), 'waiting');
  assert.equal(phase({ plans: { T1: {} }, launching: { T1: {} } }, 'T1'), 'launching');
  assert.equal(phase({ tasks: { T1: { state: 'closed', result: 'completed' } }, launching: { T1: {} } }, 'T1'), 'launching', '正在接续的先算正在启动');
  assert.equal(phase({ plans: { T1: { aborted: { reason: 'x' } } } }, 'T1'), 'aborted');
  const T1 = { state: 'running' };
  assert.equal(phase({ tasks: { T1 } }, 'T1'), 'running');
  assert.deepEqual(phaseOf({ tasks: { T1 }, asks: { A1: { from: 'T1', state: 'open' }, A2: { from: 'T1', state: 'closed' } } }, 'T1'), { phase: 'blocked', why: '等上级答复 A1' });
  assert.equal(phase({ tasks: { T1 }, asks: { A1: { from: 'T2', state: 'open' } } }, 'T1'), 'running', '别人的提问不算');
  assert.equal(phase({ tasks: { T1 }, questions: { Q1: { from: 'T1', state: 'open' } } }, 'T1'), 'blocked');
  assert.equal(phase({ tasks: { T1: { state: 'done' } } }, 'T1'), 'delivered');
  for (const [result, want] of [['completed', 'completed'], ['aborted', 'aborted'], [undefined, 'unknown']]) assert.equal(phase({ tasks: { T1: { state: 'closed', result } } }, 'T1'), want);
  for (const [p, want] of [['requested', 'pending'], ['discuss', 'running'], ['summary', 'running'], ['done', 'delivered']]) assert.equal(phase({ discussions: { D1: { phase: p } } }, 'D1'), want);
});

test('只有已完成的前置才放行', () => {
  const s = (b) => ({ tasks: { B: b }, plans: { A: {} }, links: { A: { needs: ['B'] } } });
  for (const b of [{ state: 'running' }, { state: 'done' }, { state: 'closed', result: 'aborted' }, { state: 'closed' }]) assert.equal(unmet(s(b), 'A').length, 1, JSON.stringify(b));
  assert.deepEqual(unmet(s({ state: 'closed', result: 'completed' }), 'A'), []);
  assert.match(unmetHelp(s({ state: 'closed', result: 'aborted' }), 'A'), /不会自动放行/);
  assert.equal(unmetHelp(s({ state: 'closed', result: 'completed' }), 'A'), '');
});

test('依赖不成环，长链也查得出；不能依赖上级、讨论成员', () => {
  const links = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`T${i}`, { needs: [`T${i + 1}`] }]));
  const s = { tasks: {}, links };
  assert.match(relationIssue(s, 'T300', 'needs', 'T0'), /绕成一圈：T300 → T0 → T1/);
  assert.equal(relationIssue(s, 'T0', 'needs', 'T300'), '');
  // 菱形不是环，也不能因为重复走到同一个点而变慢
  const wide = { tasks: {}, links: {} };
  for (let i = 0; i < 40; i++) for (const k of 'ab') wide.links[`${k}${i}`] = { needs: [`a${i + 1}`, `b${i + 1}`] };
  assert.equal(relationIssue(wide, 'z', 'needs', 'a0'), '');
  const tree = { tasks: { L: { parent: 'coord' }, 'L-1': { parent: 'L' }, 'D-A': { group: 'D' } }, plans: { 'L-1-1': { parent: 'L-1' } } };
  assert.match(relationIssue(tree, 'L-1-1', 'needs', 'L'), /L 是 L-1-1 的上级/);
  assert.equal(relationIssue(tree, 'L', 'needs', 'L-1'), '', '上级等下级没问题');
  assert.match(relationIssue(tree, 'L', 'needs', 'D-A'), /写讨论编号 D/);
  assert.match(relationIssue({ tasks: {}, links: { A: { supersedes: [{ id: 'B' }] } } }, 'B', 'supersedes', 'A'), /绕成一圈/);
  assert.equal(relationIssue({ tasks: {}, links: { A: { supersedes: [{ id: 'B' }] } } }, 'B', 'needs', 'A'), '', '取代和依赖分开算');
});

test('开工后前置被接续或重新交付，能看出来', () => {
  const s = { tasks: { B: { state: 'closed', result: 'completed', starts: 1, rounds: 1 }, A: { state: 'running' } }, links: { A: { needs: ['B'] } } };
  s.tasks.A.needs = needsNow(s, 'A');
  assert.deepEqual(staleNeeds(s, 'A'), []);
  s.tasks.B.starts = 2; assert.deepEqual(staleNeeds(s, 'A'), ['B']);
  s.tasks.B.starts = 1; s.tasks.B.rounds = 2; assert.deepEqual(staleNeeds(s, 'A'), ['B']);
  s.tasks.A.state = 'closed'; assert.deepEqual(staleNeeds(s, 'A'), []);
});

test('反查：谁依赖它、谁取代了它', () => {
  const s = { links: { A: { needs: ['B'], supersedes: [{ id: 'C', scope: '全部', reason: 'r' }] }, D: { needs: ['B'] } } };
  assert.deepEqual(neededBy(s, 'B'), ['A', 'D']);
  assert.deepEqual(supersededBy(s, 'C'), [{ id: 'A', scope: '全部', reason: 'r' }]);
});
