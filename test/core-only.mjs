// 真实命令 + 独立 tmux（cat 代替 agent）：只有通用部分的包（没有 skills/）能不能自己跑完一个项目——建卡、派工、问答、交付、打回、关闭、接续、带下级、讨论。
// 再看装着研究扩展的项目把扩展拿走会怎样：普通任务照常，归它管的拦住说明，装回来接着走。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { as, bin as full, CARD, crew, dir, fill, REPORT, run, state, text, tmp, withProject } from './fixture.mjs';

const pkg = path.join(tmp, 'core'); fs.mkdirSync(pkg);
for (const d of ['bin', 'lib', 'templates', 'references', 'package.json', 'SKILL.md']) fs.cpSync(path.join(path.dirname(full), '..', d), path.join(pkg, d), { recursive: true, verbatimSymlinks: true });
const cli = path.join(pkg, 'bin/crew');
const coord = (...a) => run(cli, a, { CREW_DIR: dir });
const task = (id, ...a) => run(cli, a, { CREW_DIR: dir, CREW_TASK: id, CREW_INSTANCE: state().tasks[id].instance });
const no = (re, fn) => { const a = [text('crew.json'), text('log.jsonl')]; assert.throws(fn, (e) => { assert.match(e.stderr + e.stdout, re); return true; }); assert.deepEqual([text('crew.json'), text('log.jsonl')], a, '被拒绝的什么都不改'); };
const report = (id) => fill(`results/${id}.md`, REPORT);
const phase = (id) => JSON.parse(coord('status', id, '--json')).tasks[0].phase;
// 研究扩展才有的说法，不该出现在普通项目里
const RESEARCH = /守门者|叩门人|本轮卡|待答问题|哪条猜测|猜\d|实验总表|方向页|方向结果|crew (direction|judge|round|table|mainline)|--judge/;
const plain = (what, s) => { const line = s.split('\n').find((l) => RESEARCH.test(l)); assert.equal(line, undefined, `${what}里有研究扩展的说法`); };

