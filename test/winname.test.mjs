import test from 'node:test';
import assert from 'node:assert/strict';
import { clean, shorten, nameFromCard, windowName, pad } from '../lib/winname.mjs';

test('短名去掉 tmux 会认错的字符', () => {
  assert.equal(clean(' “审: 读出.代码” '), '审读出代码');
  assert.equal(clean("it's a:b.c"), 'it-s-a-b-c');
  assert.equal(clean('#{pane_id}#(x)'), 'pane_id-x');
  assert.equal(clean('Ｆ１：看　图'), 'F1看图');
  assert.equal(clean('=@%!$*?[]…：“”'), '');
});

test('短名最多 6 个汉字，断在词边上', () => {
  assert.equal(shorten('一二三四五六'), '一二三四五六');
  assert.ok([...shorten('提想法下一轮的负责人')].length <= 6);
  assert.equal(shorten('abcdefghijklmnop'), 'abcdefghijkl');
  assert.equal(shorten('审T232-3'), '审T232-3');
  assert.equal(shorten('审OpenVLAModel读出代码'), '审OpenVLAMod');
  assert.equal(shorten('审'), '审');
  assert.equal(shorten(clean('查 --checkpoint 参数')), '查-checkpoin');
  assert.equal(shorten(clean('F1 的 checkpoint 规则')), 'F1的checkpoi');
  assert.equal(shorten(clean('查 ---------------- 参数')), '查-参数');
});

test('先用卡上的窗口名，没写取标题', () => {
  const card = (title, own = '<!-- 说明 -->') => `# ${title}\n\n## 窗口名（可选）\n${own}\n\n## 目标\nx\n`;
  assert.equal(nameFromCard(card('T5：很长的标题', '- 审读出代码'), 'T5'), '审读出代码');
  assert.equal(nameFromCard(card('T5：折角清点：量得稳不稳'), 'T5'), '折角清点');
  assert.equal(nameFromCard(card('T5（讨论）：怎样选头'), 'T5'), '怎样选头');
  assert.equal(nameFromCard(card('T5-1：审 T5：代码'), 'T5-1'), '审T5');
  assert.equal(nameFromCard(card('T51 的事'), 'T5'), 'T51的事');
  assert.equal(nameFromCard('# T5：旧卡没有这一节\n', 'T5'), nameFromCard(card('T5：旧卡没有这一节'), 'T5'));
  assert.equal(nameFromCard(card('T5：……'), 'T5'), '');
  assert.equal(nameFromCard(card('T5：Codex：审窗口命名'), 'T5'), shorten('审窗口命名'));
  assert.equal(nameFromCard(card('T5：claude'), 'T5'), '');
  assert.equal(nameFromCard('', 'T5'), '');
});

test('窗口名和对齐', () => {
  assert.equal(windowName('T5', '审代码'), 'T5-审代码');
  assert.equal(windowName('T5', ''), 'T5');
  assert.equal(pad('审代码', 8), '审代码  ');
});
