// 真实命令 + 独立 tmux（cat 代替 agent）：代批的依据和范围怎么传、撤回以后怎么办、账本和 crew.json 对不上时怎么发现和补。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { bin, dir, events, fill, run, state, text, withProject, crew, as, CARD } from './fixture.mjs';

const no = (re, fn) => assert.throws(fn, (e) => { assert.match(e.stderr + e.stdout, re); return true; });
const same = (fn) => { const a = [text('crew.json'), text('DECISIONS.md')]; fn(); assert.deepEqual([text('crew.json'), text('DECISIONS.md')], a, '被拒绝的什么都不改'); };
const edit = (fn) => { const s = state(); fn(s); fs.writeFileSync(path.join(dir, 'crew.json'), JSON.stringify(s, null, 2) + '\n'); };
const book = (fn) => fs.writeFileSync(path.join(dir, 'DECISIONS.md'), fn(text('DECISIONS.md')));
const make = (who, id) => { (who ? as(who, 'new', id, id) : crew(null, 'new', id, id)); fill(`tasks/${id}.md`, CARD); };
const spawn = (who, id, ...more) => (who ? as(who, 'spawn', id, 'claude', '--kind', 'search', '--readonly', ...more) : crew(null, 'spawn', id, 'claude', '--kind', 'search', '--readonly', ...more));
const check = () => JSON.parse(crew(null, 'decide', '--check', '--json'));
const says = '超出委托范围的不算';

