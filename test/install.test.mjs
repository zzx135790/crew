// install.sh：在临时 HOME 里装、单独装、查看、移除。不碰真实的 ~/.claude 等目录。
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const home = (...dirs) => { const h = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-install.')); process.on('exit', () => fs.rmSync(h, { recursive: true, force: true })); for (const d of dirs) fs.mkdirSync(path.join(h, d), { recursive: true }); return h; };
const run = (h, ...args) => spawnSync(path.join(PKG, 'install.sh'), args, { env: { ...process.env, HOME: h }, encoding: 'utf8' });
const links = (h) => { const out = {}; for (const d of ['.local/bin', '.agents/skills', '.claude/skills', '.codex/skills']) { const at = path.join(h, d); for (const f of fs.existsSync(at) ? fs.readdirSync(at) : []) { const x = path.join(at, f); if (fs.lstatSync(x).isSymbolicLink()) out[`${d}/${f}`] = path.relative(PKG, fs.readlinkSync(x)) || '.'; } } return out; };

test('不写名字只装 crew；可选技能各自装、各自移除，crew 不受影响', () => {
  const h = home('.claude');
  const r = run(h); assert.equal(r.status, 0, r.stdout + r.stderr);
  const core = { '.local/bin/crew': 'bin/crew', '.agents/skills/crew': '.', '.claude/skills/crew': '.' };
  assert.deepEqual(links(h), core, '没装 Codex 就不建它的');
  assert.match(run(h, 'crew-research').stdout, /不会自动生效.*crew method crew-research/); run(h, 'research-dig');
  assert.deepEqual(links(h), { ...core, '.agents/skills/crew-research': 'skills/crew-research', '.claude/skills/crew-research': 'skills/crew-research', '.agents/skills/research-dig': 'skills/research-dig', '.claude/skills/research-dig': 'skills/research-dig' });
  const list = run(h, '--list').stdout; assert.match(list, /^crew：已装/m); assert.match(list, /^research-dig：已装/m); assert.match(list, /^research-idea：没装/m);
  run(h, '--uninstall', 'crew-research', 'research-dig'); assert.deepEqual(links(h), core);
  assert.match(execFileSync(path.join(h, '.local/bin/crew'), ['help'], { env: { ...process.env, HOME: h }, encoding: 'utf8' }), /init <协作目录>/);
  assert.match(run(h).stdout, /已存在/); assert.deepEqual(links(h), core, '再装一次不变');
});

test('只装可选技能也行；全装、全移除；改名留下的断链接一起清，别人的不动', () => {
  const h = home(); run(h, 'research-dig'); assert.deepEqual(links(h), { '.agents/skills/research-dig': 'skills/research-dig' });
  run(h, 'all'); const names = fs.readdirSync(path.join(PKG, 'skills')); assert.equal(Object.keys(links(h)).length, 2 + names.length);
  const at = (f) => path.join(h, '.agents/skills', f);
  fs.symlinkSync(path.join(PKG, 'skills/以前的'), at('以前的')); fs.symlinkSync('/nowhere', at('别人的')); fs.symlinkSync(path.join(PKG, 'skills/research-dig'), at('自己起的名字')); fs.mkdirSync(at('真的'));
  run(h, '--uninstall'); assert.deepEqual(fs.readdirSync(path.join(h, '.agents/skills')).sort(), ['别人的', '真的', '自己起的名字'].sort());
});

test('同名的真实目录始终不动；指向别处的链接加 --force 才换；名字写错什么都不做', () => {
  const h = home('.agents/skills/crew-research', '.codex/skills'); fs.symlinkSync('/nowhere', path.join(h, '.codex/skills/crew'));
  assert.match(run(h, 'crew', 'crew-research').stdout, /跳过 .*\.codex\/skills\/crew：它指向 \/nowhere[^]*跳过 .*crew-research：这是真实的/);
  assert.equal(links(h)['.codex/skills/crew'], path.relative(PKG, '/nowhere'));
  run(h, '--force', 'crew', 'crew-research'); assert.equal(links(h)['.codex/skills/crew'], '.'); assert.ok(fs.lstatSync(path.join(h, '.agents/skills/crew-research')).isDirectory());
  const before = links(h); for (const bad of [['写错的'], ['--nope'], ['--uninstall', '写错的']]) assert.equal(run(h, ...bad).status, 2); assert.deepEqual(links(h), before);
});
