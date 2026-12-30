import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sessionOf, countCompactions, due, markFresh, EVERY } from '../lib/rules.mjs';
import { pickConstraints, sectionsFor, roleOf, isReview, leftNote, SECTIONS } from '../lib/constraints.mjs';
import { cardDirection, keepWay } from '../lib/direction.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-rules-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
process.env.HOME = tmp;
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, '.claude');
process.env.CODEX_HOME = path.join(tmp, '.codex');
const files = {
  claude: ['.claude/projects/p/s1.jsonl', '{"type":"system","subtype":"compact_boundary"}'],
  codex: ['.codex/sessions/2026/12/30/rollout-2026-12-30T10-00-00-s1.jsonl', '{"timestamp":"t","type":"compacted","payload":{}}'],
  agy: ['.gemini/antigravity-cli/brain/s1/.system_generated/logs/transcript.jsonl', '{"step_index":3,"type":"CHECKPOINT"}'],
};
const run = (dir, who, session) => { const r = due(dir, who, session); r.commit(); return r.what; };

test('三个平台各认各的会话编号，人在普通终端里敲的认不出', () => {
  assert.deepEqual(sessionOf({ CODEX_THREAD_ID: 'a', CLAUDE_CODE_SESSION_ID: 'b' }, 'claude'), { agent: 'claude', id: 'b' });
  assert.deepEqual(sessionOf({ ANTIGRAVITY_CONVERSATION_ID: 'c' }, 'other'), { agent: 'agy', id: 'c' });
  assert.equal(sessionOf({ CLAUDE_CODE_SESSION_ID: 'b' }, 'codex'), null);
  assert.equal(sessionOf({}, 'other'), null);
});

for (const [agent, [rel, mark]] of Object.entries(files)) {
  test(`${agent}：新会话不送，压缩一次送一次，下一条命令提醒一句`, () => {
    const f = path.join(tmp, rel); const dir = path.join(tmp, `crew-${agent}`); const s = { agent, id: 's1' };
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, '{"type":"user"}\n');
    markFresh(dir, 'T1');
    assert.equal(run(dir, 'T1', s), null);
    // 正文里提到标记的不算
    fs.appendFileSync(f, JSON.stringify({ type: 'user', text: mark }) + '\n');
    assert.equal(run(dir, 'T1', s), null);
    fs.appendFileSync(f, mark); // 还没写完的一行先不算，写完再算
    assert.equal(run(dir, 'T1', s), null);
    fs.appendFileSync(f, '\n');
    assert.equal(due(dir, 'T1', s).what, 'card'); // 没写出去（没 commit），下次还送
    assert.equal(run(dir, 'T1', s), 'card');
    assert.equal(run(dir, 'T1', s), 'line');
    assert.equal(run(dir, 'T1', s), null);
    // 升级前就在跑、没有记录的会话：送一次
    assert.equal(run(dir, 'T2', s), 'card');
  });
}

test('找不到会话记录时按命令条数送', () => {
  const dir = path.join(tmp, 'crew-none'); const s = { agent: 'agy', id: 'missing' };
  markFresh(dir, 'T1');
  const seen = Array.from({ length: EVERY * 2 }, () => run(dir, 'T1', s));
  assert.equal(seen.filter((x) => x === 'card').length, 2);
  assert.equal(seen[EVERY - 1], 'card');
});

test('标记跨过读取块的边界也数得到', () => {
  const f = path.join(tmp, 'big.jsonl');
  fs.writeFileSync(f, `{"x":"${'a'.repeat((1 << 20) - 20)}"}\n${files.claude[1]}\n{"half"`);
  const r = countCompactions(f, 'claude');
  assert.equal(r.count, 1);
  assert.equal(countCompactions(f, 'claude', r.offset).count, 0);
});

const HARD = `说明\n${SECTIONS.map((n) => `### ${n}\n- 给${n}的（U1）\n  接着写的一行`).join('\n\n')}`;
const got = (want) => SECTIONS.filter((n) => pickConstraints(HARD, want).text.includes(`- 给${n}的（U1）\n  接着写的一行`));

