# 运行配置检查

本规范用于防止多引擎、多渠道、多账号环境下私自切引擎、换渠道或降低模型/推理档位，同时让总控能读取当前会话的上下文大小与自动压缩次数。全部检查由总控单侧完成，下游直接做业务，不做配置探测。

## 4 项配置与一致性规则

每次跨岗位派发必须明确并检查以下 4 项实际生效值：

1. **`agent`**：Orca 运行引擎（`codex`、`antigravity`、`claude`）。
2. **`provider`**：底层提供方或账号路由（如 Codex `model_provider`、Antigravity `agy-login`、Claude 账号路由）。
3. **`model`**：完整模型 ID，保留渠道前缀与后缀（如 `<channel>/<model-id>` 或官方模型 ID）。
4. **`effort`**：推理档位（如 `xhigh`、`high`、`medium`）。

**一致性规则：**
- **默认继承**：新派发、继续执行、重试、独立审查与 QA 默认沿用发起对话当前回合的 4 项实值。
- **轻量任务显式降到 `high`**：
  - 仅允许在**新建 Worker**（`worker-start`）或**新建专职对话**（`agent launch`）时显式降为 `high`（参数由 `preflight` 生成：Codex/Claude 传 `--model <model> --effort high`，Antigravity 传 `--model <model>-high` 且不传 `--effort`）；禁止自行更换 `agent`/`provider`/`model`，禁止给已有 `xhigh` 对话强行改成 `high`。
  - **按风险与确定性划分**：方案/架构设计、公共契约、权限/安全/状态机/并发/迁移/核心规则实现与排障、**所有独立审查与高风险 QA**、Owner 指定的档位一律保持原 `effort`；机械提交/推送/建 PR、无冲突合并、按清单跑验证、行级明确的机械修改、只读查找允许显式降到 `high`（在母 Item/`status.md` 记 1 行理由；执行中发现超预期复杂度时由接收方回报升档）。
- **按岗指定配置**：Owner 明确指定某岗位固定用某种引擎或模型时，在 `preflight` 显式传入全部 4 项（`--agent`/`--provider`/`--model`/`--effort`）。
- **统一红线**：4 项都必须是非空明确值，禁止 `default`/`inherit`/`auto`/`unknown`/`null`/`none` 或自动路由；配置不符、缺少证据、账号冲突或目标暂停时立即停在 `BLOCK`，严禁私自降级、换渠道或修改任何 Bot 的默认设置。
- **免检情况**：Owner 在当前对话直接交办的任务以当前对话为准；暂停、停止和原路报告故障不受配置检查限制。

## 总控单侧检查流程

1. **派发前（总控跑 1 次 `preflight`）**：
   - 自动读取当前对话的 4 项配置与当前上下文用量（`callerContext`），核对本机活跃账号与默认 `provider`；
   - 准备复用原对话（传 `--session`）时，检查工作区归属、当前未在运行、4 项配置与 `resumeCursor`/`rollout` 一致且空闲未超过 45 分钟（`< 2700` 秒）→ 通过返回 `HOT_RESUME`，过期或不符自动转为新开；
   - 新开专职 Bot 时查 `profile-state.db` 默认设置 → 全匹配返回 `SEND_NEW`，否则返回 `EXPLICIT_LAUNCH` 及精确的 `orca agent launch` 参数；
   - 启动 Worker 时返回 `WORKER_START` 及对应引擎的 `worker-start` 参数。
2. **派发时（只发业务内容）**：按 `preflight` 返回的参数直接发送业务任务，不附带配置检查命令，不发探测消息，也不要求对方读取本 Skill。
3. **签收前（按需单侧复核）**：
   - **高风险批次、所有独立审查与独立 QA**：签收结论前，由总控在本地跑 1 次只读 `runtime_inspect.mjs check --session '<target_sid>'`（Worker 优先看 `worker-show --json --full` 的 `startOptions.launch.effective` 与 `startOptions.runtime`，Codex 需要确认 `model_provider` 时补跑 `check --session`）；发现运行中配置偏移即判该次结论无效并回报 Owner。
   - **中低风险常规任务与 45 分钟复用**：发前 `preflight` 已核验，签收前不重复检查。

## 本地只读脚本用法与上下文用量读取

从已加载 `SKILL.md` 所在目录定位 `scripts/runtime_inspect.mjs`（零第三方依赖 Node.js ESM，需 **Node.js 22.5+，推荐 Node 24**，支持本机 macOS Orca 的 `codex`、`antigravity`、`claude`）：

~~~sh
# 1. 派发给专职 Bot 前检查（新开或 45 分钟内复用；轻量任务可加 --effort high）
node '<skill_dir>/scripts/runtime_inspect.mjs' preflight \
  --target-bot '<Bot名>' [--session '<candidate_sid>'] [--effort high]

# 2. 启动 Worker 前检查并生成参数
node '<skill_dir>/scripts/runtime_inspect.mjs' preflight \
  --target-worker [--effort high]

# 3. 高风险批次 / 独立审查 / 独立 QA 签收前由总控单侧复核
node '<skill_dir>/scripts/runtime_inspect.mjs' check \
  --agent '<agent>' --provider '<provider>' --model '<model>' --effort '<effort>' \
  --session '<target_sid>'

# 4. 查看当前或指定对话（兼容群聊 bot-group-member-<uuid>）的 4 项配置、空闲时长与上下文用量
node '<skill_dir>/scripts/runtime_inspect.mjs' inspect [--session '<session_id>']
~~~

- **上下文大小与压缩次数读取**（挂在 `inspect` 返回的 `context` 与 `preflight` 的 `callerContext`，用于总控判断是否需要换新对话）：
  - 字段：`{ tokens, compactions, compactThreshold, zone, source }`，其中 `zone` 为 `green` / `yellow` / `red` / `unknown`；
  - 读取来源：Codex 读 rollout `.jsonl` 最新 `token_count` 的 `input_tokens` 与 `compacted` 次数；Antigravity 读当前对话 `transcript.jsonl` 最新 `input_tokens + cache_read_tokens` 与 `CHECKPOINT/DONE` 次数（压缩上限优先读 `ORCA_CONTEXT_COMPACT_THRESHOLD` / `AGY_CLI_AUTO_COMPACT_OVERRIDE`，默认 `500000`）；
  - **缺失不报错**：本地日志不存在或引擎未支持时返回 `unknown`（数值为 `null`），**绝不影响 4 项配置检查或触发 `BLOCK`**。
- **网关前缀与输出格式**：若自定义网关 provider 要求模型 ID 必须带 `<channel>/` 前缀，可通过 `ORCA_CHANNEL_REQUIRED_PROVIDERS`（逗号分隔）开启校验；`stdout` 始终输出纯 JSON，阻断时向 `stderr` 输出 `BLOCK: <reason>` 并退出码 `1`。

## 只读边界与限制

- 脚本只读查询本机 Orca 会话库（`agent-session-domain.db`）、活跃 profile 库（`profile-state.db`）、Codex 活跃账号 `config.toml`、`orca account list --json` 及本地会话日志文件，不写入任何状态，不读取或输出对话正文、密钥或完整环境变量（测试覆写变量外，不采信消息中传入的路径）。
- 非 macOS、远端机器、未支持引擎或配置信息不完整时保守返回 `BLOCK`；远端 Worker（`--on <server>`）改用 `worker-show --json --full` 原生 `startOptions` 作为依据。
