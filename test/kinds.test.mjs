import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { KINDS, kindOf, choose, tableText, nameHere, reviewedBy } from '../lib/kinds.mjs';

test('models.md 的分工表和代码里的是同一份', () => {
  const md = fs.readFileSync(new URL('../references/models.md', import.meta.url), 'utf8');
  const table = md.split('\n## 匹配表\n')[1].match(/(^\|.*\n)+/m)[0].trim(); // 这一节的第一张表
  assert.equal(table, tableText());
  assert.deepEqual(KINDS.map((k) => k.kind), ['talk', 'design', 'idea', 'edit', 'long', 'debug', 'review', 'search', 'chore', 'write', 'proto']);
});

test('Codex 在表里一律是 max', () => {
  const all = KINDS.flatMap((k) => [k.pick, ...(k.alt || []), ...Object.values(k.by || {})]).filter((p) => p?.agent === 'codex');
  assert.ok(all.length > 5);
  for (const p of all) assert.deepEqual([p.model, p.effort], ['gpt-6.3-astra', 'max']);
});

test('没写的型号和档位按类型补，和默认不同就算偏离', () => {
  const pick = (kind, x) => { const r = choose(kind, x); return [r.model, r.effort, r.off]; };
  assert.deepEqual(pick('edit', { agent: 'claude' }), ['sonnet', 'medium', false]);
  assert.deepEqual(pick('edit', { agent: 'claude', model: 'sonnet', effort: 'medium' }), ['sonnet', 'medium', false]);
  assert.deepEqual(pick('edit', { agent: 'claude', effort: 'high' }), ['sonnet', 'high', true]);
  assert.deepEqual(pick('edit', { agent: 'claude', model: 'opus' }), ['opus', 'medium', true]);
  assert.deepEqual(pick('edit', { agent: 'codex' }), ['gpt-6.3-astra', 'max', true], '备选也算偏离');
  assert.deepEqual(pick('debug', { agent: 'codex' }), ['gpt-6.3-astra', 'max', false]);
  assert.deepEqual(pick('debug', { agent: 'codex', effort: 'ultra' }), ['gpt-6.3-astra', 'ultra', true]);
  assert.deepEqual(pick('debug', { agent: 'claude' }), ['opus', 'xhigh', true]);
  assert.deepEqual(pick('chore', { agent: 'codex' }), ['gpt-6.3-astra', 'max', true], '表里没这一格，Codex 仍用 max');
  assert.deepEqual(pick('proto', { agent: 'claude' }), [null, null, true], '表里没有的格子不替它编');
  assert.deepEqual(pick('idea', { agent: 'agy' }), ['gemini-4-carbon-high', null, false]);
});

test('审查的默认看执行者是哪个平台', () => {
  const def = (target) => choose('review', { agent: 'codex', target }).def;
  assert.equal(def('claude').agent, 'codex');
  for (const t of ['codex', 'agy']) assert.deepEqual(def(t), { agent: 'claude', model: 'opus', effort: 'high' });
  assert.equal(def(null), null);
  const tasks = { T5: {}, 'T3-3': {} };
  assert.equal(reviewedBy(tasks, 'T5-rev'), 'T5');
  assert.equal(reviewedBy(tasks, 'T3-3-rev2'), 'T3-3');
  assert.equal(reviewedBy(tasks, 'T9-rev'), null, '没有这个任务');
  assert.equal(reviewedBy(tasks, 'T5-revise'), null);
  assert.equal(reviewedBy(tasks, 'T5'), null);
});

test('agy 的型号名跟登录渠道走', () => {
  const relay = ['gemini-4-carbon', 'gemini-4-hydrogen', 'gemini-4-neon'].map((name) => ({ name }));
  assert.equal(nameHere(relay, 'gemini-4-carbon-high'), 'gemini-4-carbon');
  assert.equal(nameHere(relay, 'gemini-4-hydrogen-medium'), 'gemini-4-hydrogen');
  assert.equal(nameHere([{ name: 'gemini-4-carbon-high' }, { name: 'gemini-4-carbon' }], 'gemini-4-carbon-high'), 'gemini-4-carbon-high');
  assert.equal(nameHere([], 'gemini-4-carbon-high'), 'gemini-4-carbon-high', '问不到名单就照表');
  assert.equal(nameHere([{ name: '别的' }], 'gemini-4-carbon-high'), 'gemini-4-carbon-high', '都没有就留给启动前的核对去拒绝');
  const here = (m) => nameHere(relay, m);
  assert.equal(choose('idea', { agent: 'agy', model: 'gemini-4-carbon', agyName: here }).off, false);
  assert.equal(kindOf('没有'), undefined);
});
