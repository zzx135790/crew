import test from 'node:test';
import assert from 'node:assert/strict';
import { compareLedger, grantIssue, grantText, headOf, parseLedger, repairLedger } from '../lib/ledger.mjs';

const D = () => ({
  U1: { quote: '第一行\n\n  第二行', scope: '用 1 号卡', at: '2026-12-01 10:00', by: 'coord', for: null },
  U2: { quote: '不行', scope: '没有同意（不同意或暂缓），不能当授权：下载', at: '2026-12-01 11:00', by: 'T1', for: null, no: true },
  U3: { quote: '【协调会话代批，非用户原话】批甲', scope: '甲', at: '2026-12-02 10:00', by: 'coord', for: null, under: 'U1' },
});
const book = (d) => `# 用户决定账本\n\n<!-- 说明里写到 ## U9 · 不算 -->\n${Object.entries(d).map(([k, x]) => `\n${headOf(k, x)}${x.under ? `- 依据委托：${x.under}「…」\n` : ''}`).join('')}`;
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
