---
name: crew-research
description: crew 的研究扩展：方向和猜测、实验总表、主线待答问题、本轮卡、守门者裁决。crew 项目用 `crew method crew-research` 启用后，由协调会话和负责人读；不用 crew 的项目用不上它。
---

# crew-research

给 crew 加上做研究要用的记录和检查。crew 本身不需要它；装了也不会自动生效，每个项目各自启用：

```
crew method crew-research              启用（项目还没用研究方法时，不用写 --by）
crew method 无 --by U编号              停用；已有的方向、实验和裁决记录留着，能查不能改
```

启用以后，`crew help` 末尾会多出它的命令。它加这几样：

| 什么 | 怎么用 | 细则 |
|---|---|---|
| **方向**：同时追几件说不通的事，一件一页，研究任务挂在一条猜测上，两种结果各写明接下来做什么 | `crew direction` | `references/coord-research.md`“方向” |
| **实验总表**：交付报告开头有登记，关任务时自动写进总表。协作目录里有 `EXPERIMENTS.md` 才启用 | `crew table` | `references/coord-research.md`“实验总表” |
| **主线和本轮卡**：从目标里拆出待答问题，记每一轮推进了哪一条 | `crew mainline`、`crew round` | `references/coord-round.md` |
| **守门者**：一个只读会话，只判断，不提想法、不批资源 | `crew spawn … --judge`、`crew judge` | 技能 `research-idea` |

## 协调会话什么时候读什么

| 什么时候 | 读 |
|---|---|
| 建方向，开始、放一放、停掉或换猜测，收到 `[crew F… 卡住]`，跟用户说进展 | `references/coord-research.md`“方向” |
| 协作目录里有 `EXPERIMENTS.md`：写任务卡、审或关实验任务、说某个实验“做过”或“没做过”之前 | `references/coord-research.md`“实验总表” |
| 选下一轮做什么，写或对照本轮卡，连着几轮没推进 | `references/coord-round.md` |
| 用户要新想法、新方向；派守门者或让它休眠、唤醒 | 技能 `research-idea` |

## 任务卡和审查多出来的

- 卡里多一节“方向”。做实验、分析结果、按一个猜测找论文的，写挂在哪个方向、验证哪条猜测、两种结果各会让我们改做什么；两种结果都照旧往下做的，不要开。写代码、审查、整理、带路线的写“不涉及”；给某个方向做的写“不涉及（给 F1 写代码）”；专门找新方向的写“找新方向”。不要为了省事把研究任务也写成“不涉及”。
- 审挂在方向上的交付，另对照正文看“方向结果”老不老实：分不清高低、检验没过却写成结果一或结果二的要打回，它决定这个方向要不要停下来问用户。
- 审实验任务，另核对报告开头的“实验登记”：`crew done` 只查有没有填，结果、能信到哪、取代了谁写得对不对要对照正文看，它会照写进总表。
- 用户评价交上来的东西（“对”“烦”“换一个”），记账时加 `--case "F1 退回：当时交上来的是什么"`，下一个会话开工时会读到。
- 方向开始、放一放、停掉由用户定，你自己批的不算。

## 给程序读的

`crew status --json` 启用后多这几项，别的字段见 crew 的 `references/interface.md`：`judge` 守门者是谁；`directions` 全部方向，连停掉的；`judgments` 还没答的裁决；`next.judge` 等裁决的编号；`coord.round` 这一轮在回答什么；`tasks[].direction` 挂在哪个方向、验证哪条猜测（`{id, guess}`），不涉及是 `null`。

## 配套技能

`research-idea`（提想法和判想法）、`research-dig`（追原因、查论文）可以单独安装，不装时相应的流程用不上，别的照常。crew 在开工包里给出它们的位置；没装会写明“没装”。
