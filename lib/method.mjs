// 研究方法由技能提供，一个项目同一时间最多用一个，没有就是普通项目。技能目录下的 crew-method/ 里放：
// card.md、report.md、brief.md 加进任务卡、报告、开工包的几节，check 是启动前和交付前跑的检查程序，
// cli.mjs 是加命令、改流程的扩展（见 extension.mjs）。都可以没有，至少要有一样。约定见 references/method.md。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const API = 1;               // cli.mjs 的接口版本；扩展写的不是这个数就不加载
export const NO_METHOD = '无';
export const RESEARCH = 'crew-research';
const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PARTS = ['card.md', 'report.md', 'brief.md', 'check', 'cli.mjs'];
const WAIT_MS = 30000;
const at = (m, part) => path.join(m.dir, 'crew-method', part);
const has = (m, part) => fs.existsSync(at(m, part));

// 按名字登记的，每次现找：先看随 crew 一起发的（版本总和命令对得上），再看各平台装的。接口版本不对的跳过
const places = (name) => [path.join(PKG, 'skills', name), ...['.claude', '.agents', '.codex'].map((d) => path.join(os.homedir(), d, 'skills', name))];
const apiOf = (m) => Number(fs.readFileSync(at(m, 'cli.mjs'), 'utf8').match(/^export const api = (\d+);/m)?.[1]);
const wrongApi = (m) => (has(m, 'cli.mjs') && apiOf(m) !== API ? `${m.dir} 的接口版本是 ${apiOf(m) || '没写'}，这个 crew 要 ${API}` : '');
function find(name) {
  const why = [];
  for (const dir of places(name)) {
    if (!fs.existsSync(path.join(dir, 'crew-method'))) continue;
    const bad = wrongApi({ dir });
    if (!bad) return { dir };
    why.push(bad);
  }
  return { why: why.join('；') || `这些地方都没有：${places(name).join('、')}` };
}
export const skillFile = (name) => places(name).map((d) => path.join(d, 'SKILL.md')).find((f) => fs.existsSync(f)) || null;
// 补上现在的位置。没有登记的返回 null；找不到的 dir 是 null
export const located = (m) => (m ? { ...m, dir: m.dir || find(m.name).dir || null } : null);

// 新项目写着 method: null，就是没有。旧版建的项目没有这一项：用过方向、守门者、实验总表、本轮卡的，照旧归研究扩展管
export function methodOf(dir, st) {
  if (st.method !== undefined) return st.method;
  const used = st.judge || st.coord?.round || st.coord?.trail || [st.directions, st.judgments].some((x) => Object.keys(x || {}).length) || fs.existsSync(path.join(dir, 'EXPERIMENTS.md'));
  return used ? { name: RESEARCH, implied: true } : null;
}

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
// 登记一个方法。写技能名就按名字找，跟着它更新；写目录就钉住那一份，内容变了看得出来。
// parts 记下登记时有哪几样：以后少了哪样就拦住，不当作它本来就没有
export function methodAt(spec) {
  const byName = !/[/.]/.test(spec);
  const real = byName ? find(spec).dir : path.resolve(spec);
  if (!real) throw new Error(`找不到技能 ${spec}：${find(spec).why}。写目录也行：crew method /绝对/路径`);
  if (!fs.existsSync(path.join(real, 'SKILL.md'))) throw new Error(`${real} 不是技能目录，里面没有 SKILL.md`);
  const m = { name: path.basename(real), dir: real };
  const parts = PARTS.filter((p) => has(m, p));
  if (!parts.length) throw new Error(`${real} 没有 crew-method/ 目录，或里面没有 ${PARTS.join('、')} 中的任何一个`);
  if (wrongApi(m)) throw new Error(wrongApi(m));
  return byName ? { name: m.name, parts } : { ...m, parts, content: contentOf(real) };
}
// 现在还能不能用。能就返回空串
export function methodIssue(m) {
  if (!m) return '';
  const fix = (to) => `crew method ${to} --by ${m.by || 'U编号'}`;
  if (!m.dir) {
    const { dir, why } = find(m.name);
    if (!dir) return `找不到研究方法“${m.name}”：${why}。装上它；不用了就 ${fix(NO_METHOD)}`;
  } else if (!fs.existsSync(m.dir)) return `研究方法“${m.name}”的目录不在了：${m.dir}。搬了家就 ${fix('<新位置>')}`;
  const now = located(m);
  if (wrongApi(now)) return `研究方法“${m.name}”用不了：${wrongApi(now)}`;
  const lost = (m.parts || []).filter((p) => !has(now, p));
  return lost.length ? `研究方法“${m.name}”登记时有 ${lost.join('、')}，现在没有了：${path.join(now.dir, 'crew-method')}。找回来，或者这样就是新的写法，重新 ${fix(m.dir || m.name)}` : '';
}
// 还是不是登记的那一套。按名字登记的看名字；按目录登记的，和登记时一样，或者和原来位置上现在的一样（原地改过的）
export const sameMethod = (now, next) => !!now && !!next && now.name === next.name
  && (now.content === undefined || next.content === undefined || [now.content, contentOf(now.dir)].includes(next.content));
// 登记时有这一样，就要整套都还在；登记时没有的，方法用不了也不耽误普通任务
function usable(m, name) {
  const now = located(m);
  if (m?.parts?.includes(name)) { const why = methodIssue(m); if (why) throw new Error(why); }
  return now?.dir && has(now, name) ? now : null;
}
export function part(m, name, vars = {}) {
  const now = usable(m, name);
  if (!now) return '';
  return `${fs.readFileSync(at(now, name), 'utf8').replace(/\{\{(\w+)\}\}/g, (x, k) => (k in vars ? vars[k] : x)).trimEnd()}\n`;
}
// 返回空串是通过，否则是不让过的原因。检查程序跑不起来、超时都算不过：不能因为它坏了就当没有这道检查
export function checkMethod(m, stage, id, input) {
  const now = usable(m, 'check');
  if (!now) return '';
  const r = spawnSync(at(now, 'check'), [stage, id], { input: JSON.stringify(input), encoding: 'utf8', timeout: WAIT_MS });
  if (r.error && r.error.code !== 'EPIPE') return `研究方法“${m.name}”的检查没跑成：${r.error.code === 'ETIMEDOUT' ? `超过 ${WAIT_MS / 1000} 秒` : r.error.message}（${at(now, 'check')}）`;
  if (r.status === 0) return '';
  return `研究方法“${m.name}”的检查没过：${[...`${r.stdout}${r.stderr}`.trim()].slice(0, 2000).join('') || `没写原因，退出码 ${r.status ?? r.signal}`}`;
}
