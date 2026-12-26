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

## 路由与续接顺序（由 Coordinator `preflight` 统一驱动）

1. **先判阶段边界与在途状态**：先核对母 Item、在途工作（`orca bot work list`）与工作区。已完成工作不重复做，仍有活跃执行者时不另起副本。
   - **跨阶段边界一律开新会话**：进入提交/建 PR、合并主干、新批次或独立子任务、**L1 方案重构重写**、独立 Cross Review/QA 时，开新会话复用同一 worktree，通过本地黑板（`status.md`/`plan.md`/`baseline.md`）交接，不背旧历史。
   - **同批次连续返修按 45 分钟划界**：目标、岗位、阶段、写集与权限均匹配且为局部实现/测试修复时，对原会话执行 `preflight --target-bot '<Bot名>' --session '<sid>'`（已结束 Worker 则查 `inspect --session` 后走 `orca orchestration send --to dispatch:<id> --item <n>`）：
     - 返回 `HOT_RESUME`（四项一致、无 `resumeCursor` 漂移、非活跃且 `idleSeconds < 2700`）→ 直接发**精简增量指令**热续接，不贴角色模板与配置头，最大化延续前序 KV Cache；
     - 返回 `SEND_NEW` 或 `EXPLICIT_LAUNCH`（超时或旧会话配置漂移）→ 无缝按下方新开流程启动新会话。
   - **探索隔离边界**：专职岗位继续严禁自行派生 Worker/子代理，仅由 Coordinator 在派发层按需发起前置只读调研。
2. **优先专职 Bot（1 条 `preflight` 决定直发还是跨平台直连）**：新工作优先交由对应专职 Bot 承担，不因目标引擎与对方默认引擎不同就直接退化为泛化 Worker；独立审查或独立 QA 直接开启全新上下文。派发前执行 `node '<skill_dir>/scripts/runtime_inspect.mjs' preflight --target-bot '<Bot名>' [--effort high]`：
   - **`SEND_NEW`**（目标 Bot 默认四项与预期完全一致）：直接 `orca orchestration send --to bot:<name> --chat new --type question|handoff --body-file <path>` 正常派发。
   - **`EXPLICIT_LAUNCH`**（跨平台、换模型、轻量降 `high` 或目标 Bot 未固化默认 launch）：不修改对方默认设置，直接按 `preflight` 返回的 `dispatch.launchArgs` 执行 `orca agent launch ... --surface chat --json` 在该专职 Bot 目录拉起目标平台新会话，再用返回的 `sessionId` 执行 `orca orchestration send --to bot:<name> --chat <sessionId> --type question|handoff --body-file <path>` 正常派发；阶段结束后按需 `orca bot chats close <id> --bot <name>` 归档。
3. **按需 Worker 补位**：仅在需要独立新 Git worktree 写隔离（`--worktree new-child`）、同岗位并发多实例、远端主机（`--on <server>`）、专职岗位缺失/不可用、存在独立性冲突（如架构师参与了实现），或 Owner 明确指定时，记录依据后先跑 `preflight --target-worker [--effort high]`（远端主机直接显式传参并以 `worker-show` 留证），按返回的 `dispatch.workerStartArgs` 启动满足同等约束的 Worker 补位。
4. **禁止绕过保护**：Owner 暂停、provider 熔断、投递状态不明、候选会话处于活跃运行态或未确认原执行者停写时，禁止换人或新建会话绕过。

## 共享群聊场景双轨路由

- **定位**：共享群聊仅用于需求讨论、多岗位方案短评估、Owner 对齐与阶段汇报，不把大段实施日志或长篇审查灌入群聊。
- **后台征询 vs 公开讨论**：群内向专职岗位定向征询时使用 `orca orchestration send --to bot:<name> --type question`（**不传 `--chat`**）走后台通道不刷屏；`@Bot名` 仅用于需要对方在群里公开发言的场景，非必要不误写 `@`。
- **实施与独立验收红线**：严禁从群聊向专职 Bot 传群外 `--chat`；需要独立工作树实施或**全新只读上下文独立 Cross Review / 独立 QA** 时，直接走 `orca orchestration worker-start`（显式传入四项配置并以 `worker-show` 留证），或进入正式研发期切换到 Coordinator 的非群聊项目会话统一编排。
- **群聊母 Item 唤醒**：挂在群聊上的母 Item 收到 `ORCA:ITEMS` mail 唤醒后，先回评 Item 维护单一状态源，再按需用 `orca bot reply` 往群内发 1 条简短进展。

## Orca 原生协作与交接

- **单一状态源与本地黑板**：用 Orca 母 Item 做高层状态与 Owner 审批锚点；多阶段方案、进度索引、批次基线与调试脚本/日志统一落在仓库外唯一任务目录（`status.md`、`plan.md`、`batches/`、`debug/`），不另建状态库、不污染业务仓库。
- **干净极简交接（保护上下文与 KV Cache）**：跨 Bot 用 `orca orchestration send --to bot:<name> --chat <id|new> --type question|handoff`（需原路回复用 `question`，独立承接用 `handoff`）。交接正文只写母 Item、岗位与阶段、目标工作区/写集与本地任务目录路径指针（`status.md` / `plan.md` / `baseline.md`）；**严禁夹杂核验脚本命令、严禁发“只读配置探测”空探针消息、严禁粘贴长段聊天历史**。热续接仅发 5–10 行精准增量指令。
- **Worker 派发**：按 `preflight --target-worker` 产出的分引擎参数调用 `orca orchestration worker-start --item <n> --worktree <selector> ... --spec-file <path>`，由 Orca 原生管理生命周期、工作树与运行配置。
- **原路回报与签收验真**：跨 Bot 用 `orca orchestration reply --id <msg>`，Worker 用 `worker_done`（含结论、变更路径、测试命令与真实结果、未测项与剩余风险；**无需附运行配置摘要**）。高风险批次、独立 Cross Review 与独立 QA 签收前，由 Coordinator 本地执行 1 次只读 `runtime_inspect.mjs check --session <target_sid>`（或 `worker-show --json --full`）验真。普通 `status` 不唤醒等待方；同一消息只执行一次，投递结果不明先查原记录再决定，不盲目重发。
