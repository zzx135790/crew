// 旧版建项目、跑到一半 → 当前版本接着用 → 退回旧版 → 再换回来。真实命令 + 独立 tmux（cat 代替 agent）。
// 用法：node test/upgrade.mjs <旧版本提交>。要从 git 历史里取旧版，所以不在 npm test 里。
// 中间还要把记录的存法换过去、换回来：换过去以后旧版不能动它，换回来旧版接着用。
// 两个项目各走一遍：普通的；用过方向、守门者、实验总表和本轮卡的（这些现在由研究扩展提供，旧项目不用做任何事就该接着能用）。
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
const disk = () => JSON.parse(fs.readFileSync(path.join(dir, 'crew.json'), 'utf8'));
const phases = () => Object.fromEntries(JSON.parse(now.coord('status', '--all', '--json')).tasks.map((t) => [t.id, t.phase]));

// 当前版本的卡和报告小节少了。退回旧版时它会列出还缺哪几节，照着补上就能接着做
const patch = (file, keys) => { const f = path.join(dir, file); const s = fs.readFileSync(f, 'utf8'); fs.appendFileSync(f, keys.filter((k) => !s.includes(`\n## ${k}\n`)).map((k) => `\n## ${k}\n${k === '方向' ? '不涉及' : '测试'}\n`).join('')); };

// fixture 用当前版本建的，换成旧版建
const rebuild = (pane, agent, vars) => {
  for (const f of ['crew.json', 'log.jsonl', 'PROJECT.md']) fs.rmSync(path.join(dir, f), { force: true });
  run(path.join(pkg, 'bin/crew'), ['init', dir, '--repo', path.join(tmp, 'repo'), '--base', 'main', '--pane', pane, '--agent', agent], { CREW_DIR: dir, ...vars });
  fill('PROJECT.md', ['用户硬约束与已否定方案', '已作废，不要作为依据']);
};
await withProject(async (pane) => {
  rebuild(pane, 'other');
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
  now.coord('new', 'T6', '新版建的卡'); fill('tasks/T6.md', CARD);
  assert.match(now.coord('log', '--check'), new RegExp(`其中 ${legacy} 条是旧版写的.*编号不断不重`)); assert.deepEqual(Object.keys(state().mail || {}), []);

  // 退回旧版：看状态、交付、发消息、记账、关闭都照常
  assert.match(was.coord('status'), /T5 .*running/); was.full('T3', 'done'); was.coord('close', 'T3'); was.coord('send', 'T5', '你好'); was.coord('decide', '又一条', '--scope', '测试');
  no(/主线对应、只做、不做、停下来问/, () => start(was, 'T6')); patch('tasks/T6.md', CARD); start(was, 'T6');

  // 再换回来：旧版期间的改动都在，编号和账本仍对得上
  assert.deepEqual(phases(), { T1: 'running', T2: 'completed', T3: 'unknown', T4: 'running', T5: 'running', T6: 'running' });
  assert.match(now.coord('log', '--check'), /编号不断不重/); assert.match(now.coord('decide', '--check'), /一致，共 3 条/);

  // 旧项目一直是一整份，用多久都不会自己换。换成分开存以后，旧版每条命令都报错、一个字都不写；换回来，两边又都能用
  assert.equal(disk().version, 1); const all = phases();
  assert.match(now.coord('store', 'split'), /已分开存：任务 2/); assert.equal(disk().version, 2); assert.deepEqual(phases(), all);
  now.coord('new', 'T7', '分开存以后建的'); fill('tasks/T7.md', CARD); start(now, 'T7'); now.coord('close', 'T6', '--result', 'aborted', '--reason', '不做了');
  const snap = () => Object.fromEntries(fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath || e.path, e.name)).map((f) => [f, fs.readFileSync(f, 'utf8')]));
  const kept = snap();
  for (const a of [['status'], ['status', 'T1'], ['pending'], ['spawn', 'T7', 'claude', '--kind', 'search', '--readonly'], ['close', 'T4'], ['close', 'T1', '--no-report'], ['reopen', 'T2', 'x'], ['send', 'T5', '喂'], ['decide', '好', '--scope', 'x'], ['rebrief', 'T5']]) {
    assert.throws(() => was.coord(...a), undefined, `旧版 ${a.join(' ')} 应报错`); assert.deepEqual(snap(), kept, `旧版 ${a.join(' ')} 写了东西`);
  }
  for (const a of [['done'], ['ask', '问一句'], ['pending']]) { assert.throws(() => was.full('T5', ...a)); assert.deepEqual(snap(), kept, `旧版 ${a[0]} 写了东西`); }
  assert.match(now.coord('store', 'join'), /已换回一整份/); assert.equal(disk().version, 1);
  assert.deepEqual(phases(), { ...all, T6: 'aborted', T7: 'running' }); assert.match(was.coord('status'), /T7 .*running/); was.coord('send', 'T7', '旧版说的'); fill('results/T5.md', REPORT); patch('results/T5.md', REPORT); was.full('T5', 'done'); was.coord('close', 'T5');
  assert.match(now.coord('log', '--check'), /编号不断不重/); now.coord('store', 'split'); assert.equal(phases().T5, 'unknown'); assert.doesNotMatch(now.coord('store'), /对不上/);
});

