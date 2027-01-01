import path from 'node:path';

const OUTPUT_VERBS = '(?:新建|建立|创建|修改|更改|更新|编辑|重写|写入|写到|写进|写出|写|保存|存放|生成|产出|记录到|落盘|追加|归档|提交|导出|输出|放到|放入|write|create|save|generate|append|archive|export|commit)';
const OUTPUT_ACTION = new RegExp(OUTPUT_VERBS, 'i');
const NEGATION_WORDS = '(?:禁止|不得|不要|不应|避免|不再|无需|不必|不用|不会|不允许|严禁|不能|不可|不准|不可以|勿)';
const NEGATED_OUTPUT = new RegExp(`(?:${NEGATION_WORDS}\\s*(?:直接|擅自|再|去)?\\s*${OUTPUT_VERBS}|不\\s*(?:直接|擅自|再|去)?\\s*${OUTPUT_VERBS})`, 'i');
const PARENT_ARCHIVE = /(?:由\s*(?:协调会话|上级)|交给\s*(?:协调会话|上级)|(?:协调会话|上级)(?:代为|代)?归档)/;
const FILE_EXTENSION = /\.(?:md|txt|json|jsonl|ya?ml|toml|csv|tsv|log|pdf|png|jpe?g|svg|html?|css|js|mjs|cjs|sh|py|zip|tar|gz)$/i;
// “gpt-6.3-astra/max”“opus/high”是型号和档位，斜杠不代表目录。
const MODEL_EFFORT = /^(?:(?:gpt|claude|gemini)-[A-Za-z0-9.-]+|opus|sonnet|haiku|fable)\/(?:minimal|low|medium|high|xhigh|max|ultra)$/i;
// 长得像动作词、实际不是要求写入的用法：
// 名词（“同一输出里”“命令的输出、……”），以及“没写……时沿用/补成 X”这种说缺省值的。
// “没写……时补上 X”仍是要求写 X，不算在内。
const NOMINAL_OUTPUT = /(?:输出|提交)(?=里(?!程)|中(?![文间英])|内(?![容部]))|(?<=的)(?:输出|提交)(?=[、和与及跟])/g;
const UNWRITTEN = /(?:没有?|未)写(?![的入到进出])(?=[^`/.的，]{1,20}[时的][^`，]{0,6}?(?:沿用|继承|默认[用取]|补成)\s*[`A-Za-z0-9~./])/g;

const maskNonActions = (clause) => clause.replace(NOMINAL_OUTPUT, (word) => '〇'.repeat(word.length))
  .replace(UNWRITTEN, (word) => '〇'.repeat(word.length));

function cleanPath(value) {
  return value
    .replace(/^[\s"'“‘([{<]+/, '')
    .replace(/[\s"'”’)}\]>，,。；;：:！!?？]+$/, '')
    .replace(/\.$/, '')
    .replace(/\\/g, '/');
}

function pathLike(value) {
  const token = cleanPath(value);
  return !!token && (token.includes('/') || FILE_EXTENSION.test(token));
}

function pathsIn(text) {
  const found = [];
  const masked = text.replace(/`([^`\n]+)`/g, (all, code, offset) => {
    for (const match of code.matchAll(/\S+/g)) {
      if (pathLike(match[0])) found.push({ value: cleanPath(match[0]), start: offset + match.index + 1, end: offset + match.index + 1 + match[0].length, code: true });
    }
    return ' '.repeat(all.length);
  });
  const re = /(?:~\/|\.\.\/|\.\/|\/)?[A-Za-z0-9_.@-]+(?:\/[A-Za-z0-9_.@-]+)+(?:\/)?|(?:~\/|\.\.\/|\.\/|\/)?[A-Za-z0-9_.@-]+\.(?:md|txt|json|jsonl|ya?ml|toml|csv|tsv|log|pdf|png|jpe?g|svg|html?|css|js|mjs|cjs|sh|py|zip|tar|gz)\b/gi;
  for (const match of masked.matchAll(re)) found.push({ value: cleanPath(match[0]), start: match.index, end: match.index + match[0].length });
  const paths = found.filter((item) => !MODEL_EFFORT.test(item.value));
  return [...new Map(paths.map((item) => [`${item.start}:${item.value}`, item])).values()];
}

function hasOutputIntent(original, candidate) {
  const clause = maskNonActions(original); // 等长替换，candidate 的位置不变
  const before = clause.slice(Math.max(0, candidate.start - 48), candidate.start);
  const after = clause.slice(candidate.end + (candidate.code ? 1 : 0), candidate.end + 25);
  const actions = [...before.matchAll(new RegExp(OUTPUT_ACTION.source, 'gi'))];
  const reads = [...before.matchAll(/(?:读取|参阅|引用|对照|查阅|查看|核对|检查|比较|提取|read|inspect|compare)/gi)];
  const lastAction = actions.at(-1);
  const lastRead = reads.at(-1);
  if (lastAction && (!lastRead || lastAction.index > lastRead.index)) return true;
  return /^\s*(?:中|内|里|下)?\s*(?:保存|存放|写入|写到|写进|生成|产出|追加|归档|导出|输出|建立|创建|修改|更新)/i.test(after);
}

function resolveTarget(root, value) {
  const token = cleanPath(value);
  if (!token) return '';
  return path.resolve(path.isAbsolute(token) ? token : path.join(root, token));
}

export function readonlyWritePolicy({ id, dir, workdir, lead = false, ownedDirections = [] }) {
  const root = path.resolve(dir);
  const report = path.join(root, 'results', `${id}.md`);
  const progress = path.join(root, 'results', `${id}.progress.md`);
  const own = `${report} 和 ${progress}`;
  const project = path.join(root, 'PROJECT.md');
  const tasks = path.join(root, 'tasks');
  const directions = path.join(root, 'directions');
  const exact = new Set([report, progress]);
  const owned = new Set(ownedDirections);
  if (lead) exact.add(project);

  const allows = (value) => {
    const target = resolveTarget(root, value);
    if (exact.has(target)) return true;
    const relative = path.relative(root, target).split(path.sep).join('/');
    if (!lead) return new RegExp(`^tasks/${id}-D\\d+\\.md$`).test(relative);
    const direction = relative.match(/^directions\/(F\d+)\.md$/);
    if (direction && owned.has(direction[1])) return true;
    return new RegExp(`^tasks/${id}-[^/]+\\.md$`).test(relative);
  };

  const text = lead
    ? `不直接修改代码仓库 ${workdir}。另外只写这些：${own}；项目页 ${project} 里“路线 ${id}”一节；${directions}/ 里自己负责的方向页；下级和自己讨论的卡 ${tasks}/${id}-*.md；不改下级分支、报告或其他任务的文件。小错也交原执行者修正并回报`
    : `不修改代码仓库 ${workdir} 里的任何文件；只写 ${own}，以及自己发起、卡号以 ${id}-D 开头并接数字的讨论卡`;
  const scope = lead
    ? `${own}、${project} 中“路线 ${id}”一节、自己负责的方向页和 ${tasks}/${id}-*.md`
    : `${own}、自己发起且卡号以 ${id}-D 开头并接数字的讨论卡`;
  return { id, root, report, progress, allows, text, scope };
}

export function readonlyOutputConflicts(card, policy) {
  const conflicts = [];
  for (const section of ['目标', '只做', '完成标准'].map((name) => card?.[name] || '')) {
    for (const line of section.split('\n')) {
      for (const clause of line.split(/[，,。；;]/)) {
        if (NEGATED_OUTPUT.test(clause) || PARENT_ARCHIVE.test(clause)) continue;
        for (const candidate of pathsIn(clause)) {
          if (hasOutputIntent(clause, candidate) && !policy.allows(candidate.value) && !conflicts.includes(candidate.value)) conflicts.push(candidate.value);
        }
      }
    }
  }
  return conflicts;
}

export function readonlyOutputWarning(card, policy) {
  const conflicts = readonlyOutputConflicts(card, policy);
  if (!conflicts.length) return '';
  const targets = conflicts.map((item) => `\`${item}\``).join('、');
  return `只读派工预检：任务卡要求中有明确写入路径涉及 ${targets}，而开工包只允许写 ${policy.scope}。可将内容写入自己的任务报告或进度并注明原定产物名，或请上级代为归档。此提醒不授予权限，也不阻止派工。`;
}
