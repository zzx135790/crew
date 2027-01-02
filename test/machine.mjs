// 真实命令 + 独立 tmux（cat 代替 agent）：给程序读的状态、历史事件的筛选和导出、要处置的事有没有报全、历史多了默认视图会不会跟着长。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { edit, bin, dir, env, events, fill, mux, run, state, text, tmp, withProject, crew, as, CARD, REPORT } from './fixture.mjs';

const no = (re, fn) => assert.throws(fn, (e) => { assert.match(e.stderr + e.stdout, re); return true; });
const json = (...a) => JSON.parse(crew(null, 'status', ...a, '--json'));
const lines = (...a) => crew(null, 'log', ...a, '--json').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const make = (id, ...more) => { crew(null, 'new', id, `做 ${id}`, ...more); fill(`tasks/${id}.md`, CARD); };
const spawn = (id, ...more) => crew(null, 'spawn', id, 'claude', '--kind', 'search', '--readonly', ...more);
const codes = () => json().alerts.map((a) => a.code);
const of = (code) => json().alerts.find((a) => a.code === code);
const logFile = path.join(dir, 'log.jsonl');

await withProject(async () => {
  // 1. 空项目也是完整的一份；只读：不改状态、不写事件
  assert.deepEqual([json().schemaVersion, json().tasks, json().alerts], [1, [], []]);
  make('T1'); make('T2', '--needs', 'T1'); crew(null, 'decide', '用卡你来批', '--scope', '最多 2 张'); crew(null, 'decide', '--self', '批 1 张', '--scope', '1 张', '--under', 'U1');
  const before = [text('crew.json'), text('log.jsonl')];
  const a = json(); json('--all'); json('T1'); lines(); crew(null, 'log'); crew(null, 'log', '--check');
  assert.deepEqual([text('crew.json'), text('log.jsonl')], before);
  assert.deepEqual([a.rev, a.eventSeq, a.next.ready, a.next.waiting], [state().rev, state().eventSeq, ['T1'], ['T2']]);
  assert.deepEqual(a.tasks.map((t) => [t.id, t.title, t.phase, t.starts, t.needs]), [['T1', '做 T1', 'pending', 0, []], ['T2', '做 T2', 'waiting', 0, [{ id: 'T1', phase: 'pending' }]]]);
  assert.match(crew(null, 'status'), /下一步：可以派 T1｜等前置 T2/);

  // 2. 每一步的状态、实例、谁等着办，都能直接读到
  spawn('T1', '--allow', 'U2'); as('T1', 'ask', '用哪份'); as('T1', 'ask', '--user', '能不能删');
  let t = json('T1').tasks[0];
  assert.deepEqual([t.phase, t.why, t.starts, t.instance, t.grants, t.window.alive], ['blocked', '等用户决定 Q1；等上级答复 A1', 1, state().tasks.T1.instance, ['U2'], true]);
  assert.deepEqual([json().next.askUser, json().next.answer, json().questions[0].text, json().asks[0].text], [['Q1'], ['A1'], '能不能删', '用哪份']);
  crew(null, 'reply', 'A1', '甲'); crew(null, 'decide', '能', '--for', 'Q1', '--scope', '删旧的');
  fill('results/T1.md', REPORT); as('T1', 'done'); assert.deepEqual(json().next.review, ['T1']);
  crew(null, 'close', 'T1');
  assert.deepEqual([json().tasks.map((x) => x.id), json().counts.completed, json('--all').tasks.map((x) => x.id), json().next.ready], [['T2'], 1, ['T1', 'T2'], ['T2']]);
  spawn('T2'); assert.deepEqual(codes(), []); spawn('T1'); t = json('T1').tasks[0]; assert.equal(t.starts, 2); assert.deepEqual(t.history.map((h) => [h.starts, h.instance, h.result, h.reason]), [[1, state().tasks.T1.history[0].instance, 'completed', null]]); assert.ok(t.history[0].instance);
  assert.notEqual(t.instance, t.history[0].instance, '每次启动编号不同');
  no(/没有任务 T9/, () => json('T9'));

  // 3. 要处置的事：逐样造出来，都有代号、说明和怎么处置；处置完就没了
  assert.deepEqual(codes(), ['stale-dependency'], 'T1 又在跑，T2 用的可能是旧结果');
  mux('kill-window', '-t', state().tasks.T2.pane); assert.deepEqual(codes(), ['window-gone', 'stale-dependency']);
  crew(null, 'close', 'T2', '--reason', '窗口没了'); assert.deepEqual(codes(), []);
  make('T3', '--needs', 'T2'); assert.match(of('prerequisite-stuck').message, /T3 等的前置不会自己完成：T2 已中止/); assert.match(crew(null, 'status'), /要处置：T3 等的前置不会自己完成/);
  assert.match(crew(null, 'pending', 'coord'), /要处置：T3 等的前置/);
  crew(null, 'relate', 'T3', 'remove', 'needs', 'T2', '--reason', '不用了');
  crew(null, 'decide', '收回', '--scope', '用卡', '--replaces', 'U1'); assert.match(of('grant-revoked').message, /T1 还带着不能用的授权：U2 是代批，依据的 U1 已被 U4 取代/);
  fill('results/T1.md', REPORT); as('T1', 'done'); crew(null, 'close', 'T1'); assert.deepEqual(codes(), []);
  const book = text('DECISIONS.md'); fs.writeFileSync(path.join(dir, 'DECISIONS.md'), book.replace('最多 2 张', '最多 20 张')); assert.equal(of('ledger-mismatch').id, 'U1'); fs.writeFileSync(path.join(dir, 'DECISIONS.md'), book);
  edit((s) => { s.mail = { M900: { to: 'coord', text: '收到没有', by: 'T1', state: 'uncertain', attempt: 1, at: new Date().toISOString() } }; });
  assert.deepEqual([of('uncertain-message').fix, json().messages[0].state], ['crew send --resolve M900', 'uncertain']); edit((s) => { delete s.mail; });
  fs.mkdirSync(path.join(dir, 'conflicts')); fs.writeFileSync(path.join(dir, 'conflicts/9-T1.md'), 'x'); assert.match(of('write-conflict').message, /9-T1\.md/); fs.rmSync(path.join(dir, 'conflicts'), { recursive: true });

  // 正在启动的讨论也查得到；给程序读的命令不提醒重看规则
  edit((s) => { s.launching = { D7: { pid: 'x', at: new Date().toISOString(), by: 'coord', tasks: {}, event: {}, discussion: { phase: 'discuss', members: [], card: '/x', round: 1, rounds: 2 } } }; });
  assert.deepEqual([json('D7').discussion.phase, json('D7').discussion.step, json().discussions.map((d) => d.id)], ['launching', 'launching', ['D7']]); edit((s) => { delete s.launching; });
  // 中止过的卡正在重新启动：只算一次
  edit((s) => { s.plans.T90 = { title: '中止过', aborted: { at: new Date().toISOString(), reason: 'x' } }; }); edit((s) => { s.n = 1; }); const c0 = json().counts;
  edit((s) => { s.launching = { T90: { pid: 'x', at: new Date().toISOString(), by: 'coord', tasks: {}, event: {} } }; }); assert.deepEqual(json().counts, { ...c0, launching: 1, aborted: c0.aborted - 1 }); edit((s) => { delete s.launching; delete s.plans.T90; });

  // 4. 事件：编号连着；消息从排队到送达能按编号对上；分批取不漏不重；导出不覆盖
  const every = lines(); const seqs = every.map((e) => e.seq); assert.deepEqual(seqs, seqs.map((_, i) => i + 1)); assert.equal(seqs.at(-1), state().eventSeq);
  for (const m of new Set(every.map((e) => e.messageId).filter(Boolean))) assert.deepEqual(every.filter((e) => e.messageId === m).map((e) => e.type), ['queued', 'delivered'], m);
  const got = []; for (let at = 0; ;) { const b = lines('--after', String(at), '--limit', '7'); if (!b.length) break; got.push(...b); at = b.at(-1).seq; }
  assert.deepEqual(got, every);
  assert.deepEqual([...new Set(lines('--type', 'done,close').map((e) => e.type))].sort(), ['close', 'done']);
  const starts = lines('T1', '--type', 'spawn'); assert.deepEqual(starts.map((e) => [e.taskId, e.starts]), [['T1', 1], ['T1', 2]]); assert.notEqual(starts[0].instance, starts[1].instance);
  const out = path.join(tmp, 'all.jsonl'); crew(null, 'log', '--export', out);
  assert.deepEqual(fs.readFileSync(out, 'utf8').trim().split('\n').map((l) => JSON.parse(l)), every);
  no(/已经有了，不覆盖/, () => crew(null, 'log', '--export', out)); no(/用法/, () => crew(null, 'log', '--after', 'x')); no(/用法/, () => crew(null, 'log', '--json', '--export', `${out}2`));
  assert.equal(crew(null, 'log').split('\n').length, Math.min(31, every.length), '默认最后 30 条加一行说明');
  assert.equal(execFileSync('bash', ['-c', `"${bin}" log --json | head -1 | wc -l`], { env: { ...env, CREW_DIR: dir }, encoding: 'utf8' }).trim(), '1', '读的一头先走不报错');

  // 5. 日志被截、被改坏：默认视图就报，--check 说是哪几条，导出照样能用
  const whole = fs.readFileSync(logFile, 'utf8'); const rows = whole.trim().split('\n');
  fs.writeFileSync(logFile, rows.slice(0, -2).join('\n') + '\n'); assert.match(crew(null, 'status'), /要处置：log\.jsonl 最后一条是 \d+，crew\.json 记到 \d+｜crew log --check/);
  no(new RegExp(`缺编号 ${rows.length - 1}–${rows.length}`), () => crew(null, 'log', '--check'));
  fs.writeFileSync(logFile, [...rows.slice(0, 3), rows[3].slice(0, 20), ...rows.slice(4)].join('\n') + '\n'); no(/第 4 行读不出来[\s\S]*缺编号 4/, () => crew(null, 'log', '--check'));
  assert.equal(lines()[3].type, 'unreadable'); fs.writeFileSync(logFile, whole);

  // 6. 关了两千个：默认视图不跟着长，只报个数
  const [n, size] = [crew(null, 'status').split('\n').length, JSON.stringify(json()).length];
  edit((s) => { for (let i = 0; i < 2000; i++) s.tasks[`H${i}`] = { ...s.tasks.T1, pane: '%999999' }; });
  const single = process.env.CREW_TEST_LAYOUT === 'single'; const big = crew(null, 'status'); assert.equal(big.split('\n').length, n + single); assert.equal(/crew store/.test(big), single, '一整份的才提醒可以分开存'); assert.match(big, /另有 2002 个已关闭/); assert.doesNotMatch(big, /H1\b/);
  assert.ok(JSON.stringify(json()).length - size < 20); assert.equal(json().counts.completed, 2001); assert.equal(json('--all').tasks.length, 2003);

  // 7. 备份和恢复：位置不对的先拦下，什么都不建；照提示恢复以后，状态、历史、日志和备份时一样
  const bak = path.join(tmp, 'bak'); const was = [crew(null, 'status', '--all', '--json'), crew(null, 'log', '--json')];
  no(/用法/, () => crew(null, 'store', 'backup')); no(/不能放在协作目录里面/, () => crew(null, 'store', 'backup', path.join(dir, 'bak'))); no(/没有 .*这个目录/, () => crew(null, 'store', 'backup', path.join(tmp, '没有/bak')));
  no(/只有协调会话|实例编号/, () => crew('T1', 'store', 'backup', bak)); assert.ok(!fs.existsSync(bak));
  assert.match(crew(null, 'store', 'backup', bak), /已备份到 .*2002 个任务[^]*没带 worktrees/); no(/已经有了/, () => crew(null, 'store', 'backup', bak));
  crew(null, 'decide', '备份以后才说的', '--scope', '恢复后应该没有');
  fs.renameSync(dir, `${dir}-坏的`); fs.cpSync(bak, dir, { recursive: true, verbatimSymlinks: true });
  const back = [crew(null, 'status', '--all', '--json'), crew(null, 'log', '--json')]; const timeless = (x) => JSON.stringify(JSON.parse(x), (k, v) => (/^(at|generatedAt|now)$/.test(k) ? 0 : v));
  assert.equal(timeless(back[0]), timeless(was[0])); assert.equal(back[1], was[1]); assert.doesNotMatch(crew(null, 'status'), /要处置：(账本|log)/);
});
console.log('machine: 全部通过');
