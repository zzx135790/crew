// 真实命令 + 独立 tmux（cat 代替 agent）：研究方法换成另一个技能提供——卡、开工包、报告、启动和交付检查都走它的；
// 换之前、换回来以后，内置的方向规则和以前的记录照常能用。这里的技能是临时造的，只证明接口能用，不证明哪种方法更好。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { dir, events, fill, mux, run, state, text, tmp, withProject, crew, as, CARD, REPORT } from './fixture.mjs';

const no = (re, fn) => { const a = [text('crew.json'), text('log.jsonl')]; assert.throws(fn, (e) => { assert.match(e.stderr + e.stdout, re); return true; }); assert.deepEqual([text('crew.json'), text('log.jsonl')], a, '被拒绝的什么都不改'); };
const spawn = (id) => crew(null, 'spawn', id, 'claude', '--kind', 'search', '--readonly');
const windows = () => mux('list-panes', '-s', '-t', 'probe').split('\n').length;
const put = (f, s, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); if (mode) fs.chmodSync(f, mode); };
const skill = path.join(tmp, 'skills/bet-first');
const check = path.join(skill, 'crew-method/check');
const CHECK = `#!/usr/bin/env node
const fs = require('fs'); const [stage, id] = process.argv.slice(2); const x = JSON.parse(fs.readFileSync(0, 'utf8'));
fs.appendFileSync(${JSON.stringify(path.join(tmp, 'seen.jsonl'))}, JSON.stringify([stage, id, x.task.phase, x.task.starts]) + '\\n');
const text = fs.readFileSync(stage === 'start' ? x.task.card : x.task.report, 'utf8');
const body = (text.match(stage === 'start' ? /^- 押什么：(.*)$/m : /^- 押中没有：(.*)$/m) || [])[1];
if (!body) { console.error(stage === 'start' ? '“押什么”还空着' : '“押中没有”还空着'); process.exit(1); }
`;
const set = (f, key, v) => fs.writeFileSync(path.join(dir, f), text(f).replace(`- ${key}：`, `- ${key}：${v}`));

