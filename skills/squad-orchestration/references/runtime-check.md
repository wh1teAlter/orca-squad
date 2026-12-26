# 运行配置核验

本规范用于防止多引擎、多渠道、多账号环境下的静默切引擎、静默换渠道或模型/推理力度降级，同时**把全部核验收敛到 Coordinator 单侧**，让接收方（专职 Bot 与 Worker）零核验开销、零上下文污染、最大化保持 KV Cache 连续命中。

## 四项配置与一致性策略

每次跨岗位派发必须明确并核验以下四项实际生效值：

1. **`agent`**：Orca 运行引擎（如 `codex`、`antigravity`、`claude`）。
2. **`provider`**：底层提供方或账号路由（如 Codex 的 `model_provider`、Antigravity 的 `agy-login`、Claude 的账号路由）。
3. **`model`**：完整模型 ID，保留渠道前缀与后缀（如 `<channel>/<model-id>` 或官方模型 ID）。
4. **`effort`**：推理力度（如 `xhigh`、`high`、`medium`）。

**一致性策略（默认继承 + 轻量显式分档）：**
- **默认继承**：新派发、续接、重试、独立 Review 与 QA 默认继承发起主会话当前回合的四项实值。
- **Coordinator 轻量任务显式降 `effort` 至 `high` 授权规则**：
  - **硬前提**：仅允许在**新启 Worker**（`orca orchestration worker-start`）或**新拉专职会话**（`orca agent launch`）时显式降 `effort`（分引擎传参由 `preflight` 自动拼好：Codex/Claude 传 `--model <model> --effort high`，Antigravity 传复合 `--model <model>-high` 且不传 `--effort`）；**严禁自主更换 `agent`/`provider`/`model`**；**严禁对已有 `xhigh` 会话强塞 `high` 目标**。
  - **纯按风险与确定性划界（不按文件数）**：
    - **锁死原 `effort`**：方案/架构设计、公共契约、权限/安全/状态机/并发/迁移/核心规则引擎实现与排障、**所有独立 Cross Review 与高风险 QA**、Owner 显式指定的档位。
    - **允许显式降 `high`**：机械 Git 提交/推送/建 PR、无语义冲突的常规合并、按既有清单跑验证与证据落盘、已有明确行级方案的机械修改（格式化/改配置/同步文档）、只读信息定位。
  - **审计与升档**：轻量降档只需在 Coordinator 母 Item / `status.md` 记 1 行理由；执行中若发现超预期复杂度，接收方回报 Coordinator 改开原 `effort` 会话接手。
- **按岗显式定配**：仅当 Owner 明确指定某岗位使用固定引擎/模型（例如混编队形）时，在 `preflight` 中显式传入全部四项（`--agent`/`--provider`/`--model`/`--effort`）。
- **统一红线**：四项必须显式非空，禁止 `default`、`inherit`、`auto`、`unknown`、`null`、`none` 或自动路由；不符、缺证、账号冲突或目标 Bot 暂停立即 `BLOCK`，严禁静默降级、擅自换渠道或修改任何 Bot 的默认配置。
- **免检场景**：Owner 直接在当前会话交付的任务以当前会话为准；暂停、停止和原路故障回报不受配置门禁阻挡。

## 单侧核验模型（发前 Preflight + 干净派发 + 按需签收复核）

1. **派发前（Coordinator 必跑 1 条 `preflight`）**：
   - 派发专职 Bot（新开或热续接）或启动 Worker 前，Coordinator 在本地执行 1 条 `runtime_inspect.mjs preflight`（耗时约 ~50–350ms）：
     - 自动读取自身当前回合四项（或接收显式四项 / 轻量 `--effort high`）；
     - 校验本机活跃账号与默认 `provider`（账号层面冲突直接 `BLOCK`）；
     - 若传入拟热续接的 `--session`：校验工作区归属、非活跃运行态（防重派）、四项与 `resumeCursor`/`rollout` 一致性（直接拦截 `bot set` 后旧会话 `resumeCursor` 滞后漂移）及 `idleSeconds < 2700`；可续接返回 `HOT_RESUME`，过期/不符则无缝回退新开决策；
     - 新开专职 Bot 时核对 `profile-state.db` 中的默认 `agent` 与 `launch` 配置：全匹配返回 `SEND_NEW`，任意项不匹配或缺失则返回 `EXPLICIT_LAUNCH` 并直接输出精确 `orca agent launch` 参数；
     - 派发 Worker 时返回 `WORKER_START` 及精确分引擎 `worker-start` 参数。
