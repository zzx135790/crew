// 研究方法里的 cli.mjs 能加命令、加检查、往开工包和状态里加内容。这里是接口：NONE 里每一项就是一个可以接的地方，
// 什么都没接时 crew 是一个普通的派工工具。
//
// 扩展写 `export const api = 1; export default (core) => ({ name, … })`，只返回要接的几项。core 是 bin/crew 交出来的工具。
// 在状态锁里调用的（参数里有 s、tx 的）只能抛错，不能直接退出。
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { located, methodIssue, RESEARCH } from './method.mjs';

// way 是扩展记在任务上的归属（研究扩展里是“哪个方向、哪条猜测”）。crew 只存着、原样交回去，不看里面
const OFF = { state: 'off', issues: [], ids: [] };
export const NONE = {
  name: null,
  // 命令
  commands: {},                       // 加的命令：{ 名字: (argv) => … }
  flags: {},                          // 加在已有命令上的参数：{ spawn: ['--judge'], … }
  usage: '',                          // crew help 里接在后面的一段
  looks: () => false,                 // (cmd, args)：只看不改，交接中也能用
  startsWork: () => false,            // (cmd, args)：会开新工作，到期没换会话时要拦
  guard() {},                         // (s, cmd)：主会话要开新工作之前，不该开就抛错
  // 角色
  role: () => null,                   // ({ st, id, role, way })：扩展自己的角色名，不是就 null
  ownSections: () => [],              // (kind, { ideas })：硬约束里这个角色另外要拿的小标题
  rules: () => null,                  // ({ dir, st, who, kind, vars })：自己角色的规则卡
  coordRules: () => '',               // ({ dir, st, crew })：加进协调会话规则卡
  leadRules: () => '',                // ({ dir, st, who, crew })：加进负责人规则卡
  // 派工
  wayOf: () => OFF,                   // (t)
  basis: () => null,                  // (dir, way)：归属的依据的摘要，和任务卡、项目页一起看开工后改没改过
  basisName: '归属的依据',            // 改过时叫它什么
  cardForm: () => '',                 // (dir, id)：加进新任务卡
  spawn: () => ({}),                  // ({ dir, st, id, opt, prev, who, parent, role })：核对参数 → { kind, noGrants, fresh, entry, view(s), check(s) }
  spawnCard: () => ({}),              // ({ dir, st, id, prev, card, cardPath, opt, role })：核对任务卡 → { missing, issue, way, rec, check(s), warn(st, mode) }
  dispatch: null,                     // (dir, st, way) → (fn) => …：启动时代替直接改状态
  registered() {},                    // (s, key, L)：窗口开好、登记成正式任务
  reportForm: () => '',               // ({ dir, id, card, way })：加进新报告
  brief: () => ({}),                  // ({ dir, st, id, info, card, kind, crew })：加进开工包 → { intro, only, rest, reads, rules, notes, report, lead, writes }
  retarget: () => ({}),               // (dir, s, id, 'rebrief' | 'reopen')：按卡重定归属 → { held: 没动它的原因, changed: 改了什么 }
  discuss: () => ({}),                // ({ dir, st, init, card, cardPath, askFirst }) → { way, sections, reads, rules }
  // 交付、关闭
  done: () => ({}),                   // ({ dir, st, id, t, rep }) → { gaps, delivered, note }
  close: () => ({}),                  // (dir, s, tx, id, t)：标成关闭之前 → { fields, text, events, after() }
  // 负责人、换会话
  leadIssue: () => '',                // (st, id)：不能当负责人的原因
  leadNote: () => '',                 // (dir, st, id)
  leadOff: () => ({}),                // (s, id) → { log, toOwner, toCoord }
  rotateOps: {},                      // { '--sleep': (dir, id, key) => … }
  handoff: () => ({ ids: [], refs: [] }), // (dir, s, id)：交接时要核对没变的东西
  handoffIssue: () => '',             // (t)
  mayWake: () => false,               // (s, id)
  accepted() {},                      // (t)
  coordStage: () => '',               // (s)：主会话交接时还要写明什么
  coordAccepted() {},                 // (s)：新主会话接管，到期标记还没清
  coordTaken: () => ({}),             // (dir, st) → { head, next }：接管后先给新主会话看的（自己带换行）；next 顶替通用的那段“接着做什么”
  focusUse: () => '',                 // (st)：接管后用哪条命令写下现在最该回答的问题，空的就是 crew rotate coord --focus
  firstLook: () => '',                // (crew)：接班第一条消息里先看什么
  // 决定
  decide: () => null,                 // ({ dir, st, who, opt, quote, self })：核对 → { apply(s, tx, k, { scope }) → { log, what, toCheck }, done }
  mustAskUser: () => [],              // (st, qs)：哪几个问题只能由用户答
  // 看
  pending: () => ({}),                // (st, id) → { head, tail }
  status: () => ({}),                 // (dir, st) → { head, body, coord }
  warnings: () => [],                 // (dir, st)
  next: () => ({}),                   // (st)：下一步里加的 { 代号: [编号] }
  nextText: {},                       // { 代号: 说明 }
  json: () => ({}),                   // (dir, st)
  coordJson: () => ({}),              // (coord)
  taskJson: () => ({}),               // (t)
  // 启用、换掉
  enable: () => '',                   // (dir, s, tx, { implied })：返回要告诉用户的话
  leaveIssue: () => '',               // (s)：现在不能换掉的原因
};

