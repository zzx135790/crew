# 给程序读的状态和事件

两样都只读：自己不改状态、不写事件，也不带出规则卡。只有一个例外：上一条命令断在半路的，任何 crew 命令都会先替它补完（写齐那次提交、补登记已经开好的窗口），`rev` 和 `eventSeq` 会因此变大。标准输出只有数据。要改任何东西，走 crew 的命令，不要直接写 `crew.json`。

字段只增不改。改了某个字段的意思，`schemaVersion` 才加一；读到不认识的版本就停下。没有的值写 `null` 或空数组，不省略。

## `crew status --json`

默认只列没结束的任务，已结束的在 `counts` 里报个数；`--all` 全列；`crew status <ID> --json` 只看一个，多一项 `history`：以前每次启动的记录，每条都有 `starts`、`instance`、`result`（`completed` 或 `aborted`）、`reason`，旧版没记的是 `null`。讨论编号返回 `discussion` 和成员，正在启动的也能查，那时 `phase` 是 `launching`。

| 字段 | 内容 |
|---|---|
| `schemaVersion` `at` `dir` | 版本、读的时间、协作目录 |
| `rev` | 状态第几版，每提交一次加一。两次读到一样就是没变过 |
| `eventSeq` | 最后一条事件的编号，可以接着 `crew log --after` |
| `counts` | 各阶段各有几个任务 |
| `next` | 谁手上有什么：`askUser` 等用户定的问题，`answer` 等上级答复，`judge` 等裁决，`review` 已交付待审，`approve` 待批讨论，`ready` 前置齐了（派的时候还要核授权、任务卡和本轮卡，不保证一定派得出去），`waiting` 等前置 |
| `alerts` | 要处置的事：`{code, id, message, fix}`，见下 |
| `tasks` `discussions` | 见下 |
| `questions` `asks` | 还没答的。`text` 是原话 |
| `messages` | 还没送到的消息。`state`：`queued` 在排队，`sending` 正在打，`uncertain` 不知道打进去没有 |
| `method` `judge` | 研究方法由哪个技能提供（`null` 是内置的；`parts` 是登记时有哪几个文件，`content` 是它们的摘要），守门者是谁 |
| `directions` `judgments` | 研究方向（连停掉的）和还没答的裁决 |
| `coord` | 协调窗口还在不在、是否在换会话、这一轮在回答什么 |

`tasks[]` 里：

- `phase`：`pending` 待执行，`waiting` 等前置，`launching` 正在启动，`running` 执行中，`blocked` 阻塞（`why` 写等什么），`delivered` 已交付待审，`completed` 已完成，`aborted` 已中止，`unknown` 旧版关的、结果没记。
- `starts` 第几次启动，`instance` 这一次的编号，`rounds` 交付过几次。同一个任务接续后编号不同，旧编号发来的命令会被拒绝。
- `needs`、`neededBy`、`staleNeeds`（开工以后又变了的前置）、`supersedes`、`supersededBy`。
- `direction` 挂在哪个方向、验证哪条猜测（`{id, guess}`），`method` 按哪个技能的研究方法做的；不涉及就是 `null`。
- `grants` 启动时带的授权编号；`card`、`brief`、`report`、`progress` 是文件路径，文件不在就是 `null`。

`alerts[].code`：

| 代号 | 意思 |
|---|---|
| `uncertain-message` | 打到一半断了，不知道对方收没收到 |
| `message-stuck` | 对方窗口没了、换了人，或者里面没有在跑的 agent |
| `launch-unconfirmed` | 启动断在半路，没法确认窗口开没开：tmux 会话找不到，或者是别的主机、容器里发起的。核实以后用 `crew close <ID> --reason "怎么确认的"` 放掉 |
| `window-gone` | 没关闭的任务，窗口不在了 |
| `rotation-stuck` | 换会话没成 |
| `stale-dependency` | 开工以后前置被打回或接续。核对过不用改，`crew rebrief <ID>` 记下就不再报 |
| `prerequisite-stuck` | 前置已中止，或旧版关的没记结果，不会自己放行 |
| `grant-revoked` | 带着的授权已被用户收回，或没有同意，或代批所依据的那条不能用了。`crew rebrief <ID>` 卸掉 |
| `method-missing` | 提供研究方法的技能目录不在了，或者登记时有的文件少了，启动和交付会被拦住 |
| `ledger-mismatch` | `DECISIONS.md` 和 `crew.json` 对不上 |
| `write-conflict` | 有内容因为文件被别人同时改过，另存了一份没写进去 |
| `unfinished-commit` | 上次提交还没写齐，这次也没补上 |
| `event-gap` | `log.jsonl` 的末尾和 `crew.json` 记的对不上 |

## `crew log --json` 和 `--export 新文件`

每行一条：

```
{"schemaVersion":1,"seq":12,"type":"done","at":"…","actor":"T3","taskId":"T3","starts":1,"instance":"…","messageId":null,"line":40,"payload":{…}}
```

- `seq` 从 1 起，不断不重。旧版写的没有编号，是 `null`；`line` 是它在 `log.jsonl` 里的行号，两种都有。
- `payload` 是这类事件自己的内容，原样带出，不同类型不一样。
- 读不出来的行也占一条，`type` 是 `unreadable`，原文在 `payload.raw`。
- 接着往后读：`crew log --after <上次最后一条的 seq> --limit 200 --json`，取到空为止。
- `crew log --check` 查断号、重号和坏行，有问题时退出码是 1。
