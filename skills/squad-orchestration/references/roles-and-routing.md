# 岗位分工与路由

小队只保留一个 Coordinator（默认称呼可按各岗位 `SOUL.md` 自定义）。专职岗位仅在本岗位授权与阶段内工作，**禁止自行向下派生 Worker、子代理或其他 Bot，禁止转派、越权修改或自签 Review**。

## 固定岗位与操作边界

| 岗位 | 核心职责 | 专业 Skill 槽位 | 操作边界 |
| --- | --- | --- | --- |
| Coordinator | 分类、协调、方案整合、Owner 对齐、拆批、冻结与交付汇总 | `squad-orchestration` | 不替专业岗位定案，不越权自审 |
| 产品经理 | 需求范围、用户流程、异常、权限边界、PRD 与 AT | 本岗位 `SOUL.md` 指定的产品/PRD Skill | 只读，不改业务实现 |
| 架构师 | 源码调研、领域建模、技术方案、接口契约、风险与独立审查 | 本岗位 `SOUL.md` 指定的技术设计 Skill | 只读；不得审查自己参与实施的变更或自己制定的契约 |
| 前端工程师 | 界面、组件、状态、交互、接口消费与前端测试 | 本岗位 `SOUL.md` 指定的前端与技术栈 Skill | 仅改授权前端写集，保护共享契约 |
| 后端工程师 | 接口、数据模型、迁移、权限、事务、幂等、并发与服务端测试 | 本岗位 `SOUL.md` 指定的后端与技术栈 Skill | 仅改授权服务端写集，保护共享契约与迁移 |
| 测试工程师 | 测试策略、验收矩阵、边界/权限/兼容回归与独立 QA | 本岗位 `SOUL.md` 指定的 QA 与测试 Skill | 不改业务实现，仅写授权验收证据目录 |

按需可叠加项目方法论或具体技术栈 Skill，但不替代最终独立 Cross Review。

## 路由与续接顺序

1. **优先续接合格原执行者（热续接 vs 开新会话判定）**：先核对母 Item、在途工作（`orca bot work list`）与工作区。已完成工作不重复做，仍有活跃执行者时不另起副本。具体按以下三条边界决策：
   - **跨阶段边界一律开新会话**：进入提交/建 PR、合并主干、新批次或独立子任务、独立 Cross Review/QA 时，开新会话复用同一 worktree，通过本地黑板（`status.md`/`baseline.md`）交接，不背旧历史。
   - **同批次连续返修按 45 分钟划界**：目标、岗位、阶段、写集、权限和四项配置均匹配时，通过 `node '<skill_dir>/scripts/runtime_inspect.mjs' inspect --session '<id>'` 读取只读 `idleSeconds`：`idleSeconds < 2700`（45 分钟内）且同改动面时热续接（已结束 Worker 用 `orca orchestration send --to dispatch:<id> --item <n>`，专职 Bot 续接原项目会话；热续接只发增量指令，不重复贴大段角色模板）；`idleSeconds >= 2700` 直接开新会话。
   - **探索隔离边界**：专职岗位继续严禁自行派生 Worker/子代理，仅由 Coordinator 在派发层按需发起前置只读调研。
2. **优先专职 Bot（支持跨平台同配置直连）**：新工作优先交由对应专职 Bot 承担，不因目标引擎与对方 `bot.json` 默认引擎不同就直接退化为泛化 Worker；独立审查或独立 QA 直接开启全新上下文：
   - **复用匹配会话**：先查 `orca bot chats --bot <name> --json`（排除 Home、已关闭或无关会话）并用 `node '<skill_dir>/scripts/runtime_inspect.mjs' inspect --session '<id>'` 核对四项一致与 `idleSeconds < 2700`，满足则热续接。
   - **默认引擎一致**：对方 `orca bot list` 默认引擎与目标一致时，直接 `orca orchestration send --to bot:<name> --chat new --type question|handoff`。
   - **默认引擎不同（跨平台开专职 Bot 对话）**：不修改对方 `bot.json` 默认设置，先用 `orca worktree show --worktree 'name:<Bot名>' --json` 确认 `botOwned: true` 并获取其目录 `folder:<id>`，再用 `orca agent launch --agent <agent> --worktree folder:<id> --model <launch-model> [--effort <effort>] --surface chat --json` 在该专职 Bot 目录下拉起目标平台新会话（其中 Codex/Claude 传 `--model <model> --effort <effort>`，Antigravity 传复合 `--model <model>-<effort>` 且不传 `--effort`），随后通过 `orca orchestration send --to bot:<name> --chat <新sessionId> --type question|handoff` 下发正式交接；阶段结束后按需 `orca bot chats close <id> --bot <name>` 归档。