test('硬约束：每种会话收到所有人加自己那几节', () => {
  const cases = [
    [{ who: 'lead' }, ['负责人']],
    [{ who: 'judge' }, ['想法这条线', '守门者']],
    [{ who: 'idea' }, ['想法这条线', '叩门人']],
    [{ who: 'task' }, ['执行任务']],
    [{ who: 'task', gpu: '0' }, ['执行任务', '拿到卡的任务']],
    [{ who: 'task', allow: 'U3' }, ['执行任务', '拿到卡的任务']],
    [{ who: 'lead', allow: 'U3' }, ['负责人']],
    [{ who: 'discuss' }, []],
    [{ who: 'discuss', ideas: true }, ['想法这条线']],
    [{ who: 'task', review: true }, SECTIONS.slice(1)],
  ];
  for (const [x, own] of cases) assert.deepEqual(got(sectionsFor(x)), ['所有人', ...own], JSON.stringify(x));
  const r = pickConstraints(HARD, sectionsFor({ who: 'idea' }));
  assert.match(r.text, /^说明/);
  assert.deepEqual(r.left, ['协调会话', '守门者', '负责人', '执行任务', '拿到卡的任务']);
  assert.match(leftNote(r.left, '/x/PROJECT.md'), /协调会话、守门者.*\/x\/PROJECT\.md/);
  assert.equal(leftNote([], '/x'), '');
  assert.equal(isReview('T1-rev', ''), true);
  assert.equal(isReview('T1', '# T1：复核 T2'), true);
  assert.equal(isReview('T1', '# T1：写脚本'), false);
});

test('硬约束：旧项目页整份发，认不出的小标题发给所有人并报出来', () => {
  const none = new Set(['所有人']);
  for (const old of ['- 甲\n- 乙', '### 研究\n- 甲\n### 用卡\n- 乙']) assert.equal(pickConstraints(old, none).text, old);
  const r = pickConstraints('### 所有人\n- 甲\n### 环境\n- 乙\n### 执行任务（负责人也守）\n- 丙\n### 负责人\n- 丁', none);
  assert.match(r.text, /甲[^]*乙[^]*丙/);
  assert.doesNotMatch(r.text, /丁/);
  assert.deepEqual(r.odd, ['环境', '执行任务（负责人也守）']);
  assert.deepEqual(r.left, ['负责人']);
});

test('小标题后面能写说明，改名前的叫法还认', () => {
  const text = '### 所有人\n- 甲\n### 想法这条线（总 idea 者、方向的 idea 者都守；讨论想法的讨论组也发）\n- 乙\n### 总 idea 者（T147，全项目一个），另加\n- 丙\n### 方向的 idea 者（每个方向自己的，由负责人派），另加\n- 丁';
  const idea = pickConstraints(text, sectionsFor({ who: 'idea' }));
  assert.deepEqual([idea.left, idea.odd], [['守门者'], []]);
  assert.match(idea.text, /甲[^]*乙[^]*丁/);
  assert.deepEqual(pickConstraints(text, sectionsFor({ who: 'judge' })).left, ['叩门人']);
  assert.deepEqual(pickConstraints(text, sectionsFor({ who: 'task' })).left, ['想法这条线', '守门者', '叩门人']);
});

test('只有卡上写明提想法、找新方向的才算叩门人', () => {
  const role = (x) => roleOf({ way: keepWay(cardDirection({ 方向: x })) });
  for (const x of ['不涉及（给 F1 提想法）', '- 不涉及（给 F1、F2 提猜测）', '不涉及(给方向 F1 提新想法)', '找新方向']) assert.equal(role(x), 'idea', x);
  for (const x of ['不涉及', '不涉及（给 F1 写代码）', '不涉及（给 F1 提想法的人写工具）', '不涉及（整理 F1 提过的想法）']) assert.equal(role(x), 'task', x);
  assert.equal(roleOf({}), 'task');
  assert.equal(roleOf({ judge: true, way: { state: 'scout' } }), 'judge');
  assert.equal(roleOf({ role: 'lead', way: { state: 'off' } }), 'lead');
  assert.equal(roleOf({ group: 'D1' }), 'discuss');
});

test('平台自带的服务放行，模型起的后台作业不放行', async () => {
  const { platformHelper } = await import('../lib/rules.mjs');
  const { spawn } = await import('node:child_process');
  const clean = { PATH: process.env.PATH };
  const run = (env, detached) => spawn('sleep', ['30'], { env: { ...clean, ...env }, detached, stdio: 'ignore' });
  const kids = [
    run({ CLAUDE_CODE_SESSION_ID: 'x' }, false), // Claude 的 MCP 服务也带会话编号
    run({ CLAUDE_PID: '1' }, true), run({ CLAUDE_PID: '1' }, false), run({}, true),
    run({ CODEX_THREAD_ID: 'x' }, true), run({}, false),
  ];
  try {
    await new Promise((r) => setTimeout(r, 200));
    const ok = (i, agent) => platformHelper(kids[i].pid, process.pid, agent);
    assert.equal(ok(0, 'claude'), true);
    assert.equal(ok(5, 'codex'), true);
    for (const i of [1, 2, 3]) assert.equal(ok(i, 'claude'), false, `作业 ${i}`);
    assert.equal(ok(4, 'codex'), false);
    assert.equal(ok(5, 'other'), false);
    assert.equal(platformHelper(999999999, process.pid, 'claude'), false);
  } finally { kids.forEach((k) => k.kill()); }
});
