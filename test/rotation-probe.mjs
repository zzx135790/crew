// 手动复现换班前的状态，验证本机 tmux 原位重启的可行性。仅使用临时仓库和 cat。
// node test/rotation-probe.mjs          观察现有行为
// node test/rotation-probe.mjs --check-ask   断言普通未答提问可从 status 找回
import assert from 'node:assert/strict';
import { promisify } from 'node:util';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const bin = fileURLToPath(new URL('../bin/crew', import.meta.url));
const tmp = fs.mkdtempSync('/tmp/crew-handoff-');
const dir = path.join(tmp, 'data');
const repo = path.join(tmp, 'repo');
const home = path.join(tmp, 'home');
fs.mkdirSync(path.join(home, '.config'), { recursive: true });
fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
fs.mkdirSync(path.join(home, '.codex'), { recursive: true });
const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), CLAUDE_CONFIG_DIR: path.join(home, '.claude'), CODEX_HOME: path.join(home, '.codex'), TMUX_TMPDIR: tmp, CREW_TEST_CLI: '1' };
for (const k of ['TMUX', 'TMUX_PANE', 'CREW_TASK', 'CREW_DIR', 'CREW_INSTANCE', 'CLAUDE_CODE_SESSION_ID', 'CODEX_THREAD_ID', 'ANTIGRAVITY_CONVERSATION_ID']) delete env[k];
const run = (cmd, args, vars = {}) => execFileSync(cmd, args, {
  cwd: tmp, env: { ...env, ...vars }, encoding: 'utf8', timeout: 20000, stdio: 'pipe',
}).trim();
const mux = (...args) => run('tmux', args);
const crew = (task, ...args) => run(bin, args, {
  CREW_DIR: dir, ...(task ? { CREW_TASK: task } : {}),
});
const state = () => JSON.parse(fs.readFileSync(path.join(dir, 'crew.json'), 'utf8'));
const info = (pane, format) => mux('display-message', '-p', '-t', pane, format);
const alive = pane => mux('list-panes', '-a', '-F', '#{pane_id}').split('\n').includes(pane);
function fill(file, keys) {
  const f = path.join(dir, file);
  const txt = fs.readFileSync(f, 'utf8');
  fs.writeFileSync(f, txt.replace(/^## (.+)$/gm, (line, heading) =>
    keys.includes(heading) ? line + '\n' + (heading === '方向' ? '不涉及' : '测试') : line));
}
async function waitFor(predicate, name) {
  for (let i = 0; i < 200; i++) {
    if (predicate()) return;
    await delay(50);
  }
  assert.fail('等待超时 ' + name);
}
function report(label, values) {
  console.log(label, JSON.stringify(values));
}