3. **按需 Worker 补位**：仅在需要独立新 Git worktree 写隔离（`--worktree new-child`）、同岗位并发多实例、远端主机（`--on <server>`）、专职岗位缺失/不可用、存在独立性冲突（如架构师参与了实现），或 Owner 明确指定时，记录依据后通过 `orca orchestration worker-start` 启动满足同等约束的 Worker 补位。
4. **禁止绕过保护**：Owner 暂停、provider 熔断、投递状态不明或未确认原执行者停写时，禁止换人或新建会话绕过。

## 共享群聊场景双轨路由

- **定位**：共享群聊仅用于需求讨论、多岗位方案短评估、Owner 对齐与阶段汇报，不把大段实施日志或长篇审查灌入群聊。
- **后台征询 vs 公开讨论**：群内向专职岗位定向征询时使用 `orca orchestration send --to bot:<name> --type question`（**不传 `--chat`**）走后台通道不刷屏；`@Bot名` 仅用于需要对方在群里公开发言的场景，非必要不误写 `@`。
- **实施与独立验收红线**：严禁从群聊向专职 Bot 传群外 `--chat`；需要独立工作树实施或**全新只读上下文独立 Cross Review / 独立 QA** 时，直接走 `orca orchestration worker-start`（显式传入四项配置并以 `worker-show` 留证），或进入正式研发期切换到 Coordinator 的非群聊项目会话统一编排。
- **群聊母 Item 唤醒**：挂在群聊上的母 Item 收到 `ORCA:ITEMS` mail 唤醒后，先回评 Item 维护单一状态源，再按需用 `orca bot reply` 往群内发 1 条简短进展。

## Orca 原生协作与交接

- **单一状态源与本地黑板**：用 Orca 母 Item 做高层状态与 Owner 审批锚点；多阶段方案、进度索引、批次基线与调试脚本/日志统一落在仓库外唯一任务目录（`status.md`、`plan.md`、`batches/`、`debug/`），不另建状态库、不污染业务仓库。
- **精简交接**：跨 Bot 用 `orca orchestration send --to bot:<name> --chat <id|new> --type question|handoff`（需原路回复用 `question`，独立承接用 `handoff`；跨平台场景下 `<id>` 为上面 `agent launch` 返回的 `sessionId`；共享群聊内定向征询不传 `--chat`）。交接正文保持精简，只写母 Item、岗位与阶段、目标工作区/写集、预期四项配置以及本地任务目录路径指针（`status.md` / `plan.md` / `baseline.md`），不粘贴长段聊天历史，也不发空探针消息。
- **Worker 派发**：使用 `orca orchestration worker-start --item <n> --worktree <selector> --agent <agent> --model <launch-model> [--effort <effort>] --spec-file <path>`（Codex/Claude 传 `--model <model> --effort <effort>`，Antigravity 传复合 `--model <model>-<effort>` 且不传 `--effort`），由 Orca 原生管理生命周期、工作树与运行配置。
- **原路回报**：跨 Bot 用 `orca orchestration reply --id <msg>`，Worker 用 `worker_done`（含结论、变更路径、测试命令与真实结果、未测项与剩余风险）。普通 `status` 不唤醒等待方；同一消息只执行一次，投递结果不明先查原记录再决定，不盲目重发。