// 原来是 crew 自带的，现在由研究扩展提供。没启用时在改任何状态之前说清楚，不能当作没看见
const MOVED = { direction: '方向', judge: '守门者裁决', table: '实验总表', round: '本轮卡', mainline: '主线待答问题' };
const MOVED_FLAGS = { spawn: ['--judge'], decide: ['--case', '--round', '--rotate'], rotate: ['--sleep'] };
export function movedIssue(ext, cmd, args) {
  const flag = (MOVED_FLAGS[cmd] || []).find((f) => args.includes(f) && !ext.flags[cmd]?.includes(f));
  const what = MOVED[cmd] && !ext.commands[cmd] ? `crew ${cmd}（${MOVED[cmd]}）` : flag && `crew ${cmd} 的 ${flag}`;
  if (!what) return '';
  return `${what}${/[\w-]$/.test(what) ? ' ' : ''}由研究扩展 ${RESEARCH} 提供，${ext.broken || (ext.name ? `这个项目用的是 ${ext.name}` : '这个项目没有启用')}，什么都没改。${ext.broken ? '' : `要用：crew method ${RESEARCH}`}`;
}

// 登记了方法、现在却用不了：挂在它规矩下的任务不让走普通流程糊弄过去，别的任务照常
function broken(name, why) {
  const stop = (t, judge, id) => { if (judge || t?.way?.state === 'ok') throw new Error(`${id} 归研究方法 ${name} 管，现在用不了，没有动它。${why}`); };
  return { ...NONE, name, broken: why,
    wayOf: (t) => t.way || OFF,
    basis: () => undefined,           // 算不出来，不当成改过
    registered(s, key, L) { if (L.judge) s.judge = key; },
    spawnCard({ id, card }) {
      const way = (card['方向'] || '').trim();
      if (way && !/^[-*\s]*不涉及/.test(way)) throw new Error(`任务卡写了“方向”，要研究方法 ${name} 才能核对，没有启动 ${id}。${why}`);
      return {};
    },
    done({ st, id, t }) { stop(t, st.judge === id, id); return {}; },
    close(dir, s, tx, id, t) { stop(t, s.judge === id, id); return {}; },
    retarget(dir, s, id) { stop(s.tasks[id], s.judge === id, id); return {}; },
  };
}

export async function loadExtension(method, core) {
  if (!method) return NONE;
  const why = methodIssue(method);
  if (why) return broken(method.name, why);
  const file = path.join(located(method).dir, 'crew-method', 'cli.mjs');
  if (!fs.existsSync(file)) return { ...NONE, name: method.name };
  try {
    return { ...NONE, name: method.name, ...(await import(pathToFileURL(file))).default(core) };
  } catch (e) { return broken(method.name, `加载 ${file} 出错：${e.message}`); }
}
