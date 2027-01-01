import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFrontmatter } from '../lib/skills.mjs';
import { inputText, boxEmpty, draftState, hasDialog, codexCurrentWorktree, isBusy, pickOption, sections, findSection, cutSection, stripAnsi } from '../lib/text.mjs';

// 以下截屏片段取自 2026-12-02 实测（tmux capture-pane -e）
const E = '\x1b';
const claudeIdle = `${E}[38;5;244m────${E}[39m\n${E}[39m❯ ${E}[2mTry "how does <filepath> work?"${E}[0m${E}[39m${E}[49m\n${E}[38;5;244m────${E}[39m\n  ${E}[38;5;211m⏵⏵ bypass permissions on${E}[39m`;
const claudeTyped = `${E}[39m❯ abc 用户\n${E}[38;5;244m────${E}[39m`;
const codexIdle = `${E}[1m›${E}[0m${E}[39m${E}[49m ${E}[2mAsk Codex to do anything${E}[0m${E}[39m${E}[49m\n  ${E}[38;5;223mGPT-6.1-Sol high${E}[39m`;
const codexTyped = `${E}[1m›${E}[0m${E}[39m${E}[49m abc 用户\n  ${E}[38;5;223mGPT-6.1-Sol high${E}[39m`;
const agyIdle = `${E}[38;5;111m>${E}[39m ${E}[38;5;109mAuto mode: edits & safe commands auto-approved (shift+tab to cycle)${E}[39m\n${E}[38;5;238m────${E}[39m`;
const agyTyped = `${E}[38;5;111m>${E}[39m abc 用户\n${E}[38;5;238m────${E}[39m`;

test('输入框：占位提示算空，用户打的字能识别', () => {
  assert.equal(inputText(claudeIdle), '');
  assert.equal(inputText(codexIdle), '');
  assert.equal(inputText(agyIdle), '');
  assert.equal(inputText(claudeTyped), 'abc 用户');
  assert.equal(inputText(codexTyped), 'abc 用户');
  assert.equal(inputText(agyTyped), 'abc 用户');
  assert.equal(inputText('no prompt here\nplain'), null);
});

test('输入框：取最下面一行，历史里的用户消息不算', () => {
  const s = `${E}[39m❯ [team] 测试消息 #1\n● PING-OK 1\n${claudeIdle}`;
  assert.equal(inputText(s), '');
});

