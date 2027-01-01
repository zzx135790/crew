// 研究方法可以由另一个技能提供。默认是内置的“方向”规则；换掉以后，任务卡、报告、开工包里关于方向的那几段，
// 和“没写好不让启动、不让交付”的检查，都改用那个技能 crew-method/ 目录里的。约定见 references/method.md。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

export const BUILTIN = '内置';
const PARTS = ['card.md', 'report.md', 'brief.md', 'check'];
const WAIT_MS = 30000;
const at = (m, part) => path.join(m.dir, 'crew-method', part);
// 换了方法的任务，在内置规则看来都是“不涉及方向”
export const OFF = { state: 'off', issues: [], ids: [] };

// crew-method/ 里全部文件的摘要：换位置的时候看是不是还是同一套
export function contentOf(dir) {
  const h = createHash('sha256');
  const walk = (d, rel) => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const f = path.join(d, e.name); const r = `${rel}/${e.name}`;
    if (fs.statSync(f).isDirectory()) walk(f, r); else h.update(`${r}\0${fs.readFileSync(f).length}\0`).update(fs.readFileSync(f));
  } };
  try { walk(path.join(dir, 'crew-method'), ''); } catch { return null; }
  return h.digest('hex').slice(0, 16);
}
// parts 记下登记时有哪几样：以后少了哪样就拦住，不当作它本来就没有
export function methodAt(dir) {
  const real = path.resolve(dir);
  if (!fs.existsSync(path.join(real, 'SKILL.md'))) throw new Error(`${real} 不是技能目录，里面没有 SKILL.md`);
  const m = { name: path.basename(real), dir: real };
  const parts = PARTS.filter((p) => fs.existsSync(at(m, p)));
  if (!parts.length) throw new Error(`${real} 没有 crew-method/ 目录，或里面没有 ${PARTS.join('、')} 中的任何一个`);
  return { ...m, parts, content: contentOf(real) };
}
// 现在还能不能用。能就返回空串
export function methodIssue(m) {
  if (!fs.existsSync(m.dir)) return `研究方法“${m.name}”的目录不在了：${m.dir}。搬了家就 crew method <新位置> --by ${m.by || 'U编号'}`;
  const lost = (m.parts || []).filter((p) => !fs.existsSync(at(m, p)));
  return lost.length ? `研究方法“${m.name}”登记时有 ${lost.join('、')}，现在没有了：${path.join(m.dir, 'crew-method')}。找回来，或者这样就是新的写法，重新 crew method ${m.dir} --by ${m.by || 'U编号'}` : '';
}
// 还是不是登记的那一套：和登记时一样，或者和原来位置上现在的一样（原地改过的）
export const sameMethod = (now, next) => !!now && !!next && now.name === next.name && [now.content, contentOf(now.dir)].includes(next.content);
function gone(m) { const why = methodIssue(m); if (why) throw new Error(why); }
export function part(m, name, vars = {}) {
  if (!m) return '';
  gone(m);
  if (!fs.existsSync(at(m, name))) return '';
  return `${fs.readFileSync(at(m, name), 'utf8').replace(/\{\{(\w+)\}\}/g, (x, k) => (k in vars ? vars[k] : x)).trimEnd()}\n`;
}
// 返回空串是通过，否则是不让过的原因。检查程序跑不起来、超时都算不过：不能因为它坏了就当没有这道检查
export function checkMethod(m, stage, id, input) {
  if (!m) return '';
  gone(m);
  if (!fs.existsSync(at(m, 'check'))) return '';
  const r = spawnSync(at(m, 'check'), [stage, id], { input: JSON.stringify(input), encoding: 'utf8', timeout: WAIT_MS });
  if (r.error && r.error.code !== 'EPIPE') return `研究方法“${m.name}”的检查没跑成：${r.error.code === 'ETIMEDOUT' ? `超过 ${WAIT_MS / 1000} 秒` : r.error.message}（${at(m, 'check')}）`;
  if (r.status === 0) return '';
  return `研究方法“${m.name}”的检查没过：${[...`${r.stdout}${r.stderr}`.trim()].slice(0, 2000).join('') || `没写原因，退出码 ${r.status ?? r.signal}`}`;
}
