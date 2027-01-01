// 旧版建项目、跑到一半 → 当前版本接着用 → 退回旧版 → 再换回来。真实命令 + 独立 tmux（cat 代替 agent）。
// 用法：node test/upgrade.mjs <旧版本提交>。要从 git 历史里取旧版，所以不在 npm test 里。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bin, CARD, dir, events, fill, REPORT, run, state, tmp, withProject } from './fixture.mjs';

const ref = process.argv[2];
if (!ref) { console.error('用法：node test/upgrade.mjs <旧版本提交>'); process.exit(2); }
const pkg = path.join(tmp, 'old'); fs.mkdirSync(pkg);
execFileSync('tar', ['-x', '-C', pkg], { input: execFileSync('git', ['-C', fileURLToPath(new URL('..', import.meta.url)), 'archive', ref], { maxBuffer: 1 << 27 }) });
const by = (cli) => ({
  coord: (...a) => run(cli, a, { CREW_DIR: dir }),
  bare: (id, ...a) => run(cli, a, { CREW_DIR: dir, CREW_TASK: id }),
  full: (id, ...a) => run(cli, a, { CREW_DIR: dir, CREW_TASK: id, CREW_INSTANCE: state().tasks[id].instance }),
});
const was = by(path.join(pkg, 'bin/crew')); const now = by(bin);
const start = (v, id, ...more) => v.coord('spawn', id, 'claude', '--kind', 'search', '--readonly', ...more);
const no = (re, fn) => assert.throws(fn, (e) => { assert.match(e.stderr + e.stdout, re); return true; });
const phases = () => Object.fromEntries(JSON.parse(now.coord('status', '--all', '--json')).tasks.map((t) => [t.id, t.phase]));

await withProject(async (pane) => {
  for (const f of ['crew.json', 'log.jsonl']) fs.rmSync(path.join(dir, f), { force: true });   // fixture 用当前版本建的，换成旧版建
  was.coord('init', dir, '--repo', path.join(tmp, 'repo'), '--base', 'main', '--pane', pane, '--agent', 'other');
  for (const id of ['T1', 'T2', 'T3', 'T4']) { was.coord('new', id, '旧版建的'); fill(`tasks/${id}.md`, CARD); }
  for (const id of ['T1', 'T2', 'T3']) start(was, id);
  for (const id of ['T1', 'T2']) { fill(`results/${id}.md`, REPORT); was.bare(id, 'done'); }
  was.coord('close', 'T1'); was.bare('T3', 'ask', '范围多大'); was.coord('decide', '下载你来批', '--scope', '10 GB 以内');
  const legacy = events().length;

  // 当前版本：只看不改；在途的提问、待审、没启动的卡都接得上；旧版关的不猜结果
  const before = state();
  assert.deepEqual(phases(), { T1: 'unknown', T2: 'delivered', T3: 'blocked' }); assert.deepEqual(state(), before);
  now.coord('reply', 'A1', '只看一处'); now.coord('close', 'T2'); start(now, 'T4');
  now.coord('new', 'T5', '等 T1', '--needs', 'T1'); fill('tasks/T5.md', CARD);
  no(/T1 已关闭，结果没记/, () => start(now, 'T5')); now.coord('close', 'T1', '--result', 'completed', '--reason', '看过报告'); start(now, 'T5');
  now.coord('decide', '--self', '下 2 GB', '--scope', '2 GB', '--under', 'U1');
  fill('results/T3.md', REPORT); now.bare('T3', 'done'); now.coord('reopen', 'T3', '补一处');   // 旧开工包里的命令照样能用
  start(now, 'T1', '--allow', 'U2'); no(/实例编号已过期或缺失/, () => now.bare('T1', 'ask', '旧会话'));
  assert.deepEqual(phases(), { T1: 'running', T2: 'completed', T3: 'running', T4: 'running', T5: 'running' });
  assert.match(now.coord('log', '--check'), new RegExp(`其中 ${legacy} 条是旧版写的.*编号不断不重`)); assert.deepEqual(Object.keys(state().mail || {}), []);

  // 退回旧版：看状态、交付、发消息、记账、关闭都照常
  assert.match(was.coord('status'), /T5 .*running/); was.full('T3', 'done'); was.coord('close', 'T3'); was.coord('send', 'T5', '你好'); was.coord('decide', '又一条', '--scope', '测试');

  // 再换回来：旧版期间的改动都在，编号和账本仍对得上
  assert.deepEqual(phases(), { T1: 'running', T2: 'completed', T3: 'unknown', T4: 'running', T5: 'running' });
  assert.match(now.coord('log', '--check'), /编号不断不重/); assert.match(now.coord('decide', '--check'), /一致，共 3 条/);
});
console.log(`upgrade ${ref}: 全部通过`);
