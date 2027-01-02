// 被 rotation-probe.mjs 和 coord-handoff.mjs 引用，不单独运行：临时项目、私有 HOME 和独立的 tmux 服务，窗口里用 cat 代替 agent。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { commit, readState } from '../lib/store.mjs';
import { whole } from '../lib/cold.mjs';

// CREW_TEST_BIN：换成另一份包里的命令（例如去掉 skills/ 的副本）
export const bin = process.env.CREW_TEST_BIN || fileURLToPath(new URL('../bin/crew', import.meta.url));
export const tmp = fs.mkdtempSync('/tmp/crew-node-'); // 固定放 /tmp：tmux 的 socket 路径不能太长
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
// 协作目录。规模实测要放到别的盘上时用 CREW_TEST_DATA
const data = process.env.CREW_TEST_DATA ? fs.mkdtempSync(path.join(process.env.CREW_TEST_DATA, 'crew-data-')) : tmp;
if (data !== tmp) process.on('exit', () => fs.rmSync(data, { recursive: true, force: true }));
export const dir = path.join(data, 'data');
const repo = path.join(tmp, 'repo');
const home = path.join(tmp, 'home');
export const env = {
  ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), XDG_CACHE_HOME: path.join(home, '.cache'), CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
  CODEX_HOME: path.join(home, '.codex'), TMUX_TMPDIR: tmp, CREW_TEST_CLI: '1',
};
for (const k of ['XDG_CONFIG_HOME', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME']) fs.mkdirSync(env[k], { recursive: true });
for (const k of ['TMUX', 'TMUX_PANE', 'CREW_TASK', 'CREW_DIR', 'CREW_INSTANCE', 'CLAUDE_CODE_SESSION_ID', 'CODEX_THREAD_ID', 'ANTIGRAVITY_CONVERSATION_ID']) delete env[k];

export const run = (cmd, args, vars = {}) => execFileSync(cmd, args, {
  cwd: tmp, env: { ...env, ...vars }, encoding: 'utf8', timeout: 20000, stdio: 'pipe', maxBuffer: 1 << 26,
}).trim();
export const mux = (...args) => run('tmux', args);
// 超时被 timeout 停掉时，也把自己起的那个 tmux 服务收掉（socket 在 tmp 里，碰不到别人的）
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => { try { mux('kill-server'); } catch {} process.exit(1); });
export const info = (pane, format) => mux('display-message', '-p', '-t', pane, format);
export const text = (file) => fs.readFileSync(path.join(dir, file), 'utf8');
// 看状态、改状态都走 lib/store.mjs：了结的记录可能不在 crew.json 里
export const state = () => whole(readState(dir));
export const edit = (fn) => commit(dir, fn);
export const events = () => text('log.jsonl').trim().split('\n').map((l) => JSON.parse(l));
// 以谁的身份运行：crew(null, …) 是协调会话，crew('T3', …) 不带实例编号，as('T3', …) 带当前实例编号
export const crew = (task, ...args) => run(bin, args, { CREW_DIR: dir, ...(task ? { CREW_TASK: task } : {}) });
export const as = (id, ...args) => run(bin, args, { CREW_DIR: dir, CREW_TASK: id, CREW_INSTANCE: state().tasks[id].instance });

// 模板里要填的小节。后半段是旧版模板的，升级演练用旧版建卡时要填
export const CARD = ['目标', '方向', '范围与边界', '完成标准', '主线对应', '只做', '不做', '停下来问'];
export const REPORT = ['结论', '证据与产物', '未完成项', '覆盖与未覆盖', '改动位置', '证据', '决定归属', '自查'];
export const fill = (file, keys) => fs.writeFileSync(path.join(dir, file), text(file).replace(/^## (.+)$/gm,
  (line, heading) => (keys.includes(heading) ? `${line}\n${heading === '方向' ? '不涉及' : '测试'}` : line)));

// 启用研究扩展。默认强制本轮卡，{ round: false } 不强制；问题写进“主线待答问题”
export function research({ coord = (...args) => crew(null, ...args), round = true, questions = ['问1：测试'] } = {}) {
  coord('method', 'crew-research');
  if (round) coord('round', '--require', 'on');
  fs.writeFileSync(path.join(dir, 'PROJECT.md'), text('PROJECT.md').replace(/^## 主线待答问题$/m, (h) => [h, ...questions.map((x) => `- ${x}`)].join('\n')));
}

// 建好项目和协调窗口，跑 fn(协调窗格)；最后只关自己建的会话
export async function withProject(fn) {
  let isolated = false;
  try {
    run('git', ['init', '-q', repo]);
    const coord = mux('-f', '/dev/null', 'new-session', '-d', '-s', 'probe', '-P', '-F', '#{pane_id}', 'cat');
    assert.ok(info(coord, '#{socket_path}').startsWith(tmp + '/'), '只允许操作本次创建的独立 tmux');
    isolated = true;
    crew(null, 'init', dir, '--repo', repo, '--base', 'main', '--pane', coord, '--agent', 'other');
    if (process.env.CREW_TEST_LAYOUT === 'single') crew(null, 'store', 'join'); // 旧项目的存法：全在一份 crew.json 里
    fill('PROJECT.md', ['用户硬约束与已否定方案', '已作废，不要作为依据']);
    fs.appendFileSync(path.join(dir, 'PROJECT.md'), '\n## 路线 T3：交接测试\n测试\n');
    await fn(coord);
  } finally {
    if (isolated) mux('kill-session', '-t', 'probe');
  }
}
