# 选平台、模型和 effort（协调会话和路线负责人派任务前读）

整理日期 2026-12-04，Codex 调用规则更新于 2026-12-12。依据是网上的官方文档和第三方讨论，来源见文末。

各条标了证据等级：
- **官方**：厂商文档；
- **实测**：第三方小规模测试，样本少；
- **观点**：博客经验，没有数据；
- **本机**：在这台机器上核实过。

模型更新很快。表里的结论过一两个月就该复查；用户自己的使用体验，优先于本表。

**本表是作者账号上的配置和经验。** 文中“作者”指 crew 的作者，引号里是作者的原话。在别的账号上使用时，先按自己能用的模型改“Codex 调用规则”、第 1 节和匹配表里的型号，改完以你的版本为准。

## Codex 调用规则

作者于 2026-12-12 明确要求“更改当前的调用codex规则；全部使用gpt-6.3-astra”。所有 Codex 调用统一使用 `gpt-6.3-astra`，包括新建、接续、返修、审查与重试。模型不可用时报告原因，由用户决定换成哪个型号，不自动切换。各任务的 effort 仍按下表选择。

## 1. 作者机器上的现状（换机器后自己核实）

| 平台 | 默认 | 可选（名称） | 状态 |
|---|---|---|---|
| Claude | `opus`（settings.json），effort 未设 → 用模型默认值 | `opus`、`sonnet`、`haiku`，也可写全名 `claude-fable-5-2` 等 | 本机 |
| Codex | `gpt-6.3-astra`，默认 effort `high` | 统一使用 `gpt-6.3-astra` | 作者指定型号，本机配置已核对 |
| agy | 未设 | `gemini-4-neon-{low,medium,high,xhigh}`、`gemini-4-carbon-{low,medium,high}`、`gemini-4-hydrogen-{low,medium,high,xhigh}`、`claude-opus-5-5-{low,medium,high}`、`claude-sonnet-5-5-{low,medium,high}`、`gemini-pro-orchestrator(-neon/-argon)` | 本机（`agy models`，2026-12-04） |

`crew spawn` 统一写 `--model … --effort …`，crew 会转成各平台的参数。**agy 的档位写在模型名后缀里，只传 `--model gemini-4-neon-high`，不要再传 `--effort`**，否则 spawn 会拒绝。
- Claude effort 档位：low / medium / high / xhigh / max。
- Codex 档位：low…max，另有 ultra。派发示例为 `crew spawn T3 codex --model gpt-6.3-astra --effort ultra`。恢复原对话时用 `codex resume -m gpt-6.3-astra <会话ID>`。

## 2. 匹配表

| 任务类型 | 首选 | 备选 | 依据 |
|---|---|---|---|
| 和用户来回讨论、收集决定、方向讨论（要吃透项目约束） | Claude `opus` / high | — | 官方建议多数工作从 Opus 5.5 起步；Opus 5.5 默认 medium，讨论类调到 high（观点） |
| 讨论 idea、找方法（要新思路） | agy `gemini-4-carbon-high` | Claude `opus` / xhigh | 作者经验（2026-12-04 原话：“agy的carbon high适合讨论idea；比claude和codex有时候会提出很适合的方法”）。重要的 idea 可以同时问 Claude，对照两边的方法 |
| 方案设计、实验设计、开放性难题 | Claude `opus` / xhigh | Codex `gpt-6.3-astra` / high | 官方：xhigh 用于超过 30 分钟的长时间智能体任务 |
| Opus 高 effort 仍做不好的极难推理、超长任务 | Claude `claude-fable-5-2` / high | — | 官方：Fable 用于 Opus 高 effort 仍不够时；价格是 Opus 的 2 倍 |
| 长时间、要穷尽的执行：审计、逐项测试、跑完整流水线、大块实现 | Codex `gpt-6.3-astra` / **ultra** | 无其他 Codex 型号 | **作者决定**（2026-12-04 原话：“effort用ultra吧”）。 |
| 范围明确、验收清楚的改代码 | Claude `sonnet` / medium | Codex `gpt-6.3-astra` / ultra | 实测：Sonnet 5.5 medium 12/12 通过，花费是 Opus 的 38%、耗时约 60%。Codex 用 ultra 是作者决定（2026-12-04 原话：“codex不论在编写代码还是审查带代码都应该开启ultra来保证能力”） |
| 已经失败过两次的 bug、跨模块调试 | Codex `gpt-6.3-astra` / ultra | Claude `opus` / xhigh | 观点（Codex 模型指南）；Codex 写代码用 ultra 是作者决定 |
| 文献检索与核对 | 装有所需技能的平台（如 paper-navigator 三个平台都有）；Claude `sonnet` / medium 或 Codex `gpt-6.3-astra` / medium | 纯检索分诊用 Claude `haiku` / medium | 官方：Haiku 在 low 时更容易“跳过搜索、提前停、跳过检查”，所以不低于 medium |
| 机械性小活：搬运、改名、格式、写提交信息 | Claude `haiku` / medium | — | 涉及 Codex 写代码时，遵守第 3 节的 ultra 规则。 |
| 专门的审查任务（单独开任务审代码、方案或结果；不是每次交付后的例行审查，那个仍按 SKILL.md“交付后”第 1 步用上级自己的子 agent） | Codex `gpt-6.3-astra` / ultra | 执行者就是 Codex 时，换 Claude `opus` / high | 作者说“有报告说codex比较适合审查；但同时又有一些过度防御”。Codex 用 ultra 是作者决定（2026-12-04 原话：“codex不论在编写代码还是审查带代码都应该开启ultra来保证能力”）。**过度防御的处理**（agent 建议）：审查 brief 里要求把问题分成“会出错的缺陷”和“防御性建议”两类，后者只列不改；协调会话只按前者打回。换平台审查减少同一模型的盲点（agent 建议） |
| 写作、文档、面向读者的材料 | Claude `opus` / medium | Codex `gpt-6.3-astra` / medium | 实测：Claude 赢在面向人的产品和视觉类工作 |
| 快速原型、可并行的简单活、需要 Google 搜索的资料查找 | agy `gemini-4-hydrogen-medium`（执行）或 `gemini-4-neon-high`（要规划） | agy `gemini-4-carbon-high`（难的长任务） | 观点：Hydrogen 快、适合并行执行，Neon 是日常主力，Carbon 是重型旗舰；agy 额度计量不透明，有锁号报告。不要交给它需要严谨核对的交付 |
| Claude 或 Codex 额度紧，但任务要 Claude 风格 | agy `claude-sonnet-5-5-medium` 或 `claude-opus-5-5-high` | — | 本机：agy 里有 Opus/Sonnet 5.5（最高 high），额度走 Google 账户 |

