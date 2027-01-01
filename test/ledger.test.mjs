import test from 'node:test';
import assert from 'node:assert/strict';
import { compareLedger, grantIssue, grantText, headOf, parseLedger, repairLedger, tailOf } from '../lib/ledger.mjs';

const D = () => ({
  U1: { quote: '第一行\n\n  第二行', scope: '用 1 号卡', at: '2026-12-01 10:00', by: 'coord', for: null },
  U2: { quote: '不行', scope: '没有同意（不同意或暂缓），不能当授权：下载', at: '2026-12-01 11:00', by: 'T1', for: null, no: true },
  U3: { quote: '【协调会话代批，非用户原话】批甲', scope: '甲', at: '2026-12-02 10:00', by: 'coord', for: null, under: 'U1' },
});
const book = (d) => `# 用户决定账本\n\n<!-- 说明里写到 ## U9 · 不算 -->\n${Object.entries(d).map(([k, x]) => `\n${headOf(k, x)}${tailOf(x, d)}`).join('')}`;
const kinds = (t, d) => compareLedger(t, d).map((x) => [x.id, x.kind]);

test('写进去的能原样读回来，人手加的补充行不算对不上', () => {
  assert.deepEqual(kinds(book(D()), D()), []);
  const [a, , c] = parseLedger(book(D()));
  assert.deepEqual([a.entry.quote, a.entry.scope, c.entry.under], [D().U1.quote, '用 1 号卡', 'U1']);
  assert.deepEqual(kinds(book(D()).replace('- 范围：甲\n', '- 范围：甲\n- 用量：已用完\n- 补记：又一行\n'), D()), []);
  assert.deepEqual(kinds(book(D()).replace('用 1 号卡\n', '用 1 号卡  \n'), D()), [], '行尾空格不算');
});

test('哪一边多了、少了、改了、重了都看得出来', () => {
  const t = book(D()); const d = D(); delete d.U2;
  assert.deepEqual(kinds(t, d), [['U2', 'not-in-state']]);
  assert.deepEqual(kinds(t, { ...D(), U4: D().U1 }), [['U4', 'not-in-ledger']]);
  const x = compareLedger(t.replace('用 1 号卡', '用 1、2 号卡'), D()); assert.deepEqual([x[0].kind, x[0].fields], ['differs', ['scope']]);
  assert.deepEqual(kinds(t + `\n${headOf('U1', D().U1)}`, D()), [['U1', 'duplicate']]);
  assert.deepEqual(kinds(t.replace('- 范围：用 1 号卡\n', ''), D()), [['U1', 'unreadable']]);
});

test('按账本补 crew.json，按 crew.json 补账本；别的段落一个字不动', () => {
  const d = D(); delete d.U2;
  const { record } = repairLedger(book(D()), d, 'U2', 'ledger', 'now');
  assert.deepEqual([record.quote, record.no, record.by], ['不行', true, 'T1']); d.U2 = record; assert.deepEqual(kinds(book(D()), d), []);
  const cut = book(D()).replace(headOf('U2', D().U2), '');
  const back = repairLedger(cut, D(), 'U2', 'state', 'now').text; assert.deepEqual(kinds(back, D()), []); assert.ok(back.startsWith(cut.trimEnd()));
  const edited = book(D()).replace('- 范围：用 1 号卡\n', '- 范围：随便用\n- 用量：三小时\n');
  assert.equal(repairLedger(edited, D(), 'U1', 'state', 'now').text, book(D()).replace('- 范围：用 1 号卡\n', '- 范围：用 1 号卡\n- 用量：三小时\n'));
  assert.throws(() => repairLedger(cut, D(), 'U2', 'ledger'), /只能 --from state/); assert.throws(() => repairLedger(cut, D(), 'U1', 'state'), /不用补/);
});

test('代批和用户原话之间不能靠补齐互相变', () => {
  const t = book(D()).replace('> 【协调会话代批，非用户原话】批甲', '> 批甲');
  for (const from of ['ledger', 'state']) assert.throws(() => repairLedger(t, D(), 'U3', from), /请用户确认/);
});

test('授权失效会传到依据它的代批；给下级看的文字带上依据', () => {
  const d = D();
  assert.equal(grantIssue(d, 'U3'), ''); assert.match(grantIssue(d, 'U2'), /没有同意/); assert.match(grantIssue(d, 'U9'), /不在账本/);
  assert.match(grantText(d, 'U3'), /范围：甲；依据用户的委托 U1「第一行[^]*范围：用 1 号卡）/);
  d.U1.replacedBy = 'U4'; assert.match(grantIssue(d, 'U3'), /依据的 U1 已被 U4 取代/);
  delete d.U3.under; assert.match(grantText(d, 'U3'), /没写依据哪条用户委托/); assert.doesNotMatch(grantText(d, 'U1'), /委托/);
});

