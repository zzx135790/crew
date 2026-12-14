# crew

协调会话在 tmux 里启动 Claude / Codex / agy 子会话去干活；理解回执、提问、交付都自动回到协调窗口；你在 tmux 里切窗口就能看每个会话、直接插话。

设计和实测记录：`DESIGN.md`。agent 用法：`SKILL.md`。

## 使用前须知

- 子会话以免确认模式启动（Claude `--dangerously-skip-permissions`、Codex 和 agy 的同类模式），能直接执行命令、改文件。禁止事项只写在开工包里，靠模型自己遵守，没有工具拦截。只在你愿意让 agent 自主操作的机器和仓库上用。
- `references/models.md` 是作者账号上的模型配置和经验（Codex 一律 `gpt-6.3-astra` 等）。先按你自己能用的模型改它，协调会话派任务时按它选型号。

## 安装

依赖：tmux、git、node ≥ 18，以及至少一个 agent 平台（Claude Code、Codex 或 agy）。

```bash
git clone <仓库地址> ~/code/crew
cd ~/code/crew && ./install.sh
crew help
```

`install.sh` 只建软链接，不复制文件：
- 命令：`~/.local/bin/crew`
- 技能：`~/.agents/skills/crew`，装了 Claude Code 时加 `~/.claude/skills/crew`，装了 Codex 时加 `~/.codex/skills/crew`

已有同名的真实文件或目录不会被覆盖。更新用 `git pull`，不用重装；卸载用 `./install.sh --uninstall`。

`references/models.md` 里的可用模型清单是在原机器上核实的，换机器后先确认各平台能用哪些模型（`agy models`、Codex 的模型列表），不一致时以新机器为准。

## 试用

```bash
tmux new -s myproj                     # 窗口 0
claude   # 或 codex / agy，作为协调会话
```

然后对协调会话说：“用 crew 管理这个项目，协作目录放 `<仓库>-crew`”。它会：

1. `crew init <协作目录> --repo <仓库>`，填 PROJECT.md；
2. 每个任务 `crew new` + 填卡 + `crew spawn T1 codex`；
3. 收到交付后审查，`crew close` 或 `crew reopen`。

派任务前，协调会话会用 `crew skills` 看各平台装了哪些技能，按技能选平台，并写进任务卡的“技能”节。

你这边：`Ctrl-b w` 列出所有窗口，选中就能看；`crew status` 看总览。

## 文件

```
<协作目录>/
  crew.json            状态（tmux 会话、协调窗口、各任务）
  PROJECT.md           项目页
  tasks/T1.md          任务卡（协调会话写）
  tasks/T1.brief.md    开工包（spawn 生成）
  results/T1.md        交付报告；T1.progress.md 进度快照
  worktrees/T1/        任务 worktree（分支 crew/T1）
  discussions/D1/      讨论组各轮发言 r1-A.md …，以及 summary.md
  outbox/              待送消息
  log.jsonl            所有消息和事件
```

## 测试

`npm test`：截屏解析单测 + 机制自测（`test/mechanics.sh`，用 bash 代替 agent，不耗额度，覆盖 spawn、done 检查、依据变更提醒、打回存档、接续 spawn、GPU 提醒、讨论组轮次推进与总结）。端到端测试于 2026-12-02 用临时仓库手动跑过：Codex 写代码 → 回执 → 交付 → 打回 → 再交付；agy 只读任务 → 交付。第三轮（同日）补测：Claude 子会话写代码 → 回执 → 交付 → 打回（上一轮报告存为 T1.r1.md）→ 再交付 → close 得到可用的 `claude -r <ID>`；agy 子会话忙时经 `crew send` 收到消息，在当前这一轮内处理。

## 许可

MIT，见 `LICENSE`。
