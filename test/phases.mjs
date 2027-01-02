// 真实命令 + 独立 tmux（cat 代替 agent）：任务的几种状态、前置、中止、取代、旧会话失效、旧项目补登记。
import assert from 'node:assert/strict';
import { spawn as background } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { edit, dir, env, events, fill, run, bin, state, text, withProject, crew, as, CARD, REPORT } from './fixture.mjs';
import { phaseOf } from '../lib/tasks.mjs';

const no = (re, fn) => assert.throws(fn, (e) => { assert.match(e.stderr + e.stdout, re); return true; });
const phase = (id) => phaseOf(state(), id).phase;
const make = (id, ...more) => { crew(null, 'new', id, `做 ${id}`, ...more); fill(`tasks/${id}.md`, CARD); };
const spawn = (id) => crew(null, 'spawn', id, 'claude', '--kind', 'search', '--readonly');
const deliver = (id) => { if (!/\n测试/.test(text(`results/${id}.md`))) fill(`results/${id}.md`, REPORT); as(id, 'done'); };

await withProject(async () => {
  // 1. 建卡就登记；前置没完成不让派；不许成环、不许依赖自己和上级
  make('T1'); make('T2', '--needs', 'T1');
  assert.deepEqual([phase('T1'), phase('T2')], ['pending', 'waiting']);
  assert.match(crew(null, 'status'), /还没启动（2）：\n {2}T1 +待执行｜做 T1\n {2}T2 +等待前置（T1 待执行）｜做 T2/);
  const before = text('crew.json');
  no(/前置还没完成：T1 待执行/, () => spawn('T2'));
  no(/绕成一圈：T1 → T2 → T1/, () => crew(null, 'relate', 'T1', 'add', 'needs', 'T2'));
  no(/不能依赖自己/, () => crew(null, 'relate', 'T1', 'add', 'needs', 'T1'));
  no(/没有任务 T9/, () => crew(null, 'relate', 'T1', 'add', 'needs', 'T9'));
  assert.equal(text('crew.json'), before, '被拒绝的什么都不改');
  assert.ok(!fs.existsSync(path.join(dir, 'worktrees/T2')));

  // 2. 执行中 → 阻塞 → 执行中 → 已交付 → 已完成；下游变成可派，但不自动派
  spawn('T1'); assert.equal(phase('T1'), 'running'); assert.equal(state().plans.T1, undefined);
  as('T1', 'ask', '用哪份数据'); assert.equal(phase('T1'), 'blocked');
  assert.match(crew(null, 'status', 'T1'), /^T1 .*阻塞[^\n]*\n[^\n]*\n {2}等上级答复 A1/);
  no(/还没交付过，不能记为已完成/, () => crew(null, 'close', 'T1', '--result', 'completed'));
  crew(null, 'reply', 'A1', '用甲'); assert.equal(phase('T1'), 'running');
  deliver('T1'); assert.equal(phase('T1'), 'delivered'); assert.equal(phase('T2'), 'waiting', '交付了还要审过关闭才算完成');
  assert.match(crew(null, 'close', 'T1'), /记为已完成。\n {2}前置已齐、可以派：T2/);
  assert.deepEqual([phase('T1'), phase('T2')], ['completed', 'pending']); assert.equal(state().tasks.T2, undefined);
  spawn('T2'); assert.deepEqual(state().tasks.T2.needs, [{ id: 'T1', starts: 1, rounds: 1 }]);
  no(/已经开工，前置只在派之前管用/, () => crew(null, 'relate', 'T2', 'remove', 'needs', 'T1', '--reason', 'x'));

  // 3. 关了的可以显式接续；接续后旧会话的命令一律拒绝，新会话带新编号照常；下游标出前置变了
  const old = state().tasks.T1.instance;
  spawn('T1'); assert.equal(state().tasks.T1.starts, 2); assert.equal(phase('T1'), 'running'); assert.equal(state().tasks.T1.history[0].result, 'completed');
  no(/实例编号已过期或缺失/, () => crew('T1', 'send', 'up', '没带编号'));
  no(/实例编号已过期或缺失/, () => run(bin, ['done'], { CREW_DIR: dir, CREW_TASK: 'T1', CREW_INSTANCE: old }));
  as('T1', 'send', 'up', '我是新的');
  fill('results/T1.md', REPORT); crew(null, 'done', 'T1'); assert.equal(phase('T1'), 'delivered', '上级代交付不受影响'); crew(null, 'reopen', 'T1', '再看看');
  assert.match(crew(null, 'status', 'T2'), /开工后前置变了：T1/);

  // 4. 没交付就关记为已中止；中止的前置不放行，要接续或写理由去掉
  assert.match(crew(null, 'close', 'T1', '--reason', '思路错了'), /记为已中止（没有交付）/);
  assert.deepEqual([phase('T1'), state().tasks.T1.reason], ['aborted', '思路错了']);
  make('T3'); make('T4', '--needs', 'T3');
  assert.match(crew(null, 'close', 'T3', '--reason', '不做了'), /T3 已中止（没有启动过）.*\n {2}还在等前置：T4（T3 已中止）/);
  assert.equal(phase('T4'), 'waiting'); no(/中止的前置不会自动放行/, () => spawn('T4'));
  no(/去掉关系要写 --reason/, () => crew(null, 'relate', 'T4', 'remove', 'needs', 'T3'));
  assert.doesNotMatch(crew(null, 'status'), /T3 .*做 T3/, '中止的不占默认视图'); assert.match(crew(null, 'status', '--all'), /T3 +已中止（不做了）/);
  crew(null, 'relate', 'T4', 'remove', 'needs', 'T3', '--reason', 'T4 改用现成结果'); assert.equal(phase('T4'), 'pending');
  spawn('T3'); assert.equal(phase('T3'), 'running', '中止过的能显式接续');

  // 5. 取代：旧任务的报告、状态、索引都不动，两头都查得到；也不能互相取代
  const kept = [text('results/T1.md'), text('results/INDEX.md'), JSON.stringify(state().tasks.T1)];
  crew(null, 'relate', 'T4', 'add', 'supersedes', 'T1', '--scope', '只取代第二组', '--reason', '口径改了');
  assert.deepEqual([text('results/T1.md'), text('results/INDEX.md'), JSON.stringify(state().tasks.T1)], kept);
  assert.match(crew(null, 'status', 'T1'), /报告 .*T1\.md[\s\S]*已被 T4 取代（范围：只取代第二组）：口径改了/);
  assert.match(crew(null, 'status', 'T4'), /取代了 T1/);
  no(/绕成一圈/, () => crew(null, 'relate', 'T1', 'add', 'supersedes', 'T4'));
  make('T5'); assert.match(crew(null, 'relate', 'T5', 'add', 'needs', 'T1'), /T1 已被 T4 取代/);

  // 6. 旧版建的卡、旧版关的任务：用到时补登记；结果没记的不当成完成，核实后才算
  edit((s) => { delete s.plans.T5; delete s.links.T5; delete s.tasks.T1.result; });
  crew(null, 'relate', 'T5', 'add', 'needs', 'T1');
  assert.deepEqual([phase('T1'), phase('T5'), state().plans.T5.title], ['unknown', 'waiting', '做 T5']);
  no(/“结果没记”的是旧版关的/, () => spawn('T5'));
  no(/是旧版关的，没记结果/, () => crew(null, 'close', 'T1', '--result', 'completed'));
  assert.match(crew(null, 'close', 'T1', '--result', 'completed', '--reason', '第一次交付的报告 T1.r1 已审过'), /前置已齐、可以派：T5/);
  no(/已经记为“已完成”/, () => crew(null, 'close', 'T1', '--result', 'aborted', '--reason', 'x'));

  // 7. 负责人：只能改自己下级的关系；下级不能依赖上级；下级可派时通知它
  make('L1'); crew(null, 'spawn', 'L1', 'claude', '--kind', 'long', '--readonly', '--lead');
  as('L1', 'new', 'L1-1', '第一步'); as('L1', 'new', 'L1-2', '第二步', '--needs', 'L1-1');
  fill('tasks/L1-1.md', CARD); fill('tasks/L1-2.md', CARD);
  no(/L1 是 L1-1 的上级/, () => as('L1', 'relate', 'L1-1', 'add', 'needs', 'L1'));
  no(/只有协调会话或 T4 的上级/, () => as('L1', 'relate', 'T4', 'add', 'needs', 'L1-1'));
  as('L1', 'spawn', 'L1-1', 'claude', '--kind', 'search', '--readonly'); deliver('L1-1'); crew(null, 'close', 'L1-1');
  assert.ok(events().some((e) => e.type === 'queued' && e.to === 'L1' && /L1-2 前置已齐/.test(e.text)), '负责人应收到通知');

  // 8. 讨论也能当前置
  crew(null, 'new', 'D1', '用哪种头', '--discuss'); fill('tasks/D1.md', ['议题', '要产出']);
  crew(null, 'discuss', 'D1', '--members', 'claude,agy'); make('T6', '--needs', 'D1'); assert.equal(phase('T6'), 'waiting');
  no(/前置写讨论编号 D1/, () => crew(null, 'relate', 'T6', 'add', 'needs', 'D1-A'));
  no(/还没交总结，不能记为已完成/, () => crew(null, 'close', 'D1', '--result', 'completed'));
  crew(null, 'close', 'D1'); assert.deepEqual([phase('D1'), phase('T6')], ['aborted', 'waiting']);

  // 9. 申请被驳回的讨论：等它的任务停在那里，说清楚怎么办，不放行
  fill('tasks/L1.md', CARD); as('L1', 'new', 'L1-D1', '怎么选', '--discuss'); fill('tasks/L1-D1.md', ['议题', '要产出']);
  no(/讨论/, () => as('L1', 'spawn', 'L1-D1', 'claude', '--kind', 'search', '--readonly'));
  as('L1', 'discuss', 'L1-D1', '--members', 'claude,agy'); as('L1', 'relate', 'L1-2', 'add', 'needs', 'L1-D1'); crew(null, 'discuss', 'L1-D1', '--reject', '不用讨论');
  assert.equal(phase('L1-2'), 'waiting'); no(/L1-D1 [^]*relate L1-2 remove needs L1-D1/, () => as('L1', 'spawn', 'L1-2', 'claude', '--kind', 'search', '--readonly'));
  as('L1', 'relate', 'L1-2', 'remove', 'needs', 'L1-D1', '--reason', '不讨论了'); assert.equal(phase('L1-2'), 'pending');

  // 10. 前置变过、上级核对后重发开工包：记成已核对，以后再变才再提醒
  spawn('T5'); spawn('T1'); assert.match(crew(null, 'status', 'T5'), /开工后前置变了：T1/); crew(null, 'rebrief', 'T5'); assert.match(crew(null, 'status', 'T5'), /开工后前置变了：T1/, 'T1 还在跑，没有可核对的结果');
  const index = () => text('results/INDEX.md').split('\n').filter((l) => l.includes('**T1**')).length; const n = index();
  assert.match(crew(null, 'close', 'T1', '--reason', '白接续一次'), /已中止/); assert.equal(index(), n, '没交付、报告没动的，不再往索引里抄一遍旧结论');
  spawn('T1'); assert.match(as('T1', 'done'), /报告和接续前一个字没改/); assert.ok(events().some((e) => e.type === 'queued' && e.to === 'coord' && /T1 交付[^]*一个字没改/.test(e.text))); crew(null, 'close', 'T1'); assert.equal(index(), n + 1);
  assert.match(crew(null, 'status', 'T5'), /开工后前置变了：T1/); crew(null, 'rebrief', 'T5'); assert.doesNotMatch(crew(null, 'status', 'T5'), /前置变了/);

  // 11. 负责人也在等它的下级：下级等的东西反过来等负责人，是绕了一圈
  make('T7', '--needs', 'L1'); no(/绕成一圈/, () => as('L1', 'relate', 'L1-2', 'add', 'needs', 'T7'));
  // 撤掉负责人：还没启动的下级也转给协调会话，编号不丢
  // 命令读完状态、等着锁的时候，L1 正好又建了一张卡：也要转
  const off = edit((s) => { const p = background(bin, ['lead', 'L1', '--off'], { env: { ...env, CREW_DIR: dir }, stdio: 'ignore' }); const done = new Promise((r) => p.on('close', r)); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000); s.plans['L1-3'] = { ...s.plans['L1-2'], title: '刚建的' }; return done; });
  assert.equal(await off, 0); assert.equal(state().plans['L1-3'].parent, 'coord');
  assert.deepEqual([state().plans['L1-2'].parent, state().tasks['L1-1'].parent], ['coord', 'coord']); spawn('L1-2'); assert.equal(phase('L1-2'), 'running');

  // 事件和状态对得上
  const L = events(); assert.deepEqual(L.filter((e) => e.seq).map((e) => e.seq), Array.from({ length: state().eventSeq }, (_, i) => i + 1));
  assert.deepEqual(L.filter((e) => e.id === 'T1' && ['new', 'spawn', 'done', 'close', 'result'].includes(e.type)).map((e) => e.type), ['new', 'spawn', 'done', 'close', 'spawn', 'done', 'close', 'result', 'spawn', 'close', 'spawn', 'done', 'close']);
});
console.log('phases: 全部通过');
