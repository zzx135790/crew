// 用 --require 预加载：数每一次会改东西的动作（写文件、改名、删文件、建锁、改 tmux），数到 CREW_KILL_AT 就用 SIGKILL 杀掉自己。
// CREW_KILL_HALF=1 时，写文件先写一半再杀。不杀时把总数写进 CREW_KILL_COUNT 指的文件，好让自测从第一步试到最后一步。
const fs = require('node:fs');
const cp = require('node:child_process');
const at = Number(process.env.CREW_KILL_AT) || 0;
const half = process.env.CREW_KILL_HALF === '1';
const raw = { append: fs.appendFileSync, write: fs.writeFileSync };
let n = 0; const steps = [];
const die = () => { process.kill(process.pid, 'SIGKILL'); for (;;) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000); };
const step = (what, partly) => {
  n++; steps.push(what);
  if (n !== at) return;
  if (half) { if (!partly) return; partly(); }
  die();
};
const show = (x) => String(x).split('/').slice(-2).join('/');
for (const k of ['renameSync', 'rmSync', 'unlinkSync', 'truncateSync', 'symlinkSync', 'linkSync', 'mkdirSync', 'rmdirSync']) {
  const f = fs[k];
  fs[k] = (...a) => { step(`${k} ${show(a[k === 'renameSync' || k === 'symlinkSync' ? 1 : 0])}`); return f(...a); };
}
for (const [k, f] of [['writeFileSync', raw.write], ['appendFileSync', raw.append]]) {
  fs[k] = (file, data, ...r) => {
    step(`${k} ${show(file)}`, () => { const b = Buffer.from(data); f(file, b.subarray(0, b.length >> 1), ...r); });
    return f(file, data, ...r);
  };
}
const CHANGES = ['send-keys', 'split-window', 'new-window', 'respawn-pane', 'kill-pane', 'rename-window', 'set-environment', 'set-option', 'set-window-option', 'select-pane'];
for (const k of ['execFileSync', 'spawnSync']) {
  const f = cp[k];
  cp[k] = (cmd, args, ...r) => { if (cmd === 'tmux' && CHANGES.includes(args[0])) step(`tmux ${args[0]}`); return f(cmd, args, ...r); };
}
require('node:module').syncBuiltinESMExports();
if (process.env.CREW_KILL_COUNT && !process.argv.some((a) => a.startsWith('_'))) process.on('exit', () => raw.write(process.env.CREW_KILL_COUNT, JSON.stringify(steps)));
