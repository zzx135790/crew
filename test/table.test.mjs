import test from 'node:test';
import assert from 'node:assert/strict';
import { sections } from '../lib/text.mjs';
import { experimentFlag, parseSupersedes, readRecord, naturalCompare, stripMarks, hasTaskRow, build } from '../lib/table.mjs';

const form = (o = {}) => Object.entries({
  问题组: '选位置题', 想回答什么: '加 3D 有没有用', 对象: '模型=OFT；层=第 32 层；L 几=L2；数据=libero；种子数=1', 一句话结果: '+1.2 点', 能信到哪: '单种子', 取代了谁: '无', ...o,
}).map(([k, v]) => `- ${k}：${v}`).join('\n');
const groups = ['VLA', '选位置题', '加3D有没有帮助'];
const rec = (id, o, report = `results/${id}.md`) => {
  const { issues, record } = readRecord(id, form(o), { groups });
  assert.deepEqual(issues, []);
  return { ...record, report };
};

test('任务卡：是不是实验', () => {
  const f = (body) => experimentFlag(sections(`## 目标\nx\n${body}`));
  assert.equal(f(''), null);
  assert.equal(f('## 是不是实验\n<!-- 写“是” -->\n'), '');
  assert.equal(f('## 是不是实验\n是，要跑推理'), true);
  assert.equal(f('## 是不是实验\n- 是'), true);
  assert.equal(f('## 是不是实验\n不是'), false);
  assert.equal(f('## 是不是实验\n否'), false);
  assert.equal(f('## 是不是实验\n是不是还没定'), 'bad');
  assert.equal(f('## 是不是实验\n看情况'), 'bad');
});

test('登记：空模板逐项报缺，填齐没有问题', () => {
  const empty = readRecord('T1', '- 问题组：\n- 想回答什么：\n- 对象：模型=；层=；L 几=；数据=；种子数=\n- 一句话结果：待填\n- 能信到哪：…\n- 取代了谁：', { groups });
  assert.ok(empty.issues.includes('缺：问题组、想回答什么、一句话结果、能信到哪、取代了谁'), empty.issues.join());
  assert.ok(empty.issues.some((x) => x.startsWith('“对象”里缺：模型、层、L 几、数据、种子数')));
  assert.ok(readRecord('T1', undefined, { groups }).issues[0].startsWith('缺：问题组、想回答什么、对象'));
  assert.deepEqual(readRecord('T1', form(), { groups }).issues, []);
});

test('登记：对象里只缺种子数时只报种子数；允许子条目、换行、加粗、英文冒号', () => {
  const one = readRecord('T1', form({ 对象: '模型=OFT；层=32；L 几=L2；数据=libero' }), { groups });
  assert.equal(one.issues.length, 1);
  assert.match(one.issues[0], /里缺：种子数（/);
  const { issues, record } = readRecord('T1', '**问题组**: VLA\n- 想回答什么：第一行\n  第二行\n- 对象：\n  - 模型：OFT；SF\n  - 层：不涉及\n  - L几：L1\n  - 数据：a|b\n  - 种子数：3\n- 一句话结果：没有，三个种子都低于门槛\n- 能信到哪：审过\n- 取代了谁：无。读法不同', { groups });
  assert.deepEqual(issues, []);
  assert.equal(record.question, '第一行 第二行');
  assert.equal(record.object, '模型=OFT；SF；层=不涉及；L 几=L1；数据=a｜b；种子数=3');
});

test('登记：问题组认同名异写，不认识的要写“新开”，不能当文件名的拒绝', () => {
  assert.equal(readRecord('T1', form({ 问题组: '加 3D 有没有帮助' }), { groups }).record.slug, '加3D有没有帮助');
  assert.equal(readRecord('T1', form({ 问题组: 'vla' }), { groups }).record.slug, 'VLA');
  assert.match(readRecord('T1', form({ 问题组: '选位置' }), { groups }).issues[0], /没有“选位置”这个问题组。现有：VLA、选位置题/);
  const fresh = readRecord('T1', form({ 问题组: '新开：重扫 “换位”' }), { groups });
  assert.deepEqual(fresh.issues, []);
  assert.equal(fresh.record.slug, '重扫换位');
  for (const bad of ['新开：../../x', '新开：a/b', '新开：.hidden', '新开：']) assert.ok(readRecord('T1', form({ 问题组: bad }), { groups }).issues.length, bad);
});

test('取代了谁：无、多个、带范围、认不出、不存在、写自己', () => {
  assert.deepEqual(parseSupersedes('无'), []);
  assert.deepEqual(parseSupersedes('无，T99-5 读法不同'), []);
  assert.deepEqual(parseSupersedes('T76（只 L3（早汇总头）、A3 那组）、T71-15'), [{ old: 'T76', note: '只 L3（早汇总头）、A3 那组' }, { old: 'T71-15', note: '' }]);
  assert.equal(parseSupersedes('以前那个实验'), null);
  assert.equal(readRecord('T1', form({ 取代了谁: '以前那个' }), { groups }).issues.length, 1);
  assert.match(readRecord('T1', form({ 取代了谁: 'T9' }), { groups, known: () => false }).issues[0], /T9 在总表和任务里都找不到/);
  assert.match(readRecord('T1', form({ 取代了谁: 'T1' }), { groups, known: () => true }).issues[0], /不能写自己/);
});

