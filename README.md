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

    User <-->|"对话 / 拍板决定"| Coord
    User -.->|"进窗口直接讨论"| Lead
    Coord -->|"crew decide / 更新现状"| Truth
    Coord <-->|"派单 / 回执 / 交付"| Worker1
    Coord <-->|"授权路线 / 跨路线审批"| Lead
    Coord <-->|"发起讨论 / 审计总结"| Discuss
    Lead <-->|"派单 / 提问 / 审查"| Worker2
```

### 核心设计约束

- **用户决定逐字入账，杜绝假传圣旨**：用户的拍板用 `crew decide` 逐字记入 `DECISIONS.md`（编号 `U1, U2…`）。特权操作须通过 `--allow U3` 或 `decide --card` 显式带入开工包；交付报告中用 `「」` 引用的用户原话，`crew done` 会自动查账核验，对不上拒绝交付。
- **派一件事只用写三样**：目标、范围与边界、怎样算完。任务类型、型号、理由都可以不写；写了类型，就按 `references/models.md` 的表补型号和档位。任务卡点名的技能，`spawn` 时会核对目标平台真的装了。
- **各看各的那一份**：`PROJECT.md` 只写现状（公共各节 + 各路线一节，超过 30 行会提醒），硬约束可以用 `###` 按角色分开写。需要独立判断的任务加 `--clean`：新建空目录，只给任务卡和卡里列的材料（只是不告诉它，不是文件系统隔离）。
- **长会话不丢规则**：会话压缩过上下文以后，crew 只提醒一句，由它自己运行 `crew rules` 重看；看过就不再提醒。问题变了、答完了，或需要抛开现在的判断重新想，就登记换会话；登记后只收尾，新会话接管以前不能派新活。
- **历史不拖慢日常**：关闭的任务、答过的问题单独存放，平时的命令只读写还在办的。按编号照样查得到，也能接着做。
- **研究流程是可选的**：方向、实验总表、守门者等由技能 `crew-research` 提供，不装不启用，普通项目看不到它们。


---

## 安装与快速上手

### 1. 安装