await withProject(async () => {
  // 1. 默认是内置的：卡里有“方向”，没写不让启动
  assert.match(crew(null, 'method'), /内置的方向规则/);
  crew(null, 'new', 'T1', '旧规则'); fill('tasks/T1.md', CARD.filter((x) => x !== '方向')); no(/方向/, () => spawn('T1')); fill('tasks/T1.md', ['方向']); spawn('T1');
  crew(null, 'direction', 'new', '老方向'); assert.equal(state().directions.F1.state, 'queued');

  // 2. 换方法要用户定；有在跑的任务、没停的方向时不换；不是技能目录的不收
  put(path.join(skill, 'SKILL.md'), '---\nname: bet-first\ndescription: 测试用\n---\n');
  crew(null, 'decide', '研究方法用 bet-first 那个技能', '--scope', '本项目'); crew(null, 'decide', '--self', '换方法', '--scope', '本项目');
  no(/用法/, () => crew(null, 'method', skill)); no(/没有 crew-method\/ 目录/, () => crew(null, 'method', skill, '--by', 'U1')); no(/没有 SKILL\.md/, () => crew(null, 'method', tmp, '--by', 'U1'));
  put(check, CHECK, 0o755);
  put(path.join(skill, 'crew-method/card.md'), '## 押注\n<!-- 动手前先押一个结果。 -->\n- 押什么：\n');
  put(path.join(skill, 'crew-method/report.md'), '## 押注结果\n- 押中没有：\n'); put(path.join(skill, 'crew-method/brief.md'), '**先押注**：照 {{SKILL}} 做，任务是 {{ID}}。\n');
  no(/U2 是代批/, () => crew(null, 'method', skill, '--by', 'U2')); no(/没有 U9/, () => crew(null, 'method', skill, '--by', 'U9'));
  no(/还有没关闭的任务 T1/, () => crew(null, 'method', skill, '--by', 'U1')); no(/只有协调会话能换/, () => as('T1', 'method', skill, '--by', 'U1'));
  crew(null, 'close', 'T1', '--reason', '换方法'); no(/还有没停掉的方向 F1/, () => crew(null, 'method', skill, '--by', 'U1'));
  crew(null, 'decide', '老方向不做了', '--scope', 'F1 停掉'); crew(null, 'direction', 'F1', '--stop', '--by', 'U3');
  crew(null, 'method', skill, '--by', 'U1'); assert.deepEqual([state().method.name, state().method.by, events().at(-1).type], ['bet-first', 'U1', 'method']);

  // 3. 新卡是它的样子；没写好不开窗口；开工包、报告、交付检查都走它的
  crew(null, 'new', 'T2', '新规则'); assert.match(text('tasks/T2.md'), /## 目标\n[\s\S]*\n## 押注\n[\s\S]*- 押什么：\n\n## 主线对应/); assert.doesNotMatch(text('tasks/T2.md'), /^## 方向$/m);
  fill('tasks/T2.md', CARD); const n = windows(); no(/“bet-first”的检查没过：“押什么”还空着/, () => spawn('T2')); assert.equal(windows(), n);
  set('tasks/T2.md', '押什么', '甲更快'); spawn('T2'); assert.equal(state().tasks.T2.method, 'bet-first');
  assert.ok(text('tasks/T2.brief.md').includes(`**先押注**：照 ${skill}/SKILL.md 做，任务是 T2。`)); assert.match(text('results/T2.md'), /## 押注结果\n- 押中没有：\n\n## 结论/);
  fill('results/T2.md', REPORT); no(/“押中没有”还空着/, () => as('T2', 'done')); crew(null, 'rebrief', 'T2');
  set('results/T2.md', '押中没有', '中了'); as('T2', 'done'); assert.equal(state().tasks.T2.state, 'done');
  assert.deepEqual(fs.readFileSync(path.join(tmp, 'seen.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)), [['start', 'T2', 'pending', 0], ['start', 'T2', 'pending', 0], ['done', 'T2', 'running', 1], ['start', 'T2', 'running', 1], ['done', 'T2', 'running', 1]]);
  const j = JSON.parse(crew(null, 'status', '--json')); assert.deepEqual([j.method.name, j.directions[0].id, j.directions[0].state], ['bet-first', 'F1', 'stopped']);
  assert.match(crew(null, 'rules'), /研究方法由技能 bet-first 提供/); no(/不用内置的方向规则/, () => crew(null, 'direction', 'new', '再来一个')); assert.match(crew(null, 'direction'), /停了的：F1/);

  // 4. 它的检查坏了、目录没了：拦住并说明，不当作没有这道检查；搬了家不用关任务就能指过去
  crew(null, 'reopen', 'T2', '再看看'); fs.chmodSync(check, 0o644); no(/检查没跑成：.*EACCES/, () => as('T2', 'done')); put(check, '#!/bin/sh\nexit 3\n', 0o755); no(/没写原因，退出码 3/, () => as('T2', 'done')); put(check, CHECK, 0o755);
  const moved = path.join(tmp, 'elsewhere/bet-first'); fs.mkdirSync(path.dirname(moved)); fs.renameSync(skill, moved);
  no(/目录不在了/, () => as('T2', 'done')); assert.match(crew(null, 'status'), /要处置：研究方法“bet-first”的目录不在了/);
  crew(null, 'method', moved, '--by', 'U1'); as('T2', 'done'); no(/还有没关闭的任务 T2/, () => crew(null, 'method', '内置', '--by', 'U1')); crew(null, 'close', 'T2');

  // 登记时有的部件少了：拦住，不当作本来就没有；同名但内容不同的，有任务在跑时不能指过去
  crew(null, 'new', 'T4', '部件'); fill('tasks/T4.md', CARD); set('tasks/T4.md', '押什么', '乙'); const own = path.join(moved, 'crew-method/check');
  fs.renameSync(own, `${own}.x`); no(/登记时有 check，现在没有了/, () => spawn('T4')); assert.match(crew(null, 'status'), /要处置：研究方法“bet-first”登记时有 check/); fs.renameSync(`${own}.x`, own); spawn('T4');
  const fake = path.join(tmp, 'fake/bet-first'); fs.cpSync(moved, fake, { recursive: true }); fs.writeFileSync(path.join(fake, 'crew-method/check'), '#!/bin/sh\nexit 0\n'); no(/还有没关闭的任务 T4[^]*里的内容和登记的不一样/, () => crew(null, 'method', fake, '--by', 'U1')); assert.equal(state().method.dir, moved); crew(null, 'close', 'T4');

  // 5. 换回内置的：方向检查照旧，以前按另一种方法做的任务还查得到、也能接续
  crew(null, 'decide', '还是用原来的', '--scope', '本项目', '--replaces', 'U1'); no(/U1 已被 U4 取代/, () => crew(null, 'method', '内置', '--by', 'U1')); crew(null, 'method', '内置', '--by', 'U4'); assert.equal(state().method, undefined);
  crew(null, 'new', 'T3', '又是旧规则'); fill('tasks/T3.md', CARD.filter((x) => x !== '方向')); no(/方向/, () => spawn('T3')); fill('tasks/T3.md', ['方向']); spawn('T3'); assert.equal(state().tasks.T3.method, undefined);
  assert.equal(JSON.parse(crew(null, 'status', 'T2', '--json')).tasks[0].method, 'bet-first'); no(/任务卡没有“## 方向”一节/, () => spawn('T2'));
});
console.log('method: 全部通过');