const human = `# 选位置题

人工说明，提到 T71-1 不该被标。

| 问题组 | 任务 | 结果 | 报告 |
|---|---|---|---|
| 选位置题 | T71-1、T71-10 | 甲 \\| 乙 | results/T71-1.md |
| 选位置题 | T71-11 | 提到 T71-1 | results/T71-1.md |

结尾没有换行`;
const overview = '# 总表\n\n| 层 | VLA |\n|---|---|\n| L1 | T71-1 |\n';

test('生成：旧行逐字保留，只标“任务”格，编号不误配，两次结果逐字节相同', () => {
  const pages = new Map([['选位置题', human], ['VLA', '# VLA\n']]);
  const records = [rec('T100', { 取代了谁: 'T71-1（只新候选）' }), rec('T9', { 问题组: 'VLA', 取代了谁: 'T100' })];
  const a = build({ overview, pages, records });
  const page = a.pages.get('选位置题');
  assert.match(page, /\| T71-1、T71-10 【crew：T71-1 已被 T100 取代：只新候选】 \| 甲 \\\| 乙 \|/);
  assert.match(page, /\| 选位置题 \| T71-11 \| 提到 T71-1 \|/);
  assert.match(page, /提到 T71-1 不该被标/);
  assert.ok(stripMarks(page).startsWith(`${human}\n`), '去掉标记后旧内容应与原文一致');
  assert.match(page, /\| T100 【crew：T100 已被 T9 取代】 \| 加 3D 有没有用 \|/);
  assert.match(a.overview, /- \[VLA\]\(experiments\/VLA\.md\)：T9\n- \[选位置题\]\(experiments\/选位置题\.md\)：T100\n- 已被取代的旧实验：T71-1（被 T100，只新候选）、T100（被 T9）/);
  assert.ok(a.overview.startsWith(overview));
  const b = build({ overview: a.overview, pages: a.pages, records: [...records].reverse() });
  assert.equal(b.overview, a.overview);
  assert.deepEqual([...b.pages].sort(), [...a.pages].sort());
});

test('生成：登记改了就跟着改；取代撤回后旧行还原', () => {
  const a = build({ overview, pages: new Map([['选位置题', human]]), records: [rec('T100', { 取代了谁: 'T71-1' })] });
  const b = build({ overview: a.overview, pages: a.pages, records: [rec('T100', { 一句话结果: '改成 +3 点' })] });
  assert.ok(!b.pages.get('选位置题').includes('【crew'));
  assert.match(b.pages.get('选位置题'), /改成 \+3 点/);
  assert.ok(b.pages.get('选位置题').startsWith(`${human}\n`));
});

test('生成：读不出登记的旧生成行和它的取代标记都保留；换组时行跟着走', () => {
  const a = build({ overview, pages: new Map([['选位置题', human], ['VLA', '# VLA\n']]), records: [rec('T100', { 取代了谁: 'T71-1' }), rec('T101')] });
  const b = build({ overview: a.overview, pages: a.pages, records: [rec('T101', { 问题组: 'VLA' })] });
  assert.deepEqual(b.kept, ['T100']);
  assert.match(b.pages.get('选位置题'), /【crew：T71-1 已被 T100 取代】/);
  assert.match(b.pages.get('选位置题'), /\n\| T100 \|/);
  assert.doesNotMatch(b.pages.get('选位置题'), /\n\| T101 \|/);
  assert.match(b.pages.get('VLA'), /\n\| T101 \|/);
});

test('生成：人写进程序块的内容移到块下面，不丢；标记不成对就报错', () => {
  const a = build({ overview, pages: new Map([['VLA', '# VLA\n']]), records: [rec('T1', { 问题组: 'VLA' })] });
  const dirty = a.pages.get('VLA').replace('<!-- crew:end -->', '| T5 补充 | 人写的 |\n人写的话\n<!-- crew:end -->');
  const b = build({ overview: a.overview, pages: new Map([['VLA', dirty]]), records: [rec('T1', { 问题组: 'VLA' })] });
  assert.match(b.pages.get('VLA'), /<!-- crew:end -->\n\| T5 补充 \| 人写的 \|\n人写的话\n/);
  assert.equal(b.notes.length, 1);
  assert.throws(() => build({ overview, pages: new Map([['VLA', '# VLA\n<!-- crew:begin -->\n']]), records: [] }), /不成对/);
});

test('生成：没有程序行时不碰文件；空块写“还没有”；新组建新页；没处可标时提醒', () => {
  const same = build({ overview, pages: new Map([['选位置题', human]]), records: [] });
  assert.equal(same.overview, overview);
  assert.equal(same.pages.get('选位置题'), human);
  const blk = build({ overview: '# x\n<!-- crew:begin -->\n<!-- crew:end -->\n尾', pages: new Map(), records: [] });
  assert.match(blk.overview, /-->\n（还没有）\n<!-- crew:end -->\n尾$/);
  const n = build({ overview, pages: new Map(), records: [rec('T1', { 问题组: '新开：新 组', 取代了谁: 'T30' })] });
  assert.deepEqual(n.created, ['新组']);
  assert.match(n.pages.get('新组'), /^# 新 组\n/);
  assert.match(n.notes[0], /没有 T30 的行/);
});

test('编号排序和查找', () => {
  assert.deepEqual(['T71-10', 'T9', 'T71-2', 'T71', 'T100'].sort(naturalCompare), ['T9', 'T71', 'T71-2', 'T71-10', 'T100']);
  assert.equal(hasTaskRow(human, 'T71-10'), true);
  assert.equal(hasTaskRow(human, 'T71'), false);
});