let isolated = false;
async function probe() {
  run('git', ['init', '-q', repo]);
  const coord = mux('-f', '/dev/null', 'new-session', '-d', '-s', 'probe', '-P', '-F', '#{pane_id}', 'cat');
  assert.ok(info(coord, '#{socket_path}').startsWith(tmp + '/'), '只允许操作本次创建的独立 tmux');
  isolated = true;
  crew(null, 'init', dir, '--repo', repo, '--base', 'main', '--pane', coord, '--agent', 'other');
  fill('PROJECT.md', ['用户硬约束与已否定方案', '已作废，不要作为依据']);
  fs.appendFileSync(path.join(dir, 'PROJECT.md'), '\n## 路线 T3：交接测试\n测试\n');
  for (const id of ['T3', 'T3-1', 'T3-2', 'T3-3']) {
    const parent = id === 'T3' ? null : 'T3';
    crew(parent, 'new', id, '交接测试');
    fill('tasks/' + id + '.md', ['目标', '方向', '主线对应', '只做', '不做', '完成标准', '停下来问']);
    crew(parent, 'spawn', id, 'claude', '--kind', 'edit', '--readonly', ...(parent ? [] : ['--lead']));
  }
  crew(null, 'name', 'T3', '换过的名');
  const { pane, window } = state().tasks.T3;
  crew('T3', 'direction', 'new', '换班测试');
  const ask = '普通提问样例';
  crew('T3-1', 'ask', ask);
  crew('T3', 'ask', '--user', '用户提问样例');
  fill('results/T3-2.md', ['结论', '覆盖与未覆盖', '改动位置', '证据', '决定归属', '自查']);
  crew('T3-2', 'done');
  crew('T3-3', 'new', 'T3-3-D1', '待批样例', '--discuss');
  fill('tasks/T3-3-D1.md', ['议题', '主线对应', '要产出']);
  crew('T3-3', 'discuss', 'T3-3-D1', '--members', 'codex,claude');

  const status = crew(null, 'status');
  const delivered = fs.readFileSync(path.join(dir, 'log.jsonl'), 'utf8').trim().split('\n')
    .map(line => JSON.parse(line)).some(e => e.type === 'delivered' && e.to === 'T3' && e.text.includes(ask));
  assert.ok(delivered);
  assert.ok(status.includes('用户提问样例'));
  assert.equal(state().tasks['T3-2'].state, 'done');
  assert.equal(state().discussions['T3-3-D1'].approver, 'T3');
  assert.equal(state().directions.F1.owner, 'T3');
  report('换班前', {
    普通提问已投递: delivered, 普通提问在状态页: status.includes(ask),
    用户问题在状态页: status.includes('用户提问样例'), 下级交付: state().tasks['T3-2'].state,
    方向负责人: state().directions.F1.owner, 待批讨论由谁审批: state().discussions['T3-3-D1'].approver,
  });
  if (process.argv.includes('--check-judge') || process.argv.includes('--check-wake')) {
    assert.throws(() => crew('T3', 'judge', '未配置'), /未配置/);
    crew(null, 'new', 'Ideas', '裁决');
    fill('tasks/Ideas.md', ['目标', '方向', '主线对应', '只做', '不做', '完成标准', '停下来问']);
    assert.throws(() => crew('T3', 'spawn', 'T3-judge', 'codex', '--judge', '--readonly'), /协调会话/);
    crew(null, 'spawn', 'Ideas', 'codex', '--judge', '--readonly');
    assert.equal(state().judge, 'Ideas');
    const judge = (...args) => run(bin, args, { CREW_DIR: dir, CREW_TASK: 'Ideas', CREW_INSTANCE: state().tasks.Ideas.instance });
    const rotate = key => {
      crew(null, 'rotate', 'Ideas');
      fs.writeFileSync(state().tasks.Ideas.progress, '核对未决 J 编号和原件');
      judge('rotate', 'Ideas', '--ready', key);
    };
    assert.throws(() => crew('T3', 'rotate', 'Ideas'), /直属负责人/);
    assert.throws(() => crew('T3', 'close', 'Ideas'), /只能关闭/);
    assert.throws(() => crew(null, 'lead', 'Ideas'), /独立/);
    if (process.argv.includes('--check-wake')) {
      crew(null, 'new', 'T4', '另一负责人');
      fill('tasks/T4.md', ['目标', '方向', '主线对应', '只做', '不做', '完成标准', '停下来问']);
      crew(null, 'spawn', 'T4', 'codex', '--kind', 'debug', '--lead', '--readonly');
      const sleep = key => crew(null, 'rotate', 'Ideas', '--sleep', key);
      const orig = state().tasks.Ideas;
      rotate('R1');
      sleep('R1');
      assert.equal(state().tasks.Ideas.rotation.phase, 'asleep');
      crew(null, 'name', 'Ideas', '守门');
      assert.equal(info(orig.pane, '#{pane_current_command}'), 'sleep');
      assert.throws(() => run(bin, ['judge', '失败测试｜F1.md'], { CREW_DIR: dir, CREW_TASK: 'T3', CREW_TEST_CLI: 'fail' }), /启动失败/);
      assert.equal(state().judgments.J1.state, 'open');
      assert.equal(state().tasks.Ideas.rotation.phase, 'failed');
      crew(null, 'rotate', 'Ideas', '--switch', 'R1');
      judge('rotate', 'Ideas', '--accept', 'R1');
      judge('ask', '--user', '还需用户裁决');
      judge('judge', '--reply', 'J1', '请用户定');
      rotate('R2');
      assert.throws(() => sleep('R2'), /待办/);
      assert.equal(state().questions.Q2.from, 'Ideas');
      crew(null, 'rotate', 'Ideas', '--cancel', 'R2');
      crew(null, 'decide', '暂停', '--for', 'Q2', '--scope', '这项暂停');
      rotate('R3');
      sleep('R3');
      await Promise.all(['T3', 'T4'].map(id => promisify(execFile)(bin, ['judge', id + '的请求｜原件路径'], {
        env: { ...env, CREW_TASK: id, CREW_DIR: dir },
      })));
      const j = state().tasks.Ideas;
      assert.equal(j.rotation.phase, 'waiting');
      assert.equal(j.pane, orig.pane);
      assert.equal(info(j.pane, '#{window_name}'), 'Ideas-守门');
      const events = fs.readFileSync(path.join(dir, 'log.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
      assert.equal(events.filter(e => e.action === 'switch' && e.key === 'R3').length, 1);
      assert.match(judge('pending'), /J2[\s\S]*J3/);
      judge('rotate', 'Ideas', '--accept', 'R3');
      const screen = mux('capture-pane', '-p', '-t', orig.pane);
      for (const who of ['T3', 'T4']) assert.ok(screen.includes(who + '的请求'));
      assert.equal(state().tasks.Ideas.starts, orig.starts);
      report('休眠后并发唤醒，失败恢复及用户问题归属', { pane: j.pane, J: state().seq.J });
      return;
    }
    crew('T3', 'judge', '议题1｜directions/F1.md');
    assert.match(crew(null, 'status'), /待裁决 J1/);
    assert.throws(() => crew(null, 'close', 'Ideas'), /未决/);
    assert.throws(() => crew('T3', 'judge', '--reply', 'J1', '代判'), /守门者/);
    judge('judge', '--reply', 'J1', '旧AI意见');
    crew('T3', 'judge', '--again', 'J1', '新证据');
    assert.match(judge('judge', 'J1'), /F1\.md[\s\S]*旧AI意见[\s\S]*新证据/);
    judge('judge', '--reply', 'J1', '再次核对');
    crew('T3', 'judge', '议题2｜results/T3-2.md');
    assert.throws(() => judge('judge', '--reply', 'J2', '另一议题'), /跨议题/);
    rotate('R1');
    crew(null, 'rotate', 'Ideas', '--switch', 'R1');
    const brief = fs.readFileSync(state().tasks.Ideas.brief, 'utf8');
    assert.match(brief, /议题2/);
    assert.doesNotMatch(brief, /旧AI意见|议题1/);
    judge('rotate', 'Ideas', '--accept', 'R1');
    judge('judge', '--reply', 'J2', '重新核对');
    assert.equal(state().seq.U, undefined);
    assert.ok(!fs.readFileSync(path.join(dir, 'DECISIONS.md'), 'utf8').includes('旧AI意见'));
    report('同议题复议、跨议题新会话', { J1: state().judgments.J1.turns.length, J2: state().judgments.J2.state });
    return;
  }
  if (process.argv.includes('--check-gate')) {
    const health = () => state().tasks.T3.health;
    const base = health();
    assert.equal(base.received, 3);
    assert.equal(base.sent, 0);
    const proj = path.join(dir, 'PROJECT.md');
    for (let i = 1; i <= 3; i++) {
      fs.appendFileSync(proj, '\n## 公共约束' + i + '\n测试');
      crew(null, 'status');
      crew(null, 'status');
      assert.equal(health().changes, i);
    }
    assert.match(crew(null, 'status'), /建议轮换/);
    crew(null, 'rebrief', 'T3');
    assert.equal(health().rebrief, 1);
    assert.equal(health().changes, 3);
    crew('T3', 'close', 'T3-2');
    assert.equal(health().closed, 1);
    assert.match(crew(null, 'rotate', 'T3'), /R1/);
    assert.match(crew(null, 'rotate', 'T3'), /未重复/);
    assert.throws(() => crew(null, 'init', dir, '--pane', pane), /受管任务/);
    assert.throws(() => crew('T3', 'rotate', 'T3', '--ready', 'R1'), /交接现状/);
    fs.writeFileSync(state().tasks.T3.progress, '等待协作。');
    const between = promisify(execFile)(bin, ['send', 'up', '切换前完整一条'], {
      env: { ...env, CREW_TASK: 'T3-1', CREW_DIR: dir },
    });
    await waitFor(() => mux('capture-pane', '-p', '-t', pane).includes('切换前完整一条'), '文字已输入');
    assert.ok(fs.existsSync(path.join(dir, 'outbox/T3.lock')), '输入中仍持有收件锁');
    crew('T3', 'rotate', 'T3', '--ready', 'R1');
    await between;
    const events = fs.readFileSync(path.join(dir, 'log.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
    const delivered = events.findIndex(e => e.type === 'delivered' && e.text.includes('切换前完整一条'));
    assert.ok(delivered > 0 && delivered < events.findIndex(e => e.action === '--ready'));
    const received = health().received;
    const sent = state().tasks['T3-1'].health.sent;
    assert.match(crew('T3-1', 'send', 'up', '拦住测试'), /交接中/);
    assert.equal(health().received, received);
    assert.ok(!mux('capture-pane', '-p', '-t', pane).includes('拦住测试'));
    assert.throws(() => crew(null, 'close', 'T3'), /轮换/);
    assert.throws(() => crew('T3', 'send', 'up', '迟到'), /交接/);
    crew(null, 'rotate', 'T3', '--cancel', 'R1');
    assert.ok(mux('capture-pane', '-p', '-t', pane).includes('拦住测试'));
    assert.equal(health().received, received + 2); // 业务消息和轮换取消各一次
    assert.equal(state().tasks['T3-1'].health.sent, sent + 1);
    return;
  }
  if (process.argv.includes('--check-ask')) {
    assert.ok(status.includes(ask), '普通未答提问在送达后仍应出现在 status 中');
    assert.equal(state().asks.A1.to, 'T3');
    assert.equal(state().questions.Q1.state, 'open');
    const prior = state().tasks.T3.instance;
    assert.ok(fs.readFileSync(path.join(dir, 'tasks/T3.brief.md'), 'utf8').includes('CREW_INSTANCE=' + prior));
    const stale = { CREW_TASK: 'T3', CREW_INSTANCE: 'old', CREW_DIR: dir };
    for (const args of [['send', 'up', '迟到'], ['close', 'T3-1'], ['done'], ['decide', '迟到', '--scope', '测试'],
      ['spawn', 'T3-4', 'claude'], ['discuss', 'T3-3-D1', '--approve']]) {
      assert.throws(() => run(bin, args, stale), /实例编号已过期/);
    }
    const pending = crew('T3', 'pending');
    for (const item of [ask, 'Q1', 'T3-2 待审交付', 'T3-3-D1 待批讨论', 'F1 负责方向']) {
      assert.ok(pending.includes(item), item);
    }
    assert.equal(crew(null, 'pending', 'T3'), pending);
    crew('T3', 'send', 'T3-1', '另一个问题');
    assert.equal(state().asks.A1.state, 'open');
    assert.throws(() => crew('T3-2', 'reply', 'A1', '无关'), /只有当前处理者/);
    crew('T3', 'reply', 'A1', '原答复');
    assert.match(crew('T3', 'reply', 'A1', '原答复'), /未重复通知/);
    assert.throws(() => crew('T3', 'reply', 'A1', '另一答复'), /不能改写/);
    assert.equal(state().asks.A1.answer, '原答复');
    assert.ok(!crew(null, 'status').includes(ask));
    assert.ok(!crew('T3', 'pending').includes(ask));
    mux('kill-pane', '-t', pane);
    const long = '长问题'.repeat(400);
    await Promise.all([long, '并发提问'].map(text => promisify(execFile)(bin, ['ask', text], {
      env: { ...env, CREW_TASK: 'T3-1', CREW_DIR: dir },
    })));
    assert.deepEqual(new Set(Object.values(state().asks).map(a => a.text)), new Set([ask, long, '并发提问']));
    assert.equal(state().seq.A, 3);
    assert.match(crew(null, 'pending', 'T3'), /全文见 crew.json 的 asks.A[23].text/);
    crew(null, 'close', 'T3');
    crew(null, 'reply', 'A2', '协调接管');
    assert.equal(state().asks.A2.by, 'coord');
    crew(null, 'close', 'T3-1');
    assert.equal(state().asks.A3.state, 'closed');
    return;
  }

  // 对原窗格直接做 tmux 可行性试验，不声称已经有 crew rotate。
  const sibling = mux('split-window', '-h', '-t', pane, '-P', '-F', '#{pane_id}', 'cat');
  const snapshot = () => ({
    window: info(pane, '#{window_id}'), pane: info(pane, '#{pane_id}'),
    name: info(pane, '#{window_name}'), layout: info(pane, '#{window_layout}'),
    active: info(window, '#{pane_id}'), neighbor: info(sibling, '#{pane_id} #{pane_pid}'),
    focus: info('probe:', '#{window_id}'),
  });
  const before = snapshot();
  assert.equal(before.window, window);
  assert.equal(before.name, 'T3-换过的名');
  const pids = [info(pane, '#{pane_pid}')];
  if (process.argv.includes('--check-repair')) {
    crew(null, 'rotate', 'T3');
    fs.writeFileSync(state().tasks.T3.progress, '已交接');
    crew('T3', 'rotate', 'T3', '--ready', 'R1');
    const same = () => crew(null, 'rotate', 'T3', '--switch', 'R1', '--same-window');
    assert.throws(same, /仍在/);
    mux('kill-pane', '-t', pane);
    assert.throws(() => crew(null, 'rotate', 'T3', '--switch', 'R1'), /不存在/);
    const { tag } = state().tasks.T3.binding;
    mux('set-option', '-w', '-t', window, '@crew_window', 'foreign');
    assert.throws(same, /归属/);
    mux('set-option', '-w', '-t', window, '@crew_window', tag);
    same();
    const t = state().tasks.T3;
    assert.equal(t.window, window);
    assert.notEqual(t.pane, pane);
    assert.equal(info(t.pane, '#{window_id}'), window);
    assert.equal(info(t.pane, '#{window_name}'), 'T3-换过的名');
    assert.equal(info(sibling, '#{pane_id} #{pane_pid}'), before.neighbor);
    assert.equal(info(window, '#{pane_id}'), before.active);
    assert.equal(info('probe:', '#{window_id}'), before.focus);
    run(bin, ['rotate', 'T3', '--accept', 'R1'], { CREW_DIR: dir, CREW_TASK: 'T3', CREW_INSTANCE: t.instance });
    mux('kill-pane', '-t', coord);
    assert.match(crew('T3-1', 'send', 'coord', '换协调者时积压'), /已不存在/);
    const updated = mux('new-window', '-d', '-P', '-F', '#{pane_id}', 'cat');
    crew(null, 'init', dir, '--pane', updated, '--agent', 'other');
    assert.ok(mux('capture-pane', '-p', '-t', updated).includes('换协调者时积压'));
    crew(null, 'close', 'T3');
    assert.equal(info(sibling, '#{pane_id} #{pane_pid}'), before.neighbor);
    report('原 pane 消失后同窗补建，协调者重绑恢复投递', { window, pane, next: t.pane });
    return;
  }
  if (process.argv.includes('--check-switch')) {
    const prev = state().tasks.T3;
    const as = (instance, ...args) => run(bin, args, { CREW_DIR: dir, CREW_TASK: 'T3', CREW_INSTANCE: instance });
    const call = (...args) => as(state().tasks.T3.instance, ...args);
    const sw = rid => crew(null, 'rotate', 'T3', '--switch', rid);
    const accept = rid => call('rotate', 'T3', '--accept', rid);
    const request = rid => {
      crew(null, 'rotate', 'T3');
      assert.throws(() => sw(rid), /阶段/);
      fs.writeFileSync(prev.progress, '最近纠正见账本，先核对待办。');
      call('rotate', 'T3', '--ready', rid);
    };
    fs.writeFileSync(prev.report, '历史报告内容'.repeat(5000));
    request('R1');
    fs.appendFileSync(prev.progress, '变化');
    assert.throws(() => sw('R1'), /依据已变/);
    assert.deepEqual(snapshot(), before);
    fs.writeFileSync(prev.progress, '最近纠正见账本，先核对待办。');
    const mock = path.join(tmp, 'mock');
    fs.mkdirSync(mock);
    const tmuxPath = run('sh', ['-c', 'command -v tmux']);
    fs.writeFileSync(path.join(mock, 'tmux'), `#!/bin/sh\nif [ "$1" = respawn-pane ]; then echo '模拟替换前中断' >&2; exit 1; fi\nexec "${tmuxPath}" "$@"\n`, { mode: 0o755 });
    const oldBrief = fs.readFileSync(prev.brief, 'utf8');
    assert.throws(() => run(bin, ['rotate', 'T3', '--switch', 'R1'], { CREW_DIR: dir, PATH: mock + ':' + env.PATH }), /模拟替换前中断/);
    assert.equal(state().tasks.T3.rotation.phase, 'starting');
    assert.equal(info(pane, '#{pane_pid}'), pids[0]);
    crew(null, 'rotate', 'T3', '--cancel', 'R1');
    assert.equal(prev.instance, state().tasks.T3.instance);
    assert.equal(fs.readFileSync(prev.brief, 'utf8'), oldBrief);
    request('R2');
    assert.throws(() => run(bin, ['rotate', 'T3', '--switch', 'R2'], { CREW_DIR: dir, TMUX_PANE: pane, CREW_TASK: 'coord' }), /之外/);
    assert.match(crew('T3-1', 'ask', '等接管'), /交接中/);
    const archive = () => ['PROJECT.md', 'results/INDEX.md', 'DECISIONS.md', 'EXPERIMENTS.md', 'directions/F1.md'].map(f =>
      fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), 'utf8') : null);
    const archived = archive();
    mux('send-keys', '-t', pane, '-l', '> 草稿');
    assert.throws(() => sw('R2'), /草稿/);
    assert.ok(mux('capture-pane', '-p', '-t', pane).includes('> 草稿'));
    // 测试进程自行清理自己的模拟输入，crew 不得替用户清空。
    mux('send-keys', '-t', pane, 'C-u');
    await waitFor(() => !mux('capture-pane', '-p', '-t', pane).includes('> 草稿'), '清除模拟草稿');
    const idle = state();
    assert.throws(() => run(bin, ['rotate', 'T3', '--switch', 'R2'], { CREW_DIR: dir, CREW_TEST_CLI: 'fail' }), /启动失败/);
    assert.equal(state().tasks.T3.rotation.phase, 'failed');
    assert.deepEqual(state().tasks.T3.health, idle.tasks.T3.health);
    assert.match(crew('T3-1', 'send', 'up', '失败期间'), /交接中/);
    assert.ok(!mux('capture-pane', '-p', '-t', pane).includes('失败期间'));
    assert.deepEqual(snapshot(), before);
    pids.push(info(pane, '#{pane_pid}'));
    sw('R2');
    const next = state().tasks.T3;
    assert.equal(next.rotation.phase, 'waiting');
    assert.notEqual(next.instance, prev.instance);
    assert.notEqual(next.sessionId, prev.sessionId);
    assert.throws(() => as(prev.instance, 'rotate', 'T3', '--accept', 'R2'), /过期/);
    assert.throws(() => crew('T3', 'rotate', 'T3', '--accept', 'R2'), /缺失/);
    assert.throws(() => call('spawn', 'T3-4', 'codex'), /交接/);
    assert.throws(() => accept('R1'), /编号/);
    assert.throws(() => crew(null, 'rotate', 'T3', '--cancel', 'R2'), /阶段/);
    assert.equal(next.pane, pane);
    assert.deepEqual(snapshot(), before);
    pids.push(info(pane, '#{pane_pid}'));
    assert.equal(new Set(pids).size, 3);
    // 模拟 tmux 已经换进程、状态文件还停留在换进程前的提交。
    const torn = state();
    torn.tasks.T3.binding = prev.binding;
    torn.tasks.T3.rotation.phase = 'starting';
    fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify(torn));
    assert.match(sw('R2'), /未重复/);
    assert.equal(state().tasks.T3.rotation.phase, 'waiting');
    assert.equal(state().tasks.T3.binding.pid, pids.at(-1));
    assert.equal(info(pane, '#{pane_pid}'), pids.at(-1));
    const brief = fs.readFileSync(next.brief, 'utf8');
    for (const item of ['--accept R2', 'pending', 'F1.md', 'A1', 'Q1', '待批讨论', '待审交付', 'CREW_INSTANCE=' + next.instance]) assert.ok(brief.includes(item), item);
    assert.doesNotMatch(brief, /历史报告内容|然后直接开工|已有报告/);
    fs.appendFileSync(prev.progress, '接班前有变');
    assert.throws(() => accept('R2'), /重读/);
    assert.equal(state().tasks.T3.rotation.phase, 'waiting');
    assert.match(accept('R2'), /接管成功/);
    assert.match(accept('R2'), /未重复/);
    assert.equal(state().tasks.T3.health.received, 2); // 接班后才投的提问、普通消息
    assert.equal(state().tasks.T3.health.sent, 1); // 本次接班回执
    assert.ok(mux('capture-pane', '-p', '-t', pane).includes('失败期间'));
    assert.deepEqual(archive(), archived);
    for (const key of ['directions', 'discussions', 'questions', 'asks']) assert.deepEqual(state()[key], idle[key]);
    // 唯一来自下级的变化是失败期间 T3-1 又发了一条消息。
    idle.tasks['T3-1'].health.sent++;
    for (const id of ['T3-1', 'T3-2', 'T3-3']) assert.deepEqual(state().tasks[id], idle.tasks[id]);
    for (const key of ['parent', 'role', 'allow', 'branch', 'mode', 'workdir', 'starts', 'rounds', 'state', 'agent', 'model', 'effort']) assert.equal(next[key], prev[key]);
    report('crew rotate 原位重试及接班成功', { ...before, pids, briefLength: brief.length });
    return;
  }
  for (const [marker, program] of [
    ['NEW_AGENT', 'cat'], ['START_FAILED', 'bash --noprofile --norc -i'], ['RETRY_AGENT', 'cat'],
  ]) {
    const fail = marker === 'START_FAILED';
    const shell = fail ? '(exit 42) || printf "START_FAILED %s\\n" "$?"' : 'printf "' + marker + '\\n"';
    mux('respawn-pane', '-k', '-t', pane, '-c', repo, shell + '; exec ' + program);
    await waitFor(() => mux('capture-pane', '-p', '-t', pane).includes(fail ? 'START_FAILED 42' : marker)
      && info(pane, '#{pane_current_command}') === program.split(' ')[0], marker);
    assert.deepEqual(snapshot(), before);
    assert.equal(info(pane, '#{pane_current_path}'), repo);
    pids.push(info(pane, '#{pane_pid}'));
    if (fail) {
      const msg = crew('T3-1', 'send', 'up', '重试期间的消息');
      assert.match(msg, /只有 shell/);
      assert.ok(!mux('capture-pane', '-p', '-t', pane).includes('重试期间的消息'));
    }
  }
  assert.equal(new Set(pids).size, 4);
  await waitFor(() => mux('capture-pane', '-p', '-t', pane).includes('重试期间的消息'), '队列恢复投递');
  await waitFor(() => !fs.existsSync(path.join(dir, 'outbox/T3.flusher')), '投递完成');
  report('tmux 原位重启、模拟失败和重试', {
    ...before, pids, 邻格与布局及焦点保持: true, 消息未打入失败后的空壳且重试后收到: true,
  });

  // 旧的关闭再启动路径作为对照。这里所有窗口都属于本次创建的临时服务器。
  crew(null, 'close', 'T3');
  crew(null, 'spawn', 'T3', 'claude', '--readonly');
  const after = state();
  report('close 再 spawn', {
    window: after.tasks.T3.window, pane: after.tasks.T3.pane, 邻格仍在: alive(sibling),
    方向负责人: after.directions.F1.owner, 待批讨论由谁审批: after.discussions['T3-3-D1'].approver,
    下级所属: after.tasks['T3-1'].parent, 下级交付: after.tasks['T3-2'].state,
  });

  // 只在本次新建的临时窗口中模拟原 pane 消失。备用方式只能保证同窗，不能保证原布局。
  const old = after.tasks.T3;
  const kept = mux('split-window', '-h', '-t', old.pane, '-P', '-F', '#{pane_id}', 'cat');
  const keptPid = info(kept, '#{pane_pid}');
  const focus = info('probe:', '#{window_id}');
  mux('kill-pane', '-t', old.pane);
  assert.ok(!alive(old.pane));
  assert.equal(info(kept, '#{window_id}'), old.window);
  const next = mux('split-window', '-d', '-h', '-t', kept, '-c', repo, '-P', '-F', '#{pane_id}', 'cat');
  assert.notEqual(next, old.pane);
  assert.equal(info(next, '#{window_id}'), old.window);
  assert.equal(info(kept, '#{pane_pid}'), keptPid);
  assert.equal(info(old.window, '#{pane_id}'), kept);
  assert.equal(info('probe:', '#{window_id}'), focus);
  report('原 pane 缺失后同窗重建', {
    window: old.window, oldPane: old.pane, newPane: next, 保留邻格进程和焦点: true,
  });
}
try {
  await probe();
} finally {
  if (isolated) mux('kill-session', '-t', 'probe');
  fs.rmSync(tmp, { recursive: true, force: true });
}