## 3. effort 规则

1. **默认 medium。** 以下情况升到 high：
   - 范围不清；
   - 跨模块；
   - 反馈弱，没有测试或指标；
   - 出错代价高。

   范围明确、验收强的活可以降到 low。但 Haiku 不要用 low。依据：官方加实测。
2. **xhigh 必须写理由**（Codex 写代码和审查除外，见第 3 条）。只用于超过 30 分钟的难任务（官方）。实测显示，在有边界的任务上 xhigh 更慢、更贵、改动更多，有时还不如 high。
3. **Codex 写代码、审查代码一律 ultra**，作者决定（2026-12-04 原话：“codex不论在编写代码还是审查带代码都应该开启ultra来保证能力”）。这一条优先于第 1、2、7 条。
4. **讨论组里的 Codex 成员用 `gpt-6.3-astra` / max**，作者决定（2026-12-18 原话：“讨论组的astra effort应为max”）。
5. 其他情况下 **max 和 ultra** 不用，除非用户点名。
6. **先规划后执行的大任务**：规划用高 effort，执行用低 effort。这是观点，有一个小实测支持。
7. 心里有一个“该用多高”的判断时，先降一档试试（观点）。

## 4. 额度与成本

按 API 单价看相对贵贱（每百万 token，输入/输出）：

| | 模型和单价 |
|---|---|
| Claude | Fable 5.2 $8/$40，Opus 5.5 $4/$20，Sonnet 5.5 $2/$10，Haiku 5.5 $0.10/$0.50（官方） |
| Codex | `gpt-6.3-astra` 的当前单价未核实。 |

订阅额度与 API 价格的关系未核实。Codex 额度不足时报告情况，遵守“Codex 调用规则”里的型号。

## 5. 待核实

- agy 里 Gemini 4 各档在真实任务上的质量没有实测，网上只有博客观点；`gemini-pro-orchestrator` 的用途未查到说明。
- 匹配表里的“首选”大多来自少量实测或观点。用户用下来的体验应该随时改写本表。

## 来源

- Claude effort 官方文档：https://platform.claude.com/docs/en/build-with-claude/effort
- Claude 模型总览（官方）：https://platform.claude.com/docs/en/about-claude/models/overview
- Haiku/Sonnet/Opus 分角色（观点）：https://startdebugging.net/2026/10/claude-haiku-5-5-vs-sonnet-5-5-vs-opus-5-5-for-coding-agent-subagents/
- Sonnet 5.5 vs Opus 5.5 小实测：https://wmedia.es/en/tips/claude-code-sonnet-5-5-vs-opus-5-5-benchmark
- Codex 模型列表与路由：https://continuumcode.ai/guides/codex-models/
- Codex effort 调参（观点）：https://codex.danielvaughan.com/2026/03/27/reasoning-effort-tuning/
- low vs xhigh 实测：https://thenextcommit.substack.com/p/low-or-xhigh-what-more-reasoning
- Opus 5.5 vs GPT-6 Codex 十个真实任务：https://productfaculty.com/blog/claude-opus-vs-gpt-codex/
- agy 模型与 effort：https://github.com/YoanWai/agent-manager/issues/890 ；https://www.celiovieira.com/blog/mastering-gemini-models-in-antigravity-agy ；https://www.danilchenko.dev/posts/antigravity-cli-vs-claude-code/
