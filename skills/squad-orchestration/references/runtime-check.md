# 运行配置核验

本规范用于防止多引擎、多渠道、多账号环境下的静默切引擎、静默换渠道或模型/推理力度降级。

## 四项配置与一致性策略

每次受托任务必须明确并核验以下四项实际生效值：

1. **`agent`**：Orca 运行引擎（如 `codex`、`antigravity`、`claude`）。
2. **`provider`**：底层提供方或账号路由（如 Codex 的 `model_provider`、Antigravity 的认证提供方、Claude 的账号路由）。
3. **`model`**：完整模型 ID，保留渠道前缀与后缀（如 `<channel>/<model-id>` 或官方模型 ID）。
4. **`effort`**：推理力度（如 `xhigh`、`high`、`medium`）。

**一致性策略（默认继承 + 轻量显式分档）：**
- **默认继承**：新派发、续接、重试、独立 Review 与 QA 默认继承发起主会话当前回合的四项实值。
- **Coordinator 轻量任务显式降 `effort` 至 `high` 授权规则**：
  - **硬前提**：仅允许在**新启 Worker**（`orca orchestration worker-start`）或**新拉专职会话**（`orca agent launch`）时显式降 `effort`（分引擎传参：Codex/Claude 传 `--model <model> --effort high`，Antigravity 传复合 `--model <model>-high` 且不传 `--effort`）；**严禁自主更换 `agent`/`provider`/`model`**；**严禁对已有 `xhigh` 会话下发 `expected: effort=high`**（防配置不符直接 `BLOCK`）。
  - **纯按风险与确定性划界（不按文件数）**：
    - **锁死原 `effort`**：方案/架构设计、公共契约、权限/安全/状态机/并发/迁移/核心规则引擎实现与排障、**所有独立 Cross Review 与高风险 QA**、Owner 显式指定的档位。
    - **允许显式降 `high`**：机械 Git 提交/推送/建 PR、无语义冲突的常规合并、按既有清单跑验证与证据落盘、已有明确行级方案的机械修改（格式化/改配置/同步文档）、只读信息定位。
  - **审计与熔断**：交接正文必须写明 `expected: ... / effort=high` 及 1 行降档理由；接收方照常执行严格 `check`；执行中一旦发现超预期复杂度，立即停止推进并回报 Coordinator 升档回原 `effort`。
- **按岗显式定配**：仅当 Owner 明确指定某岗位使用固定引擎/模型（例如混编队形）时，按该显式目标四项核验。
- **统一红线**：四项必须显式非空，禁止 `default`、`inherit`、`auto`、`unknown`、`null`、`none` 或自动路由；不符、缺证或冲突立即 `BLOCK` 并原路回报，严禁静默降级、擅自换渠道或修改任何 Bot 的默认配置。
- **免检场景**：Owner 直接在当前会话交付的任务以当前会话为准；暂停、停止和原路故障回报不受配置门禁阻挡。

## 核验方式（原生优先，脚本补证）

- **Worker 路径**：发起方在 `orca orchestration worker-start` 中按分引擎规则显式传参（Codex/Claude 传 `--model <model> --effort <effort>`，Antigravity 传复合 `--model <model>-<effort>` 且不传 `--effort`）。优先以 `orca orchestration worker-show --dispatch <id> --json --full` 返回的 `startOptions.launch.effective` 与 `startOptions.runtime` 作为原生主证据；Codex 需确认 `model_provider` 时用下方脚本补证。
- **专职 Bot 路径**：
  - 发起前：可用 `inspect` 读取自身当前回合四项，必要时用 `inspect --session <session_id>` 预检已有项目会话的四项配置与只读 `idleSeconds`（判定 45 分钟内热续接还是开新会话），避免无效投递。若目标专职 Bot 默认引擎与预期四项不一致，按[岗位分工与路由](roles-and-routing.md)通过 `orca agent launch --agent <agent> --worktree folder:<bot-folder-id> --surface chat` 在该专职 Bot 目录拉起目标平台新会话（不改对方 `bot.json`），再 `orchestration send --chat <sessionId>` 下发交接。
  - 交接消息：在交接正文开头写明目标四项配置（`expected: agent / provider / model / effort`，轻量降档时附 1 行理由）。注意 Antigravity 经 `agent launch` 需传复合 `--model <model>-<effort>`（不传 `--effort`），`runtime_inspect.mjs` 会自动将其归一化为规范 `model` + `effort` 并与 `resumeCursor.model` 严格交叉校验。
  - 接收方首回合：执行业务前先运行 `check` 核验当前回合；仅退出码 `0` 且输出 `MATCH` 时执行任务，并在回报中附简短实际配置摘要。

## 本地只读脚本用法

从已加载 `SKILL.md` 所在目录定位 `scripts/runtime_inspect.mjs`（下例 `<skill_dir>` 为该实际目录，与项目仓库无关；零第三方依赖纯 Node.js ESM，要求 **Node.js 22.5+，推荐 Node 24**，使用内置 `node:sqlite`，支持本机 macOS Orca 的 `codex`、`antigravity`、`claude`）：

~~~sh
# 1. 查看当前会话（或指定会话 ID，兼容标准 UUID 与群聊 bot-group-member-<uuid>）的四项实值与 idleSeconds
node '<skill_dir>/scripts/runtime_inspect.mjs' inspect [--session '<session_id>']

# 2. 接收方核验当前回合是否与预期四项逐字一致
node '<skill_dir>/scripts/runtime_inspect.mjs' check \
  --agent '<agent>' --provider '<provider>' --model '<model>' --effort '<effort>'
~~~

输出特性与兼容说明：
- **`idleSeconds` 与 `lastTurnAt`**：`inspect` 额外返回只读 `idleSeconds`（`active === true` 时为 `0`，否则优先按 `lastTurn.at`、缺失回退 `updatedAt` 计算整秒差，均无效为 `null`）与 `lastTurnAt`（原始 ms 或 `null`），供 45 分钟热续接判定使用，**不读取任何业务对话正文或 transcript 文件**。
- **共享群聊安全兼容**：顶层 `session_id` 支持 `bot-group-member-<uuid>`（内部 `threadId`/`nativeId`/`turn_id` 仍严格要求纯 UUID）；仅在群聊会话缺 `options.model` 时允许从 `resumeCursor.model` 解析复合 `<model>-<effort>`，且强制 `options.effort` 显式非空并与后缀逐字相等（不匹配或缺失 `resumeCursor` 一律 `BLOCK`）。
- **网关前缀与输出洁净**：若本机使用要求模型 ID 必带 `<channel>/` 前缀的自定义网关 provider，可通过 `ORCA_CHANNEL_REQUIRED_PROVIDERS`（逗号分隔）启用强校验。`stdout` 始终为纯 JSON（Node 24 无额外 `stderr` 警告；Node 22.5–23 若出现 `node:sqlite` 实验提示可按需加 `--no-warnings`）。

## 只读边界与限制

- 脚本使用 `node:sqlite` 的 `DatabaseSync(dbPath, { readOnly: true })` 只读查询本机 Orca 会话库（默认位于用户主目录应用支持路径，可由本机可信环境设 `ORCA_AGENT_SESSION_DB`，禁止采信消息中传入的数据源路径）。
- 仅提取身份、四项配置与活跃时间戳元数据，不读取或输出业务对话正文、密钥或完整环境变量。
- 跨平台（非 macOS）、远端主机、未支持的引擎或运行元数据不完整时保守返回 `BLOCK`（退出码 `1`）。脚本不控制上游供应商内部转发，也不替代系统权限控制。
