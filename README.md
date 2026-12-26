# crew

**用一个 AI 会话指挥多个 AI 会话干活。** 在 tmux 里，一个“协调会话”把任务拆开，派给 Claude Code、Codex、agy（Antigravity）三个平台的子会话分头执行。项目大了，每条技术路线可以交给一个“路线负责人”会话主持，由它派自己的下级。理解回执、提问、交付都会自动回到上级的窗口；你切换 tmux 窗口就能看到每个会话在做什么，随时可以插话。

```
tmux 会话 myproj
├── 窗口 0  coord        协调会话：和你对话、管全局、审查交付，自己不动手
├── 窗口 1  T1-codex     子会话：在独立 worktree 里写代码
├── 窗口 2  T2-claude    路线负责人：主持一条路线，和你讨论、派下级、审查
├── 窗口 3  T2-1-codex   T2 的下级：交付发给 T2
└── 窗口 4  D1-A …       讨论组成员：几个不同模型就同一个问题辩论
```

## 功能

**派任务**
- 每个任务一张任务卡（目标、主线对应、只做、不做、完成标准、什么时候停下来问）。crew 检查卡写完整了，才启动子会话。
- 写代码的任务各自在独立的 git worktree 和分支（`crew/T1`）里工作，互不干扰；只读任务和仓库外的工作也支持。
- 启动时自动生成“开工包”，内容包括项目硬约束、禁止事项、要用的技能、交付格式。子会话先读开工包，再发一条“理解回执”，协调会话据此确认它没理解偏。
- 可以给每个任务指定平台、模型和 effort，也可以分配 GPU（会设置 `CUDA_VISIBLE_DEVICES`，和其他任务的 GPU 重叠时会提醒）。

**消息自动往返**
- 子会话用 `crew ask` 提问、用 `crew done` 交付，消息直接出现在协调窗口里，协调会话不用轮询。
- 投递时会避开对方正在打字、有对话框、或只有 shell 的时候，消息先排队，后台自动重试，不会被当成命令执行。

**交付、审查、返工**
- `crew done` 会检查交付报告的各节是否填写完整，写代码的任务还要求改动全部提交。
- 协调会话审查后，`crew reopen` 把意见发回原窗口，子会话在原上下文里修改，上一轮报告自动存档。
- `crew close` 关窗口时会记下恢复命令。之后再 `crew spawn` 同一个任务，会沿用原 worktree 和报告，从断点接着做。
- 项目页或任务卡在开工后被改过时，交付通知和 `crew status` 会提醒。

**讨论组**
- 想听不同模型的意见时（idea、方案取舍、实验设计），开一个讨论组。每个成员是一个只读窗口，比如 Codex + Claude + agy 各一个。
- 第 1 轮各自独立作答。之后每轮 crew 自动把其他人的发言发给每个成员，最后一轮结束后写总结。成员之间只用字母称呼，不知道彼此是什么模型。
- 为了防止礼貌性附和，成员第 1 轮要写“什么论据会让我改立场”；之后改立场必须引用触发它的原文。总结里要逐条审计每处立场变化，共识不按人数认定。
- 协调会话可以开讨论组。执行任务的子会话遇到拿不准的取舍，可以向上级申请；批准后由它自己启动、推进（最多 3 个成员，轮数自己定，看完发言还能加轮）、派子 agent 总结、把结论用进任务。路线负责人觉得某个申请涉及全局路线，可以转给协调会话定。

**层级**
- 协调会话 → 路线负责人 → 执行任务。负责人直接和你讨论它那条路线，在你授权的范围内派下级、审查交付、批下级的讨论申请；跨路线、改约束或主线、超出授权的资源才上报协调会话。
- 角色可以切换：一个本来在和你讨论 idea 的普通任务，讨论定了就能 `crew lead T2` 升为负责人（crew 重写它的开工包并通知它）；`crew lead T2 --off` 撤销，下级转回协调会话。
- `ask`、`done`、`send up` 自动发给当前上级，上级换了命令不用改。

**用户的决定和项目记录**
- 用户的决定逐字记在 `DECISIONS.md`（`crew decide`，编号 U1、U2…）。派任务时 `--allow U3` 只接受账本编号，开工包里写出原话和范围。任务卡里先写 `U?`，`crew decide … --card T3` 记账时填上真编号，派出时自动带上这条授权；写了 `--allow` 就只带写的那几条。
- 子会话要你决定的事用 `crew ask --user` 登记，可以附一句写全范围的同意句；`crew status` 最上面列出所有待你决定的问题，回答后 crew 通知提问的会话。
- 交付报告里用「」括起来的“用户原话”，`crew done` 会到账本里核对，找不到就拒绝交付。
- `PROJECT.md` 只写现状：公共各节加每条路线一节，超过 30 行会提醒。任务只读和自己有关的几节，别的路线改了不会打扰它。
- `crew close` 把每个任务和讨论的结论、主线、证据状态记进 `results/INDEX.md`。
- 可选的实验总表：协作目录里建了 `EXPERIMENTS.md` 才启用，见下面“实验总表”。没建的项目，开工包和各命令不受影响。
- `crew init` 会提示往会话里注入内容的钩子（比如另一套协作系统的看板），不替你改。

