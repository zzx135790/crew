import test from 'node:test';
import assert from 'node:assert/strict';
import * as text from '../lib/text.mjs';
import { bind } from '../skills/crew-research/crew-method/core.mjs';
import { relatedGuesses, linkedCases, cardDirection, readPage, appendTo, caseLine, readOutcome, addTry, directionTable, named, sameWay, triesOf, trimTries } from '../skills/crew-research/crew-method/direction.mjs';
import { isSelf } from '../lib/ledger.mjs';

const { sections } = text;
bind({ ...text, isSelf });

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
  for (const x of [`${four}\n- 猜测：猜1`, `${four}\n- 方向：不涉及`]) { assert.equal(card(x).state, 'bad'); assert.match(card(x).issues.join(), /写了两次/); }
  assert.deepEqual(card('不涉及（整理 F1 分数）').ids, []);
  assert.deepEqual(card('不涉及（给方向 F2 写代码）').ids, ['F2']);
  assert.ok(sameWay(card(four), card(four.replace('换教法', '换别的教法'))) && !sameWay(card(four), card(four.replace('猜2', '猜1'))));
});

test('正文里明说的方向：光写 F1 不算', () => {
  assert.deepEqual(named('方向 F1、F2 和 F3，方向：F4；不是 F5 分数、方向 F6a，也不重复方向 F1', '方向'), ['F1', 'F2', 'F3', 'F4']);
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
  for (const [t, out] of [['看不见（排除测量误差后复核）', false], ['看不见（排除：T3）还要再查', false], ['看不见（排除：T3（见 r2））', true], ['看不见(排除: T3)', true]]) assert.equal(readPage(page.replace('看不见盘子', t)).guesses[1].out, out, t);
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
  for (const x of ['结果一般', '结果一、结果二、没答案', '结果一，结果二', '结果一 / 没答案', '没答案吧']) assert.equal(readOutcome(`- 看到的是：${x}\n- 那个数：没动`).seen, undefined, x);
  for (const x of ['没答案（分不清高低）', '结果一。没有出现结果二', '结果一 学得会']) assert.equal(readOutcome(`- 看到的是：${x}\n- 那个数：没动`).issues.length, 0, x);
});

const tries = (...seen) => seen.map((x, i) => ({ id: `T${i}`, seen: { 一: '结果一', 无: '没答案' }[x], moved: '没动', at: `2026-01-0${i + 1}` }));
test('卡住：上次开始之后头一回连着两次没答案，之后不再变', () => {
  const run = (list, d = {}) => { const x = { state: 'active', ...d }; const hit = list.map((t, i) => addTry(x, t, i + 10)); return { ...x, hit }; };
  assert.equal(run(tries('无')).stuck, undefined);
  const d = run(tries('一', '无', '无', '一', '无', '无'));
  assert.deepEqual(d.stuck, { ids: ['T1', 'T2'], u: 12 });
  assert.deepEqual(d.hit, [false, false, true, false, false, false]);
  assert.equal(d.tries.length, 6);
  assert.equal(run(tries('无', '一', '无')).stuck, undefined);
  assert.equal(run(tries('无', '无'), { since: '2026-01-01T12' }).stuck, undefined);
  assert.equal(run(tries('无', '无'), { state: 'paused' }).stuck, undefined);
});
test('试过的只留最近 10 次，再早的记个数；总次数不变，卡没卡住照判', () => {
  const d = { title: '甲', state: 'active' };
  for (let i = 0; i < 25; i++) { assert.equal(addTry(d, { id: `T${i}`, seen: '结果一', moved: '没动', at: String(i) }, 1), false); trimTries(d); }
  assert.deepEqual([d.tries.length, d.tries[0].id, d.earlier, triesOf(d)], [10, 'T15', 15, 25]);
  assert.match(directionTable([{ id: 'F1', d, page: null, running: [] }]), /25 次，最近 T24/);
  addTry(d, { id: 'A', seen: '没答案', at: '98' }, 7); assert.equal(addTry(d, { id: 'B', seen: '没答案', at: '99' }, 8), true); assert.deepEqual(d.stuck.ids, ['A', 'B']);
  const few = { tries: [{}] }; trimTries(few); assert.deepEqual(few, { tries: [{}] });
});

test('总表：一个方向一行，停了的只列编号', () => {
  const all = [
    { id: 'F1', d: { title: '甲', state: 'queued' }, page: null, running: [] },
    { id: 'F2', d: { title: '乙|丙', state: 'active', tries: tries('一', '无', '无'), stuck: { ids: ['T1', 'T2'], u: 3 }, q: 'Q4' }, page: readPage(page), running: ['T9'] },
    { id: 'F3', d: { title: '丁', state: 'stopped' }, page: null, running: [] },
  ];
  const out = directionTable(all).split('\n');
  assert.equal(out[0], '方向（在做 1/3）：');
  assert.equal(out[4], '| F2 乙｜丙 | 卡住，等用户定（Q4），在跑 T9 | 挪一下就不会 | 看不见盘子 | 放成 21/96 | 3 次，最近 T2：没答案，那个数没动 |');
  assert.equal(out[5], '| F1 甲 | 排队 | 没写 | 没写 | 没写 | 还没试 |');
  assert.equal(out.at(-1), '停了的：F3');
});

test('换名重复给出旧证据，改变前提可复查，相邻问题不误拦', () => {
  const prior = [{ id: '猜1', text: '两个对照组样本没有对齐（排除：T8）', out: true }];
  const renamed = relatedGuesses(prior, '对照组样本没有对齐导致落差');
  assert.equal(renamed[0].id, '猜1');
  assert.match(renamed[0].text, /T8/);
  assert.equal(renamed[0].change, '');
  const changed = relatedGuesses(prior, '新采样器丢弃末批（复查猜1：更换采样器，见 T9 原始清单）');
  assert.equal(changed[0].change, '更换采样器，见 T9 原始清单');
  assert.deepEqual(relatedGuesses(prior, '研究样本分布变化时的外推误差'), []);
});

test('只有编号和原话能核对的用户判例可作为提示', () => {
  const row = caseLine({ what: '一次提五条', quote: '先说两条', uid: 'U3', verdict: '退回' });
  const md = [page, row, row.replace('U3', 'U99'), row.replace('先说两条', 'AI 总结')].join('\n');
  assert.deepEqual(linkedCases(md, { U3: { quote: '先说两条' } }), [row]);
});
