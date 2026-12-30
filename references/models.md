# 选平台、模型和 effort（协调会话和路线负责人派任务前读）

作者账号的配置，2026-12-12 更新。换账号时先把型号改成自己能用的。用户自己的使用体验优先于本表。为什么这么选、依据和来源，见 `DESIGN.md`“模型匹配表的依据”，派任务不用读。

## 硬规则（前 3 条是作者决定）

1. 所有 Codex 调用统一用 `gpt-6.3-astra`，包括新建、接续、返修、审查与重试。模型不可用或额度不足时报告原因，由用户决定换成哪个，不自动切换。
2. Codex 写代码、审查代码一律 `ultra`。这一条优先于下面的 effort 规则。
3. 讨论组里的 Codex 成员用 `max`。
4. 除了上面两条和匹配表写明的，不用 max 和 ultra，除非用户点名。

## 怎么传参数

`crew spawn T3 codex --model gpt-6.3-astra --effort ultra`，crew 会转成各平台的参数。

| 平台 | 型号 | effort |
|---|---|---|
| Claude | `opus`、`sonnet`、`haiku`，或全名如 `claude-fable-5-2` | low / medium / high / xhigh / max |
| Codex | `gpt-6.3-astra`；手动恢复对话用 `codex resume -m gpt-6.3-astra <会话ID>` | low…max，另有 ultra |
| agy | `gemini-4-neon-{low…xhigh}`、`gemini-4-carbon-{low,medium,high}`、`gemini-4-hydrogen-{low…xhigh}`、`claude-opus-5-5-{low,medium,high}`、`claude-sonnet-5-5-{low,medium,high}` | 写在模型名后缀里，**不传 `--effort`** |

**agy 的型号名跟登录渠道走，以 `agy models` 列的为准。** 上表和下表里带档位的名字是官方登录时的。走中转站时（作者 2026-12-30 的现状）只有 `gemini-4-carbon`、`gemini-4-hydrogen`、`gemini-4-neon` 这样的名字，档位固定为 Medium、Medium、High，`--effort` 不起作用。名字不对时 crew 会拒绝启动并列出能用的，换哪个问用户（讨论 idea 用 `gemini-4-carbon` 已同意；`gemini-4-hydrogen-medium`、`gemini-4-neon-high` 去掉后缀就是同一档，直接换）；启动后会报实际型号，和要的不一样就告诉用户。

## 匹配表

| 任务类型 | 首选 | 备选 |
|---|---|---|
| 和用户来回讨论、收集决定、方向讨论 | Claude `opus` / high | — |
| 讨论 idea、找方法（要新思路） | agy `gemini-4-carbon-high`；走中转站时用 `gemini-4-carbon`（Medium，作者 2026-12-30 同意） | Claude `opus` / xhigh；重要的 idea 两边都问，对照着看 |
| 方案设计、实验设计、开放性难题 | Claude `opus` / xhigh | Codex / high |
| Opus 高 effort 仍做不好的极难推理、超长任务 | Claude `claude-fable-5-2` / high（价格是 Opus 的 2 倍） | — |
| 长时间、要穷尽的执行：审计、逐项测试、完整流水线、大块实现 | Codex / ultra | — |
| 范围明确、验收清楚的改代码 | Claude `sonnet` / medium | Codex / ultra |
| 已经失败过两次的 bug、跨模块调试 | Codex / ultra | Claude `opus` / xhigh |
| 文献检索与核对 | 装有所需技能的平台；Claude `sonnet` / medium 或 Codex / medium | 纯检索分诊用 Claude `haiku` / medium |
| 机械性小活：搬运、改名、格式、写提交信息 | Claude `haiku` / medium | — |
| 专门的审查任务（交付后的例行审查按 `SKILL.md`“交付后”第 1 步） | Codex / ultra | 执行者就是 Codex 时，换 Claude `opus` / high |
| 写作、文档、面向读者的材料 | Claude `opus` / medium | Codex / medium |
| 快速原型、可并行的简单活、要 Google 搜索的资料查找（不要交给它需要严谨核对的交付） | agy `gemini-4-hydrogen-medium`（执行）或 `gemini-4-neon-high`（要规划） | agy `gemini-4-carbon-high`（难的长任务） |
| Claude 或 Codex 额度紧，但任务要 Claude 风格 | agy `claude-sonnet-5-5-medium` 或 `claude-opus-5-5-high` | — |

派 Codex 审查时，审查卡里要求把问题分成“会出错的缺陷”和“防御性建议”，后者只列不改，上级只按前者打回。

## effort 规则

- 默认 medium。范围不清、跨模块、没有测试或指标、出错代价高的，升到 high。范围明确、验收强的可以降到 low，但 Haiku 不用 low。
- xhigh 必须写理由，只用于超过 30 分钟的难任务。
- 先规划后执行的大任务，规划用高 effort，执行用低 effort。
- 心里有一个“该用多高”的判断时，先降一档试试。
