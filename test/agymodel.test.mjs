import test from 'node:test';
import assert from 'node:assert/strict';
import { parseModels, modelProblem, shownModel, shownNote } from '../lib/agymodel.mjs';

const relay = parseModels('gemini-4-carbon\tGemini 4 Carbon (Medium)\ngemini-4-neon\tGemini 4 Neon (High)\ngemini-3.5-flash-lite\tgemini-3.5-flash-lite\n');
const official = parseModels('Fetching available models...\ngemini-4-carbon-high\ngemini-4-carbon-low\n');

test('名单里没有的型号启动前就拦，带档位的名字指出最接近的', () => {
  assert.equal(relay.length, 3);
  assert.equal(modelProblem(relay, 'gemini-4-carbon'), null);
  const bad = modelProblem(relay, 'gemini-4-carbon-high');
  assert.match(bad, /最接近的是 gemini-4-carbon，它显示为“Gemini 4 Carbon \(Medium\)”/);
  assert.match(modelProblem(relay, 'nope'), /现在能用的：gemini-4-carbon（/);
  assert.doesNotMatch(modelProblem(relay, 'nope'), /最接近/);
});
test('官方登录列的带档位名字照用；没指定型号、拿不到名单都不拦', () => {
  assert.equal(official.length, 2);
  assert.equal(modelProblem(official, 'gemini-4-carbon-high'), null);
  assert.equal(modelProblem(relay, undefined), null);
  assert.equal(modelProblem(parseModels(undefined), 'x'), null);
});
test('启动后按右下角核对型号和档位', () => {
  const screen = `>\n${'─'.repeat(30)}\n? for shortcuts${' '.repeat(40)}auto · Gemini 4 Carbon (Medium)\n\n`;
  const shown = shownModel(screen);
  assert.equal(shown, 'Gemini 4 Carbon (Medium)');
  assert.equal(shownModel('没有底栏'), null);
  assert.ok(shownNote(relay, { model: 'gemini-4-carbon' }, shown).ok);
  assert.ok(shownNote(relay, {}, shown).ok);
  assert.match(shownNote(relay, { model: 'gemini-4-neon' }, shown).text, /注意：要的是 gemini-4-neon/);
  assert.match(shownNote(relay, { model: 'gemini-4-carbon', effort: 'high' }, shown).text, /要的档位是 high/);
  assert.equal(shownNote(relay, {}, null).ok, false);
});
