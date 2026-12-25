# Orca Squad

一套面向 [Orca](https://github.com/stablyai/orca) 的**固定角色工程小队配置与协作 Skill 仓库**（1 个 Coordinator + 5 个专职岗位 Bot），开箱即用、原生优先、支持多引擎运行配置核验，既可以分享给他人通过 Agent 一键导入，也可以作为个人或团队 Bot 配置的 Git 单一事实源按版本演进。

## 一键导入（推荐：交给你的 Agent）

将下面这段 Prompt 发给你在 Orca 中运行的任意 Agent（Bot 对话或终端 Agent 均可）：

```text
请先读取仓库 https://github.com/wh1teAlter/orca-squad 的 IMPORT.md 与 squad.manifest.json，检查我本机当前的 Orca 环境、已安装的 Agent 和已有 Bot 列表。
先给我一份完整的导入计划（列出将新建或更新哪些 Bot、安装哪些全局 Skill、每个 Bot 建议使用的引擎，以及明确不会修改哪些现有配置和长期记忆），等我确认后再执行导入并完成自检。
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
4. **本地任务黑板与上下文预算**：多阶段任务的进度（`status.md`）、方案（`plan.md`）、批次基线与调试脚本/日志统一落在仓库外独立目录，新会话按索引接续；配合 diff 优先、脚本/日志落盘与按需 QA 守则，在不降 `effort` 的前提下避免踩爆 200k 上下文阶梯。
5. **多引擎运行配置核验与跨平台专职 Bot 直连**：附带纯标准库只读脚本 `runtime_inspect.py`，支持本机 macOS Orca 的 `codex`、`antigravity`、`claude`，防止静默降级与自动换渠道；当主会话与专职 Bot 默认引擎不同时，无需改动 `bot.json`，可直接在专职 Bot 目录拉起目标平台会话并保留其完整 `SOUL.md`/`MEMORY.md` 身份。
6. **非破坏式管理**：绝不覆盖个人 `bot.json`、系统自动生成的 `AGENTS.md`/`CLAUDE.md`、默认账号/模型设置以及已有 `MEMORY.md` 个人长期记忆。

---

## 仓库结构

```text
orca-squad/
├── README.md                     # 概览与一键导入 Prompt
├── IMPORT.md                     # 给 Agent 执行的确定性导入与版本升级手册
├── CHANGELOG.md                  # 版本演进记录
├── squad.manifest.json           # 声明式角色与 Skill 清单
├── skills/                       # 标准 Skill 目录（直接兼容 npx skills add）
│   ├── squad-orchestration/      # 核心协作 Skill + 多引擎只读核验器
│   └── knowledge-retrospective/  # 可选工程经验沉淀 Skill
├── roles/                        # 6 个语义角色目录（SOUL.md + 工程原则 + role.json）
├── scripts/
│   ├── sync.py                   # 维护者双向同步：diff / apply / export
│   └── check.py                  # 入库前质量与脱敏门禁
├── tests/
│   └── test_runtime_inspect.py   # 离线单测
└── local.mapping.example.json    # 本机映射与私有专业 Skill 挂载模板
```

---

## 维护者本地版本管理（Git SSOT → 本机 Orca）

1. 复制 `local.mapping.example.json` 为 `local.mapping.json`（已被 `.gitignore` 忽略），填入本机 Bot 目录映射（如 `bot`、`bot-2`…）以及可选的私有专业技术 Skill 名称。
2. 在仓库内编辑 `skills/` 或 `roles/`，运行校验与差异对比：

```bash
# 质量、脱敏、链接与单测全量检查
python3 -B scripts/check.py

# 对比仓库与本机 ~/.orca/bots 及 ~/.agents/skills 的差异（只读）
python3 -B scripts/sync.py diff

# 自动备份本机原件后应用到本机 Orca
python3 -B scripts/sync.py apply

# 将本机微调反向拉回仓库审查（自动剥离本地 techSkill 映射）
python3 -B scripts/sync.py export
```

---

## 后续升级

当仓库发布新版本（例如 `v1.1.0`）时，接收方只需 `git pull` 或再次把仓库链接与同一段导入 Prompt 发给 Agent，Agent 会对比差异、自动备份旧文件并增量更新受管的 Skill 与 `SOUL.md`，保留全部个人记忆与模型设置。