依赖：`tmux`、`git`、`node ≥ 18`，以及至少一个 agent 平台（[Claude Code](https://docs.claude.com/en/docs/claude-code)、Codex CLI 或 agy）。

```bash
git clone https://github.com/zzx135790/crew.git ~/code/crew
cd ~/code/crew && ./install.sh
crew help
```

`install.sh` 只建软链接，指向这个目录：

| 软链接 | 指向 | 安装条件 |
|---|---|---|
| `~/.local/bin/crew` | `bin/crew` | 总是（若不在 `PATH` 中会有提示） |
| `~/.agents/skills/crew` | 仓库目录 | 总是 |
| `~/.claude/skills/crew` | 仓库目录 | 检测到 `~/.claude` 时 |
| `~/.codex/skills/crew` | 仓库目录 | 检测到 `~/.codex` 时 |

**可选技能**在 `skills/` 下，各自装、各自移除，不装不影响普通项目：

| 技能 | 做什么 | 单独能不能用 |
|---|---|---|
| `crew-research` | 给 crew 加上方向、实验总表、主线和本轮卡、守门者裁决 | 要配合 crew，还要在项目里启用 |
| `research-idea` | 提新想法：一个会话提，另一个会话判 | 能 |
| `research-dig` | 追一个现象到原因、换看法、查论文 | 能 |

```bash
./install.sh --list                    # 有哪些，装在哪
./install.sh crew-research research-dig   # 装这两个；all 是全部
./install.sh --uninstall research-dig  # 移除一个；不写名字就是全部移除，协作目录和里面的记录不动
./install.sh --force crew              # 指向别处的旧链接也替换；真实的文件或目录始终不动
```

- 装链接是让各平台的 AI 看得到这个技能。一个项目用不用研究扩展，另由 `crew method` 定。
- 更新只需 `git pull`，核心和可选技能一起更新，版本总是配套的。从别处单独拿来的扩展，接口版本对不上时 crew 不加载它，在 `crew status` 里说明，普通任务照常。
- 任务卡点名的技能没装，`spawn` 会拦下并说明缺哪个；`crew-research` 用到的配套技能没装，开工包里会写明“没装”，别的照常。

第一次装完先做两件事：
1. 按你账号可用的模型修改 `references/models.md`（可用 `agy models` 或 Codex 模型列表核对；模型不可用时协调会话会报错而非擅自换型号）。
2. 运行 `npm test` 自测（用 `cat` 模拟 agent，不消耗模型额度）。

### 2. 三步上手

1. **启动协调窗口**：
   ```bash
   tmux new -s myproj
   claude        # 或 codex / agy
   ```
2. **交给协调会话初始化**：对它说 *“用 crew 管理这个项目，协作目录放 `<仓库>-crew`”*。它会执行 `crew init`、与你共同填好 `PROJECT.md`，之后自动按需 `new` → `spawn` → 审查 → `close / reopen`。做研究的项目再说一句 *“用 crew-research”*，它会运行 `crew method crew-research`。
3. **日常操控**：主要在窗口 0 和协调会话对话；用 `Ctrl-b w` 随时切去子窗口围观或直接打字插话（你的话优先于开工包）；用 `crew status` 看全局待办与状态。

---

## 核心工作流

### 1. 任务派发、审查与闭环

每个写代码的任务默认在独立 worktree（分支 `crew/<ID>`）中隔离运行；也支持只读任务（`--readonly`）、仓库外目录（`--dir`）与 GPU 分配（`--gpu`，重叠自动提醒）。
只读任务的开工包写明能写哪些文件；任务卡要求写到范围以外、又没有特许的，执行者写进自己的报告并注明原定文件名，由上级归档。

```mermaid
flowchart TD
    New["1. crew new 填写任务卡 (目标 / 范围与边界 / 完成标准)"]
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
# 填好 tasks/D1.md 的议题、要产出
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
<summary><b>1. 做研究的项目：可选扩展 <code>crew-research</code></b></summary>

在项目里运行 `crew method crew-research` 启用。以后 `crew help` 末尾多出它的命令，任务卡多一节“方向”。细则见 `skills/crew-research/SKILL.md`。

- **方向（`directions/F1.md`）**：一件说不通的怪事一页（盯哪个数、当前猜测、试过什么、用户评价），最多同时开 3 个；启停由用户决定（`--by U编号`）。研究任务挂在一条猜测上，写清两种结果各自接着做什么，否则不让 `spawn`；`close` 时结果自动写进方向页。同一方向连续两次没有答案就停下派单，挑一好一坏两份录像来问你。
- **实验总表（`EXPERIMENTS.md`）**：在协作目录里建这个文件才启用。实验报告开头填“实验登记”，缺项不让交付；`crew close` 自动写进总表和分页，被取代的旧行会标出来。
- **主线和本轮卡**：从目标里拆出待答问题，每一轮写清在回答哪一条、怎样算答完；连着几轮没推进会先拦一下，再不行就来问你。新启用的项目默认不强制，`crew round --require on` 打开。
- **叩门人和守门者**：叩门人提想法，守门者只判不提，两个不能是同一个会话。流程在技能 `research-idea`。

停用：`crew method 无 --by U编号`。已有的方向、实验、裁决记录都留着，能查不能改。扩展被移走、装坏了，`crew status` 会报，普通任务照常；挂在它规矩下的任务等它装回来，或者决定不要了再按普通任务交。别的研究方法也能这样接，约定见 `references/method.md`。

</details>

<details>
<summary><b>2. 保留任务，原位轮换会话（<code>crew rotate</code>）</b></summary>

详细操作见 `references/coord-rotate.md`。当子任务刚升任负责人写好路线，或 `crew status` 建议它轮换（试用提醒阈值：收发合计 ≥ 25、重写开工包或依据变更 ≥ 3、已关闭下级 ≥ 6，不会自动重启）时，可在保留原任务号、分支、授权和下级的前提下原位换新对话（不增加交付轮次）：

| 步骤 | 操作方 | 命令与核对事项 |
|---|---|---|
| 1. 发起 | 协调者或直属负责人 | `crew rotate T3` 取得轮换号（如 `R1`）；切换前可随时 `--cancel R1` |
| 2. 交接 | 原会话 | 记好用户决定、更新路线，写 1–20 行 `results/T3.progress.md`；确认无待写文件或后台作业后，带原开工包前缀运行 `crew rotate T3 --ready R1` 并停工 |
| 3. 切换 | 上级 | 目视确认原窗口无草稿/弹窗/用户输入后，在另一 pane 运行 `crew rotate T3 --switch R1` 终止旧进程并原位拉起新会话（启动失败可幂等重试；仅原 pane 已消失且同窗有邻格时可加 `--same-window` 补建） |
| 4. 接班 | 新会话 | 只读最新开工包与现状材料，带新前缀运行 `crew pending` 核对未决事项后执行 `crew rotate T3 --accept R1`，恢复消息投递 |

- **实例隔离**：子会话命令须按开工包带齐 `CREW_INSTANCE`、`CREW_DIR`、`CREW_TASK`，用于拦截旧实例迟到的 `crew` 操作（不隔离进程直接写文件）。

**主会话自己登记到期，新会话接管前不能派新活。** 要回答的问题变了（答完了，或方案定稿转执行）用 `crew rotate coord --due phase`；方向被纠正、在重走老路、要抛开现在的判断重新想，用 `--due rethink`。压缩、上下文用量、消息数、任务做完一批都不算。

- 登记后可以答疑、记账、关任务，用 `crew send --finish T3 "内容"` 通知在途任务收尾；不能建卡、派工、开讨论。取消交接、超时、重新绑定窗口都不会解除。
- 写好 `results/coord.progress.md` 后运行 `crew rotate coord --ready R1` 并结束本轮。窗口空下来后 crew 清空对话，新会话按接班说明里的完整前缀运行 `--accept R1`。
- **接手的先自己判断**：新会话从目标和你最近的原话出发，用 `crew rotate coord --focus "现在最该回答的问题"` 写下判断，之后才看到上一任对下一步的建议。
- **资源由主会话批**：下载、安装、训练、用卡、磁盘由它按能不能推进目标决定，用 `crew decide --self` 记账并标明不是你的原话；任务互相抢的也由它排。目标要大改、改硬约束、push 和对外发布、删别处的东西、花钱或用你的账号，才问你。

</details>

<details>
<summary><b>3. 历史怎么存，<code>crew store</code></b></summary>

新建的项目里，`crew.json` 只放还在办的和最近的决定；关闭的任务、答过的问题、结束的讨论各存成 `closed/` 下的一个小文件，由下一条会写状态的命令搬过去。查法不变：`crew status T3`、`crew spawn T3`（接着做）、`crew status --all` 都认得。

- `crew store` 看各有多少、数目对不对。
- 旧项目（以前建的，全在一份 `crew.json` 里）照常用，不会自动改。关闭的任务多了，`crew status` 会提一句；要换就由协调会话运行 `crew store split`，原来的 `crew.json` 在 `history/` 里留一份。几千个任务要搬一会儿，期间别的命令照常用，中途断了再运行一次就接着搬。
- `crew store join` 换回一整份。
- 不要手改 `closed/` 里的文件；别的程序读状态用 `crew status --json`（`references/interface.md`）。

关了 5,000 个任务时各条命令实际多快、哪些仍会随历史变慢，见 `DESIGN.md` 的“规模实测”。

</details>

---

## 命令速查

### 协调会话（标 `*` 的命令，路线负责人也可对自己的下级 `<负责人>-1…` 使用）

| 命令 | 作用 |
|---|---|
| `crew init <协作目录> [--pane %编号] [--repo 仓库] [--base 分支] [--ledger 文件,…]` | 在当前 tmux 窗口登记协调会话；`--ledger` 登记外部决定记录供 `done` 核对原话 |
| `crew new <ID> <标题> [--needs T1,…] [--discuss]` * | 按模板新建任务卡并登记；`--needs` 写前置任务，没完成不让派；`--discuss` 为讨论组议题卡 |
| `crew relate <ID> add\|remove needs\|supersedes <另一个ID> [--scope "取代哪部分"] [--reason "…"]` * | 增减前置，或记下谁取代了谁 |
| `crew spawn <ID> <claude\|codex\|agy> [--readonly \| --dir 目录 \| --clean] [--gpu 0,1] [--allow U3,…\|无] [--kind 类型] [--of 被审任务] [--why 理由] [--model 模型] [--effort 级别] [--lead]` * | 校验任务卡、准备 worktree 并在新窗口启动子会话；`--clean` 用于独立构思、盲评、重新分析，只给任务卡和卡里列的材料；`--kind` 可以不写，写了就按类型补型号和档位，和表里不同只提醒，`--why` 记一句原因，审查用 `--of` 指明审谁（`T5-rev` 这样的编号会自动认）；`--allow` 指定携带的账本授权（未写时自动带 `decide --card` 绑定的条目，负责人给下级分 GPU 必写）；`--lead` 设为负责人 |
| `crew decide --self "批了什么" --scope "量、时长、位置；推进哪个问题" [--under U3]` | 主会话自己批资源并记账，标明不是用户原话；`--under` 写依据用户哪条委托，连同范围一起发给执行者，委托收回后一起失效 |
| `crew decide --check [--json]` / `--reindex U3 --from ledger\|state --expect 摘要` | 账本和 `crew.json` 逐条核对；看清哪边对以后补另一边（补只有协调会话能用） |
| `crew method [<技能名或目录>\|无] [--by U3]` | 看、启用、换掉或停用研究方法。默认没有；启用不用写 `--by`，换掉和停用要写用户哪句话定的（约定见 `references/method.md`） |
| `crew store [split\|join\|backup <新目录>]` | 看历史怎么存、有多少；换存法；整个协作目录备份一份 |
| `crew lead <ID> [--off]` | 将任务升为路线负责人，或撤销（下级与待批申请转回协调会话） |
| `crew rotate coord [--due phase\|rethink]` / `crew rotate <ID>` * | 协调会话自轮换，或保留任务在原 pane 轮换子会话（含 `--ready / --switch / --accept / --cancel`，协调会话接班后 `--focus`） |
| `crew rebrief <ID>` * | 按最新规则重写运行中任务的开工包，并通知其重读；被收回的授权一起卸下，开工后变过的前置记成已核对 |
| `crew name <ID> [短名]` * | 改窗口名里的短名（窗口叫“任务号-短名”，2 到 6 个汉字，说它在做什么）；不写短名就按任务卡的“窗口名”或标题重取。任务自己也能改自己的，讨论组编号则全体成员一起改 |
| `crew reopen <ID> <原因>` * | 打回交付，保存旧报告并将原因发回原窗口 |
| `crew close <ID> [--result completed\|aborted] [--reason "…"] [--keep-window] [--archive]` * | 关闭任务 pane、记录恢复命令、归档结论到 `results/INDEX.md`；交付过的记为已完成，没交付的记为已中止；`--result` 也用来补记旧版关的任务；启动断在别的主机或容器里、这里判断不了的，核实后用 `--reason` 放掉；`--archive` 将已结束路线从 `PROJECT.md` 移入 `history/routes.md` |
| `crew discuss <ID> --members 平台[:模型[/effort]],… [--rounds 2]` | 启动多模型讨论组；Codex 成员没写的型号和档位按分工表补 |
| `crew discuss <ID> --approve \| --reject <原因> \| --escalate <原因>` * | 批准、驳回下级的讨论组申请，或上报给协调会话 |
| `crew discuss <ID> --more <本轮要求>` | 给讨论加一轮（上限 5 轮，完结后重写总结）；“先定问法”讨论首次调用用于下发定好的问法并继续走 2 轮 |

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
| `crew status [<ID> \| --all]` | 全局总览：待用户决定的问题（置顶）、项目页提醒、没关闭的任务（带窗口短名）与讨论组、窗口状态、积压消息、轮换建议；“要处置”和“下一步”各一行。`--all` 连已关闭的一起列；`--json` 给程序读（`references/interface.md`）；给编号只看那一个（讨论连成员一起），已关闭的带恢复命令 |
| `crew log [<ID>] [--type …] [--after 编号] [--json \| --export 新文件]` / `--check` | 历史事件：看、筛、分批取、导出；`--check` 查断号和坏行 |
| `crew pending [ID]` | 查看当前身份或指定任务未处理的提问 `A`、用户问题 `Q`、交付和讨论审批 |
| `crew ask --user <问题> [--consent <同意句>]` | 登记需用户拍板的问题 `Q1…`（`crew status` 置顶），可附写全范围的同意句 |
| `crew decide <用户原话> --scope <范围> [--for Q1,…] [--no] [--card <ID>] [--replaces U1,…]` | 将用户原话逐字记入 `DECISIONS.md`（`U1…`）；`--for` 答复问题并通知提问者；`--no` 记不同意/暂缓；`--replaces` 写被这句话取代的旧决定，旧的和依据它的代批不能再当授权用；`--card` 将未启动任务卡中的 `U?` 填为该编号 |
| `crew decide --for Q1,… --as U3` | 将问题补挂到已有的 `U3` 决定上，不重复记账（仅协调会话可用） |
| `crew reply A1 "答复"` / `--resend` | 答复普通提问并销项；通知中断时加 `--resend` 重送 |
| `crew send <coord\|up\|ID> <消息>` | 向目标窗口发送一行消息（`up` 为直属上级；讨论组 ID 则广播给全体成员） |
| `crew send --resolve M12 [sent\|retry --attempt 1 --evidence "看到了什么"]` | 处置“不知道送到没有”的消息；只写编号是看详情 |
| `crew send --finish <ID> <消息>` | 主会话到期或交接准备期间，通知在途任务收尾或答疑 |
| `crew rules` | 打印当前身份的现行规则：任务是自己的开工包，协调会话是技能里它那一节加项目硬约束 |
| `crew skills [平台] [--grep 关键词]` | 查询各平台已安装的技能 |

### 研究扩展的命令（项目启用了 `crew-research` 才有）

| 命令 | 作用 |
|---|---|
| `crew direction` / `new <名称>` / `F1 --start\|--pause\|--stop --by U3` / `F1 --ask …` / `F1 --compare 猜2` | 看方向总表，建方向，凭用户决定启停，卡住时带一好一坏两份录像问用户，核对相近的已排除猜测 |
| `crew table` | 从已关闭实验的报告重新生成实验总表 |
| `crew mainline` / `crew round …` | 看主线；写、答完、对照本轮卡 |
| `crew spawn … --readonly --judge` / `crew judge …` / `crew rotate <ID> --sleep R1` | 派守门者，请它裁决或复议，没事让它休眠 |
| `crew decide … --case "F1 退回：内容"`、`--round 没变\|变了\|重评` | 把用户评价记进方向页；对照本轮卡 |

---

## 协作目录结构

```text
<协作目录>/
├── crew.json            运行状态：还在办的任务、前后依赖、窗口、待决问题、待发消息，和最近的决定
├── closed/              了结的记录，一份一个小文件（旧项目没有，都在 crew.json 里）
├── PROJECT.md           项目现状页：公共各节 + 每条路线一节（各自 ≤30 行）
├── DECISIONS.md         用户决定账本（U1, U2…）
├── tasks/               T1.md 任务卡 + T1.brief.md 生成的开工包
├── worktrees/           T1/ 独立代码工作树（分支 crew/T1）
├── results/             INDEX.md 结论索引；T1.md 交付报告；T1.progress.md 轮换快照；T1.r1.md 历史打回报告
├── discussions/D1/      讨论组各轮发言 r1-A.md… 及 summary.md
├── directions/、EXPERIMENTS.md、experiments/   研究扩展的方向页和实验总表，启用了才有
├── history/             已归档路线的项目页小节（routes.md）与历史快照
├── outbox/ & messages/  排队待投递消息与超长消息正文
├── rules/               压缩以后提醒过谁、看过没有
├── conflicts/           文件被别人同时改过、没写进去的那份内容（平时没有）
└── log.jsonl            全量消息与事件日志，用 crew log 看
```

---

## 升级、退回旧版、备份

**升级**　`git pull`。在用的项目不用动：旧的任务卡、报告、开工包照认；用过方向、守门者、实验总表或本轮卡的，自动按 `crew-research` 处理，规矩和以前一样。已经在跑的会话下一条命令起就用新版，最好挑没有会话正在交接、没有待发消息的时候更新（`crew status` 看得到）。

**退回旧版**
1. 建项目时就分开存的，或运行过 `crew store split` 的，先用新版运行 `crew store join`。忘了也不会写坏：旧版读不了，会直接报错。研究方向试过 10 次以上的，旧版只数得到最近 10 次，全部记录仍在方向页和日志里。
2. 看 `crew status`，等没送到的消息都送完、“要处置”里没有事再切。旧版看不到新版排着的消息，也不会送；消息不会丢，换回新版才接着送。
3. 切回旧版：v2 之前的版本在 `crewv1` 分支，运行 `git switch crewv1`；要回到新版用 `git switch main`。
4. 用新模板写、还没派出的任务卡和还没交付的报告，旧版会拦下并列出缺哪几节，补上就能接着做。

**备份**　`crew store backup <新目录>`，会话正在干活也能做，出来的是同一时刻的完整一份：先不拦别人复制一遍，再短暂拿住状态锁补上这期间变过的。不要边用边直接 `cp`：复制到一半时正好有任务搬进 `closed/`，备份里可能两边都没有它。`worktrees/` 不在备份里，代码以 git 分支为准。
恢复：停掉会用到这个协作目录的 crew 命令，把现在的目录改个名字留着，再把备份复制回原来的位置（里面记的是绝对路径）。

---

## 使用前须知

- **子会话默认以免确认模式运行**（Claude `--dangerously-skip-permissions`、Codex `--dangerously-bypass-approvals-and-sandbox`、agy `--dangerously-skip-permissions`），可直接改文件、跑命令。
- 默认禁止 push、下载、安装、训练、用 GPU、改工作目录外文件与全局配置、`tmux kill-server`——但**这些只是开工包里的文字约束**，依赖模型自觉遵守，无底层沙箱拦截。请仅在允许 agent 自主操作的机器与仓库上使用。
- 每启动一个子会话或讨论组成员，均会消耗对应平台的模型额度。

---

## 文档导航与测试

- **文档**：
  - `SKILL.md`：给 agent 读的主规则（协调会话与子会话职责）。
  - `references/`：碰到那件事才读的手册——建项目（`coord-setup.md`）、派工（`coord-dispatch.md`）、审交付（`coord-review.md`）、模型匹配表（`models.md`）、讨论组（`coord-discuss.md`、`discuss.md`）、换会话（`coord-rotate.md`）；另有给程序读的接口（`interface.md`）和接研究方法的约定（`method.md`）。
  - `skills/`：可选技能，各自带说明。
  - `templates/`：项目页、任务卡、开工包、交付报告、讨论总结模板。
  - `DESIGN.md`：设计取舍、踩坑记录与真实端到端实测归档。
- **测试**：自测都在各自临时的 tmux 服务里跑，不碰你正在用的窗口。运行 `npm test` 先跑单元测试（`test/*.test.mjs`），再由 `test/run.sh` 并行跑命令行自测（`test/mechanics.sh` 分段模拟全部机制，`test/rotation-probe.mjs` 测轮换和唤醒，`test/coord-handoff.mjs` 测协调会话交接，`test/table.sh` 与 `test/table-faults.sh` 测实验总表及故障注入，`test/crash.mjs` 在提交的每一步之前杀掉进程再看结果，`test/phases.mjs`、`test/mail.mjs`、`test/ledger-cli.mjs`、`test/machine.mjs`、`test/method.mjs` 分别测任务状态、消息、账本、机器接口和换研究方法，`test/core-only.mjs` 测没有任何可选技能时的完整流程，另有派工类型和 HOME 隔离两项）。
  不在 `npm test` 里的：
  - `CREW_TEST_LAYOUT=single bash test/run.sh`：同样的命令行自测，换成旧项目的存法再跑一遍。
  - `node test/upgrade.mjs <旧提交>`：用旧版建项目、换成当前版本接着用、再退回旧版，看两头接不接得上。
  - `node test/scale.mjs`：固定在办的事，关掉 10 到 5,000 个任务，量各条命令的耗时和读写量。
  - `test/compare-store.mjs`：文件和 SQLite 两种存法的对照，要 Node 22.5 以上。

## 许可

MIT，见 `LICENSE`。
