import test from 'node:test';
import assert from 'node:assert/strict';
import { sections } from '../lib/text.mjs';
import { cardDirection, readPage, appendTo, caseLine, readOutcome, stuckOn, directionTable, mentioned } from '../lib/direction.mjs';

const card = (body) => cardDirection(sections(`# T1\n\n## 方向\n${body}\n\n## 主线对应\nx\n`));
const four = '- 方向：F1\n- 猜测：猜2\n- 结果一：学得会 → 搬到真任务\n- 结果二：学不会 → 换教法';

test('任务卡“方向”一节', () => {
  assert.equal(cardDirection({}).state, 'absent');
  assert.deepEqual(card(four), { state: 'ok', issues: [], dir: 'F1', guess: '猜2', ids: ['F1'] });
  assert.equal(card(four.replace('猜2', '猜 2：背答案')).guess, '猜2');
  for (const x of ['不涉及', '- 不涉及', '- 方向：不涉及', '不涉及\n- 方向：\n- 猜测：']) assert.equal(card(x).state, 'off', x);
  assert.deepEqual(card('不涉及（给 F1、F12 写代码）').ids, ['F1', 'F12']);
  assert.equal(card('找新方向').state, 'scout');
  assert.equal(card('- 方向：\n- 猜测：\n- 结果一：\n- 结果二：').state, 'bad');
  assert.match(card(four.replace('猜2', '')).issues.join(), /猜测/);
  assert.match(card(four.replace(' → 换教法', '')).issues.join(), /结果二”要写成/);
  assert.match(card(four.replace('换教法', '搬到真任务。')).issues.join(), /都做同一件事/);
});

test('正文里提到的方向：不认别的编号', () => {
  assert.deepEqual(mentioned('F1 和 F2，不是 T216-F3、F1a、OFT，也不重复 F1'), ['F1', 'F2']);
});

const page = `# F1：甲

## 怪事
挪一下就不会
## 要弄明白什么
怎样才能让它去算
## 盯的数
放成 21/96
出处 T154
## 现在猜的原因
- 猜1：在背（排除：T3）
- 猜2：看不见盘子
## 和别的方向不同在哪
只有这一个
## 只管这个方向的约束
<!-- 说明 -->
无
## 试过什么
<!-- 自动加 -->

## 用户怎么说
`;

test('方向页', () => {
  const p = readPage(page);
  assert.deepEqual(p.issues, []);
  assert.equal(p.number, '放成 21/96');
  assert.deepEqual(p.guesses.map((g) => [g.id, g.out]), [['猜1', true], ['猜2', false]]);
  assert.equal(p.rules, '');
  assert.equal(readPage(page.replace('\n无\n', '\n- 只在本机跑（U3）\n')).rules, '- 只在本机跑（U3）');
  assert.match(readPage(page.replace('- 猜2：看不见盘子', '')).issues.join(), /还没排除的/);
  assert.match(readPage(page.replace('猜2', '猜1')).issues.join(), /编号重复：猜1/);
  assert.match(readPage(page.replace('挪一下就不会', '')).issues.join(), /“怪事”没写/);
});

test('加一行：只动那一节', () => {
  const out = appendTo(appendTo(page, '试过什么', '- 甲'), '试过什么', '- 乙');
  assert.match(out, /## 试过什么\n<!-- 自动加 -->\n- 甲\n- 乙\n\n## 用户怎么说/);
  assert.equal(out.replace('- 甲\n- 乙\n', ''), page);
  assert.match(appendTo(page, '用户怎么说', '- 丙'), /## 用户怎么说\n- 丙\n$/);
  assert.throws(() => appendTo(page, '没有的', 'x'), /没有的/);
});

test('用户原话写成一行', () => {
  assert.equal(caseLine({ what: '三句 → 从读数\n出发', quote: '他的「问题」\n好烦', uid: 'U3', verdict: '退回' }), '- 三句 ， 从读数 出发 → 「他的“问题” / 好烦」（U3，退回）');
});

test('报告里的方向结果', () => {
  assert.deepEqual(readOutcome('- 看到的是：结果一，学得会\n- 那个数：从 21 到 60'), { seen: '结果一', moved: '从 21 到 60', issues: [] });
  assert.equal(readOutcome('- 看到的是：没答案\n- 那个数：没动').seen, '没答案');
  assert.equal(readOutcome(undefined).issues.length, 2);
  assert.equal(readOutcome('- 看到的是：差不多\n- 那个数：').issues.length, 2);
});

const tries = (...seen) => seen.map((x, i) => ({ id: `T${i}`, seen: { 一: '结果一', 无: '没答案' }[x], moved: '没动', at: `2026-01-0${i + 1}` }));
test('卡住：最近两次都没答案，而且都在上次开始之后', () => {
  const d = (list, since) => stuckOn({ state: 'active', tries: list, since });
  assert.equal(d([]), null);
  assert.equal(d(tries('无')), null);
  assert.deepEqual(d(tries('一', '无', '无')).map((x) => x.id), ['T1', 'T2']);
  assert.equal(d(tries('无', '一', '无')), null);
  assert.equal(d(tries('无', '无'), '2026-01-01T12'), null);
  assert.equal(stuckOn({ state: 'paused', tries: tries('无', '无') }), null);
});

test('总表：一个方向一行，停了的只列编号', () => {
  const all = [
    { id: 'F1', d: { title: '甲', state: 'queued' }, page: null, running: [] },
    { id: 'F2', d: { title: '乙|丙', state: 'active', tries: tries('一', '无', '无'), q: 'Q4' }, page: readPage(page), running: ['T9'] },
    { id: 'F3', d: { title: '丁', state: 'stopped' }, page: null, running: [] },
  ];
  const out = directionTable(all).split('\n');
  assert.equal(out[0], '方向（在做 1/3）：');
  assert.equal(out[4], '| F2 乙｜丙 | 卡住，等用户定（Q4），在跑 T9 | 挪一下就不会 | 看不见盘子 | 放成 21/96 | 3 次，最近 T2：没答案，那个数没动 |');
  assert.equal(out[5], '| F1 甲 | 排队 | 没写 | 没写 | 没写 | 还没试 |');
  assert.equal(out.at(-1), '停了的：F3');
});
