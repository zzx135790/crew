# crew

**在 tmux 里用一个 AI 会话指挥多个 AI 会话并行干活。**

一个“协调会话”负责拆解任务，派给 Claude Code、Codex、agy（Antigravity）三个平台的子会话分头执行；规模大了，还可以把单条技术路线交给“路线负责人”主持。理解回执、提问、交付都会自动投递回上级窗口（避开正在输入、弹窗或裸 shell，后台排队重试）；你随时切换 tmux 窗口就能观看进展或直接插话。

---

## 架构与角色层级

一个项目对应**一个 tmux 会话 + 一个仓库外的协作目录**（如 `<仓库>-crew`）：

```text
tmux 会话 myproj
├── 窗口 0  coord           协调会话：和你对话、管全局、记账、审查与合入，自己不动手
├── 窗口 1  T1-写读出代码   执行任务：在独立 git worktree (crew/T1) 里写代码
├── 窗口 2  T2-提想法       路线负责人：主持一条技术路线，与你讨论、派下级、审交付
├── 窗口 3  T2-1-找论文     T2 的下级：提问与交付直接发给 T2
└── 窗口 4  D1-A-选哪种头   讨论组成员：多个不同模型在只读窗口里匿名辩论
```

```mermaid
flowchart TD
    User["用户 (随时切 tmux 窗口观看 / 插话)"]

    subgraph Truth["项目真值 (协作目录)"]
        Proj["PROJECT.md (现状与分角色硬约束)"]
        Dec["DECISIONS.md (用户决定账本 U1, U2...)"]
        Idx["results/INDEX.md (已关闭结论索引)"]
    end

    Coord["协调会话 (coord：管全局 / 记账 / 派单 / 合入)"]
    Lead["路线负责人 (lead：主持单条路线 / 派下级 / 审交付)"]
    Worker1["执行任务 T1 (独立 worktree / 只读 / 指定 GPU)"]
    Worker2["下级任务 T2-1 (归属 T2)"]
    Discuss["讨论组 D1 (多模型匿名盲评)"]

    subgraph Research["研究项目扩展 (可选)"]
        Ideator["叩门人 (先写想法，再查文献来改)"]
        Judge["守门者 (--judge：守项目目标，只判不提，空闲休眠)"]
    end

    User <-->|"对话 / 拍板决定"| Coord
    User -.->|"进窗口直接讨论"| Lead
    Coord -->|"crew decide / 更新现状"| Truth
    Coord <-->|"派单 / 回执 / 交付"| Worker1
    Coord <-->|"授权路线 / 跨路线审批"| Lead
    Coord <-->|"发起讨论 / 审计总结"| Discuss
    Lead <-->|"派单 / 提问 / 审查"| Worker2
    Ideator -->|"全项目的：交半页想法"| Coord
    Ideator -->|"方向的：交半页想法"| Lead
    Coord -->|"crew judge 登记，请补下半页"| Judge
    Lead <-->|"crew judge 申请裁决"| Judge
    Judge -.->|"拿不准时上报"| User
```

### 核心设计约束

- **用户决定逐字入账，杜绝假传圣旨**：用户的拍板用 `crew decide` 逐字记入 `DECISIONS.md`（编号 `U1, U2…`）。特权操作须通过 `--allow U3` 或 `decide --card` 显式带入开工包；交付报告中用 `「」` 引用的用户原话，`crew done` 会自动查账核验，对不上拒绝交付。
- **长会话不丢规则**：`PROJECT.md` 只写现状（公共节 + 各路线节，超 30 行提醒），硬约束可用 `###` 按角色分发（所有人、负责人、执行任务、守门者、叩门人），避免无关变更打扰其他路线。会话上下文压缩后，下一条 `crew` 命令会自动重送该角色的规则卡（也可随时 `crew rules` 查看）。主会话答完本轮问题、问题变了或需要独立重评时轮换。
- **按技能与模型选平台**：`crew skills` 列出三个平台各自安装的技能，`spawn` 时校验目标平台确实具备任务卡点名的技能；新派的任务要写类型（`--kind`），平台、模型和档位按 `references/models.md` 的匹配表取默认，和默认不同要写理由（`--why`），都记进日志，`crew status` 标出偏离的。