// 2026-12-30 实测：Claude Code 2.1.358、Codex 0.178.0 的输入框夹在两条横线之间
const bar = `${E}[38;5;244m${'─'.repeat(40)}${E}[39m`;
const box = (body) => `❯ 旧消息\n${bar}\n${body}\n${bar}\n  ⏵⏵ bypass permissions on`;
test('重画之后：看清整个输入框是空的才算空', () => {
  for (const s of [`${E}[38;5;248m❯ ${E}[39m`, `${E}[1m${E}[39m›${E}[0m${E}[39m${E}[49m ${E}[2mAsk Codex to do anything${E}[0m${E}[39m`]) assert.ok(boxEmpty(box(s)));
  assert.ok(boxEmpty(`${bar.replace('─'.repeat(5), '─ x ─')}\n正文\n${box(`${E}[39m❯ `)}`));
  // 第一行空、第二行有字；彩色的字；草稿里自带提示符；光有一行字；粘贴来的横线和提示符
  for (const s of ['❯ \n  第二行', `❯ ${E}[38;5;153m/compact${E}[39m`, '❯ abc\n  ❯ ', '❯ abc', `❯ 复制的输出\n  ${'─'.repeat(14)}\n  ❯ `]) assert.ok(!boxEmpty(box(s)), s);
  assert.equal(inputText(box('❯ \n  第二行')), ''); // 平常的判断看不出来，所以重画之后要用严的
  // 框没画全、画到屏幕外、清了屏、提问框
  for (const s of [`${bar}\n❯ `, `❯ 旧消息\n正文\n  ⏵⏵ bypass permissions on`, '', box(' Ask  Q1\n  ❯ 1. A')]) assert.ok(!boxEmpty(s), s);
});

const claudeTrust = ` Do you trust this folder?\n ❯ No, exit\n   Yes, I trust this folder and its repository\n Enter to confirm · Esc to cancel`;
const claudeBypass = `  ❯ No, exit\n    Yes, I accept\n  Enter to confirm · Esc to cancel`;
const agyTrust = `Do you trust the contents of this project?\n> Yes, I trust this folder\n  No, exit\n  ↑/↓ Navigate · enter Confirm`;

const codexTrust = `  Trust this folder? Codex can read, edit, and run files here.\n› 1. Trust and continue\n  2. Back to Agent Command Center\n  enter continue · esc back`;

// Codex 0.180.0 在隔离的 Git 仓库里输入 /new，分别取宽屏和窄屏的菜单。
const worktreeMenu = `  Where should the new conversation run?


› 1. Use current Git worktree  Keep using the current working directory
  2. Create new Git worktree   Create a separate checkout of this repository in another directory

  enter select · esc back`;
test('Codex /new 仅认完整且当前工作树在第一项并已选中的菜单', () => {
  assert.ok(hasDialog(worktreeMenu));
  assert.ok(codexCurrentWorktree('旧消息\n' + worktreeMenu));
  assert.ok(codexCurrentWorktree(worktreeMenu.replace('working directory','working\n directory')));
  assert.ok(codexCurrentWorktree('  Where should the new\n  conversation run?\n\n› 1. Use current Git worktree\n  2. Create new Git worktree\n\n  enter select · esc back'));
  const moved = worktreeMenu.replace('› 1.', '  1.').replace('  2.', '› 2.');
  assert.ok(hasDialog(moved));
  for (const other of [
    moved, worktreeMenu.replace('new conversation', 'forked conversation'),
    worktreeMenu.replace('Create new', 'Delete this'), worktreeMenu.replace('1.', '2.'),
    worktreeMenu.replace('enter select · esc back', ''), worktreeMenu + '\n' + codexIdle,
    worktreeMenu + '\n› 草稿', codexTrust, 'Keep worktree, end tmux session',
  ]) assert.equal(codexCurrentWorktree(other), false, other);
});

test('启动对话框：识别并算出移动步数', () => {
  assert.equal(pickOption(codexTrust, [/Yes, I trust/i, /Trust and continue/i]), 0);
  for (const s of [claudeTrust, claudeBypass, agyTrust, codexTrust]) assert.ok(hasDialog(s));
  const ans = [/Yes, I trust/i, /Yes, I accept/i, /\bSkip\b(?! until)/i];
  assert.equal(pickOption(claudeTrust, ans), 1);
  assert.equal(pickOption(claudeBypass, ans), 1);
  assert.equal(pickOption(agyTrust, ans), 0);
  assert.ok(!hasDialog(stripAnsi(claudeIdle)));
});

// 2026-12-16 实测：Claude Code 的提问框（AskUserQuestion）。没认出来时，消息被打进“Type something else”，回车后成了这一问的答案
const claudeAsk = `  Ask  Q1   Q2   Q3   Submit\n\n  Q1 — pick one option.\n  ❯ 1. A\n       Option A\n    2. B\n    4. Type something else\n\n  ↑/↓ to navigate · ←/→ to switch · enter to select · esc to cancel`;
const claudeAskTyping = `  ❯ 4. 用户正在写的回答\n\n  ↑/↓ to navigate · enter to submit · ctrl+g to edit in Vim · esc to cancel`;

test('提问框：Claude 的 AskUserQuestion 要算对话框，不能投递', () => {
  assert.ok(hasDialog(claudeAsk));
  assert.ok(hasDialog(claudeAskTyping));
  // 正文里出现提示文字、底部是正常输入框：不算对话框
  const quoted = `${claudeAsk}\n● 上面是复现结果\n  ⎿  Tip: Double-tap esc to rewind\n\n────\n❯ \n────\n  ⏵⏵ auto mode on (shift+tab to cycle) · esc to interrupt`;
  assert.ok(!hasDialog(quoted));
});

// 2026-12-19 实测：agy 生成时的底栏。旧规则把它当成对话框，消息一直不送，status 报“对话框挡着”
const agyBusy = `⣷  Generating...\n└ Tip: Use /voice (or press f5) to record your prompt with your microphone.\n────\n>\n────\nesc to cancel                                                            auto · Gemini 4 Carbon (Medium)`;

test('agy 生成中：算忙，不算对话框，可以投递', () => {
  assert.ok(!hasDialog(agyBusy));
  assert.ok(isBusy(agyBusy));
  assert.equal(inputText(agyBusy), '');
  for (const s of [claudeTrust, claudeBypass, claudeAsk, claudeAskTyping]) assert.ok(hasDialog(s));
});

test('忙碌状态', () => {
  assert.ok(isBusy('◦ Working (25s • esc to interrupt) · 1 background terminal'));
  assert.ok(!isBusy('› Ask Codex to do anything'));
});

test('markdown 分节：去掉注释，空节为空串', () => {
  const md = '# T1\n\n## 目标\n<!-- 说明 -->\n做 X\n\n## 不做\n<!-- 只有注释 -->\n\n## 必读（可选）\n- /a/b\n';
  const s = sections(md);
  assert.equal(s['目标'], '做 X');
  assert.equal(s['不做'], '');
  assert.equal(findSection(s, '必读'), '- /a/b');
});

test('技能 frontmatter：去引号，取单行 name/description', () => {
  const fm = parseFrontmatter('---\nname: paper-navigator\ndescription: "Find papers"\nallowed-tools: x\n---\nbody');
  assert.deepEqual(fm, { name: 'paper-navigator', description: 'Find papers' });
  assert.deepEqual(parseFrontmatter('---\nname: a\ndescription: >\n  Search papers\n  on arXiv.\nlicense: x\n---\n'), { name: 'a', description: 'Search papers on arXiv.' });
  assert.deepEqual(parseFrontmatter('no frontmatter'), {});
});

test('切出一节：拼回去等于原文；边界拿不准就报错', () => {
  const t = (id) => (h) => h.match(/^路线 (\w+)/)?.[1] === id;
  const md = '# 页\n\n## 路线 T5：甲\n### 小节\n```\nls\n```\n\n## \u3000协作约定\n留着\n##\u00a0又一节\n尾';
  const r = cutSection(md, t('T5'));
  assert.equal(r.section, '## 路线 T5：甲\n### 小节\n```\nls\n```\n\n'); // 井号后是全角或不换行空格的标题也算下一节
  assert.equal(r.before + r.section + r.after, md);
  assert.throws(() => cutSection(md, t('T9')), /没有这一节/);
  assert.throws(() => cutSection(`${md}\n## 路线 T5：又一个`, t('T5')), /2 个/);
  const doubt = (body, before = '') => assert.throws(() => cutSection(`${before}## 路线 T1：甲\n${body}\n## 尾\n留`, t('T1')), /拿不准/, body);
  doubt('```\n# 命令\n```');
  doubt('```\n## 不是标题\n```');
  doubt('# 附录\n留');
  doubt('  ## 缩进的标题\n留');
  doubt('<!-- 注释 -->## 协作约定\n留');
  doubt('内容\n-->', '<!--\n');
});

test('agy 的输入框：彩色提示算空，草稿和认不出的不算（2026-12-30 真窗口的样子）', () => {
  const E = '\x1b', bar = `${E}[38;5;238m${'─'.repeat(40)}`, p = `${E}[38;5;111m>${E}[39m`;
  const box = (...l) => `正文\n${bar}\n${l.join('\n')}\n${bar}\n${E}[38;5;109m? for shortcuts${E}[39m`;
  const panel = `\n  ● [21:43:46] sleep 77 running\n${bar}\nesc to cancel`;
  for (const s of [box(p), box(`${p} ${E}[38;5;109mAuto mode: edits${E}[39m`), box(p) + panel]) assert.ok(boxEmpty(s, 'agy'), s);
  for (const s of [box(`${p} draft`), box(p, '  第二行'), box(`${p} /mod`), box(`${p} draft`) + panel, box(`${E}[38;5;111m!${E}[39m`), `${bar}\n${p}`, ''])
    assert.ok(!boxEmpty(s, 'agy'), s);
});

test('刚打进去的消息还在不在输入框里', () => {
  const E = '\x1b';
  const bar = '─'.repeat(40);
  const msg = '[crew 打回] 第1项：计分单位逐例交代，一条样本是否就是完整四格，results/T1.md 里写明。第2项：分母怎么算。';
  const wrap = (s) => `› ${s.match(/.{1,20}/g).join('\n  ')}`;
  const foot = `  ${E}[38;5;6mGPT-6.3${E}[39m · ~/x · ${E}[38;5;5m${msg.slice(0, 30)}${E}[39m`; // Codex 底栏会带上对话标题
  const idle = `› ${E}[2mAsk Codex to do anything${E}[0m`;
  const ruled = (s) => `› 旧消息\n正文\n${bar}\n${s}\n${bar}\n${foot}`;
  const plain = (s) => `› 旧消息\n\n正文\n\n${s}\n\n${foot}`;
  for (const screen of [ruled, plain]) {
    const at = (s) => draftState(screen(s), msg, 'codex');
    assert.equal(at(wrap(msg)), 'held');
    assert.equal(at(wrap(msg.slice(0, 30))), 'held'); // 还没显示全
    assert.equal(at(wrap(msg.slice(25))), 'held'); // 框放不下，只露出后半段
    assert.equal(at(wrap(`${msg} 等等我还没说完`)), 'mixed');
    assert.equal(at(wrap(`等等 ${msg}`)), 'mixed');
    assert.equal(at(idle), 'gone');
    assert.equal(at('› 分母'), 'gone'); // 用户新打的，碰巧消息里也有
    assert.equal(at('› 继续'), 'gone');
  }
  // 发出去以后消息进了上面的对话，不能认成还在框里
  assert.equal(draftState(plain(idle).replace('旧消息', msg), msg, 'codex'), 'gone');
  assert.equal(draftState('没有输入框', msg, 'codex'), null);
  assert.equal(draftState(`${ruled(wrap(msg))}\n  Enter to confirm · Esc to cancel`, msg, 'claude'), null);
  assert.equal(draftState(`${bar}\n> ${msg}\n${bar}\n底栏`, msg, 'agy'), 'held');
  assert.equal(draftState(`${bar}\n> ${E}[38;5;109mAuto mode: edits${E}[39m\n${bar}\n底栏`, msg, 'agy'), 'gone');
});

// Codex ultra 档的提示符是 »。屏幕文字都是编的
const E2 = '\x1b', rule = '─'.repeat(40);
const ultra = (body) => `${E2}[1m${E2}[38;5;141m»${E2}[0m${E2}[39m${E2}[49m ${body}`;
const ultraIdle = ultra(`${E2}[2mAsk Codex to do anything${E2}[0m${E2}[39m${E2}[49m`);
const sentMsg = '[crew 打回] 示例消息：把苹果数清楚，再写进示例报告。';
const above = (input) => `› ${sentMsg}\n\n• 收到\n${rule}\n${input}\n${rule}\n  底栏`;

test('» 空框：上方的同一条消息算已发出', () => {
  assert.equal(draftState(above(ultraIdle), sentMsg, 'codex'), 'gone');
  assert.equal(inputText(above(ultraIdle)), '');
  assert.ok(boxEmpty(above(ultraIdle), 'codex'));
});

test('» 框里真卡着消息：held；后面多了字：mixed', () => {
  assert.equal(draftState(above(ultra(sentMsg)), sentMsg, 'codex'), 'held');
  assert.equal(draftState(above(ultra(`${sentMsg} 等一下`)), sentMsg, 'codex'), 'mixed');
});

test('» 框里是用户草稿', () => {
  const s = above(ultra('香蕉 » 梨'));
  assert.equal(inputText(s), '香蕉 » 梨');
  assert.equal(draftState(s, sentMsg, 'codex'), 'gone');
  assert.ok(!boxEmpty(s, 'codex'));
});

test('» 不画横线时照样认得；pickOption 认 » 选中项', () => {
  const s = (input) => `› ${sentMsg}\n\n• 收到\n\n${input}\n\n  底栏`;
  assert.equal(draftState(s(ultraIdle), sentMsg, 'codex'), 'gone');
  assert.equal(draftState(s(ultra(sentMsg)), sentMsg, 'codex'), 'held');
  assert.equal(inputText(s(ultra('香蕉'))), '香蕉');
  assert.equal(pickOption('» 1. 甲\n  2. 乙', [/乙/]), 1);
});

test('两条横线间的提示符认不出：null，不拿上方历史当输入框', () => {
  for (const input of [`§ ${sentMsg}`, '§ 香蕉', '§ ']) {
    assert.equal(draftState(above(input), sentMsg, 'codex'), null, input);
    assert.equal(draftState(above(input), sentMsg, 'agy'), null, input);
  }
  // 横线都在历史里、下面是不画横线的 Codex 输入框：照旧
  assert.equal(draftState(`${rule}\n正文\n${rule}\n\n› ${sentMsg}\n\n  底栏`, sentMsg, 'codex'), 'held');
});

test('认 » 不改变 Claude 和 agy 的判断', () => {
  const draftLine = box('❯ \n  » 引文'); // 续行以 » 开头，不是提示符
  assert.equal(inputText(draftLine), '');
  assert.ok(!boxEmpty(draftLine));
  assert.equal(draftState(box('❯ 甲 » 乙'), '甲 » 乙', 'claude'), 'held');
  assert.equal(draftState(`${rule}\n> 甲 » 乙 › 丙\n${rule}\n底栏`, '甲 » 乙 › 丙', 'agy'), 'held');
});

test('两条横线都在历史里、下方是不画横线的 Codex 输入框：以下方为准', () => {
  const idle = `${E2}[2mAsk Codex to do anything${E2}[0m`;
  for (const old of ['»', '›', '❯']) {
    const s = (quote, input) => [rule, `${old} ${quote}`, rule, '', input, '', '  底栏'].join('\n');
    for (const p of ['›', '»']) {
      const why = `${old} ${p}`;
      assert.equal(draftState(s('引文', `${p} 甲`), '甲', 'codex'), 'held', why);
      assert.equal(draftState(s('引文', `${p} 甲 乙`), '甲', 'codex'), 'mixed', why);
      assert.equal(draftState(s('甲', `${p} 草稿`), '甲', 'codex'), 'gone', why);
      assert.equal(inputText(s('甲', `${p} 草稿`)), '草稿', why);
      assert.ok(!boxEmpty(s('引文', `${p} 甲`), 'codex'), why);
      // 历史框是空的，也不能拿它说下方有字的输入框是空的
      assert.ok(!boxEmpty(s(idle, `${p} 甲`), 'codex'), why);
      assert.equal(inputText(s('引文', `${p} ${idle}`)), '', why);
    }
  }
  // 有横线的输入框下面缩进的 > 或 ❯ 是底栏，不顶掉输入框
  for (const foot of ['  > 底栏', '  ❯ 底栏']) assert.equal(draftState(`${rule}\n❯ 甲\n${rule}\n${foot}`, '甲', 'claude'), 'held', foot);
});
