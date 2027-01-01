import test from 'node:test';
import assert from 'node:assert/strict';
import { readonlyOutputConflicts, readonlyOutputWarning, readonlyWritePolicy } from '../lib/readonly-preflight.mjs';

const policy = (overrides = {}) => readonlyWritePolicy({
  id: 'T6', dir: '/cooperation', workdir: '/repository', ...overrides,
});

test('T2 类明确额外产物在只读任务派出前提示，且提示保留原白名单', () => {
  const card = { '只做': '先在协作目录建立 `research_T6/research_plan.md`，并在 `research_T6/` 保存分项目 findings。' };
  const allowed = policy();
  const warning = readonlyOutputWarning(card, allowed);
  assert.deepEqual(readonlyOutputConflicts(card, allowed), ['research_T6/research_plan.md', 'research_T6/']);
  assert.match(warning, /research_T6\/research_plan\.md/);
  assert.match(warning, /research_T6\//);
  assert.match(warning, /\/cooperation\/results\/T6\.md/);
  assert.match(warning, /\/cooperation\/results\/T6\.progress\.md/);
  assert.match(warning, /任务报告或进度/);
  assert.match(warning, /上级代为归档/);
  assert.match(warning, /不授予权限，也不阻止派工/);
  assert.equal(allowed.text, '不修改代码仓库 /repository 里的任何文件；只写 /cooperation/results/T6.md 和 /cooperation/results/T6.progress.md，以及自己发起、卡号以 T6-D 开头并接数字的讨论卡');
});

test('本任务报告和进度可以写，引用输入及不做里的禁止路径不误报', () => {
  const card = {
    '只做': '把结果写进 `results/T6.md`，更新 `/cooperation/results/T6.progress.md`；核对引用文件 `research_T6/source.md`。',
    '必读': '- 写入 `research_T6/readme.md` 的要求只用于核对旧情况',
    '不做': '- 不得修改 `research_T6/blocked.md`',
  };
  assert.deepEqual(readonlyOutputConflicts(card, policy()), []);
  assert.equal(readonlyOutputWarning(card, policy()), '');
});

test('明确由上级归档的文件不算执行者的写入要求', () => {
  const card = { '只做': '整理 findings 交上级，由上级代归档到 `research_T6/findings.md`。' };
  assert.deepEqual(readonlyOutputConflicts(card, policy()), []);
});

test('只读 leader 可写既有例外，其他方向文件仍提示', () => {
  const lead = policy({ id: 'T1', lead: true, ownedDirections: ['F1'] });
  const allowedCard = { '只做': '更新 `PROJECT.md` 的路线 T1，保存 `directions/F1.md` 并建立 `tasks/T1-1.md` 和 `tasks/T1-D2.md`。' };
  assert.deepEqual(readonlyOutputConflicts(allowedCard, lead), []);
  const disallowed = { '只做': '更新 `directions/F2.md`，另写 `tasks/T2-1.md`。' };
  assert.deepEqual(readonlyOutputConflicts(disallowed, lead), ['directions/F2.md', 'tasks/T2-1.md']);
  assert.match(lead.text, /项目页 \/cooperation\/PROJECT\.md 里“路线 T1”一节/);
  assert.match(lead.text, /自己负责的方向页/);
  assert.match(lead.text, /T1-\*\.md/);
});

test('没有明确产物路径或输出动词时不推断额外写入', () => {
  const card = { '只做': '阅读 `research_T6/input.md`，比较报告中的几种情况。' };
  assert.deepEqual(readonlyOutputConflicts(card, policy()), []);
});

test('读取输入后写入另一个目标时不把输入路径误报', () => {
  const card = { '只做': '读取 `research_T6/input.md` 并在报告中记录它，再生成 `research_T6/result.md`。' };
  assert.deepEqual(readonlyOutputConflicts(card, policy()), ['research_T6/result.md']);
});

test('完成标准里的明确写入目标也能被发现', () => {
  const card = { '完成标准': '最终导出结果到 `deliverables/summary.md`。' };
  assert.deepEqual(readonlyOutputConflicts(card, policy()), ['deliverables/summary.md']);
});

test('目标、只做和完成标准中的明确禁止写入不误报，正向写入仍提示', () => {
  const negative = {
    '目标': '不得修改 `bin/crew`。',
    '只做': '不要更新 `lib/crew.mjs`。',
    '完成标准': '不得写入 `results/other.md`。',
  };
  assert.deepEqual(readonlyOutputConflicts(negative, policy()), []);
  const positive = {
    '目标': '创建 `docs/new.md`。',
    '只做': '更新 `lib/crew.mjs`。',
    '完成标准': '输出到 `results/final.md`。',
  };
  assert.deepEqual(readonlyOutputConflicts(positive, policy()), ['docs/new.md', 'lib/crew.mjs', 'results/final.md']);
});

test('不加写入动作不提示', () => {
  const negative = { '目标': '不修改 `bin/crew`。' };
  assert.deepEqual(readonlyOutputConflicts(negative, policy()), []);
});

test('不能复现后写入仍提示', () => {
  const positive = { '只做': '把不能复现的情况写入 `research_T6/open.md`。' };
  assert.deepEqual(readonlyOutputConflicts(positive, policy()), ['research_T6/open.md']);
});

test('普通只读任务只可写自己的讨论卡，不可写下级或其他任务卡', () => {
  const ordinary = policy();
  const card = { '只做': '写 `tasks/T6-D1.md`、`tasks/T6-1.md` 和 `tasks/T7-D1.md`。' };
  assert.equal(ordinary.allows('tasks/T6-D1.md'), true);
  assert.equal(ordinary.allows('tasks/T6-1.md'), false);
  assert.equal(ordinary.allows('tasks/T7-D1.md'), false);
  assert.equal(ordinary.allows('tasks/T6-D1-extra.md'), false);
  assert.deepEqual(readonlyOutputConflicts(card, ordinary), ['tasks/T6-1.md', 'tasks/T7-D1.md']);
  assert.match(ordinary.scope, /自己发起.*卡号以 T6-D 开头并接数字的讨论卡/);
  assert.match(ordinary.text, /自己发起.*卡号以 T6-D 开头并接数字的讨论卡/);
});

test('普通只读说明中的讨论卡规则不会被识别为字面输出路径', () => {
  const ordinary = policy();
  assert.deepEqual(readonlyOutputConflicts({ '只做': ordinary.text }, ordinary), []);
  assert.match(ordinary.text, /自己发起.*卡号以 T6-D 开头并接数字的讨论卡/);
  const warning = readonlyOutputWarning({ '只做': '写 `tasks/T6-1.md`。' }, ordinary);
  assert.match(warning, /自己发起.*卡号以 T6-D 开头并接数字的讨论卡/);
  assert.doesNotMatch(warning, /tasks\/T6-D/);
});
