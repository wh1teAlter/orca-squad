# Orca Squad

一套面向 [Orca](https://github.com/stablyai/orca) 的**固定角色工程小队配置与协作 Skill 仓库**（1 个 Coordinator + 5 个专职岗位 Bot），开箱即用、原生优先、零第三方依赖纯 Node.js ESM（Node 22.5+，推荐 24）多引擎运行配置核验，既可以分享给他人通过 Agent 一键导入，也可以作为个人或团队 Bot 配置的 Git 单一事实源按版本演进。

## 一键导入（推荐：交给你的 Agent）

将下面这段 Prompt 发给你在 Orca 中运行的任意 Agent（Bot 对话或终端 Agent 均可）：

```text
请先读取仓库 https://github.com/wh1teAlter/orca-squad 的 IMPORT.md 与 squad.manifest.json，检查我本机当前的 Node.js / Orca 环境、已安装的 Agent 和已有 Bot 列表。
先给我一份完整的导入计划（列出将新建或更新哪些 Bot、安装哪些全局 Skill、每个 Bot 建议通过 orca bot set 钉死的默认引擎/模型/力度，以及明确不会修改哪些现有配置和长期记忆），等我确认后再执行导入并完成自检。
```

### 仅安装共享 Skill（兼容标准 `skills` CLI）

如果你只想复用小队协作与经验沉淀 Skill，无需导入 6 个 Bot 角色：

```bash
npx skills add wh1teAlter/orca-squad
```

---

## 小队架构

- **唯一 Coordinator（默认名：`带师兄`，导入时可改名）**：任务分类、共享简报、多岗位讨论汇总、Owner 对齐、按依赖拆批、停写冻结、安排独立验收与最终收口。
- **5 个固定专职岗位**：
  - `产品经理`（需求范围、业务规则、权限边界、PRD 与 AT，只读）
  - `架构师`（源码调研、技术方案、接口数据契约、独立 Cross Review，只读）
  - `前端工程师`（授权写集内前端实现、契约消费与前端测试）
  - `后端工程师`（授权写集内接口、数据模型、迁移、事务幂等与服务端测试）
  - `测试工程师`（验收矩阵、边界回归与同基线独立 QA，不改业务实现）

### 核心设计特点

1. **Orca 原生优先**：任务全周期用母 Item 管理，跨 Bot 用原生 `orchestration send/reply`，补位用原生 `worker-start` / `worker-show`，不另建外部状态库。
2. **默认 10 步研发流**：需求简报 → 多岗联合讨论 → 产品与技术方案 → 整合计划与 Owner 对齐 → 拆批实施 → 功能与回归测试 → 停写冻结 → 每批全新独立 Cross Review + 按需独立 QA → 通过放行下一批 → 集成回归与经验复盘。
3. **单一权威来源**：全部流程门禁收敛于全局 `skills/squad-orchestration/`，彻底消除各 Bot 重复 SOP 与口径冲突，且代码仓库 worktree 启动的 Worker 自动可见。
4. **本地任务黑板、续接边界与上下文预算**：多阶段任务的进度（`status.md`）、方案（`plan.md`）、批次基线与调试脚本/日志统一落在仓库外独立目录；配合跨阶段开新会话、同批次 45 分钟（`idleSeconds < 2700`）热续接、共享群聊双轨路由以及高确定性轻量任务显式降 `effort` 至 `high` 规则，在守住核心设计与独立验收质量红线的前提下避免踩爆 200k 上下文阶梯。
5. **纯 Node.js ESM 多引擎核验与跨平台直连**：附带零第三方依赖的只读脚本 `runtime_inspect.mjs`（基于 Node 22.5+ / 24 内置 `node:sqlite`），支持本机 macOS Orca 的 `codex`、`antigravity`、`claude`，兼容共享群聊 `bot-group-member-<uuid>` 并输出只读 `idleSeconds`；主会话与专职 Bot 默认引擎不同时，无需改 `bot.json`，可直接在专职 Bot 目录拉起目标平台会话并保留其完整 `SOUL.md`/`MEMORY.md` 身份。
6. **非破坏式管理与导入防降级**：绝不手工覆盖 `bot.json`、系统自动生成的 `AGENTS.md`/`CLAUDE.md`、账号认证与已有 `MEMORY.md` 个人长期记忆；导入后经用户确认通过 `orca bot set` 显式钉死全部 6 个 Bot 的默认模型与力度，杜绝 Home Chat/群聊静默降级。

---

## 仓库结构

```text
orca-squad/
├── README.md                       # 概览与一键导入 Prompt
├── IMPORT.md                       # 给 Agent 执行的确定性导入与版本升级手册
├── CHANGELOG.md                    # 版本演进记录
├── squad.manifest.json             # 声明式角色与 Skill 清单
├── skills/                         # 标准 Skill 目录（直接兼容 npx skills add）
│   ├── squad-orchestration/        # 核心协作 Skill + 纯 Node ESM 只读核验器
│   └── knowledge-retrospective/    # 可选工程经验沉淀 Skill
├── roles/                          # 6 个语义角色目录（SOUL.md + 工程原则 + role.json）
├── scripts/
│   ├── sync.mjs                    # 维护者双向同步：diff / apply / export
│   └── check.mjs                   # 入库前质量、脱敏、链接与单测门禁
├── tests/
│   └── runtime_inspect.test.mjs    # Node 原生 node:test 离线单测
└── local.mapping.example.json      # 本机映射与私有专业 Skill 挂载模板
```

---

## 维护者本地版本管理（Git SSOT → 本机 Orca）

环境要求：**Node.js 22.5+**（推荐 **Node 24**，零第三方依赖，无需 `npm install`）。

1. 复制 `local.mapping.example.json` 为 `local.mapping.json`（已被 `.gitignore` 忽略），填入本机 Bot 目录映射（如 `bot`、`bot-2`…）以及可选的私有专业技术 Skill 名称。
2. 在仓库内编辑 `skills/` 或 `roles/`，运行校验与差异对比：

```bash
# 质量、脱敏、链接、过时脚本引用与单测全量检查
node scripts/check.mjs

# 对比仓库与本机 ~/.orca/bots 及 ~/.agents/skills 的差异（只读，含旧版脚本提示）
node scripts/sync.mjs diff

# 自动备份本机原件后应用到本机 Orca
node scripts/sync.mjs apply

# 将本机微调反向拉回仓库审查（自动剥离本地 techSkill 映射）
node scripts/sync.mjs export
```

---

## 后续升级

当仓库发布新版本（例如 `v1.3.0`）时，接收方只需 `git pull` 或再次把仓库链接与同一段导入 Prompt 发给 Agent，Agent 会对比差异、自动备份旧文件并增量更新受管的 Skill 与 `SOUL.md`，保留全部个人记忆与自定义配置。
