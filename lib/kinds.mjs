// 任务类型 → 平台、模型、档位。references/models.md 的匹配表由 tableText() 生成，改这里就重新贴过去，测试核对两边一致。
// 型号和档位的来由见 DESIGN.md“派工按分工表选平台”。
const claude = (model, effort, when) => ({ agent: 'claude', model, effort, when });
const codex = (when) => ({ agent: 'codex', model: 'gpt-6.3-astra', effort: 'max', when }); // Codex 一律 max；ultra 只在用户点名时用
export const CODEX = { model: codex().model, effort: codex().effort };
const agy = (model, when) => ({ agent: 'agy', model, effort: null, when }); // 档位写在型号名里

export const KINDS = [
  { kind: 'talk', what: '和用户讨论、收集决定、带路线', pick: claude('opus', 'high') },
  { kind: 'design', what: '方案设计、实验设计、开放难题', pick: claude('opus', 'xhigh'), alt: [codex()] },
  { kind: 'idea', what: '要新思路、初步调研', pick: agy('gemini-4-carbon-high'), alt: [claude('opus', 'xhigh')] },
  { kind: 'edit', what: '范围明确、验收清楚的改代码', pick: claude('sonnet', 'medium'), alt: [codex()] },
  { kind: 'long', what: '长时间执行、大块实现', pick: claude('opus', 'high'), alt: [codex('有明确清单、要逐项查全时')] },
  { kind: 'debug', what: '已失败两次的 bug、跨模块调试', pick: codex(), alt: [claude('opus', 'xhigh', '前两次就是 Codex 做的')] },
  { kind: 'review', what: '专门审查', by: { claude: codex(), codex: claude('opus', 'high'), agy: claude('opus', 'high') } },
  { kind: 'search', what: '文献和资料检索核对', pick: claude('sonnet', 'medium'), alt: [codex(), agy('gemini-4-hydrogen-medium', '要 Google 搜索')] },
  { kind: 'chore', what: '搬运、改名、格式', pick: claude('haiku', 'medium') },
  { kind: 'write', what: '写作、文档', pick: claude('opus', 'medium'), alt: [codex()] },
  { kind: 'proto', what: '快速原型、可并行的简单活', pick: agy('gemini-4-hydrogen-medium') },
];
export const kindOf = (name) => KINDS.find((k) => k.kind === name);

const TITLE = { claude: 'Claude', codex: 'Codex', agy: 'agy' };
// 一个选择怎么写给人看；Codex 型号固定，只写档位
export const label = (p) => `${TITLE[p.agent]} ${p.agent === 'codex' && p.model === codex().model && p.effort ? p.effort : [p.model || '默认模型', p.effort].filter(Boolean).join('/')}`;
const withWhen = (p) => label(p) + (p.when ? `：${p.when}` : '');
export const altText = (k) => (k.alt || []).map(withWhen).join('；') || '无';
export const defaultText = (k) => (k.pick ? label(k.pick)
  : `换一个平台：Claude 做的给 ${label(k.by.claude)}，Codex 或 agy 做的给 ${label(k.by.codex)}`);
export const tableText = () => ['| 类型 | 什么任务 | 默认 | 备选，以及什么时候用 |', '|---|---|---|---|',
  ...KINDS.map((k) => `| ${[k.kind, k.what, defaultText(k), altText(k)].join(' | ')} |`)].join('\n');

// agy 的型号名跟登录渠道走：名单里没有带档位的名字、有去掉后缀的，就用后者；问不到名单时照表
export function nameHere(list, model) {
  const has = (n) => list.some((x) => x.name === n);
  const bare = model.replace(/-(low|medium|high|xhigh|max)$/, '');
  return !has(model) && has(bare) ? bare : model;
}

// 从审查任务的编号认出被审的任务：T5-rev、T5-rev2 → T5
export function reviewedBy(tasks, id) {
  const of = id.match(/^(.+?)-rev(?![a-z])/i)?.[1];
  return of && tasks[of] ? of : null;
}

// 按类型定：没写的型号和档位照表里这个平台的一格补。target 是被审任务的平台。
// def 是默认选择（审查又不知道审谁时为 null），off 表示和默认不同
export function choose(name, { agent, model, effort, target, agyName = (x) => x }) {
  const k = kindOf(name);
  const plain = (p) => p && { agent: p.agent, model: p.agent === 'agy' ? agyName(p.model) : p.model, effort: p.effort };
  const def = plain(k.pick || k.by[target]) || null;
  const cells = k.pick ? [k.pick, ...(k.alt || [])] : Object.values(k.by);
  const cell = plain(cells.find((p) => p.agent === agent)) || (agent === 'codex' ? plain(codex()) : {});
  const got = { agent, model: model || cell.model || null, effort: effort || cell.effort || null };
  return { model: got.model, effort: got.effort, def, off: !!def && ['agent', 'model', 'effort'].some((f) => def[f] !== got[f]) };
}
