// 规模实测：在办的任务、提问、消息固定不变，只让已关闭的任务变多，看每条命令的时间、读写量和送信延迟跟不跟着长。
// 真实命令 + 独立 tmux（窗口里用 cat 代替 agent），每次都是新进程。不在 npm test 里：全跑一遍要二十分钟左右。
// 用法：node test/scale.mjs [--sizes 10,100,1000,5000] [--layouts split,single] [--table] [--runs 30] [--out 结果.json]
//   split 是了结的单独存（新项目），single 是全在一份 crew.json 里（旧项目）；--table 再加研究扩展和实验总表，已关闭的三分之一是实验
// 数据放 CREW_TEST_DATA 指的目录（默认 /tmp），和协作目录用同一块盘才有可比性。
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const flag = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? d : process.argv[i + 1]; };
const runs = Number(flag('runs', 30)); const table = process.argv.includes('--table');
const SELF = fileURLToPath(import.meta.url);

if (!process.argv.includes('--one')) {
  const rows = [];
  for (const layout of flag('layouts', 'split,single').split(',')) for (const n of flag('sizes', '10,100,1000,5000').split(',')) {
    process.stderr.write(`${layout} ${n}…\n`);
    const r = spawnSync(process.execPath, [SELF, '--one', '--n', n, '--layout', layout, '--runs', String(runs), ...(table ? ['--table'] : [])], { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'inherit'] });
    assert.equal(r.status, 0, `${layout} ${n} 没跑完`);
    rows.push(JSON.parse(r.stdout.trim().split('\n').at(-1)));
    const out = flag('out'); if (out) fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), node: process.version, cpus: os.cpus().length, load: os.loadavg(), runs, table, rows }, null, 1) + '\n');
  }
  const kb = (x) => (x >= 10240 ? `${Math.round(x / 1024)}K` : `${(x / 1024).toFixed(1)}K`);
  for (const layout of new Set(rows.map((r) => r.layout))) {
    const mine = rows.filter((r) => r.layout === layout);
    console.log(`\n${layout === 'split' ? '了结的单独存' : '一整份'}${table ? '，带实验总表' : ''}。每格：中位/95 分位毫秒｜读几个文件 读多少｜写多少（其中 crew.json）\n| 命令 | ${mine.map((r) => `${r.n} 个已关闭`).join(' | ')} |\n|---|${mine.map(() => '---').join('|')}|`);
    for (const k of Object.keys(mine[0].cmds)) console.log(`| ${k} | ${mine.map((r) => { const c = r.cmds[k]; return `${c.p50}/${c.p95}${c.io ? `｜${c.io.read} ${kb(c.io.readBytes)}${c.io.writeBytes ? `｜${kb(c.io.writeBytes)}（${kb(c.io.stateBytes)}）` : ''}` : ''}`; }).join(' | ')} |`);
    console.log(`| crew.json 大小 | ${mine.map((r) => kb(r.stateSize)).join(' | ')} |`);
  }
  process.exit(0);
}

