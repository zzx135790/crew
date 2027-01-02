import test from 'node:test';
import assert from 'node:assert/strict';
import { endRound, guardMainline, mainlineText, mainQuestions, stalled } from '../skills/crew-research/crew-method/mainline.mjs';
import * as text from '../lib/text.mjs';
import { bind } from '../skills/crew-research/crew-method/core.mjs';
import { isSelf } from '../lib/ledger.mjs';

const { sections } = text;
bind({ ...text, isSelf });

test('主线问题只认“问n：”一行，注释和进展不算', () => {
  const secs = sections('## 主线待答问题\n<!-- - 问9：例子 -->\n- 问1：能不能用（U3）\n  - 现在知道：问2：不算\n* 问2: 换物体行不行\n');
  assert.deepEqual(mainQuestions(secs), [{ id: '问1', text: '能不能用（U3）' }, { id: '问2', text: '换物体行不行' }]);
  assert.deepEqual(mainQuestions({}), []);
});

test('连着没推进的轮数：推进了、用户插手了就重新数，中途换题也算没推进', () => {
  const no = { question: '查' };
  assert.equal(stalled([]), 0);
  assert.equal(stalled([no, { ...no, answer: '查完', moved: null }]), 2);
  assert.equal(stalled([no, { ...no, moved: '能用' }, no]), 1);
  assert.equal(stalled([no, no, { ...no, user: 'U3' }]), 0);
  assert.equal(stalled([no, no, no, no, { ...no, by: 'U4' }, no]), 2); // 用户同意接着做的那一轮起重新数
});

test('换会话时把这一轮记进轨迹，答案原样留下', () => {
  const coord = { round: { question: '哪种准', main: '问1', answer: '第一种', moved: '能用', at: 'a' }, rotationDue: { reason: '答完' } };
  endRound(coord, 'b');
  assert.equal(coord.round, undefined);
  assert.equal(coord.trail[0].answer, '第一种');
  const text = mainlineText(sections('## 目标\n做成\n'), coord, { U1: { quote: '好', scope: '做' }, U2: { quote: '【协调会话代批，非用户原话】下载', scope: '2GB' } });
  assert.match(text, /做成[^]*U1：「好」[^]*［问1］哪种准 → 第一种｜主线推进：能用/);
  assert.doesNotMatch(text, /U2/);
});

test('两轮没推进要说清卡在哪，四轮要用户的话', () => {
  const no = { question: '查', ended: 'x' };
  const base = { questions: [{ id: '问1', text: '能不能用' }], main: '问1', page: 'P', checkUser: () => {} };
  guardMainline({ ...base, trail: [no] });
  assert.throws(() => guardMainline({ ...base, trail: [no, no] }), /2 轮[^]*--stuck/);
  guardMainline({ ...base, trail: [no, no], stuck: '缺数据' });
  assert.throws(() => guardMainline({ ...base, trail: [no, no, no, no], stuck: '缺数据' }), /4 轮[^]*--by/);
  guardMainline({ ...base, trail: [no, no, no, no], by: 'U4' });
});
