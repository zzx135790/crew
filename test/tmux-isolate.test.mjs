// 复现 2026-12-31 事故的环境：$TMUX 指着外层服务。source 过 tmux-isolate.sh 以后，连 kill-server 也不能碰到外层。
// 外层是这里自己建的临时服务，不碰用户的。
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const here = fileURLToPath(new URL('.', import.meta.url));

test('在 tmux 里跑自测，不碰外层的 tmux 服务', () => {
  const tmp = fs.mkdtempSync('/tmp/crew-outer.');
  const env = { ...process.env };
  for (const k of ['TMUX', 'TMUX_PANE', 'TMUX_TMPDIR']) delete env[k];
  const sock = path.join(tmp, 'outer');
  const outer = (...a) => execFileSync('tmux', ['-S', sock, ...a], { env, encoding: 'utf8' }).trim();
  let pid;
  try {
    outer('-f', '/dev/null', 'new-session', '-d', '-s', 'outer', 'cat');
    pid = outer('display', '-p', '-t', 'outer:', '#{pid}');
    const out = execFileSync('bash', ['-c', `set -euo pipefail
      source "$1/tmux-isolate.sh"; trap 'rm -rf "$TMUX_TMPDIR" "$TEST_HOME"' EXIT
      tmux -f /dev/null new-session -d -s inner cat; own_tmux inner
      tmux list-sessions -F '#S'; tmux kill-server`, '_', here],
    { env: { ...env, TMUX: `${sock},${pid},0`, TMUX_PANE: '%0' }, encoding: 'utf8' });
    assert.equal(out.trim(), 'inner');
    assert.equal(outer('list-sessions', '-F', '#S #{pid}'), `outer ${pid}`);
  } finally {
    if (pid) try { process.kill(Number(pid)); } catch {} // 按进程号只关自己建的；隔离失效时里面会多出别的会话，kill-session 关不干净
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('会起 tmux 的自测都先隔离', () => {
  for (const f of fs.readdirSync(here).filter((x) => x.endsWith('.sh'))) {
    const s = fs.readFileSync(path.join(here, f), 'utf8');
    const at = s.search(/^\s*tmux .*new-session/m);
    if (at >= 0) assert.match(s.slice(0, at), /\/(tmux-isolate|setup)\.sh"/, f);
  }
});