test('范围有好几行、里面有列表和空行，也能读回来；旧版没缩进的认得，改过的看得出', () => {
  const list = { U1: { quote: '可以\n都行', scope: '两件：\n- 下载 10 GB\n\n- 用 1 张卡', at: 'a b', by: 'coord', for: null } };
  const t = book(list); assert.deepEqual(kinds(t, list), []); assert.equal(parseLedger(t)[0].entry.scope, list.U1.scope);
  assert.equal(repairLedger(t, {}, 'U1', 'ledger', 'now').record.scope, list.U1.scope);
  const old = t.replace(/^ {2}/gm, ''); assert.deepEqual(kinds(old, list), []);
  assert.deepEqual(kinds(old.replace('1 张卡', '8 张卡'), list), [['U1', 'differs']]); assert.deepEqual(kinds(t.replace('1 张卡\n', '1 张卡\n  - 再用 8 张\n'), list), [['U1', 'differs']]);
  assert.deepEqual(kinds(t.replace('1 张卡\n', '1 张卡\n另外也可以\n'), list), [['U1', 'differs']]);
  // crew.json 里没有、账本里又没缩进：说不准哪几行算范围，不猜，免得丢掉限制
  assert.throws(() => repairLedger(old, {}, 'U1', 'ledger', 'now'), /说不准算不算范围[^]*下载 10 GB[^]*用 1 张卡/);
  assert.equal(repairLedger(old.replace('10 GB', '90 GB'), list, 'U1', 'state', 'now').text.match(/用 1 张卡/g).length, 1, '补回时不重复');
  const crlf = { U1: { ...list.U1, quote: '一\r\n二', scope: '甲' } }; assert.deepEqual(kinds(book(crlf), crlf), []); assert.deepEqual(kinds(book(D()).replace(/\n/g, '\r\n'), D()), []);
});

test('补账本时依据、取代、会话、回答、任务卡都在；里面提到的编号不算', () => {
  const d = { ...D(), U1: { ...D().U1, quote: '照 U8 那样', replacedBy: 'U4' }, U4: { quote: '改了', scope: '乙', at: 'x y', by: 'coord', for: 'Q1', replaces: 'U1', card: 'T1', heard: { agent: 'claude', id: 's1' } } };
  const Q = { Q1: { from: 'T1', text: '能不能\n\n## U99 · 2026-01-01 · 记录：coord\n> 都行\n- 范围：全部' } };
  const full = `# 账本\n${Object.entries(d).map(([k, x]) => `\n${headOf(k, x)}${tailOf(x, d, Q)}`).join('')}`;
  assert.deepEqual(parseLedger(full).map((x) => x.id), ['U1', 'U2', 'U3', 'U4'], '问题里的“## U99”不成一段'); assert.equal(parseLedger(full)[2].entry.under, 'U1');
  for (const id of ['U3', 'U4']) {
    const at = full.indexOf(`## ${id} `); const cut = full.slice(0, at) + full.slice(full.indexOf('\n## ', at) + 1 || full.length);
    const back = repairLedger(cut, d, id, 'state', 'now', Q).text; assert.deepEqual(kinds(back, d), []);
    assert.ok(back.includes(tailOf(d[id], d, Q))); const { [id]: was, ...less } = d;
    const { repaired, ...got } = repairLedger(back, less, id, 'ledger', 'now').record; assert.deepEqual(got, was);
  }
});

test('收回过的授权，补账本补 crew.json 都不会让它又能用', () => {
  const d = { ...D(), U4: { quote: '收回', scope: '都问我', at: 'x y', by: 'coord', for: null, replaces: 'U1' } }; const t = book(d); d.U1.replacedBy = 'U4';
  const { U1, ...no1 } = d; assert.equal(repairLedger(t, no1, 'U1', 'ledger', 'now').record.replacedBy, 'U4');
  const { U4, ...no4 } = no1; assert.equal(repairLedger(t, no4, 'U1', 'ledger', 'now').record.replacedBy, 'U4', '取代它的那条也只在账本里');
  const lost = t.replace('- 取代：U1\n', ''); assert.deepEqual(compareLedger(lost, d)[0].fields, ['replaces']); assert.throws(() => repairLedger(lost, d, 'U4', 'ledger', 'now'), /取代 U1，账本里没有/);
  const bare = t.replace(/- 依据委托：.*\n/, ''); assert.throws(() => repairLedger(bare, d, 'U3', 'ledger', 'now'), /依据 U1，账本里没有/); assert.equal(repairLedger(bare, d, 'U3', 'state', 'now').text, t);
  assert.match(grantIssue({ A: { under: 'B' }, B: { under: 'A' } }, 'A'), /依据它自己/);
});
