// 规则卡的重送：会话压缩上下文后会丢规则。三个平台都会运行 crew 命令，也都把压缩写进自己的会话记录，
// 所以由 crew 在它下一条命令后面附上规则卡，不用任何一家的钩子。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = () => os.homedir();
const dirs = (d) => { try { return fs.readdirSync(d).sort().reverse(); } catch { return []; } };
const first = (list) => list.find((f) => fs.existsSync(f)) || null;

// env：平台给它执行的命令带的会话编号；find：会话记录在哪；mark/hit：哪一行表示压缩过
export const PLATFORMS = {
  claude: {
    env: 'CLAUDE_CODE_SESSION_ID',
    find: (id) => {
      const root = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(home(), '.claude'), 'projects');
      return first(dirs(root).map((d) => path.join(root, d, `${id}.jsonl`)));
    },
    mark: '"compact_boundary"',
    hit: (e) => e.type === 'system' && e.subtype === 'compact_boundary',
  },
  codex: {
    env: 'CODEX_THREAD_ID',
    find: (id) => {
      const root = path.join(process.env.CODEX_HOME || path.join(home(), '.codex'), 'sessions');
      for (const y of dirs(root)) for (const m of dirs(path.join(root, y))) for (const d of dirs(path.join(root, y, m))) {
        const f = dirs(path.join(root, y, m, d)).find((x) => x.endsWith(`${id}.jsonl`));
        if (f) return path.join(root, y, m, d, f);
      }
      return null;
    },
    mark: '"compacted"',
    hit: (e) => e.type === 'compacted',
  },
  agy: {
    env: 'ANTIGRAVITY_CONVERSATION_ID',
    find: (id) => first([path.join(home(), '.gemini', 'antigravity-cli', 'brain', id, '.system_generated', 'logs', 'transcript.jsonl')]),
    mark: '"CHECKPOINT"',
    hit: (e) => e.type === 'CHECKPOINT',
  },
};
export const EVERY = 40; // 找不到会话记录、看不出压缩没有时，每这么多条 crew 命令送一次

// 正在运行这条命令的是哪个会话。expected 是登记的平台；登记成 other 的按环境变量认。人在普通终端里敲的认不出，返回 null
export function sessionOf(env, expected) {
  const names = PLATFORMS[expected] ? [expected] : Object.keys(PLATFORMS);
  for (const agent of names) {
    const id = env[PLATFORMS[agent].env];
    if (id && /^[\w-]+$/.test(id)) return { agent, id };
  }
  return null;
}

// 从 offset 往后数压缩了几次，只算写完整的行。记录可能有几百 MB，所以分块读、只看新增的部分
export function countCompactions(file, agent, offset = 0) {
  const { mark, hit } = PLATFORMS[agent];
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(1 << 20);
    let rest = Buffer.alloc(0); let pos = offset; let count = 0; let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, pos)) > 0) {
      pos += n;
      const data = Buffer.concat([rest, buf.subarray(0, n)]);
      const end = data.lastIndexOf(10) + 1;
      if (data.subarray(0, end).includes(mark)) {
        for (const l of data.subarray(0, end).toString('utf8').split('\n')) {
          if (l.includes(mark)) try { if (hit(JSON.parse(l))) count++; } catch {}
        }
      }
      rest = Buffer.from(data.subarray(end));
    }
    return { count, offset: pos - rest.length };
  } finally { fs.closeSync(fd); }
}

// ---------- 送到哪了 ----------
// 记在 <协作目录>/rules/<谁>.json，不进 crew.json：status 也要写它，而它丢了最多重送一次
const recordPath = (dir, who) => path.join(dir, 'rules', `${who}.json`);
function load(dir, who) {
  try { return JSON.parse(fs.readFileSync(recordPath(dir, who), 'utf8')); } catch { return null; }
}
function save(dir, who, r) {
  const f = recordPath(dir, who); const tmp = `${f}.${process.pid}.tmp`;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  r.sessions = Object.fromEntries(Object.entries(r.sessions).slice(-8));
  fs.writeFileSync(tmp, JSON.stringify(r) + '\n');
  fs.renameSync(tmp, f);
}
// 新会话刚开、马上会读开工包（或刚读过技能）：第一次出现时不用再送
export const markFresh = (dir, who, bound) => save(dir, who, { fresh: true, ...(bound ? { bound } : {}), sessions: {} });
export const boundSession = (dir, who) => load(dir, who)?.bound;

// 这条命令后面要不要附规则卡：'card' 附全文，'line' 只提醒一句（上一条附过，可能被管道截掉），null 不用。
// 返回的 commit 在真的写出去之后再调，没写成下次还会送
export function due(dir, who, session) {
  const r = load(dir, who) || { sessions: {} };
  const old = r.sessions[session.id];
  const now = { cmds: (old?.cmds || 0) + 1, count: old?.count || 0, offset: old?.offset || 0, file: old?.file };
  if (!now.file || !fs.existsSync(now.file)) now.file = PLATFORMS[session.agent].find(session.id);
  let compacted = false;
  if (now.file) {
    if (fs.statSync(now.file).size < now.offset) { now.offset = 0; now.count = 0; } // 记录被重写过，从头数
    const seen = countCompactions(now.file, session.agent, now.offset);
    now.offset = seen.offset;
    now.count += seen.count;
    compacted = now.count > (old?.count || 0);
  }
  const what = compacted || (!old && !r.fresh) || (!now.file && now.cmds >= EVERY) ? 'card' : old?.follow ? 'line' : null;
  if (what === 'card') { now.follow = true; now.cmds = 0; }
  const commit = () => {
    delete r.fresh;
    delete r.sessions[session.id]; // 重新放到最后，留最近用的
    r.sessions[session.id] = now;
    save(dir, who, r);
  };
  return { what, commit };
}

// 平台自己拉起的附属进程（如 MCP 服务）和模型起的后台作业怎么分。2026-12-30 在真会话里看过 Claude 和 Codex：
// 附属进程和窗格同一个终端会话（sid），环境里没有下面的标记；模型跑的命令另开 sid，也带标记。
// 注意 Claude 的 MCP 服务也带 CLAUDE_CODE_SESSION_ID，所以不能用它分。两条都符合才算附属进程，读不到就不算
const COMMAND_MARK = { claude: 'CLAUDE_PID', codex: 'CODEX_THREAD_ID', agy: 'ANTIGRAVITY_CONVERSATION_ID' };
export function platformHelper(pid, root, agent) {
  const sid = (p) => { const s = fs.readFileSync(`/proc/${p}/stat`, 'utf8'); return s.slice(s.lastIndexOf(')') + 2).split(' ')[3]; };
  try {
    const mark = COMMAND_MARK[agent];
    if (!mark || sid(pid) !== sid(root)) return false;
    const env = fs.readFileSync(`/proc/${pid}/environ`, 'utf8');
    return env !== '' && !env.split('\0').some((x) => x.startsWith(mark + '='));
  } catch { return false; }
}
