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

1. **优先续接合格原执行者**：先核对母 Item、在途工作（`orca bot work list`）与工作区。目标、岗位、阶段、写集、权限和配置均匹配时续接原执行者（已结束 Worker 通过 `orca orchestration send --to dispatch:<id> --item <n>` 续接；专职 Bot 续接原项目会话）。已完成工作不重复做，仍有活跃执行者时不另起副本。
2. **优先专职 Bot（支持跨平台同配置直连）**：新工作优先交由对应专职 Bot 承担，不因目标引擎与对方 `bot.json` 默认引擎不同就直接退化为泛化 Worker；独立审查或独立 QA 直接开启全新上下文：
   - **复用匹配会话**：先查 `orca bot chats --bot <name> --json`（排除 Home、已关闭或无关会话）并用 `runtime_inspect.py inspect --session <id>` 核对四项一致，一致则直接续接。
   - **默认引擎一致**：对方 `orca bot list` 默认引擎与目标一致时，直接 `orca orchestration send --to bot:<name> --chat new --type question|handoff`。
   - **默认引擎不同（跨平台开专职 Bot 对话）**：不修改对方 `bot.json` 默认设置，先用 `orca worktree show --worktree 'name:<Bot名>' --json` 确认 `botOwned: true` 并获取其目录 `folder:<id>`，再用 `orca agent launch --agent <agent> --worktree folder:<id> --model <launch-model> [--effort <effort>] --surface chat --json` 在该专职 Bot 目录下拉起目标平台新会话（其中 Antigravity 传复合 `<model>-<effort>`、不传 `--effort`，Codex/Claude 传 `--model` 与 `--effort`），随后通过 `orca orchestration send --to bot:<name> --chat <新sessionId> --type question|handoff` 下发正式交接；阶段结束后按需 `orca bot chats close <id> --bot <name>` 归档。
3. **按需 Worker 补位**：仅在需要独立新 Git worktree 写隔离（`--worktree new-child`）、同岗位并发多实例、远端主机（`--on <server>`）、专职岗位缺失/不可用、存在独立性冲突（如架构师参与了实现），或 Owner 明确指定时，记录依据后通过 `orca orchestration worker-start` 启动满足同等约束的 Worker 补位。
4. **禁止绕过保护**：Owner 暂停、provider 熔断、投递状态不明或未确认原执行者停写时，禁止换人或新建会话绕过。

## Orca 原生协作与交接

- **单一状态源与本地黑板**：用 Orca 母 Item 做高层状态与 Owner 审批锚点；多阶段方案、进度索引、批次基线与调试脚本/日志统一落在仓库外唯一任务目录（`status.md`、`plan.md`、`batches/`、`debug/`），不另建状态库、不污染业务仓库。
- **精简交接**：跨 Bot 用 `orca orchestration send --to bot:<name> --chat <id|new> --type question|handoff`（需原路回复用 `question`，独立承接用 `handoff`；跨平台场景下 `<id>` 为上面 `agent launch` 返回的 `sessionId`）。交接正文保持精简，只写母 Item、岗位与阶段、目标工作区/写集、预期四项配置以及本地任务目录路径指针（`status.md` / `plan.md` / `baseline.md`），不粘贴长段聊天历史，也不发空探针消息。
- **Worker 派发**：使用 `orca orchestration worker-start --item <n> --worktree <selector> --agent <agent> --model <model> --effort <effort> --spec-file <path>`，由 Orca 原生管理生命周期、工作树与运行配置。
- **原路回报**：跨 Bot 用 `orca orchestration reply --id <msg>`，Worker 用 `worker_done`（含结论、变更路径、测试命令与真实结果、未测项与剩余风险）。普通 `status` 不唤醒等待方；同一消息只执行一次，投递结果不明先查原记录再决定，不盲目重发。
