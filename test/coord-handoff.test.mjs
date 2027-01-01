import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const bin = fileURLToPath(new URL('../bin/crew', import.meta.url));

test('协调交接提示复用 pending，快照变化不丢人工承诺', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-t7-handoff-'));
  const dir = path.join(root, 'data');
  const repo = path.join(root, 'repo');
  const home = path.join(root, 'home');
  fs.mkdirSync(home, { recursive: true });
  const baseEnv = {
    ...process.env,
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    CODEX_HOME: path.join(home, '.codex'),
    GEMINI_CONFIG_DIR: path.join(home, '.gemini'),
    AGY_CONFIG_DIR: path.join(home, '.agy'),
    TMUX_TMPDIR: root,
    CREW_TEST_CLI: '1',
  };
  for (const key of ['TMUX', 'TMUX_PANE', 'CREW_TASK', 'CREW_DIR', 'CREW_INSTANCE',
    'CLAUDE_CODE_SESSION_ID', 'CODEX_THREAD_ID', 'ANTIGRAVITY_CONVERSATION_ID']) delete baseEnv[key];
  const run = (command, args, vars = {}) => execFileSync(command, args, {
    cwd: root,
    env: { ...baseEnv, ...vars },
    encoding: 'utf8',
    stdio: 'pipe',
    timeout: 20000,
  }).trim();
  const state = () => JSON.parse(fs.readFileSync(path.join(dir, 'crew.json'), 'utf8'));
  const fill = (file, headings) => {
    const target = path.join(dir, file);
    const text = fs.readFileSync(target, 'utf8');
    fs.writeFileSync(target, text.replace(/^## (.+)$/gm, (line, heading) => (
      headings.includes(heading) ? `${line}\n${heading === '方向' ? '不涉及' : '测试'}` : line
    )));
  };
  const cardHeadings = ['目标', '方向', '主线对应', '只做', '不做', '完成标准', '停下来问'];
  let session;
  try {
    run('git', ['init', '-q', repo]);
    session = run('tmux', ['-f', '/dev/null', 'new-session', '-d', '-s', 't7-probe', '-P', '-F', '#{pane_id}', 'cat']);
    run(bin, ['init', dir, '--repo', repo, '--base', 'main', '--pane', session, '--agent', 'other']);
    const coord = (...args) => run(bin, args, {
      CREW_DIR: dir,
      TMUX_PANE: session,
      CLAUDE_CODE_SESSION_ID: 'coord-t7',
    });
    fill('PROJECT.md', ['用户硬约束与已否定方案', '已作废，不要作为依据']);
    fs.appendFileSync(path.join(dir, 'PROJECT.md'), '\n## 主线待答问题\n- 问1：接班信息是否完整\n');
    coord('round', '接班信息是否完整', '--done', '看清最新待办和人工承诺', '--for', '问1', '--then', '判断交接提示是否需要最小修改');

    const prompt = coord('rotate', 'coord');
    assert.match(prompt, /先运行 .* pending coord/);
    assert.match(prompt, /接班时重新查询 pending.*按最新状态核对已登记 A\/Q\/J、待审交付、待批讨论和方向/);
    assert.match(prompt, /只保留仍有效且不在 pending 中的人工事实.*原因或上下文.*归属变化/);
    assert.match(prompt, /用户交代或答应了但尚未登记/);
    assert.match(prompt, /不要逐条复制 pending/);
    assert.match(prompt, /过时内容不要带入新文件/);
    assert.match(prompt, /不要删除其他原始交接文件或手写原件/);
    assert.match(prompt, /本轮卡要写明.*答到哪一步/);
    assert.match(prompt, /本次交接要写明没做完的事做到哪一步/);
    assert.match(prompt, /重新运行 .*pending coord，只看最新的 .*coord\.progress\.md、PROJECT\.md 和 pending/);
    assert.match(prompt, /没有把 pending 条目抄进 progress/);
    coord('rotate', 'coord', '--cancel', 'R1');

    fs.appendFileSync(path.join(dir, 'PROJECT.md'), '\n## 路线 T3：交接测试\n测试\n');
    const spawnTask = (id, parent = null) => {
      const owner = parent ? (...args) => run(bin, args, {
        CREW_DIR: dir,
        CREW_TASK: parent,
        CREW_INSTANCE: state().tasks[parent].instance,
      }) : coord;
      owner('new', id, '交接样例');
      fill(`tasks/${id}.md`, cardHeadings);
      owner('spawn', id, 'claude', '--kind', 'edit', '--readonly', ...(parent ? [] : ['--lead']));
    };
    spawnTask('T3');
    spawnTask('T3-2', 'T3');
    const task = (id, ...args) => run(bin, args, {
      CREW_DIR: dir,
      CREW_TASK: id,
      CREW_INSTANCE: state().tasks[id].instance,
    });
    task('T3', 'ask', '初始未答提问');
    coord('ask', '--user', '初始用户问题');
    fill('results/T3-2.md', ['结论', '覆盖与未覆盖', '改动位置', '证据', '决定归属', '自查']);
    task('T3-2', 'done');
    coord('direction', 'new', '交接归属');
    coord('direction', 'F1', '--owner', 'T3');

    const before = coord('pending', 'coord');
    const progress = path.join(dir, 'results/coord.progress.md');
    const manualPromise = '未登记用户承诺：接班后补充解释。';
    fs.writeFileSync(progress, `快照 S0\n${before}\n${manualPromise}\n`);
    assert.match(before, /A1 T3 → coord/);
    assert.match(before, /Q1 待用户决定/);
    assert.match(before, /T3 运行中/);
    assert.doesNotMatch(before, /A2|T3-2 待审交付|F1 负责方向/);

    // S1 已答复的提问应从实时视图消失。
    coord('reply', 'A1', '已答复');
    // S2 新增的未决提问应在实时视图出现。
    task('T3', 'ask', '后来新增提问');
    // S3 上级和方向归属变化应反映在实时视图中。
    coord('lead', 'T3', '--off');
    const after = coord('pending', 'coord');
    assert.doesNotMatch(after, /A1 T3 → coord/);
    for (const expected of ['A2 T3 → coord', 'Q1 待用户决定', 'T3 运行中', 'T3-2 待审交付', 'F1 负责方向']) {
      assert.match(after, new RegExp(expected.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    }
    const saved = fs.readFileSync(progress, 'utf8');
    assert.match(saved, /A1 T3 → coord/);
    assert.match(saved, new RegExp(manualPromise));
    assert.doesNotMatch(after, /未登记用户承诺：接班后补充解释/);

    const beforeItems = before.split('\n').filter(line => /^(A\d+|Q\d+|T3(?:-\d+)?(?:$| ))/.test(line));
    const afterItems = after.split('\n').filter(line => /^(A\d+|Q\d+|T3(?:-\d+)?(?:$| )|F1 )/.test(line));
    assert.equal(beforeItems.length, 3);
    assert.equal(afterItems.length, 5);
    assert.equal(beforeItems.filter(line => afterItems.includes(line)).length, 2);
    assert.equal(beforeItems.filter(line => !afterItems.includes(line)).length, 1);
    assert.equal(afterItems.filter(line => !beforeItems.includes(line)).length, 3);
  } finally {
    if (session) {
      try { run('tmux', ['kill-session', '-t', 't7-probe']); } catch {}
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});