// 用过研究功能的旧项目
fs.rmSync(dir, { recursive: true });
await withProject(async (pane) => {
  const who = { TMUX_PANE: pane, CLAUDE_CODE_SESSION_ID: 'main' }; rebuild(pane, 'claude', who);
  const main = (cli) => (...a) => run(cli, a, { CREW_DIR: dir, ...who }); const old = main(path.join(pkg, 'bin/crew')); const cur = main(bin);
  const edit = (f, pairs) => { let s = fs.readFileSync(path.join(dir, f), 'utf8'); for (const [a, b] of pairs) { assert.match(s, a, f); s = s.replace(a, b); } fs.writeFileSync(path.join(dir, f), s); };
  const way = (f) => [[/^不涉及$/m, ''], [/^- 方向：$/m, `- 方向：${f}`], [/^- 猜测：$/m, '- 猜测：猜1'], [/^- 结果一：$/m, '- 结果一：有 → 做甲'], [/^- 结果二：$/m, '- 结果二：没有 → 做乙']];
  const saw = (x) => [[/^- 看到的是：$/m, `- 看到的是：${x}`], [/^- 那个数：$/m, '- 那个数：没动']];
  const exp = (first) => [['问题组', first ? '新开：甲' : '甲'], ['想回答什么', '乙'], ['对象', '模型=a；层=1；L 几=L1；数据=b；种子数=1'], ['一句话结果', '丙'], ['能信到哪', '单种子'], ['取代了谁', '无']].map(([k, v]) => [new RegExp(`^- ${k}：.*$`, 'm'), `- ${k}：${v}`]);
  const card = (v, id, f) => { v('new', id, '试一次'); fill(`tasks/${id}.md`, [...CARD, ...(f ? [] : ['方向'])]); if (f) edit(`tasks/${id}.md`, way(f)); edit(`tasks/${id}.md`, [[/^## 是不是实验$/m, `$&\n${f ? '是' : '不是'}`]]); };
  const go = (v, id, ...more) => v('spawn', id, 'claude', '--kind', 'search', '--readonly', ...more);
  const hand = (v, id, x = '没答案') => { fill(`results/${id}.md`, REPORT); edit(`results/${id}.md`, [...saw(x), ...exp(id === 'E1')]); v.full(id, 'done'); };

  fs.writeFileSync(path.join(dir, 'EXPERIMENTS.md'), '# 总表\n'); edit('PROJECT.md', [[/^## 主线待答问题$/m, '$&\n- 问1：哪种能用']]);
  old('round', '哪种能用', '--done', '跑一次', '--for', '问1', '--then', '选一种'); old('decide', '做甲', '--scope', '甲', '--round', '没变');
  old('direction', 'new', '甲'); edit('directions/F1.md', [[/^## (怪事|要弄明白什么|盯的数|和别的方向不同在哪)$/gm, '$&\n有内容'], [/^## 现在猜的原因$/m, '$&\n- 猜1：在背']]); old('direction', 'F1', '--start', '--by', 'U1');
  for (const id of ['E1', 'E2', 'E3']) card(old, id, 'F1'); go(old, 'E1'); go(old, 'E2'); hand(was, 'E1'); old('close', 'E1');
  card(old, 'Ideas'); old('spawn', 'Ideas', 'claude', '--readonly', '--judge'); old('judge', '这样行不行｜directions/F1.md');
  const seen = state(); assert.equal(seen.directions.F1.tries.length, 1); assert.equal(seen.judge, 'Ideas');

  // 当前版本：没登记过方法，按已有的记录认出来；只看不改
  assert.match(cur('method'), /crew-research（没登记过/); assert.match(cur('mainline'), /问1：哪种能用/); assert.match(cur('round'), /哪种能用/); cur('status'); assert.deepEqual(state(), seen);
  now.full('Ideas', 'judge', '--reply', 'J1', '可以'); hand(now, 'E2', '结果一'); cur('close', 'E2'); assert.equal(state().directions.F1.tries.length, 2);
  assert.match(fs.readFileSync(path.join(dir, 'experiments/甲.md'), 'utf8'), /E2/);
  cur('decide', '接着做', '--scope', 'F1 接着', '--round', '没变'); go(cur, 'E3');
  no(/--round/, () => cur('decide', '再记一条', '--scope', '没写对照')); assert.equal(state().method, undefined);   // 旧项目照旧强制，也没被悄悄登记

  // 退回旧版：裁决、方向、总表、本轮卡都接得上；再换回来
  no(/覆盖与未覆盖、改动位置、证据、决定归属、自查/, () => hand(was, 'E3')); patch('results/E3.md', REPORT); was.full('E3', 'done'); old('close', 'E3'); assert.equal(state().directions.F1.tries.length, 3); was.full('Ideas', 'pending'); old('direction'); old('table'); old('round', '--answered', '甲能用', '--moved', '问1 知道了');
  assert.match(cur('status'), /必须轮换/); no(/必须轮换/, () => cur('new', 'E4', '到期了')); assert.match(now.coord('log', '--check'), /编号不断不重/); assert.match(now.coord('decide', '--check'), /一致，共 2 条/);
});
console.log(`upgrade ${ref}: 全部通过`);
