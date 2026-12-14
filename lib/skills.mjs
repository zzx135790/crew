// 各平台已安装的技能：名称、简介、SKILL.md 路径。
// 只扫描用户级目录、已启用的 Claude/Codex 插件，以及工作目录里的项目级目录；不读取平台内置技能。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOME = os.homedir();

function userDirs(agent) {
  if (agent === 'claude') return [path.join(HOME, '.claude', 'skills'), ...claudePluginDirs()];
  if (agent === 'codex') return [path.join(HOME, '.codex', 'skills'), path.join(HOME, '.agents', 'skills'), ...codexPluginDirs()];
  if (agent === 'agy') return [path.join(HOME, '.gemini', 'config', 'skills'), path.join(HOME, '.agents', 'skills')];
  return [];
}

function projectDirs(agent, workdir) {
  if (!workdir) return [];
  const sub = { claude: ['.claude/skills'], codex: ['.agents/skills', '.codex/skills'], agy: ['.agents/skills', '.gemini/skills'] }[agent] || [];
  return sub.map((s) => path.join(workdir, s));
}

// 只算已启用的插件：settings.json 的 enabledPlugins
function claudePluginDirs() {
  try {
    const enabled = new Set();
    for (const f of ['settings.json', 'settings.local.json']) {
      try {
        const e = JSON.parse(fs.readFileSync(path.join(HOME, '.claude', f), 'utf8')).enabledPlugins || {};
        for (const [k, v] of Object.entries(e)) if (v) enabled.add(k); else enabled.delete(k);
      } catch {}
    }
    const reg = JSON.parse(fs.readFileSync(path.join(HOME, '.claude', 'plugins', 'installed_plugins.json'), 'utf8'));
    return Object.entries(reg.plugins || {}).filter(([k]) => enabled.has(k))
      .flatMap(([, v]) => v).map((p) => path.join(p.installPath, 'skills'));
  } catch { return []; }
}

// config.toml 里 [plugins."name@market"] enabled = true 的插件，取缓存里最新版本
function codexPluginDirs() {
  let toml;
  try { toml = fs.readFileSync(path.join(HOME, '.codex', 'config.toml'), 'utf8'); } catch { return []; }
  const out = [];
  for (const m of toml.matchAll(/^\[plugins\."([^"@]+)@([^"]+)"\]\s*\n\s*enabled\s*=\s*true/gm)) {
    const base = path.join(HOME, '.codex', 'plugins', 'cache', m[2], m[1]);
    let vers = [];
    try { vers = fs.readdirSync(base).sort(); } catch { continue; }
    if (vers.length) out.push(path.join(base, vers[vers.length - 1], 'skills'));
  }
  return out;
}

export function parseFrontmatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---/);
  if (!m) return {};
  const out = {};
  for (const key of ['name', 'description']) {
    const r = m[1].match(new RegExp(`^${key}:\\s*(.*)((?:\\n[ \\t]+.*)*)`, 'm'));
    if (!r) continue;
    // 支持 YAML 折叠写法：description: > 或 | 后跟缩进行
    const v = /^[>|][-+]?$/.test(r[1].trim()) ? r[2].split('\n').map((l) => l.trim()).filter(Boolean).join(' ') : r[1];
    out[key] = v.trim().replace(/^["']|["']$/g, '');
  }
  return out;
}

// 返回 Map<name, {name, description, path}>；同名时先扫描到的优先（项目级 > 用户级 > 插件）
export function listSkills(agent, workdir) {
  const found = new Map();
  for (const dir of [...projectDirs(agent, workdir), ...userDirs(agent)]) {
    let entries = [];
    try { entries = fs.readdirSync(dir); } catch { continue; }
    for (const e of entries.sort()) {
      if (e.startsWith('.')) continue;
      const file = path.join(dir, e, 'SKILL.md');
      let text;
      try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
      const fm = parseFrontmatter(text);
      const name = fm.name || e;
      if (!found.has(name)) found.set(name, { name, description: fm.description || '', path: fs.realpathSync(file) });
    }
  }
  return found;
}
