// agy 能用哪些型号由登录的渠道决定：官方登录和中转站列的名字不一样。名字不认时 agy 不报错，换成默认模型接着跑；
// 不支持 --effort 时界面上也没有提示。所以启动前按它自己列的名单核对，启动后读窗口右下角显示的型号。（2026-12-30，agy 1.6.6）
const TIER = /-(low|medium|high|xhigh|max)$/;

// `agy models` 的输出 → [{ name, label }]；一行一个，名字和显示名之间是制表符，也可能只有名字
export const parseModels = (out) => String(out || '').split('\n').map((l) => l.trim()).filter((l) => /^[\w.-]+(\t|$)/.test(l))
  .map((l) => { const [name, label = ''] = l.split('\t'); return { name, label: label.trim() }; });

// 名单里没有这个型号就返回说明；名单拿不到（空）时不拦，留给启动后核对
export function modelProblem(list, model) {
  if (!model || !list.length || list.some((x) => x.name === model)) return null;
  const near = list.find((x) => x.name === model.replace(TIER, ''));
  return `agy 现在的登录渠道没有型号 ${model}，硬启动会不报错地换成默认模型，所以没有启动。`
    + (near ? `\n  最接近的是 ${near.name}${near.label ? `，它显示为“${near.label}”，括号里是档位` : ''}。换不换由用户定。` : '')
    + `\n  现在能用的：${list.map((x) => x.name + (x.label && x.label !== x.name ? `（${x.label}）` : '')).join('、')}`;
}

// 窗口右下角 “auto · Gemini 4 Carbon (Medium)” 里的型号；读不到返回 null
export function shownModel(plain) {
  const last = plain.split('\n').map((l) => l.trimEnd()).filter(Boolean).at(-1) || '';
  return last.match(/\s{2,}\S[^·]* · ([^·]+)$/)?.[1].trim() || null;
}

// 实际型号和要的对不对得上：{ ok, text }
export function shownNote(list, { model, effort }, shown) {
  if (!shown) return { ok: false, text: '没读到窗口右下角的实际型号，请看一眼' };
  const label = list.find((x) => x.name === model)?.label;
  const tier = shown.match(/\((\w+)\)$/)?.[1].toLowerCase();
  const wrong = model && label && !label.startsWith(shown) ? `要的是 ${model}（${label}）`
    : effort && tier && tier !== effort ? `要的档位是 ${effort}，这个渠道没有照办` : '';
  return { ok: !wrong, text: `实际型号 ${shown}${wrong ? `。注意：${wrong}` : ''}` };
}
