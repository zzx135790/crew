# 选平台、模型和 effort（协调会话和路线负责人派任务前读）

作者账号的配置，2027-01-01 更新。换账号时先把型号改成自己能用的。用户自己的使用体验优先于本表。为什么这么选、依据和来源，见 `DESIGN.md`“模型匹配表的依据”，派任务不用读。

## 硬规则

1. 所有 Codex 调用统一用 `gpt-6.3-astra`，包括新建、接续、返修、审查与重试。模型不可用或额度不足时报告原因，由用户决定换成哪个，不自动切换。（作者决定）
2. Codex 一律用 `max`，包括写代码、审查和讨论组（讨论组里 Codex 成员没写的型号和档位，crew 会补上）；`ultra` 只在用户点名时用。原来“写代码、审代码一律 ultra”作废。（作者决定）
3. 其他平台不用 max，除非用户点名。

## 怎么传参数

`crew spawn T3 claude --kind edit`。新派的任务必须写 `--kind`，取值是匹配表第一列；没写 `--model`、`--effort` 时 crew 按类型补上，并说明补了什么。

平台、模型或档位和默认不同，就加 `--why "理由"`，用表里的备选也一样；没写不启动。例：`crew spawn T3 codex --kind long --why "有 40 条清单要逐项查全"`。用户点名要的、项目有约定的，理由里写账本编号或出处。类型、默认、实际选择和理由都记进 `log.jsonl`，`crew status` 标出偏离的。

接续已有任务不用再写：平台没换就沿用上次的选择。启用类型之前派出的任务没有记录，接续时仍要自己写 `--model`、`--effort`。

| 平台 | 型号 | effort |
|---|---|---|
| Claude | `opus`、`sonnet`、`haiku`，或全名如 `claude-fable-5-2` | low / medium / high / xhigh / max |
| Codex | `gpt-6.3-astra`；手动恢复对话用 `codex resume -m gpt-6.3-astra <会话ID>` | low…max，另有 ultra |
| agy | `gemini-4-neon-{low…xhigh}`、`gemini-4-carbon-{low,medium,high}`、`gemini-4-hydrogen-{low…xhigh}`、`claude-opus-5-5-{low,medium,high}`、`claude-sonnet-5-5-{low,medium,high}` | 写在模型名后缀里，**不传 `--effort`** |

**agy 的型号名跟登录渠道走，以 `agy models` 列的为准。** 上表和下表里带档位的名字是官方登录时的。走中转站时（作者 2026-12-30 的现状）只有 `gemini-4-carbon`、`gemini-4-hydrogen`、`gemini-4-neon` 这样的名字，档位固定为 Medium、Medium、High，`--effort` 不起作用。名字不对时 crew 会拒绝启动并列出能用的，换哪个问用户（讨论 idea 用 `gemini-4-carbon` 已同意；`gemini-4-hydrogen-medium`、`gemini-4-neon-high` 去掉后缀就是同一档，直接换）；启动后会报实际型号，和要的不一样就告诉用户。

## 匹配表

条文是 agent 按用户委托定的，不是用户逐条确认的。表的数据在 `lib/kinds.mjs`，改的时候两边一起改，`npm test` 会核对。

| 类型 | 什么任务 | 默认 | 备选，以及什么时候用 |
|---|---|---|---|
| talk | 和用户讨论、收集决定、带路线 | Claude opus/high | 无 |
| design | 方案设计、实验设计、开放难题 | Claude opus/xhigh | Codex max |
| idea | 要新思路、初步调研 | agy gemini-4-carbon-high | Claude opus/xhigh |
| edit | 范围明确、验收清楚的改代码 | Claude sonnet/medium | Codex max |
| long | 长时间执行、大块实现 | Claude opus/high | Codex max：有明确清单、要逐项查全时 |
| debug | 已失败两次的 bug、跨模块调试 | Codex max | Claude opus/xhigh：前两次就是 Codex 做的 |
| review | 专门审查 | 换一个平台：Claude 做的给 Codex max，Codex 或 agy 做的给 Claude opus/high | 无 |
| search | 文献和资料检索核对 | Claude sonnet/medium | Codex max；agy gemini-4-hydrogen-medium：要 Google 搜索 |
| chore | 搬运、改名、格式 | Claude haiku/medium | 无 |
| write | 写作、文档 | Claude opus/medium | Codex max |
| proto | 快速原型、可并行的简单活 | agy gemini-4-hydrogen-medium | 无 |

- **idea、proto**：上面是官方登录时的型号名。走中转站时 crew 换成去掉后缀的同名型号（idea 用 `gemini-4-carbon`，档位是 Medium，作者 2026-12-30 同意）。重要的 idea 可以 agy 和 Claude 两边都问，对照着看。
- **long**：卡上写明多久该看到第一个结果。到点没有，由上级去看；原因是反复加防护，就收窄范围，或换平台。
- **review**：从编号认被审的任务（`T5-rev` 审的是 `T5`）；认不出用 `--of T5` 指明；没有被审任务的，写 `--why` 说明审什么。交付后的例行审查按 `SKILL.md`“交付后”第 1 步。守门者（`--judge`）固定算这一类，不用另写，写成别的会被拒绝。
- **search**：先看哪个平台装了所需的技能，再看默认。

下面这些不在表里，要用就按最接近的类型写 `--kind`，再写 `--why`：

| 什么时候 | 用什么 |
|---|---|
| Opus 高 effort 仍做不好的极难推理、超长任务 | Claude `claude-fable-5-2` / high（价格是 Opus 的 2 倍） |
| 纯检索分诊 | Claude `haiku` / medium |
| 快速原型里要规划的 | agy `gemini-4-neon-high` |
| 快速原型里难的长任务 | agy `gemini-4-carbon-high` |
| Claude 或 Codex 额度紧，但任务要 Claude 风格 | agy `claude-sonnet-5-5-medium` 或 `claude-opus-5-5-high` |

不要把需要严谨核对的交付交给 agy。

派 Codex 审查时，审查卡里要求把问题分成“会出错的缺陷”和“防御性建议”，后者只列不改，上级只按前者打回。

## effort 规则

匹配表写了档位的照表；下面用于表外的选择，和判断要不要偏离。Codex 不适用，一律 max。

- 默认 medium。范围不清、跨模块、没有测试或指标、出错代价高的，升到 high。范围明确、验收强的可以降到 low，但 Haiku 不用 low。
- xhigh 必须写理由，只用于超过 30 分钟的难任务。
- 先规划后执行的大任务，规划用高 effort，执行用低 effort。
- 心里有一个“该用多高”的判断时，先降一档试试。
