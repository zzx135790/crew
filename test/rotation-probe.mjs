// 原位轮换、待办和守门者的自测，用 cat 代替 agent。
// 用法：node test/rotation-probe.mjs ask|gate|wake|judge|repair|switch
import assert from 'node:assert/strict';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { as, bin, CARD, crew, dir, env, events, fill, info, mux, REPORT, research, run, state, text, tmp, withProject } from './fixture.mjs';

const check = process.argv[2];
if (!['ask', 'gate', 'wake', 'judge', 'repair', 'switch'].includes(check)) { console.error('要写检查哪一项：ask、gate、wake、judge、repair、switch'); process.exit(2); }
async function waitFor(predicate, name) {
  for (let i = 0; i < 200; i++) {
    if (predicate()) return;
    await delay(50);
  }
  assert.fail('等待超时 ' + name);
}

await withProject(async (coord) => {
  research({ round: false });
  for (const id of ['T3', 'T3-1', 'T3-2', 'T3-3']) {
    const parent = id === 'T3' ? null : 'T3';
    crew(parent, 'new', id, '交接测试');
    fill('tasks/' + id + '.md', CARD);
    crew(parent, 'spawn', id, 'claude', '--kind', 'edit', '--readonly', ...(parent ? [] : ['--lead']));
  }
  crew(null, 'name', 'T3', '换过的名');
  const { pane, window } = state().tasks.T3;
  crew('T3', 'direction', 'new', '换班测试');
  const ask = '普通提问样例';
  crew('T3-1', 'ask', ask);
  crew('T3', 'ask', '--user', '用户提问样例');
  fill('results/T3-2.md', REPORT);
  crew('T3-2', 'done');
  crew('T3-3', 'new', 'T3-3-D1', '待批样例', '--discuss');
  fill('tasks/T3-3-D1.md', ['议题', '主线对应', '要产出']);
  crew('T3-3', 'discuss', 'T3-3-D1', '--members', 'codex,claude');

  const status = crew(null, 'status');
  assert.ok(events().some(e => e.type === 'delivered' && e.to === 'T3' && e.text.includes(ask)));
  assert.ok(status.includes('用户提问样例'));
  assert.equal(state().tasks['T3-2'].state, 'done');
  assert.equal(state().discussions['T3-3-D1'].approver, 'T3');
  assert.equal(state().directions.F1.owner, 'T3');
  if (check === 'judge' || check === 'wake') {
    assert.throws(() => crew('T3', 'judge', '未配置'), /未配置/);
    crew(null, 'new', 'Ideas', '裁决');
    fill('tasks/Ideas.md', CARD);
    assert.throws(() => crew('T3', 'spawn', 'T3-judge', 'codex', '--judge', '--readonly'), /协调会话/);
    crew(null, 'spawn', 'Ideas', 'codex', '--judge', '--readonly');
    assert.equal(state().judge, 'Ideas');
    const judge = (...args) => as('Ideas', ...args);
    const rotate = key => {
      crew(null, 'rotate', 'Ideas');
      fs.writeFileSync(state().tasks.Ideas.progress, '核对未决 J 编号和原件');
      judge('rotate', 'Ideas', '--ready', key);
    };
    assert.throws(() => crew('T3', 'rotate', 'Ideas'), /直属负责人/);
    assert.throws(() => crew('T3', 'close', 'Ideas'), /只能关闭/);
    assert.throws(() => crew(null, 'lead', 'Ideas'), /独立/);
    if (check === 'wake') {
      crew(null, 'new', 'T4', '另一负责人');
      fill('tasks/T4.md', CARD);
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
      assert.equal(events().filter(e => e.action === 'switch' && e.key === 'R3').length, 1);
      assert.match(judge('pending'), /J2[\s\S]*J3/);
      judge('rotate', 'Ideas', '--accept', 'R3');
      const screen = mux('capture-pane', '-p', '-t', orig.pane);
      for (const who of ['T3', 'T4']) assert.ok(screen.includes(who + '的请求'));
      assert.equal(state().tasks.Ideas.starts, orig.starts);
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
    assert.ok(!text('DECISIONS.md').includes('旧AI意见'));
    return;
  }
  if (check === 'gate') {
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
    assert.ok(fs.lstatSync(path.join(dir, 'outbox/T3.lock'), { throwIfNoEntry: false }), '输入中仍持有收件锁');
    crew('T3', 'rotate', 'T3', '--ready', 'R1');
    await between;
    const log = events();
    const delivered = log.findIndex(e => e.type === 'delivered' && e.text.includes('切换前完整一条'));
    assert.ok(delivered > 0 && delivered < log.findIndex(e => e.action === '--ready'));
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
  if (check === 'ask') {
    assert.ok(status.includes(ask), '普通未答提问在送达后仍应出现在 status 中');
    assert.equal(state().asks.A1.to, 'T3');
    assert.equal(state().questions.Q1.state, 'open');
    const prior = state().tasks.T3.instance;
    assert.ok(text('tasks/T3.brief.md').includes('CREW_INSTANCE=' + prior));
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

  // 旁边多开一格，比对轮换前后：窗口、名字、布局、邻格和焦点都不该变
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
  if (check === 'repair') {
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
    return;
  }
  if (check === 'switch') {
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
  }
});
console.log(`rotation-probe ${check}: 全部通过`);