**选平台、选技能**
- `crew skills` 列出三个平台各自装了哪些技能。协调会话按任务需要的技能选平台，spawn 时会检查目标平台确实装了这些技能。
- `references/models.md` 是一张匹配表：什么任务用哪个平台、哪个模型、多高的 effort，附依据和来源。

## 安装

依赖：
- tmux、git、node ≥ 18；
- 至少一个 agent 平台：[Claude Code](https://docs.claude.com/en/docs/claude-code)、Codex CLI 或 agy。

```bash
git clone https://github.com/zzx135790/crew.git ~/code/crew
cd ~/code/crew && ./install.sh
crew help
```

`install.sh` 只建软链接，不复制文件：

| 链接 | 指向 | 什么时候装 |
|---|---|---|
| `~/.local/bin/crew` | `bin/crew` | 总是 |
| `~/.agents/skills/crew` | 仓库目录 | 总是 |
| `~/.claude/skills/crew` | 仓库目录 | 装了 Claude Code 时 |
| `~/.codex/skills/crew` | 仓库目录 | 装了 Codex 时 |

- 已有同名的真实文件或目录不会被覆盖；指向别处的旧链接要加 `--force` 才会替换。
- `~/.local/bin` 不在 PATH 里时，脚本会提示你加上。
- 更新：`git pull`，不用重装。卸载：`./install.sh --uninstall`。

装完先做两件事：
1. 按你自己账号能用的模型，修改 `references/models.md`（见下面“配置模型”）；
2. 运行 `npm test` 自测。它用 `cat` 代替真实 agent，不消耗任何模型额度。

## 快速上手

1. 开一个 tmux 会话，在窗口 0 启动你想用来协调的 agent：
   ```bash
   tmux new -s myproj
   claude        # 或 codex / agy
   ```
2. 对它说：“用 crew 管理这个项目，协作目录放 `<仓库>-crew`”。它会按 crew 技能：
   - `crew init <协作目录> --repo <仓库>`，并和你一起填写项目页 `PROJECT.md`（目标、硬约束、已否定的方案、当前范围）；
   - 每个任务 `crew new T1 <标题>` → 填任务卡 → `crew spawn T1 codex`；
   - 收到交付后审查，合格就 `crew close T1`，不合格就 `crew reopen T1 "原因"`。
3. 你这边：
   - `Ctrl-b w` 列出所有窗口，选中就能看；
   - 想插话就切到那个窗口直接打字，你的话优先于开工包；
   - `crew status` 看总览。

之后你主要和协调会话对话就行，具体工作由子会话完成。

## 命令一览

协调会话用：

| 命令 | 作用 |
|---|---|
协调会话用（标 * 的路线负责人也能对自己的下级用）：

| 命令 | 作用 |
|---|---|
| `crew init <协作目录> [--repo 仓库] [--base 分支] [--ledger 文件,…]` | 在当前 tmux 窗口登记为协调会话；`--ledger` 登记项目已有的决定记录，核对原话时一起查 |
| `crew new <ID> <标题> [--discuss]` * | 按模板新建任务卡（`--discuss`：讨论组议题卡）；负责人的下级编号是 `<负责人>-1`… |
| `crew spawn <ID> <claude\|codex\|agy> [--readonly \| --dir 目录] [--gpu 0,1] [--allow U3,…] [--model 模型] [--effort 级别] [--lead]` * | 检查任务卡，准备 worktree，在新窗口启动子会话；`--allow` 只接受账本编号，写了就只带写的；没写时自动带 `decide --card` 为这张卡记的（负责人给下级 GPU 一定要写）；`--lead` 按路线负责人启动 |
| `crew lead <ID> [--off]` | 把任务升为路线负责人，或撤销（下级转回协调会话） |
| `crew rebrief <ID>` * | 按当前规则重写运行中任务的开工包，并通知它重读 |
| `crew reopen <ID> <原因>` * | 打回，把原因发回原窗口 |
| `crew close <ID> [--keep-window] [--archive]` * | 收尾，关窗口、记下恢复命令，结论记进 `results/INDEX.md`；`--archive`：路线结束了，把项目页它那一节原样移到 `history/routes.md`（已关闭的也能用） |
| `crew discuss <ID> --members 平台[:模型[/effort]],… [--rounds 2]` | 开讨论组 |
| `crew discuss <ID> --approve` / `--reject <原因>` / `--escalate <原因>` * | 批准、驳回下级的讨论申请，或转给自己的上级定 |
| `crew discuss <ID> --more <这一轮要讲清什么>` | 发起者给讨论加一轮（总共最多 5 轮）；已经写了总结的，加的轮结束后重写 |

子会话用（命令前缀由开工包给出）：

| 命令 | 作用 |
|---|---|
| `crew ask <问题>` | 向上级提问，然后停下等回复 |
| `crew done` | 检查交付报告、「」原话和提交，通知上级 |
| `crew new <ID>-D1 … --discuss`、`crew discuss <ID>-D1 …` | 向上级申请开讨论组；批准后再运行一次启动 |
| `crew done <ID>-D1`、`crew discuss <ID>-D1 --more …`、`crew close <ID>-D1` | 交讨论总结、加一轮、关闭自己开的讨论 |

都能用：

| 命令 | 作用 |
|---|---|
| `crew ask --user <问题> [--consent <同意句>]` | 登记一个要用户决定的问题（Q1…），`crew status` 置顶 |
| `crew decide <用户原话> --scope <决定了什么> [--for Q1,…] [--no] [--card <ID>]` | 把用户在自己窗口里说的决定逐字记进 `DECISIONS.md`（U1…）；回答登记过的问题时通知提问者；`--no` 表示没有同意（不同意或暂缓），和 `--for` 一起用；原话要用引号括成一个参数；`--card` 把没在跑的任务卡里的 `U?` 填成这个编号，派出时自动带上（只有协调会话和这张卡的负责人能用） |
| `crew decide --for Q1,… --as U3` | 问题早已在 U3 里答过：补挂上去，不新记一条（只有协调会话能用） |
| `crew send <coord\|up\|ID> <消息>` | 往对方窗口输入一行；`up` 是自己的上级；ID 是讨论组时发给全体成员 |
| `crew status` | 待用户决定的问题、项目页提醒、任务和讨论组、窗口、积压消息一览 |
| `crew table` | 从已关闭实验的交付报告重新生成实验总表里的程序块；没有总表的项目会提示怎么启用 |
| `crew skills [平台] [--grep 关键词]` | 各平台已安装的技能 |

## 讨论组示例

```bash
crew new D1 "数据增强该用哪种方案" --discuss
# 填写 tasks/D1.md：议题、主线对应、要产出
crew discuss D1 --members codex:gpt-6.3-astra/max,claude:opus/high,agy:gemini-4-carbon-high
```

- 成员写法是 `平台[:模型[/effort]]`。agy 的档位写在模型名后缀里（如 `gemini-4-carbon-high`），不要再加 `/effort`。
- 默认 2 轮。
- 发言结束后，发起讨论的会话收到 `[crew D1 总结]`，派一个没参加讨论的子 agent 按 `templates/discuss-summary.md` 写总结，并提炼自己要用的要点。参加辩论的成员不写总结，免得给自己做立场审计。
- 看完觉得还没讲透：`crew discuss D1 --more "这一轮要讲清什么"` 再来一轮。旧总结另存，这一轮结束后重写。
- 各轮发言在 `<协作目录>/discussions/D1/`。想追问某个观点，就去那个成员的窗口问。
- 讨论组只出建议，不替你做决定。总结里有单独一节“需要用户决定的问题”。

## 实验总表（可选）

让“做过哪些实验”不靠谁记得补。三层：`EXPERIMENTS.md` 是一页总览，`experiments/<问题组>.md` 按问题分页，再往下是原来的交付报告。在协作目录里建一个 `EXPERIMENTS.md`（哪怕只有标题）就启用。

启用后：
1. **开工先查表。** 每份开工包多一行：说“做过”或“没做过”之前先查总表，再翻报告核对。
2. **任务卡标明是不是实验。** `crew new` 建的卡多一节“是不是实验”，写“是”或“不是”，空着不能 `spawn`。旧卡没有这一节的按“不是”处理，只提醒。
3. **实验没填登记不算交付。** 报告开头多一节“实验登记”，六项：问题组、想回答什么、对象（模型、层、L 几、数据、种子数）、一句话结果、能信到哪、取代了谁。缺哪项 `crew done` 就说哪项，不让交付；被取代的编号不存在、两个实验没写范围就互相取代，也不让交付。问题组只能写现有分页，要新开就写“新开：组名”。
4. **关闭时自动写表。** `crew close` 把登记写进对应分页的程序块，总览里列出新增的任务号。写了“取代了谁”的，旧行的任务格会加上 `【crew：T76 已被 T160 取代：范围】`。

程序只写 `<!-- crew:begin … -->` 到 `<!-- crew:end -->` 之间的内容和上面那种标记，其余人工写的文字一字不动。改了报告的登记后运行 `crew table` 重新生成，同样的报告每次结果逐字节相同。正在重做或登记被改坏的实验，保留原来那行。写回前发现有人刚改过文件，会重读重算，不盖掉别人的内容。只要分页或总览和已关闭实验的报告对不上，`crew status` 就一直提醒，写齐才停。

总览里的名词、覆盖表、各组现状由人（或协调会话）维护，程序不改写。

## 协作目录

```
<协作目录>/
  crew.json            状态（tmux 会话、协调窗口、各任务及上级、讨论组、待决问题）
  PROJECT.md           项目页：只写现状，公共各节 + 每条路线一节
  DECISIONS.md         用户决定账本（crew decide 追加，U1、U2…）
  tasks/T1.md          任务卡（上级写）
  tasks/T1.brief.md    开工包（spawn 生成）
  results/INDEX.md     结论索引（crew close 追加）
  history/routes.md    已结束路线的项目页小节（crew close --archive 移来；移之前的整页也留在 history/）
  results/T1.md        交付报告；T1.progress.md 进度快照；T1.r1.md 打回前的上一轮报告
  EXPERIMENTS.md       实验总表的总览（可选，建了才启用）；分页在 experiments/<问题组>.md
  worktrees/T1/        任务 worktree（分支 crew/T1）
  discussions/D1/      讨论组各轮发言 r1-A.md …，以及 summary.md
  outbox/              待送消息
  log.jsonl            所有消息和事件
```

协作目录建议放在代码仓库外面，比如 `<仓库>-crew`。

## 配置模型

`references/models.md` 是作者账号上的配置和经验。例如：
- Codex 一律用 `gpt-6.3-astra`，写代码和审查用 ultra，讨论组里用 max；
- 讨论 idea 优先用 agy `gemini-4-carbon-high`。

你的账号能用的模型可能不一样：
- 查 agy 的可用模型：`agy models`；
- 查 Codex 的可用模型：看 Codex 的模型列表。

把文件里的型号改成你自己的即可。协调会话派任务时按这个文件选型号；模型不可用时，它会报告原因，不会自动换型号。

## 使用前须知

- **子会话以免确认模式运行**（Claude `--dangerously-skip-permissions`、Codex `--dangerously-bypass-approvals-and-sandbox`、agy `--dangerously-skip-permissions`），能直接执行命令、改文件。
- 默认禁止 push、下载、安装、训练、用 GPU、修改工作目录外的文件、修改全局配置。但这些**只是写在开工包里的文字约束**，靠模型自己遵守，没有工具拦截。只在你愿意让 agent 自主操作的机器和仓库上用。
- 每开一个子会话或讨论组成员，都会消耗对应平台的额度。

## 文档

- `SKILL.md`：给 agent 看的使用规则（协调会话和子会话各自该做什么）。
- `DESIGN.md`：设计思路、踩过的坑和实测记录。
- `references/models.md`：平台、模型、effort 匹配表。
- `templates/`：任务卡、开工包、交付报告、讨论组的模板。

## 测试

`npm test` 包括三部分，后两部分由 `test/run.sh` 分段并行跑，约 1 分钟：
- 截屏解析和实验总表生成的单元测试；
- 机制自测 `test/mechanics.sh`：用 `cat` 代替 agent，覆盖 spawn、done 检查、依据变更提醒、打回存档、接续、GPU 提醒、讨论组（协调会话发起和子会话发起）、路线负责人层级（升降、派下级、上报）、决定账本和原话核对、编号和授权、结论索引、归档已结束的路线、长消息上限。单独运行时可以只跑一段：`test/mechanics.sh basic|discuss|subdiscuss|levels|numbers|grants|archive`；
- 实验总表故障自测 `test/table-faults.sh`：写表时有人在改、关闭或写表中断、缺项混过去、取代关系矛盾；
- 实验总表自测 `test/table.sh`：不启用时什么都不加、缺项不让交付、关闭写表、旧行标取代、重复生成逐字节相同、程序块损坏不影响关闭。

改动 crew 后想确认没有总表的项目不受影响，运行 `test/same-without-table.sh <旧版本提交>`：新旧两版各跑同一套命令，逐字比较输出和协作目录里的文件。

真实运行的端到端测试记录见 `DESIGN.md`。

## 许可

MIT，见 `LICENSE`。