await withProject(async (pane) => {
  const main = (...a) => run(cli, a, { CREW_DIR: dir, TMUX_PANE: pane, CLAUDE_CODE_SESSION_ID: 'main' });
  const repo = path.join(tmp, 'repo'); execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init']); execFileSync('git', ['-C', repo, 'branch', '-M', 'main']);

  // 1. 建卡、缺项拒派、派工、问答、记账、空报告不收、交付、打回、关闭
  coord('new', 'T1', '改一处'); no(/目标/, () => coord('spawn', 'T1', 'claude', '--kind', 'edit')); fill('tasks/T1.md', CARD); coord('decide', '可以下载', '--scope', '1 GB');
  coord('spawn', 'T1', 'claude', '--kind', 'edit', '--allow', 'U1'); assert.ok(fs.existsSync(path.join(dir, 'worktrees/T1'))); assert.equal(phase('T1'), 'running');
  task('T1', 'ask', '改哪个文件'); assert.equal(phase('T1'), 'blocked'); coord('reply', 'A1', '改 a'); assert.equal(phase('T1'), 'running');
  task('T1', 'ask', '--user', '要不要兼容旧格式'); coord('decide', '要', '--scope', '兼容', '--for', 'Q1');
  no(/结论/, () => task('T1', 'done')); report('T1'); task('T1', 'done'); assert.equal(phase('T1'), 'delivered'); assert.match(coord('pending', 'coord'), /T1 待审交付/);
  coord('reopen', 'T1', '补一处'); task('T1', 'done'); coord('close', 'T1'); assert.equal(phase('T1'), 'completed'); assert.match(text('results/INDEX.md'), /T1/);

  // 2. 关掉的接续；带下级的负责人；讨论
  coord('spawn', 'T1', 'claude', '--kind', 'edit'); assert.equal(phase('T1'), 'running');
  coord('new', 'T2', '带一条路线'); fill('tasks/T2.md', CARD); fs.appendFileSync(path.join(dir, 'PROJECT.md'), '\n## 路线 T2：测试\n测试\n'); coord('spawn', 'T2', 'claude', '--kind', 'talk', '--lead', '--readonly');
  task('T2', 'new', 'T2-1', '下级'); fill('tasks/T2-1.md', CARD); task('T2', 'spawn', 'T2-1', 'claude', '--kind', 'search', '--readonly'); report('T2-1'); task('T2-1', 'done'); task('T2', 'close', 'T2-1'); assert.equal(phase('T2-1'), 'completed');
  coord('new', 'D1', '怎么选', '--discuss'); fill('tasks/D1.md', ['议题', '要产出']); coord('discuss', 'D1', '--members', 'claude,codex'); assert.equal(state().discussions.D1.phase, 'discuss');

  // 3. 到处都没有研究扩展的说法
  for (const f of ['PROJECT.md', 'tasks/T1.md', 'tasks/T1.brief.md', 'tasks/T2.brief.md', 'tasks/D1.md', 'tasks/D1-A.brief.md', 'results/T1.md']) plain(f, text(f));
  for (const a of [[], ['status'], ['rules'], ['pending', 'coord'], ['skills'], ['rotate', 'coord']]) plain(`crew ${a.join(' ')} `, main(...a));
  main('rotate', 'coord', '--cancel', 'R1'); plain('负责人的规则', task('T2', 'rules')); plain('执行者的规则', task('T1', 'rules'));
  const j = JSON.parse(coord('status', '--json')); assert.equal(j.method, null); for (const k of ['judge', 'directions', 'judgments']) assert.equal(j[k], undefined);

  // 4. 研究命令和参数：改状态之前就说清楚
  for (const a of [['direction', 'new', '甲'], ['judge', '一句话'], ['round', '甲', '--done', '乙'], ['table'], ['mainline']]) no(/由研究扩展 crew-research 提供，这个项目没有启用，什么都没改/, () => coord(...a));
  no(/--judge 由研究扩展/, () => coord('spawn', 'T9', 'claude', '--judge')); no(/--case 由研究扩展/, () => coord('decide', '好', '--scope', 'x', '--case', 'F1 继续')); no(/找不到技能 crew-research/, () => coord('method', 'crew-research'));
  for (const id of ['T1', 'T2']) coord('close', id, '--reason', '收尾'); coord('close', 'D1');

  // 5. 用完整的包启用研究扩展，再把扩展拿走
  crew(null, 'method', 'crew-research'); crew(null, 'direction', 'new', '甲'); crew(null, 'new', 'T3', '普通'); fill('tasks/T3.md', CARD); crew(null, 'spawn', 'T3', 'claude', '--kind', 'search', '--readonly');
  const page = path.join(dir, 'directions/F1.md'); fs.writeFileSync(page, fs.readFileSync(page, 'utf8').replace(/^## (怪事|要弄明白什么|盯的数|和别的方向不同在哪)$/gm, '$&\n有内容').replace(/^## 现在猜的原因$/m, '$&\n- 猜1：在背'));
  crew(null, 'decide', '开始', '--scope', '做甲'); crew(null, 'direction', 'F1', '--start', '--by', 'U3');
  crew(null, 'new', 'T4', '研究'); const card = path.join(dir, 'tasks/T4.md'); fill('tasks/T4.md', CARD.filter((x) => x !== '方向'));
  fs.writeFileSync(card, fs.readFileSync(card, 'utf8').replace(/^- 方向：$/m, '- 方向：F1').replace(/^- 猜测：$/m, '- 猜测：猜1').replace(/^- 结果一：$/m, '- 结果一：有 → 做甲').replace(/^- 结果二：$/m, '- 结果二：没有 → 做乙'));
  crew(null, 'spawn', 'T4', 'claude', '--kind', 'search', '--readonly'); crew(null, 'new', 'T5', '后来的'); fill('tasks/T5.md', CARD);

  assert.match(coord('status'), /要处置：找不到研究方法“crew-research”/); assert.match(JSON.parse(coord('status', '--json')).method.broken, /找不到研究方法/);
  report('T3'); task('T3', 'done'); coord('close', 'T3'); assert.equal(phase('T3'), 'completed');                      // 普通任务照常收
  report('T4'); no(/T4 归研究方法 crew-research 管，现在用不了/, () => task('T4', 'done')); no(/T4 归研究方法/, () => coord('close', 'T4', '--reason', '不做了')); no(/由研究扩展 crew-research 提供，找不到/, () => coord('direction'));
  coord('spawn', 'T5', 'claude', '--kind', 'search', '--readonly'); assert.equal(phase('T5'), 'running'); task('T4', 'ask', '怎么交不了'); coord('reply', 'A2', '等装回来');

  // 不打算装回来：用户定了就能关掉它，归它管的任务改按普通的交
  const keep = ['crew.json', 'log.jsonl', 'DECISIONS.md'].map((f) => [f, text(f)]);
  coord('decide', '研究扩展不要了', '--scope', '本项目'); assert.match(coord('method', '无', '--by', 'U4'), /T4、T5 以后按普通任务交付和关闭/); assert.doesNotMatch(coord('status'), /找不到研究方法/);
  task('T4', 'done'); coord('close', 'T4'); assert.equal(phase('T4'), 'completed');
  for (const [f, s] of keep) fs.writeFileSync(path.join(dir, f), s);

  // 装回来：方向、结果都还在，接着交
  fs.writeFileSync(path.join(dir, 'results/T4.md'), text('results/T4.md').replace(/^- 看到的是：$/m, '- 看到的是：结果一').replace(/^- 那个数：$/m, '- 那个数：没动'));
  as('T4', 'done'); crew(null, 'close', 'T4'); assert.match(text('directions/F1.md'), /T4，猜1：结果一/); assert.equal(state().directions.F1.tries.length, 1);
});
console.log('core-only: 全部通过');