---

## 安装与快速上手

### 1. 安装

依赖：`tmux`、`git`、`node ≥ 18`，以及至少一个 agent 平台（[Claude Code](https://docs.claude.com/en/docs/claude-code)、Codex CLI 或 agy）。

```bash
git clone https://github.com/zzx135790/crew.git ~/code/crew
cd ~/code/crew && ./install.sh
crew help
```

`install.sh` 只建软链接（更新只需 `git pull`，卸载用 `./install.sh --uninstall`，替换旧链接加 `--force`）：

| 软链接 | 指向 | 安装条件 |
|---|---|---|
| `~/.local/bin/crew` | `bin/crew` | 总是（若不在 `PATH` 中会有提示） |
| `~/.agents/skills/crew` | 仓库目录 | 总是 |
| `~/.claude/skills/crew` | 仓库目录 | 检测到 `~/.claude` 时 |
| `~/.codex/skills/crew` | 仓库目录 | 检测到 `~/.codex` 时 |

装完先做两件事：
1. 按你账号可用的模型修改 `references/models.md`（可用 `agy models` 或 Codex 模型列表核对；模型不可用时协调会话会报错而非擅自换型号）。
2. 运行 `npm test` 自测（用 `cat` 模拟 agent，不消耗模型额度）。

### 2. 三步上手

1. **启动协调窗口**：
   ```bash
   tmux new -s myproj
   claude        # 或 codex / agy
   ```
2. **交给协调会话初始化**：对它说 *“用 crew 管理这个项目，协作目录放 `<仓库>-crew`”*。它会执行 `crew init`、与你共同填好 `PROJECT.md`，之后自动按需 `new` → `spawn` → 审查 → `close / reopen`。
3. **日常操控**：主要在窗口 0 和协调会话对话；用 `Ctrl-b w` 随时切去子窗口围观或直接打字插话（你的话优先于开工包）；用 `crew status` 看全局待办与状态。

---

## 核心工作流

### 1. 任务派发、审查与闭环

每个写代码的任务默认在独立 worktree（分支 `crew/<ID>`）中隔离运行；也支持只读任务（`--readonly`）、仓库外目录（`--dir`）与 GPU 分配（`--gpu`，重叠自动提醒）。
只读任务的开工包写明能写哪些文件；任务卡要求写到范围以外、又没有特许的，执行者写进自己的报告并注明原定文件名，由上级归档。

```mermaid
flowchart TD
    New["1. crew new 填写任务卡 (目标 / 方向 / 边界 / 完成标准)"]
    Spawn["2. crew spawn 校验任务卡 -> 建独立 worktree -> 生成角色开工包"]
    Ack["3. 子会话读开工包 -> 发理解回执 (理解偏离则上级立即 send 纠偏)"]
    Work["4. 子会话执行任务"]
    Ask["遇阻停工：crew ask 问上级 / crew ask --user 登记 Q 问用户"]
    Done["5. crew done 校验报告完整性、账本原话与 Git 提交"]
    Review["6. 独立只读审查 (核对主线 / 硬约束 / 证据边界，输出两栏意见)"]
    Minor["仅小错：上级 crew send 交原执行者直修自查并回报 (免补审)"]
    Reopen["必须先改：上级 crew reopen 打回原窗口 (旧报告自动存为 r1.md)"]
    Close["7. 审查通过：合并分支 -> crew close 归档结论并记录断点恢复命令"]

    New --> Spawn --> Ack --> Work
    Work -.->|"提问等待"| Ask
    Ask -.->|"crew reply / crew decide"| Work
    Work --> Done --> Review
    Review -->|"无问题"| Close
    Review -->|"不影响结论的小错"| Minor --> Close
    Review -->|"结论站不住 / 违背硬约束"| Reopen --> Work
```

- **断点接续与角色升降**：`crew close` 只收掉任务 pane（同窗其他 pane 不受影响）并记录恢复命令；之后再次 `crew spawn <ID>` 会沿用原 worktree 和报告接着做。讨论成熟的任务可用 `crew lead <ID>` 原地升为路线负责人（`--off` 撤销，下级转回协调会话）。
- **前后依赖**：`crew new T2 … --needs T1`，T1 没有记为已完成之前派不出 T2。T1 中止了也不会自动放行，要接续它，或写明理由去掉这条前置。依赖绕成一圈会被拒绝。
- **每次启动分得开**：同一个任务接续后编号不变、实例编号换新；上一次的会话还开着，它发来的命令会被拒绝。
- **取代关系**：`crew relate T9 add supersedes T3 --scope "…"` 只记关系，T3 的报告和证据原样留着，两头都查得到。
- **依据变更提醒**：开工后若 `PROJECT.md` 相关小节或任务卡被修改，交付通知和 `crew status` 会醒目标注。

### 2. 多模型盲评讨论组

遇到方案取舍、实验设计或新 idea 需要听不同模型碰撞时，开启只读讨论组。成员间仅以匿名代号 `A / B / C` 互称，屏蔽模型身份，且强制审计立场变化以防礼貌性附和。

```mermaid
flowchart TD
    Init["新建议题卡 crew new D1 --discuss"]
    Apply{"谁发起？"}
    SubApply["子会话申请 -> 上级 --approve 批准 (涉及全局则 --escalate 上报)"]
    Mode{"议题卡：先定问法？"}
    AskRound["先交问法：各成员只交一句问法后暂停 -> 定好问法后 --more 下发"]
    Indep["独立立论：匿名成员 A / B / C 各自作答，并声明『什么论据会让我改立场』"]
    Cross["交叉盲评：crew 自动匿名分发他人发言；改立场必须引用触发原文"]
    Sum["立场审计：派未参辩子 agent 写 summary.md -> crew done 揭晓模型对照"]
    More{"是否讲透？"}
    End["转交结论 / 用户拍板 -> crew close 关闭讨论组"]

    Init --> Apply
    Apply -->|"协调会话直开"| Mode
    Apply -->|"执行会话 / 负责人 (≤3 成员)"| SubApply --> Mode
    Mode -->|"是"| AskRound --> Indep
    Mode -->|"否 (默认共 2 轮)"| Indep
    Indep --> Cross --> Sum --> More
    More -->|"未讲透：--more 加一轮 (上限 5 轮，旧总结另存)"| Cross
    More -->|"已讲透"| End
```

最小示例（agy 的 effort 写在模型名后缀里，不另加 `/effort`）：

```bash
crew new D1 "数据增强该用哪种方案" --discuss
# 填好 tasks/D1.md 的议题、主线对应、要产出
crew discuss D1 --members codex:gpt-6.3-astra/max,claude:opus/high,agy:gemini-4-carbon-high
```

- 各轮发言保存在 `<协作目录>/discussions/D1/`；想追问某个观点可直接切去对应成员窗口。
- 讨论组只出建议、不替你拍板，总结中单独列出“需要用户决定的问题”。

### 3. 断了以后怎么接上

不需要常驻进程。每条 crew 命令开头先看上一条有没有写完，没写完就补齐。

- **状态、事件、通知一起写。** 一次操作改的任务状态、日志、账本和待发通知算一次提交。进程在中间任何一步被杀，要么全没发生，要么下一条命令补完，不会只成一半。
- **启动到一半**：下一条命令去找那个窗口，开了就认回来，没开就撤掉占位，不会重开一个。
- **消息打到一半**：终端里的输入没法做到“确认收到才算数”。断在打字那一下的消息记为“不知道送到没有”，不自动重发；去窗口看过以后用 `crew send --resolve` 写明看到什么，再决定销掉还是重打。
- **有人手工改过账本**：`crew status` 会报，`crew decide --check` 列出两边各写了什么；对不上的那条在弄清之前不能当授权用。
- **`crew status` 的“要处置”** 把上面这些异常和怎么处置列在一起；程序可以读 `crew status --json` 的 `alerts`。

---

## 进阶机制（按需展开）

<details>
<summary><b>1. 研究项目：方向追踪、叩门人与守门者（按需裁决）</b></summary>

详细流程见 `references/coord-research.md` 与 `references/ideas.md`。

- **方向追踪（`directions/F1.md`）**：一件说不通的怪事一页（盯哪个数、当前猜测、试过什么、用户评价），全项目最多同时开启 3 个，其余排队；启停由用户决定（`--by U编号`）。所有实验与分析任务必须挂在某个方向上，写清正反两种结果各自触发什么动作，否则拒绝 `spawn`；`close` 时结果自动写入方向页。**同一方向连续两次无答案会自动锁死新派单**，会话必须挑一好一坏两份录像用 `crew direction F1 --ask … --good … --bad …` 请你定夺。`crew direction` 可单行总览所有方向。
- **叩门人与守门者分离**：
  - **叩门人（提想法）**：先写自己的想法，再查论文和旧实验来改，交半页。全项目常驻叩门人攒够 3 个未看想法即停下等待；各方向的叩门人按提案开只读任务，验收即关。新猜测可用 `crew direction F1 --compare 猜2` 对照已排除记录与用户判例。
  - **守门者（判想法）**：协调者用 `crew spawn Ideas codex --readonly --judge` 派出，给新想法补半页弱点，不提想法（你在场由你判，你不在时可标“AI 代看”，你的“对/烦”原样记入判例供其学习）。通过 `crew judge` 登记议题、`--reply` 答复、`--again` 复议（AI 裁决不授予任何执行权限；换议题前轮换）。无待办时可用 `crew rotate Ideas --sleep R1` 休眠，有新裁决请求自动唤醒。

</details>

<details>
<summary><b>2. 保留任务，原位轮换会话（<code>crew rotate</code>）</b></summary>

详细操作见 `references/coord-rotate.md`。当子任务刚升任负责人写好路线、更换猜测，或 `crew status` 建议它轮换（试用提醒阈值：收发合计 ≥ 25、重写开工包或依据变更 ≥ 3、已关闭下级 ≥ 6，不会自动重启）时，可在保留原任务号、分支、授权、下级和方向归属的前提下原位换新对话（不增加交付轮次与实验尝试次数）：

| 步骤 | 操作方 | 命令与核对事项 |
|---|---|---|
| 1. 发起 | 协调者或直属负责人 | `crew rotate T3` 取得轮换号（如 `R1`）；切换前可随时 `--cancel R1` |
| 2. 交接 | 原会话 | 记好用户决定、更新路线与方向，写 1–20 行 `results/T3.progress.md`；确认无待写文件或后台作业后，带原开工包前缀运行 `crew rotate T3 --ready R1` 并停工 |
| 3. 切换 | 上级 | 目视确认原窗口无草稿/弹窗/用户输入后，在另一 pane 运行 `crew rotate T3 --switch R1` 终止旧进程并原位拉起新会话（启动失败可幂等重试；仅原 pane 已消失且同窗有邻格时可加 `--same-window` 补建） |
| 4. 接班 | 新会话 | 只读最新开工包与现状材料，带新前缀运行 `crew pending` 核对未决事项后执行 `crew rotate T3 --accept R1`，恢复消息投递 |

- **实例隔离**：子会话命令须按开工包带齐 `CREW_INSTANCE`、`CREW_DIR`、`CREW_TASK`，用于拦截旧实例迟到的 `crew` 操作（不隔离进程直接写文件）。

**主会话到期后，新会话接管前不能派新工作。** 每轮开始时主会话从项目页“主线待答问题”里选一条，写一张本轮卡：`crew round "这一轮要回答的问题" --done "怎样算答完" --for 问1 --then "答完后问1能往前走到哪"`，没有它不能开新工作。答完、问题变了或需要独立重评时，crew 要求轮换。压缩、上下文用量、消息数和任务做完一批都不触发。

- 主会话记每条决定都要对照本轮卡，写 `--round 没变|变了|重评`，不写不记账。你在负责人或任务窗口里说的话，由那个窗口记账，crew 通知主会话用 `crew round --check U3 …` 对照，对照完才能开新工作。
- **接手的先看主线**：`crew mainline` 把目标、主线待答问题、你最近的原话、前几轮各推进了什么从原件直接抄出来，不经上一任转述。上一任对下一步的建议单独存放，新会话选完问题才看到。
- **没推进会刹车**：连着 2 轮没推进主线，要写清卡在哪、换什么做法才能开下一轮；连着 4 轮必须来问你。
- **资源由主会话批**：下载、安装、训练、用卡、磁盘由它按能不能推进主线决定，用 `crew decide --self` 记账并标明不是你的原话；任务互相抢的也由它排。主线要大改、改硬约束、方向启停、push 和对外发布、删别处的东西、花钱或用你的账号，才问你。
- 答完了用 `crew round --answered "答案" --moved "问1 现在多知道了什么"`，没推进写 `--moved 没有`。没有新决定时用 `crew rotate coord --due phase` 或 `--due rethink`。
- 用户正在聊天、交付审到一半或本窗口有实验和后台作业时先收尾。可以答疑、记账、关任务，用 `crew send --finish T3 "内容"` 通知收尾。安全时告知用户并运行 `crew rotate coord`，写好 `results/coord.progress.md` 后 `--ready R1` 并结束本轮。
- 窗口空闲后 crew 切换对话。Codex 弹出可识别的 `/new` 菜单时保留当前 Git worktree。新会话按接班说明里的完整前缀运行 `--accept R1`。取消、超时、重新绑定都保留已到期的限制。

</details>

<details>
<summary><b>3. 实验总表（可选：创建 <code>EXPERIMENTS.md</code> 启用）</b></summary>

详细规范见 `references/coord-research.md`。在协作目录创建 `EXPERIMENTS.md`（哪怕只有标题）即启用三层实验台账：`EXPERIMENTS.md` 一页总览 → `experiments/<问题组>.md` 分页 → 各任务交付报告（未创建的项目完全不受影响）。

启用后的四条自动约束：
1. **开工先查表**：开工包自动要求宣称“做过/没做过”前先查总表并翻原报告核对。
2. **任务卡必填属性**：新卡增加“是不是实验”（填“是”或“不是”，留空禁止 `spawn`）。
3. **缺项拒绝交付**：实验报告开头必须填齐六项“实验登记”（问题组、想回答什么、对象、一句话结果、能信到哪、取代了谁），缺项或取代编号矛盾时 `crew done` 直接拦截。
4. **关闭自动写表**：`crew close` 自动更新对应分页与总览的 `<!-- crew:begin … -->` 程序块（人工文字分字不动），并在被取代的旧行标注 `【crew：T76 已被 T160 取代：范围】`。事后修改报告登记可运行 `crew table` 幂等重算；台账与报告不一致时 `crew status` 持续提醒。

</details>

---

## 命令速查

### 协调会话（标 `*` 的命令，路线负责人也可对自己的下级 `<负责人>-1…` 使用）

| 命令 | 作用 |
|---|---|
| `crew init <协作目录> [--pane %编号] [--repo 仓库] [--base 分支] [--ledger 文件,…]` | 在当前 tmux 窗口登记协调会话；`--ledger` 登记外部决定记录供 `done` 核对原话 |
| `crew new <ID> <标题> [--needs T1,…] [--discuss]` * | 按模板新建任务卡并登记；`--needs` 写前置任务，没完成不让派；`--discuss` 为讨论组议题卡 |
| `crew relate <ID> add\|remove needs\|supersedes <另一个ID> [--scope "取代哪部分"] [--reason "…"]` * | 增减前置，或记下谁取代了谁 |
| `crew spawn <ID> <claude\|codex\|agy> --kind 类型 [--why 理由] [--of 被审任务] [--readonly \| --dir 目录] [--gpu 0,1] [--allow U3,…\|无] [--model 模型] [--effort 级别] [--lead \| --judge]` * | 校验任务卡、准备 worktree 并在新窗口启动子会话；`--kind` 新派必写，没写的型号和档位按类型补，和默认不同要写 `--why`，审查用 `--of` 指明审谁（`T5-rev` 这样的编号会自动认）；`--allow` 指定携带的账本授权（未写时自动带 `decide --card` 绑定的条目，负责人给下级分 GPU 必写）；`--lead` 设为负责人；`--judge`（仅协调者配合 `--readonly`）设为守门者 |
| `crew mainline` | 看主线：目标、待答问题、用户最近的原话、前几轮各推进了什么 |
| `crew round "问题" --done "怎样算答完" --for 问1 --then "答完后会怎样"` / `--answered "答案" --moved "推进了什么"` / `--check U3 没变\|变了\|重评` | 写、答完、对照本轮卡；不带参数只看 |
| `crew decide --self "批了什么" --scope "量、时长、位置；推进哪个问题" [--under U3]` | 主会话自己批资源并记账，标明不是用户原话；`--under` 写依据用户哪条委托，连同范围一起发给执行者，委托收回后一起失效 |
| `crew decide --check [--json]` / `--reindex U3 --from ledger\|state --expect 摘要` | 账本和 `crew.json` 逐条核对；看清哪边对以后补另一边（补只有协调会话能用） |
| `crew method [<技能目录>\|内置 --by U3]` | 看或换研究方法由谁提供，默认是内置的方向规则（约定见 `references/method.md`） |
| `crew lead <ID> [--off]` | 将任务升为路线负责人，或撤销（下级与待批申请转回协调会话） |
| `crew rotate coord [--due phase\|rethink]` / `crew rotate <ID>` * | 协调会话自轮换，或保留任务在原 pane 轮换子会话（含 `--ready / --switch / --sleep / --accept / --cancel`） |
| `crew rebrief <ID>` * | 按最新规则重写运行中任务的开工包，并通知其重读；被收回的授权一起卸下，开工后变过的前置记成已核对 |
| `crew name <ID> [短名]` * | 改窗口名里的短名（窗口叫“任务号-短名”，2 到 6 个汉字，说它在做什么）；不写短名就按任务卡的“窗口名”或标题重取。任务自己也能改自己的，讨论组编号则全体成员一起改 |
| `crew reopen <ID> <原因>` * | 打回交付，保存旧报告并将原因发回原窗口 |
| `crew close <ID> [--result completed\|aborted] [--reason "…"] [--keep-window] [--archive]` * | 关闭任务 pane、记录恢复命令、归档结论到 `results/INDEX.md`；交付过的记为已完成，没交付的记为已中止；`--result` 也用来补记旧版关的任务；启动断在别的主机或容器里、这里判断不了的，核实后用 `--reason` 放掉；`--archive` 将已结束路线从 `PROJECT.md` 移入 `history/routes.md` |
| `crew discuss <ID> --members 平台[:模型[/effort]],… [--rounds 2]` | 启动多模型讨论组；Codex 成员没写的型号和档位按分工表补 |
| `crew discuss <ID> --approve \| --reject <原因> \| --escalate <原因>` * | 批准、驳回下级的讨论组申请，或上报给协调会话 |
| `crew discuss <ID> --more <本轮要求>` | 给讨论加一轮（上限 5 轮，完结后重写总结）；“先定问法”讨论首次调用用于下发定好的问法并继续走 2 轮 |
| `crew direction new <名称>` * | 新建研究方向页（初始进入排队） |
| `crew direction F1 --start\|--pause\|--stop --by U3 [--owner <ID>]` * | 凭用户决定编号启停或暂缓方向（最多同时跑 3 个）；`--owner` 变更负责人 |
| `crew direction F1 --ask <卡点> --good <文件> --bad <文件>` * | 连续无果或卡住时，带一好一坏两份原始录像/日志登记问题请用户拍板 |

### 子会话（命令前缀 `CREW_INSTANCE=… CREW_DIR=… CREW_TASK=…` 由开工包给出）

| 命令 | 作用 |
|---|---|
| `crew ask <问题>` | 登记普通提问 `A1…` 并通知上级，随后停工等回复 |
| `crew done` | 校验交付报告、`「」` 原话与 Git 提交，通知上级审查 |
| `crew new <ID>-D1 <标题> --discuss`、`crew discuss <ID>-D1 …` | 向上级申请开讨论组（≤3 成员）；获批后再执行一次即启动 |
| `crew done <ID>-D1`、`crew discuss <ID>-D1 --more …`、`crew close <ID>-D1` | 提交讨论总结、加轮、关闭自己发起的讨论组 |

### 通用命令

| 命令 | 作用 |
|---|---|
| `crew status [<ID> \| --all]` | 全局总览：待用户决定的问题（置顶）、项目页与总表提醒、方向、没关闭的任务（带窗口短名）与讨论组、窗口状态、积压消息、轮换建议；“要处置”和“下一步”各一行。`--all` 连已关闭的一起列；`--json` 给程序读（`references/interface.md`）；给编号只看那一个（讨论连成员一起），已关闭的带恢复命令 |
| `crew log [<ID>] [--type …] [--after 编号] [--json \| --export 新文件]` / `--check` | 历史事件：看、筛、分批取、导出；`--check` 查断号和坏行 |
| `crew pending [ID]` | 查看当前身份或指定任务未处理的提问 `A`、用户问题 `Q`、交付、讨论审批、裁决 `J` 与方向 |
| `crew ask --user <问题> [--consent <同意句>]` | 登记需用户拍板的问题 `Q1…`（`crew status` 置顶），可附写全范围的同意句 |
| `crew decide <用户原话> --scope <范围> [--for Q1,…] [--no] [--card <ID>] [--case "F1 退回：内容"] [--replaces U1,…] [--round 没变\|变了\|重评]` | 将用户原话逐字记入 `DECISIONS.md`（`U1…`）；`--for` 答复问题并通知提问者；`--no` 记不同意/暂缓；`--replaces` 写被这句话取代的旧决定，旧的和依据它的代批不能再当授权用；`--card` 将未启动任务卡中的 `U?` 填为该编号；`--case` 将用户评价记入方向页或 `cases.md`；`--round` 是主会话对照本轮卡的结果，有卡时必填 |
| `crew decide --for Q1,… --as U3` | 将问题补挂到已有的 `U3` 决定上，不重复记账（仅协调会话可用） |
| `crew reply A1 "答复"` / `--resend` | 答复普通提问并销项；通知中断时加 `--resend` 重送 |
| `crew send <coord\|up\|ID> <消息>` | 向目标窗口发送一行消息（`up` 为直属上级；讨论组 ID 则广播给全体成员） |
| `crew send --resolve M12 [sent\|retry --attempt 1 --evidence "看到了什么"]` | 处置“不知道送到没有”的消息；只写编号是看详情 |
| `crew send --finish <ID> <消息>` | 主会话到期或交接准备期间，通知在途任务收尾或答疑 |
| `crew judge "问题｜原件路径"` / `crew judge J1` | 登记裁决请求 `J1…` 或查看详情（守门者用 `--reply` 答复，请求方用 `--again` 复议） |
| `crew direction` / `crew direction F1 --compare 猜2` | 查看方向单行总表，或核对相近的已排除猜测与用户判例 |
| `crew rules` | 输出当前身份的规则卡 |
| `crew table` | 从已关闭实验的交付报告重新生成 `EXPERIMENTS.md` 及分页程序块 |
| `crew skills [平台] [--grep 关键词]` | 查询各平台已安装的技能 |

---

## 协作目录结构

```text
<协作目录>/
├── crew.json            运行状态（任务和前后依赖、窗口映射、层级归属、讨论组、待决问题、待发消息）
├── PROJECT.md           项目现状页：公共各节 + 每条路线一节（各自 ≤30 行）
├── DECISIONS.md         用户决定账本（U1, U2…）
├── tasks/               T1.md 任务卡 + T1.brief.md 生成的开工包
├── worktrees/           T1/ 独立代码工作树（分支 crew/T1）
├── results/             INDEX.md 结论索引；T1.md 交付报告；T1.progress.md 轮换快照；T1.r1.md 历史打回报告
├── discussions/D1/      讨论组各轮发言 r1-A.md… 及 summary.md
├── directions/          F1.md 研究方向页；cases.md 跨方向用户评价判例
├── EXPERIMENTS.md       可选实验总表总览（分页在 experiments/<问题组>.md）
├── history/             已归档路线的项目页小节（routes.md）与历史快照
├── outbox/ & messages/  排队待投递消息与超长消息正文
├── rules/               各会话规则卡投递进度
├── conflicts/           文件被别人同时改过、没写进去的那份内容（平时没有）
└── log.jsonl            全量消息与事件日志，用 crew log 看
```

---

## 使用前须知

- **子会话默认以免确认模式运行**（Claude `--dangerously-skip-permissions`、Codex `--dangerously-bypass-approvals-and-sandbox`、agy `--dangerously-skip-permissions`），可直接改文件、跑命令。
- 默认禁止 push、下载、安装、训练、用 GPU、改工作目录外文件与全局配置、`tmux kill-server`——但**这些只是开工包里的文字约束**，依赖模型自觉遵守，无底层沙箱拦截。请仅在允许 agent 自主操作的机器与仓库上使用。
- 每启动一个子会话或讨论组成员，均会消耗对应平台的模型额度。

---

## 文档导航与测试

- **文档**：
  - `SKILL.md`：给 agent 读的主规则（协调会话与子会话职责）。
  - `references/`：按需加载的操作手册——模型匹配表（`models.md`）、讨论组（`coord-discuss.md` / `discuss.md`）、方向与实验总表（`coord-research.md`）、找新想法（`ideas.md`）、原位轮换（`coord-rotate.md`）；另有给程序读的接口（`interface.md`）和换研究方法的约定（`method.md`）。
  - `templates/`：项目页、任务卡、开工包、规则卡、交付报告、讨论总结模板。
  - `DESIGN.md`：设计取舍、踩坑记录与真实端到端实测归档。
- **测试**：自测都在各自临时的 tmux 服务里跑，不碰你正在用的窗口。运行 `npm test` 先跑单元测试（`test/*.test.mjs`），再由 `test/run.sh` 并行跑命令行自测（`test/mechanics.sh` 分段模拟全部机制，`test/rotation-probe.mjs` 测轮换和唤醒，`test/coord-handoff.mjs` 测协调会话交接，`test/table.sh` 与 `test/table-faults.sh` 测实验总表及故障注入，`test/crash.mjs` 在提交的每一步之前杀掉进程再看结果，`test/phases.mjs`、`test/mail.mjs`、`test/ledger-cli.mjs`、`test/machine.mjs`、`test/method.mjs` 分别测任务状态、消息、账本、机器接口和换研究方法，另有派工类型和 HOME 隔离两项）。`test/compare-store.mjs` 是文件和 SQLite 两种存法的对照，不在 `npm test` 里，要 Node 22.5 以上。`node test/upgrade.mjs <旧提交>` 用旧版建项目、换成当前版本接着用、再退回旧版，看两头接不接得上。修改代码后可用 `test/same-without-table.sh <旧提交>` 验证未启用实验总表的项目行为逐字兼容。

## 许可

MIT，见 `LICENSE`。