// ---------- 一档 ----------
const { bin, crew, as, CARD, dir, edit, env, events, fill, REPORT, research, state, text, tmp, withProject } = await import('./fixture.mjs');
const { headOf, tailOf } = await import('../lib/ledger.mjs');
const { nextId } = await import('../lib/lifecycle.mjs');
const { trimTries } = await import('../skills/crew-research/crew-method/direction.mjs');
const n = Number(flag('n')); const layout = flag('layout');
const COUNT = fileURLToPath(new URL('count-io.cjs', import.meta.url));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const quiet = async () => { for (let i = 0; i < 80 && Object.values(state().mail || {}).some((m) => m.state !== 'uncertain'); i++) await wait(250); };
const sub = (file, pairs) => { let s = text(file); for (const [a, b] of pairs) { assert.match(s, a, file); s = s.replace(a, b); } fs.writeFileSync(path.join(dir, file), s); };
const make = (id, ...more) => { crew(null, 'new', id, `做 ${id}`, ...more); fill(`tasks/${id}.md`, CARD); };
const start = (id) => crew(null, 'spawn', id, 'claude', '--readonly');
const expCard = (id) => sub(`tasks/${id}.md`, [[/^## 是不是实验$/m, '$&\n是'], [/^不涉及\n/m, ''], ...[['方向', 'F1'], ['猜测', '猜1'], ['结果一', '有 → 做甲'], ['结果二', '没有 → 做乙']].map(([k, v]) => [new RegExp(`^- ${k}：.*$`, 'm'), `- ${k}：${v}`])]);
const expReport = (id, group) => sub(`results/${id}.md`, [['看到的是', '结果一'], ['那个数', '从 1 到 2'], ['问题组', group], ['想回答什么', '乙'], ['对象', '模型=a；层=1；L 几=L1；数据=b；种子数=1'], ['一句话结果', '丙'], ['能信到哪', '单种子'], ['取代了谁', '无']].map(([k, v]) => [new RegExp(`^- ${k}：.*$`, 'm'), `- ${k}：${v}`]));

// 已关闭的：真的走一遍建卡、派发、交付、关闭，再照着它抄 n 份。大小照一个用了几个月的协作目录：每个任务的记录约 1 KB、日志约 12 KB，十个任务八条决定
function history() {
  make('H0');
  if (table) expCard('H0');
  start('H0'); fill('results/H0.md', REPORT);
  if (table) expReport('H0', '新开：组0');
  as('H0', 'done'); crew(null, 'close', 'H0');
  if (layout !== 'single' || state().version !== 1) crew(null, 'store', 'join');
  const mine = events().filter((e) => e.id === 'H0' || e.to === 'H0'); const pad = '来回说的话。'.repeat(Math.ceil((n > 10000 ? 1 : 12) * 1024 / 18 / mine.length));
  const swap = (s, id) => s.replaceAll('H0', id);
  const files = ['tasks/H0.md', 'tasks/H0.brief.md', 'results/H0.md'].map((f) => [f, text(f)]);
  const index = text('results/INDEX.md').split('\n').find((l) => l.includes('**H0**'));
  const log = fs.openSync(path.join(dir, 'log.jsonl'), 'a'); const book = []; const list = []; const tried = [];
  const line = table && text('directions/F1.md').split('\n').find((l) => l.includes('H0'));
  edit((s) => {
    const base = JSON.stringify(s.tasks.H0);
    for (let i = 1; i <= n; i++) {
      const id = `H${i}`;
      const t = s.tasks[id] = JSON.parse(swap(base, id)); t.note = '字'.repeat(Math.max(0, Math.round((1000 - JSON.stringify(t).length) / 3)));
      for (const [f, x] of files) {
        let y = swap(x, id);
        if (table && i % 3) y = y.replace(/^是$/m, '不是'); else if (table) { const g = i / 3; y = y.replace('新开：组0', `${g < 10 ? '新开：' : ''}组${g % 10}`); }
        fs.writeFileSync(path.join(dir, swap(f, id)), y);
      }
      fs.writeSync(log, mine.map((e) => swap(JSON.stringify({ ...e, text: pad, seq: ++s.eventSeq }), id) + '\n').join(''));
      if (table && i % 3 === 0) { const d = s.directions.F1; d.tries.push({ ...d.tries[0], id }); tried.push(swap(line, id)); }
      if (i % 3 === 1 && i > 1) (s.links ||= {})[id] = { needs: [`H${i - 1}`] };
      if (i % 5) { const u = nextId(s, 'U'); const d = (s.decisions ||= {})[u] = { quote: `第 ${i} 条决定，${'原话'.repeat(60)}`, scope: `${id} 的范围`, by: 'coord', for: null, at: '2026-01-01 08:00', iso: '2026-01-01T00:00:00.000Z' }; book.push(`\n${headOf(u, d)}${tailOf(d, s.decisions, {})}`); }
      if (i % 20 === 0) { s.questions ||= {}; s.questions[nextId(s, 'Q')] = { from: id, text: '问题'.repeat(40), consent: null, state: 'answered', answer: 'U1', askedAt: '2026-01-01T00:00:00.000Z' }; s.asks[nextId(s, 'A')] = { from: id, to: 'coord', text: '提问'.repeat(40), state: 'closed', askedAt: '2026-01-01T00:00:00.000Z' }; }
      list.push(swap(index, id));
    }
  });
  if (table && layout === 'split') edit((s) => trimTries(s.directions.F1)); // 一直分开存的项目，每次记结果时就只留最近几条
  fs.closeSync(log); fs.appendFileSync(path.join(dir, 'DECISIONS.md'), book.join('')); fs.appendFileSync(path.join(dir, 'results/INDEX.md'), list.join('\n') + '\n');
  if (table) { fs.appendFileSync(path.join(dir, 'directions/F1.md'), tried.join('\n') + '\n'); crew(null, 'table'); }
}

await withProject(async () => {
  crew(null, 'decide', '照这个做', '--scope', '全部');
  if (table) {
    research({ round: false }); fs.writeFileSync(path.join(dir, 'EXPERIMENTS.md'), '# 总表\n'); crew(null, 'direction', 'new', '甲');
    sub('directions/F1.md', [[/^## (怪事|要弄明白什么|盯的数|和别的方向不同在哪)$/gm, '$&\n有内容'], [/^## 现在猜的原因$/m, '$&\n- 猜1：在背']]);
    crew(null, 'direction', 'F1', '--start', '--by', 'U1');
  }
  history();
  // 固定的在办工作量：4 个在跑、2 个已交付、4 张没派的卡、2 条普通提问、1 个问用户的问题、5 条要核实的消息
  for (const id of ['A1', 'A2', 'A3', 'A4', 'A5', 'A6']) { make(id); if (table) sub(`tasks/${id}.md`, [[/^## 是不是实验$/m, '$&\n不是']]); start(id); }
  for (const id of ['A5', 'A6']) { fill(`results/${id}.md`, REPORT); as(id, 'done'); }
  make('P1'); make('P2', '--needs', 'A5'); make('P3', '--needs', 'H0'); make('P4');
  as('A2', 'ask', '范围多大'); as('A3', 'ask', '用哪份'); as('A4', 'ask', '--user', '要不要'); await quiet();
  edit((s) => { for (let i = 0; i < 5; i++) (s.mail ||= {})[nextId(s, 'M')] = { to: 'A4', text: '不知道送到没有的', by: 'coord', at: new Date().toISOString(), state: 'uncertain', attempt: 1, why: '自测' }; });
  const cmds = {}; const one = {};
  const t0 = process.hrtime.bigint(); if (layout === 'split') execFileSync(bin, ['store', 'split'], { cwd: tmp, env: { ...env, CREW_DIR: dir }, stdio: 'pipe', timeout: 600000 }); one.split = Number(process.hrtime.bigint() - t0) / 1e6;
  crew(null, 'decide', '--check'); // 第一次要从头对账，不算在日常里

  const call = (task, args, io) => {
    const e = { ...env, CREW_DIR: dir, ...(task ? { CREW_TASK: task, CREW_INSTANCE: inst[task] } : {}), ...(io ? { CREW_COUNT_IO: io } : {}) };
    const t = process.hrtime.bigint();
    const r = spawnSync(process.execPath, [...(io ? ['--require', COUNT] : []), bin, ...args], { cwd: tmp, env: e, encoding: 'utf8', maxBuffer: 1 << 28 });
    const ms = Number(process.hrtime.bigint() - t) / 1e6;
    assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr}${r.stdout.slice(0, 500)}`);
    return ms;
  };
  const inst = Object.fromEntries(['A1', 'A2', 'A3'].map((id) => [id, state().tasks[id].instance]));
  const at = (list, q) => Math.round([...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.ceil(q * list.length) - 1)] * 10) / 10;
  // step(i) 返回 [身份, 参数]；after 在量完一次后收拾，不计时
  const measure = async (name, step, { times = runs, warm = 5, after } = {}) => {
    const ms = [];
    for (let i = 0; i < warm + times; i++) { const x = call(...step(i)); if (i >= warm) ms.push(x); await after?.(i); }
    const f = path.join(tmp, 'io'); call(...step(warm + times), f); const io = JSON.parse(fs.readFileSync(f, 'utf8')); await after?.(warm + times);
    cmds[name] = { p50: at(ms, 0.5), p95: at(ms, 0.95), io };
  };
  const few = { times: Math.min(runs, 10), warm: 1 };
  await measure('空跑（crew --help）', () => [null, ['--help']]);
  await measure('status', () => [null, ['status']]);
  await measure('status --json', () => [null, ['status', '--json']]);
  await measure('pending', () => [null, ['pending']]);
  await measure('pending（任务自己）', () => ['A1', ['pending']]);
  await measure('status 在办的一个', () => [null, ['status', 'A1']]);
  await measure('status 已关闭的一个', () => [null, ['status', `H${Math.ceil(n / 2)}`]]);
  await measure('status --all', () => [null, ['status', '--all']], few);
  const from = events().length;
  await measure('send', (i) => [null, ['send', 'A1', `第 ${i} 句`]]);
  const sent = events().slice(from); const queued = new Map(sent.filter((e) => e.type === 'queued').map((e) => [e.queueId, Date.parse(e.ts)]));
  const lag = sent.filter((e) => e.type === 'delivered' && queued.has(e.queueId)).map((e) => Date.parse(e.ts) - queued.get(e.queueId));
  cmds['送到要多久（排队到送达）'] = { p50: at(lag, 0.5), p95: at(lag, 0.95) };
  await measure('ask', (i) => ['A2', ['ask', `问 ${i}`]], { ...few, after: () => { const a = Object.entries(state().asks).filter(([, x]) => x.from === 'A2' && x.state === 'open').at(-1)[0]; crew(null, 'reply', a, '好'); } });
  fill('results/A1.md', REPORT);
  await measure('done', () => ['A1', ['done']], { ...few, after: () => crew(null, 'reopen', 'A1', '再改') });
  await measure('new', (i) => [null, ['new', `N${i}`, '新卡']], few);
  await measure('decide', (i) => [null, ['decide', `定 ${i}`, '--scope', '一处']], few);
  let k = 0; const ready = () => { k++; make(`C${k}`); if (table) sub(`tasks/C${k}.md`, [[/^## 是不是实验$/m, '$&\n不是']]); };
  ready(); await measure('spawn', () => [null, ['spawn', `C${k}`, 'claude', '--readonly']], { ...few, after: ready });
  let j = 0; for (let i = 1; i < k; i++) { fill(`results/C${i}.md`, REPORT); as(`C${i}`, 'done'); } await quiet();
  await measure('close', () => [null, ['close', `C${++j}`]], { times: Math.min(few.times, k - 3), warm: 1 });
  if (table) { // 关一个实验要在总表里加一行
    for (let i = 0; i < 7; i++) { const id = `E${i}`; make(id); expCard(id); start(id); fill(`results/${id}.md`, REPORT); expReport(id, '组0'); inst[id] = state().tasks[id].instance; }
    await measure('done 一个实验', (i) => [`E${i}`, ['done']], { times: 5, warm: 1 }); await quiet(); await measure('close 一个实验', (i) => [null, ['close', `E${i}`]], { times: 5, warm: 1 });
    await measure('关过实验之后的 status', () => [null, ['status']], few);
  }
  const stateSize = fs.statSync(path.join(dir, 'crew.json')).size;
  const t1 = process.hrtime.bigint(); if (layout === 'split') crew(null, 'store', 'join'); one.join = Number(process.hrtime.bigint() - t1) / 1e6;
  console.log(JSON.stringify({ n, layout, table, load: os.loadavg()[0], stateSize, logSize: fs.statSync(path.join(dir, 'log.jsonl')).size, one, cmds }));
});