2. **派发时（完全干净派发，接收方零核验）**：
   - 按 `preflight` 输出的 `dispatch` 参数正常派发业务消息（详见[岗位分工与路由](roles-and-routing.md)）。
   - **彻底废除**：禁止向接收方发送“只读配置探测”双 Pass 消息；禁止在交接正文中塞入核验脚本命令或要求接收方首回合执行 `runtime_inspect.mjs check` / 附配置摘要；不要求接收方首回合强制加载 `squad-orchestration`。接收方首轮直奔业务与黑板，最大化保留上下文预算与 KV Cache 前缀命中。
3. **签收前（Coordinator 按需单侧验真，零占用接收方）**：
   - **高风险批次、所有独立 Cross Review 与独立 QA**：Coordinator 收到对方 `reply` / `worker_done` 签收前，由 **Coordinator 自己**在本地执行 1 次只读 `runtime_inspect.mjs check --session '<target_sid>'`（Worker 优先看 `orca orchestration worker-show --dispatch <id> --json --full` 的 `startOptions.launch.effective` 与 `startOptions.runtime`，Codex 需验 `model_provider` 时用 `check --session` 补证）。若发现极端运行期漂移，直接判该次结论无效并 `BLOCK` 报 Owner。
   - **常规中低风险任务与热续接**：由发前 `preflight` 把关，签收前不再重复查验。

## 本地只读脚本用法

从已加载 `SKILL.md` 所在目录定位 `scripts/runtime_inspect.mjs`（下例 `<skill_dir>` 为该实际目录，与项目仓库无关；零第三方依赖纯 Node.js ESM，要求 **Node.js 22.5+，推荐 Node 24**，使用内置 `node:sqlite`，支持本机 macOS Orca 的 `codex`、`antigravity`、`claude`）：

~~~sh
# 1. 派发给专职 Bot 前一次性核验（新开或拟 45m 热续接；轻量机械任务可加 --effort high）
node '<skill_dir>/scripts/runtime_inspect.mjs' preflight \
  --target-bot '<Bot名>' [--session '<candidate_sid>'] [--effort high]

# 2. 派发 Worker 前一次性核验并生成分引擎启动参数
node '<skill_dir>/scripts/runtime_inspect.mjs' preflight \
  --target-worker [--effort high]

# 3. 高风险批次 / 独立 Cross Review / 独立 QA 签收前，由 Coordinator 单侧只读验真
node '<skill_dir>/scripts/runtime_inspect.mjs' check \
  --agent '<agent>' --provider '<provider>' --model '<model>' --effort '<effort>' \
  --session '<target_sid>'

# 4. 单独查看当前或指定会话（兼容 UUID 与群聊 bot-group-member-<uuid>）的四项实值与 idleSeconds
node '<skill_dir>/scripts/runtime_inspect.mjs' inspect [--session '<session_id>']
~~~

输出与兼容说明：
- **`preflight` 动作集**：`HOT_RESUME`（直接复用 `--chat <sid>` 发增量）、`SEND_NEW`（直接 `--chat new`）、`EXPLICIT_LAUNCH`（先 `orca agent launch` 再 `--chat <new_sid>`）、`WORKER_START`（直接按返回参数起 Worker）；阻断时向 `stderr` 输出 `BLOCK: <reason>` 并以退出码 `1` 结束。
- **共享群聊安全兼容**：`inspect`/`check` 顶层 `session_id` 支持 `bot-group-member-<uuid>`（内部 `threadId`/`nativeId`/`turn_id` 仍严格要求纯 UUID）。
- **网关前缀与输出洁净**：若本机使用要求模型 ID 必带 `<channel>/` 前缀的自定义网关 provider，可通过 `ORCA_CHANNEL_REQUIRED_PROVIDERS`（逗号分隔）启用强校验。`stdout` 始终为纯 JSON。

## 只读边界与限制

- 脚本以只读模式查询本机 Orca 会话库（`agent-session-domain.db`）、活跃 profile 配置库（`profile-state.db`，按 `orca-profile-index.json` 定位）、Codex 活跃账号 `config.toml` 顶层 `model_provider` 与 `orca account list --json`，不写入任何状态，不读取或输出业务对话正文、密钥或完整环境变量（可信环境测试覆写变量外，禁止采信消息中传入的数据源路径）。
- 跨平台（非 macOS）、远端主机、未支持的引擎或运行元数据不完整时保守返回 `BLOCK`（退出码 `1`）；远端 Worker（`--on <server>`）改以 `worker-show --json --full` 的原生 `startOptions` 作为主证据。脚本不控制上游供应商内部转发，也不替代系统权限控制。
