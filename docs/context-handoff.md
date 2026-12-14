# YHWH 上下文压缩、交接与向量记忆

[English](context-handoff.en.md) · [项目记忆格式](project-memory.md) · [宿主验证](host-handoff.md)

## 目标和边界

让接手者能回答四个问题。用户要什么，哪些限制仍有效，已经看到了哪些证据，下一项未完成的验收是什么。前两阶段在宿主 JavaScript 层实现，默认保留原提示词和关键词检索。运行时无需安装 Lean、额外生成模型或向量服务，Windows 启动程序保持原状。

| 借鉴对象 | 采用的原则 | 在 YHWH 的边界 |
| --- | --- | --- |
| [Lean 4 的 cleanup](https://github.com/leanprover/lean4/blob/v4.36.0/src/Lean/Meta/Tactic/Cleanup.lean#L62-L81) 与[证明状态](https://lean-lang.org/doc/reference/latest/Tactic-Proofs/) | 从目标、强制保留项和依赖出发，显示未完成的子目标 | 依赖来自已知字段。自然语言中尚未表达的依赖不靠猜测删除。JS 断言不构成 Lean 证明 |
| [Claude Code 的上下文恢复](https://code.claude.com/docs/en/context-window#what-survives-compaction) | 持久规则按当前环境重建，工作资料按角色选择 | 原任务、范围、验收、最新用户约束留在宿主。向量召回不代替规则 |
| [Codex 的待处理输入](https://github.com/openai/codex/blob/rust-v0.177.4/codex-rs/core/src/compact_pending_input.rs) 与[快照应用](https://github.com/openai/codex/blob/rust-v0.177.4/codex-rs/core/src/compact_remote_v2_installation.rs) | 检查点与后到消息分开，检查是否可以复用 | 一次摘要、入库或模型请求都不能单独证明接收者已处理消息 |
| [Billion Context](https://github.com/ranxianglei/billion-context/blob/master/README.zh-CN.md) 和 [ACP Kernel](https://github.com/ranxianglei/acp-kernel/blob/master/DESIGN.md) | 按已消费区间增量压缩，保留回查路径，减少固定前缀变动 | 单次交接可逆去重，增量检查点仅覆盖连续确认的输入。跨代模型摘要和缓存收益仍待实测 |

## 状态归属

1. Kether 持有当前请求、授权和验收原文。Tifereth 负责调度、依赖、阶段和回收。协议沿用 v2。目标与验收由 `runAnchorSha256` 绑定，工作区、父运行、阶段、请求和结果摘要分别检查。工作区标识只代表位置，文件版本要另查。
2. 网关先运行 `prepareHandoff`，在依赖完成后才从账本调用 `collectHandoffResults`。原始结果合计超过 128 KiB 时仍需拆任务。结果校验在压缩前完成。不得用压缩后的字节数提高准入上限。
3. 原始结果留在现有账本。工作提示词、检查清单、长期知识分别派生。接收者只能使用已提供且在权限内的资料。缺少原文时停止依赖该原文的操作。不可将旧摘要当成原始证据。
4. 未验证、失败、缺少执行环境、无证据是不同事实。任务实现的 `completed` 不能替代检查的 `passed`。待宿主验证的依赖保留等待状态。验证仍须走原有检查收据、宿主证明、角色校验和审查流程。

## 角色策略

| 角色 | 必须保留 | 上游结果处理 |
| --- | --- | --- |
| Yesod | 目标、范围、约束、排除项、验收条件 | 原文 |
| Binah | 澄清问题、未决歧义、已确认的回答 | 原文 |
| Hod | 风险、复杂度、依赖及其依据 | 原文 |
| Malkuth → Chochmah | 观测、来源、局限、不确定性和证据 | 仅折叠完全相同的长文本。观测和来源两个数组独立保序 |
| Chochmah → 实施或审查 | 步骤 ID、依赖、读写范围、验收与验证计划 | 原文 |
| Chesed → Netzach | 文件变更、逐项检查、结果、证据、执行限制和未决项 | 检查状态与名称原样保留。可复用重复证据。仅供宿主列待办的视图不得下发验收 |
| Geburah | 独立审查包、完整差异、阻塞项、缺料和裁决 | 跳过压缩与记忆注入，继续执行审查包预算 |

## 向量长期记忆

人审核的 `.yhwh/memory/<id>.md` 是长期知识的来源。向量文件是可删除、可重建的本地索引。先校验项目、条目状态、版本及所有来源指纹，再对授权子集排序。只使用已确认且来源新鲜的知识。任务的所有来源路径都必须落在本次范围内。检索结果始终标记为不可信参考。

- 稀疏模式在本地从中英文词和子词构造向量，用于拼写变化和局部匹配。它不能保证找到同义词。
- 可选的多语种 E5 在本机将片段和查询编码成稠密向量。部署者另行提供离线模型和依赖。运行时不自动下载模型，不连接云端。
- 向量和关键词独立排序后融合。同条知识最多注入一次。Git 与项目记忆继续共享包含现有上下文在内的 8,192 字节额度，Git 优先、至多 4,096 字节，项目记忆至多五条。向量查询不会写入向量索引。
- 禁止自动接纳模型摘要、聊天原文、私有推理、原始工具日志或未验证结论。来源变化、条目撤销、编码器变更、索引损坏时不得信任旧命中。磁盘索引也可能泄露语义，请按源码的敏感程度处理，不要入库或随发布包分发。

## 开发与验收顺序

| 阶段 | 开发内容 | 放行条件 |
| --- | --- | --- |
| 一，已集成 | 单边交接、目标状态、字段依赖、可逆去重、影子测量、本地向量储存及混合检索 | 被选中的压缩视图能还原，必需字段一致，短样本回退，旧契约不变。损坏、撤销、过期、越界和中断用例通过 |
| 二，宿主接口已实现 | 在宿主记录已消费的序列号，冻结前缀并保存检查点。将新输入按序追加，维护各角色独立的窗口预算 | 压缩期间到达的新指令不丢失，重放先查收据，重复确认不会重复推进。目标、范围、模型或文件版本变化时旧检查点正确失效 |
| 三 | 多代工作片段、阶段摘要与长期知识分层，按引用回查。只对已消费材料试验模型摘要和后台预计算 | 从摘要定位原文，过期材料不得重新启用。对照实验统计模型开销、缓存命中、延迟、重复工具执行和任务成功率 |
| 四，已配置独立验证 | 检查必要项、全来源授权、字典还原和消息顺序，另测运行时隔离与性能 | 检查证明依赖中没有 `sorryAx`，用相同数据比对 JS 和形式规范。单独验证实际实现与外部执行证据 |

阶段二用父运行、目标锚点、工作区、阶段、发送者、接收者、模型和来源版本共同标识消息流。保存已确认序号、快照截止序号、来源摘要和未消费后缀。摘要生成只读取快照，安装时重查原前缀。发生分叉时废弃候选。回滚只影响派生视图，已发生的外部操作仍按原始收据核对。

上线前按角色、任务长度、语言和重复比例分组，对比原文、仅压缩、仅检索、组合四组。字节与实际模型 token 分开统计。检索报告相关条目召回、误召回和无答案样本。只要出现条件丢失、状态升级、证据不匹配或范围外注入，即停止试用并回退。先做本地回放，再做不改变输入的影子测量，最后由宿主选择启用。

## 使用方法

采用独立开关。安装现有 Node 依赖后，在源码仓库根目录用 PowerShell 7 运行。下文的 `$root` 是待检索项目的绝对 Git 根目录，可以与 YHWH 的源码根目录不同。下面的刷新命令会向指定项目写入私有索引。自动化测试使用隔离的临时 Git 仓库。

```powershell
$root = (Get-Location).Path
$tool = './payload/pi-dispatch/scripts/vector-memory.mjs'
node $tool status $root
node $tool refresh $root
node $tool search $root '上下文交接' hybrid
```

`status` 和 `search` 只读。只有宿主管理命令 `refresh` 和 `rebuild` 可发布向量文件。首次操作前在目标项目中忽略 `.yhwh/memory-index/`，不得忽略需要审查的 `.yhwh/memory/`。没有通过审核且来源新鲜的记录时，返回零条是正确行为。请先用 `project_memory` 的 `review` 和 `snapshot` 检查知识及来源。记录审核、修改和提交仍由项目原有流程管理。

| 宿主设置 | 默认 | 试用 |
| --- | --- | --- |
| `YHWH_HANDOFF_CONTEXT` | `off`，保留原文 | `shadow` 只测量。`compact` 在 JSON 还原一致且整份角色任务提示词至少减少 5% UTF-8 字节时启用 |
| `YHWH_HANDOFF_BUDGET` | 未设置，不增加窗口限制 | 静态 UTF-8 字节策略，示例见下方的角色预算 |
| `YHWH_MEMORY_MODE` | `keyword` | `hybrid` 合并关键词与向量。`vector` 仅使用合格的向量命中 |
| `YHWH_MEMORY_E5_MODEL` | 未设置，使用本地稀疏编码器 | 由宿主指定离线 E5 模型的绝对路径。切换编码器后应刷新索引 |

在启动新的网关进程前设置环境变量。未识别的模式回到默认值。任务只能选择已有组件。在 `task.context` 中放入单条 `TASK_COMPONENTS_JSON={"version":1,"components":["projectMemory"]}`。不选就不注入。`none`、探针、审查任务和没有合法范围的任务继续跳过。独立的 MCP `project_memory` 搜索在取得 `project-memory` 工作流收据后可加 `"retrieval":"hybrid"` 或 `"retrieval":"vector"`，只允许搜索有效知识。请求不能选择模型、指定索引路径或触发索引发布。

### 交接如何恢复

- [宿主检查](../payload/pi-dispatch/scripts/handoff-context.mjs)提供 `inspectHandoff({task,input,cwd,ledger})`。等待依赖时返回 `waiting`，不适用的路径返回 `full`。符合条件的检查视图标记为 `inspection`。视图带有来源契约、任务摘要、目标、范围、验收、未完成检查、保留字段和省略字段。`acceptanceVerified` 固定为 `false`。验收仍须有独立收据。
- 宿主清单从强制保留字段和当前目标做依赖闭包。检查依赖证据和文件变更，观测依赖来源、局限和证据，未决项依赖下一步。`restoreHandoff(view, options)` 重新读取账本并重算清单，只有完全一致才返回完整脱敏结果。更改任务、阶段、父运行、工作区、来源摘要或清单都必须重新检查。工作文件变化还需走已有的工件、差异和宿主证据校验。
- [任务编译器](../payload/pi-dispatch/scripts/task-packet-guidance.mjs)始终从完整结果制作工作提示词。合格的单条 v2 交接仅将指定字段中至少 64 字节的相同长文本放入字典。`UPSTREAM_VIEW_JSON` 的 `record` 在指定文本位置用 `{"ref":n}` 引用 `strings[n]`。填充字符、短文本和收益不足的候选被跳过。JSON 序列化、展开、角色校验、摘要和逐字段一致性检查在下发前完成。校验失败时停止使用不一致的资料。原始账本、检查状态、授权和幂等标识均不变。
- 影子与压缩模式可检查 Pi 返回的 `phaseTimings.handoffContext`。记录候选和选用字节数、原因、往返校验及未验证或失败检查等计数，不复制正文。统计覆盖角色任务包和角色指引，不包括运行时尾注、工具 schema、模型内部前缀和输出。

账本读取时仅脱敏一次，对同一份结果计算契约摘要。单条 v2 交接在进程内以弱引用关联整份投影的 SHA-256，不额外保存正文。准备视图时重新计算所有序列化字段的摘要，改动后拒绝使用。复制、反序列化和跨进程恢复的结果须重新检查脱敏内容与契约摘要。每次派发仍从当前账本核验来源和权限。

### 记忆如何更新和失效

1. [索引器](../payload/pi-dispatch/scripts/vector-memory-index.mjs)在脱敏后按 320 个 Unicode 码点切片，重叠 32 个码点，并附最多 96 个码点的标题和标签。每个分片用条目 ID、记录版本、偏移和内容绑定，记录版本覆盖全部来源指纹。每批最多 8 片。稀疏模式采用 NFKC、中文单字和双字片段、英文词和三字符片段，保留至多 192 个哈希特征并归一化。
2. `.yhwh/memory-index/vectors.local.json` 包含工作区摘要、当前清单摘要、编码器标识、维度、分片键、Float32 向量及完整性校验值。文件上限 8 MiB，不保存查询、知识正文或源文件原文。校验值用于发现损坏，不能证明内容可信。索引与机器路径绑定，不应跨工作树复制。一个工作树同时使用一份索引。
3. `refresh` 复用同一工作区和编码器下未变的分片。`rebuild` 强制重新编码。发布前持有项目索引锁，两次复核来源和磁盘版本。写入临时文件、同步并原子替换。非正常终止可能留下锁，需要核实拥有进程再处理。撤销、删除或修改来源后，旧索引不再用于命中。运行 `refresh` 移除失效行，包含最后一条被撤销的情况。在此之前旧向量可能仍在磁盘。
4. [查询器](../payload/pi-dispatch/scripts/vector-memory.mjs)先按有效性和授权范围过滤，再对合格资料排序。没有可用资料时跳过推理。异步编码结束后重查索引、来源及范围，计算每条知识最相关片段的余弦相似度。试验阈值为稀疏 0.14 和 E5 0.81。混合模式用 `Σ 1/(60 + 排名)` 融合两份排名，排名从 1 开始，平分按 ID 排序。没有达到阈值的结果时允许空集。索引缺失、过期、损坏、编码器或工作区不匹配时，`vector` 不返回命中，`hybrid` 仅从有效条目做关键词检索。`vectorState` 显示原因。知识文件自身无效会阻止本次向量读取，派发时跳过这项可选资料。
5. 可选的 [E5 编码器](../payload/pi-dispatch/scripts/memory-embeddings.mjs)使用 [multilingual-e5-small](https://huggingface.co/intfloat/multilingual-e5-small) 的 `query: ` 和 `passage: ` 前缀，在 CPU 上做均值池化及归一化。宿主自行提供 [固定 ONNX 版本](https://huggingface.co/Xenova/multilingual-e5-small/tree/761b726dd34fb83930e26aab4e9ac3899aa1fa78) 的 `config.json`、`tokenizer.json`、`tokenizer_config.json`、`special_tokens_map.json`、`onnx/model_quantized.onnx`。首次加载核对五个文件的 SHA-256。可选包 `@huggingface/transformers@4.3.2` 需在宿主 Node 模块路径可解析。仅使用本地文件，不自动下载。`status` 检查索引结构和来源，不证明模型可运行。请额外执行一次实际检索。

派发前先脱敏，再截取或拆分查询。关键词模式也在排名截断前按范围过滤。混合模式对多词英文查询忽略部分常用虚词。取消请求后停止等待并丢弃迟到的推理结果，底层本机推理可能继续占用资源直至完成。

回退时清除上述四个环境变量并启动新的网关进程，按需移除私有向量文件。保留 Markdown、检查收据和原始账本。普通查询不删除任何资料。

### 消息确认与增量检查点

[宿主交接接口](../payload/pi-dispatch/scripts/host-handoff-session.mjs)提供 `createStageHandoff(input, route, resume?)`，`input` 与 `stageSummary` 相同，`route` 含 `recipient`、`phaseIndex` 和 `model`。它重新校验传入的请求、候选工件、来源、授权和检查资料。宿主须主动重读文件及权限。路径摘要本身不能发现文件变化。也可向 [createHandoffStream](../payload/pi-dispatch/scripts/handoff-checkpoint.mjs) 传入同步函数，返回当前的 `parentRunId, runAnchorSha256, workspaceSha256, phaseIndex, sender, recipient, model, sourceSha256`。最后一项须覆盖任务、授权、范围与来源版本。每个消息流只有一个按序消费的接收者。

1. 先把原始事件写入宿主授权的追加日志，再 `append({sequence, requestId, text, openItems})`。序号从 1 连续增加。重复提交同一事件不改变状态。跳号、换正文或复用请求 ID 会被拒绝。`openItems` 是可选的未决项标识数组。由宿主标记失败、未验证或其他必须保留原文的事件。标记后，即使生成摘要也保留整段。
2. 调用 `await stream.reserveNext(compareAndSwap, {signal})`。存储回调接收 `{streamSha256, expectedHeadSha256, snapshot}`，按流原子比对旧头并持久化快照与新头，成功后才返回 `true`。旧头为 `null` 时只能新建。只有 `send` 允许宿主按原有授权尝试发送。`idle` 表示无待处理消息，`check-receipt` 表示先查收据。底层 `next()` 仅预留，绕过封装时必须在外部操作前自行完成原子保存。
3. 用 `recordReceipt({...ticket, status, receiptSha256})` 记录宿主核验过的观察，调用 `await stream.save(compareAndSwap)` 持久化。仅 `acknowledged` 推进已消费序号。`delivered` 不代表消费。超时或缺少证据记 `unknown`，可省略收据摘要。只有确认外部操作从未开始才能记 `not-delivered`，同一请求与正文再试时只增加尝试号。摘要不能证明收据真实，确认也不能提升验收状态。
4. `freeze()` 只给出上次检查点之后、已连续确认的区间，无新增时返回 `null`。宿主用上次摘要和该区间制作累积摘要，保存原文和新摘要后调用 `install(frozen, {summaryId, summarySha256})`，再 `save`。安装重查前缀与上个检查点。冻结后进入的消息，即使已经确认，也留在后缀。`context(summaryText)` 验证摘要 SHA-256，返回未决原文和完整后缀。`requiresSummary` 为真时先取回摘要，不能把缺失的摘要当空白。`pending()` 只列未确认的消息，`restoreMessage(event)` 可逐条核对原文。
5. 恢复时传入 `{events, snapshot, expectedHeadSha256}`。`events` 是从第一条到当前的完整授权日志，含保存期间后到的消息。`expectedHeadSha256` 必须来自独立可信的最新版本记录。冲突、保存回执丢失、写入中止或绑定改变时丢弃旧实例，核对最新记录与收据后恢复。不能直接把待验证快照里的哈希当成可信头。快照本身不含消息正文，未决标识与摘要引用仍应按敏感信息保管。

这些接口由宿主显式调用。网关不会自行生成摘要、落盘消息、派发或接受结果。外部副作用需要接收端幂等和可靠收据，协议本身不能保证远端恰好执行一次。

关闭网关时，[任务监视器](../payload/pi-dispatch/extensions/task-monitor.js)先停止接收新任务。如果候选结果仍在写入，宿主已用验证结果替换它，监视器会在同一超时限额内等待新版写入。写入失败或超时时要检查 `protectedResults` 和 `lossRisk`。进程可能仍持有唯一副本，此时不能将旧版写入成功视为可以安全清理。

### 按接收者分配预算

以下数字仅用于演示。启动新的试验网关前可设置影子模式。运行中的生产进程不需要变更。

```powershell
$env:YHWH_HANDOFF_CONTEXT = 'shadow'
$env:YHWH_HANDOFF_BUDGET = '{"unit":"utf8-bytes","window":48000,"system":4096,"tools":4096,"pending":2048,"authorization":1024,"output":8192,"overhead":256,"optional":4096,"roles":{"Chochmah":{"window":36000,"optional":2048},"Netzach":{"output":10240},"Geburah":{"optional":0}}}'
```

- [预算器](../payload/pi-dispatch/scripts/handoff-budget.mjs)取全局与角色窗口的较小值，减去系统、工具、未处理输入、授权、输出和额外封装预留。`roles` 允许分别设置 `window`、`output` 和 `optional`。`optional` 限制可恢复参考相对必需输入增加的用量。每种成本由宿主显式给出，`overhead` 默认 0。环境设置仅接受最多 8,192 字节的静态 UTF-8 字节策略，错误设置会阻止试验网关启动。
- 编程接口可传入 `handoffBudget`，指定 `unit: 'tokens'` 和同步可信的 `countTokens(text)`。Pi 对下发的完整用户输入计量，包含编辑器与实际检查说明。独立 Claude 审查包按原文计量。宿主对工具 schema、系统前缀和输出另留额度。字节数不能直接换算成模型 token。字典候选还须在计量单位上真实节省。
- `shadow` 保持原输入，即使超预算也只报告。`compact` 先尝试可逆去重，再根据需要整条移出可恢复参考。优先移出旧工具结果、已消费历史、低排名记忆、Git 参考，最后才处理可恢复摘要。网关只标记本次生成的 Git 与记忆行，任务文字无法声明可删除项。既有证据、目标、权限、禁令、失败、未验证检查和审查材料保持完整。`off` 禁用压缩与移除，显式设置的预算仍检查原包。
- `phaseTimings.handoffContext.budget` 包含 `original`、`required`、`projected`、`chosen`、`overBy` 和 `projectedOverBy`，不含正文。强制模式测量失败或必需材料超额时，在模型运行前返回 `HANDOFF_BUDGET_UNMEASURED` 或 `HANDOFF_BUDGET_EXCEEDED`。修正计量或拆分任务，保留完整证据。清除预算设置即可恢复原有准入方式。

## 开发与 CI 的独立验证

日常派发、交接、安装和普通测试都无需 Lean 或 Lake。以下步骤用于源码仓库的开发与验证。准备独立的 [Lean 4.36.0 工具链](https://github.com/leanprover/lean4/releases/tag/v4.36.0) 后，在仓库根目录运行。脚本只用已有二进制，在临时目录编译并清理，不下载依赖。若 `PATH` 中没有独立工具链，可给 `node proofs/check.mjs` 追加已经解压的 `bin/lean` 或 `bin/lean.exe` 的绝对路径。

```powershell
node proofs/check.mjs
node --test payload/pi-dispatch/tests/handoff-isolation.test.mjs
node payload/pi-dispatch/tests/handoff-performance.mjs --budget
```

### 形式模型与实现对照

- `proofs/Handoff.lean` 证明必要字段及依赖保留、消息确认幂等、检查点边界、未决原文与后到后缀、归一化路径的全来源授权、字典往返和两个窗口上限。可单独运行 `lean -DwarningAsError=true proofs/Handoff.lean`。模型假设宿主提供正确的依赖、计量、授权和收据。
- `proofs/Replay.lean` 读取已编译的模块，检查每条定理的公理依赖，拒绝项目新增公理或传递依赖 `sorryAx`。`proofs/check.mjs` 检查编译器版本，核对 16 条具名定理和 834 组对照。0 至 6 条消息覆盖 769 种未决项与冻结位置，重启前后都核对原文和未确认后缀，另有 42 种确认顺序。`proofs/vectors.json` 让 Lean 与 JS 使用相同的 8 组字节预算、10 组路径范围和 5 组字典位置。
- 断言只针对结构模型和上述有限对照。文件规范化、实际访问权、索引新鲜度、摘要真实性和外部操作仍须独立验证。`tests/fixture-scope-vectors.json` 另供运行时路径语法检查，收据和可信头由测试夹具提供。
- [隔离测试](../payload/pi-dispatch/tests/handoff-isolation.test.mjs)用空 `PATH` 启动一次性 Node 进程，禁止读取证明目录和创建子进程，并在导入运行时前记录进程调用尝试。它实际编译 36 个 Pi 输入和 6 个 Claude 审查包，另做一次增量交接。必须观察到零次子进程尝试。测试不会向模型发送请求。

### 性能回归

[提示词基准](../payload/pi-dispatch/tests/handoff-performance.mjs)只计时 `prepareRoleWorkerTaskPrompt`。在同样输入下轮换 `off`、`shadow` 和 `compact`。`--budget` 同时测量启用与停用静态字节预算的版本，报告 P50 差值。样本包括 1 份仓库历史结果、2 份重复实施与调查证据、121,643 字节的尺寸对照，以及各 130,560 字节的重复和非重复材料。尺寸指脱敏账本投影，独立测试覆盖原始 128 KiB 准入上限及超出 1 字节的拒绝行为。

每个组合预热 30 次，实测 3 轮，每轮 120 次。JSON 记录环境、样本数、P50、P95、各轮 P95 和选用字节。计时保留垃圾回收与调度抖动，排除夹具、校验断言、指纹、检索、模型和 Lean。仅当至少两轮 P95 超过 5 ms 时发出 CI 提示。固定硬件复测可加 `--enforce` 以便超标返回非零状态。语义不一致始终失败。5 ms 只是单机提示词编译的初始目标。对比时保持 Node 版本、硬件和负载相近。

[记忆基准](../payload/pi-dispatch/tests/handoff-memory-performance.mjs)使用临时 Git 仓库，单列两个文件的来源指纹、首次编码、热编码、含来源复核的向量查询与索引复用。第一次编码包括离线模型首次加载，未清空操作系统文件缓存。未变时应复用 12 个分片，改动一条后应只重新编码 1 个。查询时间已包含相关复核和编码，不要重复相加。未调用外部模型，提供商延迟留空。

```powershell
node payload/pi-dispatch/tests/handoff-memory-performance.mjs
# 可选。配置上文的本地 E5 模型和依赖后另起进程
node payload/pi-dispatch/tests/handoff-memory-performance.mjs --e5
```

### 持续集成

`.github/workflows/handoff.yml` 对主分支推送与拉取请求使用同一组[路径过滤条件](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#onpushpull_requestpull_request_targetpathspaths-ignore)，覆盖证明、协议、提示词、角色预算、权限、检索和共享样本，也支持手动运行。两个任务均使用 Node 22.23.1。形式验证任务单独下载并校验固定 Linux 工具链的 SHA-256，再离线验算。提示词任务在安装项目依赖前完成隔离检查和测量，输出摘要并保留 7 天 JSON，随后按锁文件安装依赖并运行集成回归。原有 Windows 工作流独立运行。本地复现不能替代 GitHub 托管执行记录。

## 可复现的验收与后续决策

```powershell
Set-Location ./payload/pi-dispatch
node --test --test-concurrency=1 tests/handoff-context.test.mjs tests/handoff-budget.test.mjs tests/handoff-checkpoint.test.mjs tests/context-host-budget.test.mjs tests/context-host-memory.test.mjs tests/context-integration.test.mjs tests/vector-memory.test.mjs tests/vector-memory-gateway.test.mjs tests/vector-memory-consistency.test.mjs
node tests/handoff-context-benchmark.mjs
# 可选。宿主另备 js-tiktoken@1.0.21
node tests/handoff-context-benchmark.mjs --tokens
node --test tests/handoff-budget-tokens.mjs
# 可选。使用临时 SQLite 数据库
node --test tests/handoff-checkpoint-sqlite.mjs
# 可选。宿主另备 E5 模型与 Transformers.js
node --test tests/vector-memory-e5.mjs
```

可选的 SQLite 演练仅在临时目录中运行。需要提供 `node:sqlite` 的 Node 版本。四个进程分别尝试首次预留、确认未投递后的重试和后到消息，逐轮检查只有一方取得发送正文。网关运行不要求 SQLite。

下表是使用同一组合方式对照的 [8 组离线回放](../payload/pi-dispatch/tests/handoff-context-benchmark.mjs)。第一组采用仓库保存的 Chesed 结果，外围任务和 v2 契约重建。其余均为合成样本。`o200k_base` 只是同一标尺，不代表实际提供商用量，不能据此承诺线上节省比例。

| 样本 | UTF-8 字节，原文 → 选用 | 估算 token，原文 → 选用 |
| --- | ---: | ---: |
| 历史实施结果 | 7,048 → 7,048 | 1,605 → 1,605 |
| 短交接 | 5,370 → 5,370 | 1,292 → 1,292 |
| 收益不足 | 5,876 → 5,876 | 1,410 → 1,410 |
| 长空格 | 7,620 → 7,620 | 1,372 → 1,372 |
| 分隔线 | 7,220 → 7,220 | 1,374 → 1,374 |
| 高重复实施 | 14,892 → 8,158 | 4,870 → 2,290 |
| 高重复调查 | 12,705 → 8,284 | 4,031 → 2,328 |
| 普通英文重复 | 6,360 → 6,025 | 1,480 → 1,444 |

[离线 E5 测试](../payload/pi-dispatch/tests/vector-memory-e5.mjs)在 5 条英文合成知识上测试 5 道相关中文问题，目标均排第一。2 道无关问题均无结果。另验证新进程读取和真实任务组件组装。样例用于调试阈值，不能作为独立评测。256 条短知识的稀疏索引压力试验中，第二次刷新复用 256 条且未重写，超出 8 MiB 的构建未替换旧文件。

固定阈值后另测 10 条英文知识和 14 个中文查询，仍使用合成场景。10 个有指定目标的查询中，9 个首位正确，10 个在前五位找到目标。4 个无关问题均无命中。10 个相关问题共返回 18 个候选，包含 8 个非指定目标。补丁基线问题将“知识来源新鲜度”排在“冻结工件”之前。因此接手者仍须检查证据和工件版本。小样本不能代表真实项目中的效果。

### 试用放行建议

建议先收集每条支持路径至少 30 个非合成、有授权的回放样本。独立留出检索题，覆盖跨语言、近义误召回、无答案和撤销。先确认关键字段保留率 100%、越界注入和无证据状态升级均为 0。比较可验收完成率、真实输入及缓存 token、检索 Recall@5、无答案误召回率、重复工具次数、P50 和 P95 延迟。只有节省收益覆盖摘要及检索成本、质量不退化，才讨论修改默认设置。