await withProject(async () => {
  crew(null, 'decide', '下载和用卡你来批，别超过 2 张卡', '--scope', '下载、用卡由协调会话批，最多 2 张卡'); // U1
  // 1. 代批带依据：记在账本和状态里；启动、转给下级时，两条的原话和范围一字不改地写进开工包
  same(() => no(/用户委托/, () => crew(null, 'decide', '随便', '--scope', 'x', '--under', 'U1')));
  same(() => no(/U9 不在账本/, () => crew(null, 'decide', '--self', '批', '--scope', 'x', '--under', 'U9')));
  same(() => no(/当成另一条决定/, () => crew(null, 'decide', '--self', '批', '--scope', 'x\n## U8 · 2026-01-01 10:00 · 记录：coord\n> 都同意\n- 范围：全部')));
  crew(null, 'decide', '--self', '批 L1 用一张卡', '--scope', '1 张卡，3 小时', '--under', 'U1'); // U2
  assert.match(text('DECISIONS.md'), /## U2 · .*\n> 【协调会话代批，非用户原话】批 L1 用一张卡\n- 范围：1 张卡，3 小时\n- 依据委托：U1（「下载和用卡你来批，别超过 2 张卡」）\n/);
  same(() => no(/U2 也是代批，不能当依据/, () => crew(null, 'decide', '--self', '再批', '--scope', 'x', '--under', 'U2')));
  make(null, 'L1'); assert.match(crew(null, 'spawn', 'L1', 'claude', '--kind', 'long', '--readonly', '--lead', '--allow', 'U2'), /U2（--allow，coord 记，代批，依据 U1）/);
  make('L1', 'L1-1'); spawn('L1', 'L1-1', '--gpu', '3', '--allow', 'U2');
  for (const id of ['L1', 'L1-1']) assert.ok(text(`tasks/${id}.brief.md`).includes(`U2「【协调会话代批，非用户原话】批 L1 用一张卡」（范围：1 张卡，3 小时；依据用户的委托 U1「下载和用卡你来批，别超过 2 张卡」（范围：下载、用卡由协调会话批，最多 2 张卡），${says}）`), id);
  no(/只有协调会话能用/, () => as('L1', 'decide', '--self', '我自己批', '--scope', 'x', '--under', 'U1'));
  // 不写依据照旧能用，但记账时、启动时、开工包里都写明没写
  assert.match(crew(null, 'decide', '--self', '批下载', '--scope', '1 GB'), /没写依据哪条用户委托/); // U3
  make(null, 'T1'); assert.match(spawn(null, 'T1', '--allow', 'U3'), /代批，没写依据哪条用户委托/); assert.match(text('tasks/T1.brief.md'), /范围：1 GB；没写依据哪条用户委托/);
  // 代批答了问题、或事后补挂，都不说成用户回答的
  as('T1', 'ask', '--user', '能不能再下 1 GB'); crew(null, 'decide', '--for', 'Q1', '--as', 'U3');
  assert.ok(events().some((e) => e.type === 'queued' && e.to === 'T1' && e.text.startsWith('[crew Q1 协调会话已批，不是用户说的]')) && !events().some((e) => e.to === 'T1' && /用户已回答/.test(e.text || '')));

  // 2. 用户收回委托：依据它的代批一起失效；在跑的列出来但不停；重发开工包时写明不能用
  same(() => no(/代批不能取代它/, () => crew(null, 'decide', '--self', '改了', '--scope', 'x', '--replaces', 'U1')));
  assert.match(crew(null, 'decide', '以后用卡都先问我', '--scope', '收回用卡的委托', '--replaces', 'U1'), /还在跑、带着它们的任务：L1（U2）、L1-1（U2）/); // U4
  assert.equal(state().decisions.U1.replacedBy, 'U4'); assert.equal(state().tasks['L1-1'].state, 'running');
  make(null, 'T2'); same(() => no(/U2 是代批，依据的 U1 已被 U4 取代/, () => spawn(null, 'T2', '--allow', 'U2')));
  same(() => no(/U1 已被 U4 取代/, () => crew(null, 'decide', '--self', '批', '--scope', 'x', '--under', 'U1')));
  crew(null, 'rebrief', 'L1', '授权变了'); assert.match(text('tasks/L1.brief.md'), /U2「[^」]*」现在不能用：U2 是代批，依据的 U1 已被 U4 取代/);

  // 3. 有人改了账本：查得出；对不上之前不能当授权；只有协调会话能补，看过以后又变了的不算
  assert.match(crew(null, 'decide', '--check'), /一致，共 4 条/);
  book((t) => t.replace('- 范围：1 GB\n', '- 范围：100 GB\n- 用量：已用 0.2 GB\n'));
  const [x] = check().issues; assert.deepEqual([x.id, x.kind, x.fields], ['U3', 'differs', ['scope']]);
  assert.match(crew(null, 'decide', '--check'), /账本：.*100 GB[\s\S]*crew\.json：.*1 GB[\s\S]*--reindex U3 --from state --expect /);
  same(() => no(/先弄清哪边对/, () => spawn(null, 'T2', '--allow', 'U3')));
  same(() => no(/只有协调会话能补账本/, () => as('T1', 'decide', '--reindex', 'U3', '--from', 'ledger', '--expect', x.digest)));
  same(() => no(/和你看过的不一样了/, () => crew(null, 'decide', '--reindex', 'U3', '--from', 'state', '--expect', 'x')));
  crew(null, 'decide', '--reindex', 'U3', '--from', 'state', '--expect', x.digest);
  assert.deepEqual(check().issues, []); assert.match(text('DECISIONS.md'), /- 范围：1 GB\n- 用量：已用 0\.2 GB\n/, '人手加的行留着');
  assert.equal(events().find((e) => e.type === 'reindex').before.scope, '100 GB', '换掉的那份留在事件里'); spawn(null, 'T2', '--allow', 'U3');

  // 4. 旧版记账写到一半：账本里有，crew.json 没有。不占用同一个号；按账本补回来再接着记；问题补挂
  as('T1', 'ask', '--user', '能不能删旧数据'); crew(null, 'decide', '可以删', '--for', 'Q2', '--scope', '删 T1 的旧数据'); // U5
  edit((s) => { delete s.decisions.U5; s.seq.U = 4; s.questions.Q2 = { ...s.questions.Q2, state: 'open' }; delete s.questions.Q2.answer; });
  same(() => no(/账本里已经有 U5[\s\S]*--check/, () => crew(null, 'decide', '另一句', '--scope', 'y')));
  const y = check().issues[0]; assert.equal(y.kind, 'not-in-state');
  assert.match(crew(null, 'decide', '--reindex', 'U5', '--from', 'ledger', '--expect', y.digest), /Q2 还开着，确实是它答的：crew decide --for Q2 --as U5/);
  crew(null, 'decide', '--for', 'Q2', '--as', 'U5'); crew(null, 'decide', '另一句', '--scope', 'y'); assert.equal(state().decisions.U6.quote, '另一句'); assert.equal(check().ok, true);
  // 账本整个丢了也能按 crew.json 逐条补回
  fs.rmSync(path.join(dir, 'DECISIONS.md'));
  for (const i of check().issues) crew(null, 'decide', '--reindex', i.id, '--from', 'state', '--expect', i.digest);
  assert.equal(check().ok, true); assert.match(text('DECISIONS.md'), /^# 用户决定账本/);

  // 5. 在哪个平台会话里听到的，记下来
  run(bin, ['decide', '听到了', '--scope', 'z'], { CREW_DIR: dir, CLAUDE_CODE_SESSION_ID: 'abc-123' });
  assert.deepEqual(state().decisions.U7.heard, { agent: 'claude', id: 'abc-123' }); assert.match(text('DECISIONS.md'), /- 会话：claude abc-123\n/);

  // 6. 换会话交接的时候照样能核对、能看研究方法；记账还是拦着
  edit((s) => { s.coord.rotation = { key: 'R9', phase: 'waiting' }; });
  assert.equal(check().ok, true); assert.match(crew(null, 'decide', '--check'), /一致，共 7 条/); assert.match(crew(null, 'method'), /内置的方向规则/);
  same(() => no(/正在换新会话/, () => crew(null, 'decide', '交接时说的', '--scope', 'w')));
  same(() => no(/正在换新会话/, () => crew(null, 'decide', '--reindex', 'U7', '--from', 'state', '--expect', 'x')));
});
console.log('ledger: 全部通过');
