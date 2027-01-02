// 用 --require 预加载：数一条命令在协作目录里读写了多少。结果写进 CREW_COUNT_IO 指的文件。只数这个进程自己的，不算它另起的后台进程。
const fs = require('node:fs');
const path = require('node:path');
const root = process.env.CREW_DIR; const out = process.env.CREW_COUNT_IO;
const raw = { ...fs };
const by = {}; const took = (f, n) => { const k = path.relative(root, f).replace(/H\d+/g, 'H*').replace(/\d{5,}/g, '*'); by[k] = (by[k] || 0) + n; };
const c = { read: new Set(), readBytes: 0, stats: 0, listed: 0, wrote: new Set(), writeBytes: 0, stateBytes: 0, closedBytes: 0 };
const fds = new Map();
const ours = (f) => typeof f === 'string' && (f === root || f.startsWith(root + path.sep));
const size = (d) => (typeof d === 'string' ? Buffer.byteLength(d) : d?.length || 0);
const wrote = (f, d) => {
  const n = size(d); c.wrote.add(f); c.writeBytes += n;
  const k = path.relative(root, f);
  if (/^crew\.json/.test(k)) c.stateBytes += n; else if (/^\.closed-|^closed\//.test(k)) c.closedBytes += n;
};
fs.readFileSync = (f, ...a) => { const r = raw.readFileSync(f, ...a); if (ours(f)) { c.read.add(f); c.readBytes += size(r); took(f, size(r)); } return r; };
fs.openSync = (f, ...a) => { const fd = raw.openSync(f, ...a); if (ours(f)) fds.set(fd, f); return fd; };
fs.closeSync = (fd) => { fds.delete(fd); return raw.closeSync(fd); };
fs.readSync = (fd, ...a) => { const n = raw.readSync(fd, ...a); if (fds.has(fd)) { c.read.add(fds.get(fd)); c.readBytes += n; took(fds.get(fd), n); } return n; };
fs.writeFileSync = (f, d, ...a) => { const r = raw.writeFileSync(f, d, ...a); if (ours(f)) wrote(f, d); return r; };
fs.appendFileSync = (f, d, ...a) => { const r = raw.appendFileSync(f, d, ...a); if (ours(f)) wrote(f, d); return r; };
fs.readdirSync = (f, ...a) => { const r = raw.readdirSync(f, ...a); if (ours(f)) c.listed += r.length; return r; };
for (const k of ['statSync', 'lstatSync', 'existsSync']) fs[k] = (f, ...a) => { if (ours(f)) c.stats++; return raw[k](f, ...a); };
require('node:module').syncBuiltinESMExports();
process.on('exit', () => raw.writeFileSync(out, JSON.stringify({ ...c, read: c.read.size, wrote: c.wrote.size, files: [...c.read].map((f) => path.relative(root, f)).sort(), most: Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 6) })));
