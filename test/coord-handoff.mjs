// 协调会话交接：提示让接班的重新查 pending；pending 随实时状态变，手写的承诺留在原文件里。用 cat 代替 agent。
// 每投一条消息要等两三秒，所以不放进单元测试，由 test/run.sh 和其他命令行自测并行跑。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { as, bin, CARD, dir, fill, REPORT, run, withProject } from './fixture.mjs';

await withProject(async (pane) => {
  const coord = (...args) => run(bin, args, { CREW_DIR: dir, TMUX_PANE: pane, CLAUDE_CODE_SESSION_ID: 'coord-t7' });
  fs.appendFileSync(path.join(dir, 'PROJECT.md'), '\n## 主线待答问题\n- 问1：接班信息是否完整\n');
  coord('round', '接班信息是否完整', '--done', '看清最新待办和人工承诺', '--for', '问1', '--then', '判断交接提示是否需要最小修改');

  const prompt = coord('rotate', 'coord');
  for (const want of [
    /先运行 .* pending coord/,
    /接班时重新查询 pending.*按最新状态核对已登记 A\/Q\/J、待审交付、待批讨论和方向/,
    /只保留仍有效且不在 pending 中的人工事实.*原因或上下文.*归属变化/,
    /用户交代或答应了但尚未登记/,
    /不要逐条复制 pending/,
    /过时内容不要带入新文件/,
    /不要删除其他原始交接文件或手写原件/,
    /本轮卡要写明.*答到哪一步/,
    /本次交接要写明没做完的事做到哪一步/,
    /重新运行 .*pending coord，只看最新的 .*coord\.progress\.md、PROJECT\.md 和 pending/,
    /没有把 pending 条目抄进 progress/,
  ]) assert.match(prompt, want);
  coord('rotate', 'coord', '--cancel', 'R1');

  for (const [id, owner, ...lead] of [['T3', coord, '--lead'], ['T3-2', (...args) => as('T3', ...args)]]) {
    owner('new', id, '交接样例');
    fill(`tasks/${id}.md`, CARD);
    owner('spawn', id, 'claude', '--kind', 'edit', '--readonly', ...lead);
  }
  as('T3', 'ask', '初始未答提问');
  coord('ask', '--user', '初始用户问题');
  fill('results/T3-2.md', REPORT);
  as('T3-2', 'done');
  coord('direction', 'new', '交接归属');
  coord('direction', 'F1', '--owner', 'T3');

  // 头两行是标题和本轮卡，后面一条一行
  const items = () => coord('pending', 'coord').split('\n').slice(2).map((line) => line.split(/[｜（]/)[0]);
  assert.deepEqual(items(), ['A1 T3 → coord', 'Q1 待用户决定', 'T3 运行中']);
  const progress = path.join(dir, 'results/coord.progress.md');
  const notes = '快照 S0\nA1 T3 → coord\n未登记用户承诺：接班后补充解释。\n';
  fs.writeFileSync(progress, notes);

  coord('reply', 'A1', '已答复'); // 答过的提问消失
  as('T3', 'ask', '后来新增提问'); // 新提问出现
  coord('lead', 'T3', '--off'); // 上级和方向的归属变了
  assert.deepEqual(items(), ['A2 T3 → coord', 'Q1 待用户决定', 'T3 运行中', 'T3-2 待审交付', 'F1 负责方向']);
  assert.equal(fs.readFileSync(progress, 'utf8'), notes, '手写的交接文件不该被改');
});
console.log('coord-handoff: 全部通过');
