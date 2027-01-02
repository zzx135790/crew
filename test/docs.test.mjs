// 手册和命令对得上：SKILL.md 点名的手册都在，手册里写的 crew 子命令和参数都还有，手册都有人指到。
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const pkg = fileURLToPath(new URL('..', import.meta.url));
const read = (f) => fs.readFileSync(path.join(pkg, f), 'utf8');
const books = (dir) => (fs.existsSync(path.join(pkg, dir)) ? fs.readdirSync(path.join(pkg, dir)).filter((f) => f.endsWith('.md')).map((f) => path.join(dir, f)).filter((f) => !fs.lstatSync(path.join(pkg, f)).isSymbolicLink()) : []); // 链接是给旧开工包指路的，见下一项
const core = ['SKILL.md', ...books('references')];
const skills = fs.readdirSync(path.join(pkg, 'skills')).map((n) => path.join('skills', n));
const extra = skills.flatMap((d) => [path.join(d, 'SKILL.md'), ...books(path.join(d, 'references'))]);

test('点名的手册都在，每本手册都有人指到', () => {
  const named = new Set();
  for (const f of [...core, ...extra]) {
    const home = f.startsWith('skills/') ? f.split('/').slice(0, 2).join('/') : '.';
    for (const [, name] of read(f).matchAll(/`(?:references\/)?((?:coord-|models|discuss|interface|method)[\w-]*\.md)`/g)) {
      const at = [home, '.', ...skills].map((d) => path.join(d, 'references', name)).find((x) => fs.existsSync(path.join(pkg, x)));
      assert.ok(at, `${f} 里点名的 ${name} 找不到`); named.add(path.normalize(at));
    }
  }
  for (const d of ['.', ...skills]) for (const b of books(path.join(d, 'references'))) assert.ok(named.has(path.normalize(b)), `${b} 没有任何一处指到`);
});

test('搬走的手册在原位置留着链接：在办任务的开工包和项目页里写的是原来的绝对路径', () => {
  for (const [old, now] of [['ideas.md', 'skills/research-idea/SKILL.md'], ['dig.md', 'skills/research-dig/SKILL.md'], ['coord-research.md', 'skills/crew-research/references/coord-research.md']]) {
    assert.ok(fs.lstatSync(path.join(pkg, 'references', old)).isSymbolicLink(), `${old} 应是链接，不能另存一份内容`);
    assert.equal(fs.realpathSync(path.join(pkg, 'references', old)), fs.realpathSync(path.join(pkg, now)));
  }
});

test('README 和手册里写的子命令和参数，命令帮助里都有', () => {
  const env = { ...process.env, CREW_DIR: '', CREW_TASK: '' };
  const help = `${execFileSync(path.join(pkg, 'bin/crew'), ['help'], { encoding: 'utf8', env })}\n${skills.map((d) => path.join(d, 'crew-method/templates/usage.txt')).filter((f) => fs.existsSync(path.join(pkg, f))).map(read).join('\n')}`;
  const cmds = new Set([...help.matchAll(/^ {2}(?:crew )?([a-z]+)\b/gm)].map((m) => m[1]));
  for (const f of ['README.md', ...core, ...extra]) for (const [code] of read(f).replace(/```[\s\S]*?```/g, '').matchAll(/`[^`\n]+`/g)) {
    const m = code.slice(1, -1).match(/^(?:CREW_\S+ )*crew ([a-z]+)\b(.*)$/); if (!m) continue;
    assert.ok(cmds.has(m[1]) || m[1] === 'help', `${f}：没有 crew ${m[1]} 这条命令（${code}）`);
    for (const [flag] of m[2].replace(/"[^"]*"|“[^”]*”/g, '').matchAll(/--[a-z][a-z-]*/g)) assert.ok(help.includes(flag), `${f}：帮助里没有 ${flag}（${code}）`);
  }
});
