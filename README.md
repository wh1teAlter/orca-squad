# Orca Squad

一套面向 [Orca](https://github.com/stablyai/orca) 的**多小队固定角色配置与协作 Skill 模板仓库**（内置 **通用软件研发小队 6 Bot** + **Godot 4.x 游戏开发小队 6 Bot**，共 12 个语义角色与 8 个公开协作/岗位 Skill），支持按小队独立选装或全量导入。零第三方依赖纯 Node.js ESM（Node 22.5+，推荐 24）多引擎运行配置核验，既可以分享给他人通过 Agent 一键导入，也可以作为个人或团队 Bot 配置的 Git 单一事实源按版本演进。

## 一键导入（推荐：交给你的 Agent）

将下面这段 Prompt 发给你在 Orca 中运行的任意 Agent（Bot 对话或终端 Agent 均可）：

```text
请先读取仓库 https://github.com/wh1teAlter/orca-squad 的 IMPORT.md 与 squad.manifest.json，检查我本机当前的 Node.js / Orca 环境、已安装的 Agent 和已有 Bot 列表。
先让我选择要导入的小队（通用软件研发 6 Bot / Godot 4.x 游戏开发 6 Bot / 全部 12 Bot），再给我一份完整的导入计划（列出将新建或更新哪些 Bot、安装哪些全局 Skill、每个 Bot 建议通过 orca bot set 钉死的默认引擎/模型/力度，以及明确不会修改哪些现有配置和长期记忆），等我确认后再执行导入并完成自检。
```

### 仅安装公开 Skills（兼容标准 `skills` CLI）

如果你只想复用小队协作、经验沉淀或 Godot 岗位 Skill，无需导入 Bot 角色：

```bash
npx skills add wh1teAlter/orca-squad
```

仓库 `skills/` 保持一级扁平结构，可直接被标准 `skills` CLI 自动发现全部 8 个 Skill（2 个跨小队共享底座 + 6 个 Godot 专属 Skill）。

---

## 双小队架构（支持按小队独立选装）

### 1. 通用软件研发小队（`engineering` · 6 Bot）

- **唯一 Coordinator（默认名：`带师兄`，导入时可改名）**：任务分类、共享简报、多岗位讨论汇总、Owner 对齐、按依赖拆批、停写冻结、单侧 `preflight` 核验与最终交付。
- **5 个固定专职岗位**：
  - `产品经理`（需求范围、业务规则、权限边界、PRD 与 AT，只读）
  - `架构师`（源码调研、技术方案、接口数据契约、独立 Cross Review，只读）
  - `前端工程师`（授权写集内前端实现、契约消费与前端测试）
  - `后端工程师`（授权写集内接口、数据模型、迁移、事务幂等与服务端测试）
  - `测试工程师`（验收矩阵、边界回归与同基线独立 QA，不改业务实现）

> 研发 5 专职岗位的 `SOUL.md` 保留 `本岗位专业技术 Skill` 占位槽位，可通过 `local.mapping.json` 的 `techSkill` 字段无损挂载你私有的业务/技术栈 Skill，反向 `export` 时自动剥离。

### 2. Godot 4.x 游戏开发小队（`godot` · 6 Bot + 6 公开 Skills）

- **唯一 Coordinator（游戏制作人，默认名：`好好先生`，导入时可改名）**：垂直切片规划（M0 灰盒骨架 → M1 占位可玩循环 → Owner 试玩门禁 → M2 表现打磨 → 导出终验）、Batch 0 契约写锁与双层协议编排（`squad-orchestration` + `godot-squad-protocol`）。
- **5 个固定专职岗位**（直接内置对应公开 `godot-*` Skill）：
  - `游戏策划`（GDD、核心循环、手感参数、数值规则与三分类 Game AT；`godot-game-design`）
  - `引擎架构师`（场景树组合建模、Resource/EventBus/碰撞层/存档契约与独立 Cross Review；`godot-architecture`）
  - `玩法系统工程师`（Batch 0 契约落盘、强类型 GDScript/C#、Command Seam 与 Headless 逻辑测试；`godot-gameplay`）
  - `表现与界面工程师`（Control UI/HUD、多分辨率与焦点无障碍、GDShader、占位优先资产与 macOS 离屏自检；`godot-ui-techart`）
  - `游戏测试工程师`（四层验收矩阵、假绿日志拦截、孤儿节点=0、固定种子 Bot 模拟与 Owner 试玩清单；`godot-qa` + `godot-squad-protocol`）

---

## 核心设计特点（v2.0.1）

1. **Orca 原生优先**：任务全周期用母 Item 管理，跨 Bot 用原生 `orchestration send/reply`，补位用原生 `worker-start` / `worker-show`，不另建外部状态库。
2. **v2 Coordinator 单侧 `preflight` + 零探测干净派发 + 签收前复核**：纯 Node.js ESM 脚本 `runtime_inspect.mjs`（零第三方依赖，基于 Node 22.5+ / 24 内置 `node:sqlite`）新增 `preflight` 子命令，由 Coordinator 在派发前单侧完成本机账号/活跃 `provider`/目标 Bot 默认配置/45 分钟热续接（`idleSeconds < 2700`）与 `resumeCursor` 漂移校验，直接输出精确 `HOT_RESUME` / `SEND_NEW` / `EXPLICIT_LAUNCH` / `WORKER_START` 参数；**彻底取消接收方首回合探测轮与配置头污染**，高风险批次与独立 Cross Review/QA 签收前由 Coordinator 本地单侧 `check` 验真，最大化保护上下文预算与 KV Cache 连续命中。
3. **L1/L2/L3 价值分诊 + 治本优先自治收敛熔断**：废除固定 1 轮修复硬限额，改由小队按业务与架构价值自主决策——仅 **L1（架构/方案根因缺陷）** 与 **L2（真实业务/主路径缺陷）** 阻断修复，**L3（低概率边缘或脱离业务的纯代码项）** 仅记观察、默认不修；方案不合理时先修方案、严禁叠补丁（内部技术方案允许更新 `plan.md` 开新会话干净重构，涉产品范围/交互/外部契约先交 Owner）；同一根因连续 **2 轮** 不收敛或同批次累计超 **3 轮** 即硬停复盘交 Owner。
4. **默认 10 步研发流 + Godot 垂直切片与 L1–L4 门禁**：共享简报 → 多岗联合讨论 → 产品与技术方案 → Owner 对齐 → 拆批实施自测 → 停写冻结 → 独立 Cross Review（按需独立 QA）→ 放行下批/用完即关与阶段切窗 → 最终集成回归与复盘。Godot 小队叠加串行独占 **Batch 0（契约与骨架批）**、单 `.tscn`/`.tres` 唯一写入人、`.uid` 完整性保护、L1–L4 四层验证与 **Owner Playtest Gate**。
5. **本地任务黑板、总控阶段切窗交接、下游用完即关、跨平台直连与群聊双轨路由**：多阶段任务的 `status.md`、`plan.md`、`batches/` 与 `debug/` 统一落在仓库外独立任务目录；跨阶段长期任务按可独立验收里程碑（或总控单会话逼近上下文红线时）收尾更新黑板与母 Item、输出可直接复制的下一阶段启动 Prompt 并停在当前会话，避免单会话膨胀与失焦；用完的一次性只读审查/QA 对话签收即关，已放行/被替换的实施对话及不再续接的已结单 Worker 及时关闭/释放（防 UI 标签与 48h 活跃对话堆积）；跨平台派发专职 Bot 时在对方目录直接拉起匹配引擎会话并保留完整 `SOUL.md`/`MEMORY.md` 身份；共享群聊遵循后台 `question` vs 公开 `@Bot` 双轨路由。
6. **非破坏式管理与导入防降级**：绝不手工覆盖 `bot.json`、系统自动生成的 `AGENTS.md`/`CLAUDE.md`、账号认证与已有 `MEMORY.md` 个人长期记忆；导入后经用户确认通过 `orca bot set` 显式钉死全部启用 Bot 的默认模型与力度，杜绝 Home Chat/群聊静默降级。

---

## 仓库结构

```text
orca-squad/
├── README.md                          # 概览、双小队介绍与一键导入 Prompt
├── IMPORT.md                          # 给 Agent 执行的确定性导入与版本升级手册
├── CHANGELOG.md                       # Keep a Changelog 版本演进记录
├── squad.manifest.json                # schemaVersion: 2 多小队声明式清单（2 Squads / 8 Skills / 12 Roles）
├── skills/                            # 一级扁平 Skill 目录（直接兼容 npx skills add）
│   ├── squad-orchestration/           # v2 核心协作底座 + 纯 Node ESM runtime_inspect.mjs
│   ├── knowledge-retrospective/       # 可选工程经验沉淀 Skill
│   ├── godot-squad-protocol/          # Godot 小队增量协作协议与 L1–L4 门禁
│   ├── godot-game-design/             # Godot 游戏策划、GDD 与三分类 Game AT
│   ├── godot-architecture/            # Godot 4.x 引擎架构、Batch 0 与独立审查清单
│   ├── godot-gameplay/                # Godot 4.x 核心骨架与玩法实现
│   ├── godot-ui-techart/              # Godot 4.x UI/HUD、GDShader、资产与离屏自检
│   └── godot-qa/                      # Godot 4.x 四层验收与试玩清单模板
├── roles/                             # 12 个语义角色目录（SOUL.md + 工程原则 + role.json）
│   ├── coordinator/ ... qa-engineer/  # 通用软件研发小队（6 角色）
│   └── godot-producer/ ... godot-qa-engineer/ # Godot 4.x 游戏开发小队（6 角色）
├── scripts/
│   ├── sync.mjs                       # 维护者双向同步：支持 enabledSquads 双向过滤、自动推导 Skill 与 skillTargetOverrides
│   └── check.mjs                      # 入库前通用结构门禁、脱敏/UUID/白名单检查与全量单测（支持外置本地私有词表）
├── tests/
│   ├── runtime_inspect.test.mjs       # Node 原生 node:test 离线单测（覆盖 inspect/check/preflight/回归）
│   └── sync.test.mjs                  # Node 原生 node:test 离线单测（覆盖多小队同步、enabledSquads 与渲染往返）
└── local.mapping.example.json         # 双小队 12 角色映射与私有 techSkill 挂载模板
```

---

## 维护者本地版本管理（Git SSOT → 本机 Orca）

环境要求：**Node.js 22.5+**（推荐 **Node 24**，零第三方依赖，无需 `npm install`）。

1. 复制 `local.mapping.example.json` 为 `local.mapping.json`（已被 `.gitignore` 忽略），按需保留你启用的小队角色映射，或显式配置 `enabledSquads`（同时过滤对应小队的 Skills 与 Roles；缺省按 `roles` 涉及的小队自动推导所需 Skills，也支持可选的 `skills` 显式列表、`skillTargetOverrides` 路径覆写以及可选的本地私有 `techSkill` 名称）。
2. 如维护者需要在本机额外拦截个人/公司敏感词（不污染公开仓库），可在被 `.gitignore` 忽略的 `local.mapping.json` 中配置可选 `bannedTerms` 字符串数组，或通过环境变量 `ORCA_SQUAD_EXTRA_BANNED_TERMS`（逗号分隔）传入，`check.mjs` 会自动对全仓（含脚本自身）执行脱敏拦截。
3. 在仓库内编辑 `skills/` 或 `roles/`，运行校验与差异对比：

```bash
# 质量、通用路径/邮箱/UUID、目录白名单、多小队清单、链接与全量单测检查
node scripts/check.mjs

# 对比仓库与本机 ~/.orca/bots 及 ~/.agents/skills 的差异（只读，含旧版脚本提示）
node scripts/sync.mjs diff

# 自动备份本机原件后应用到本机 Orca
node scripts/sync.mjs apply

# 将本机微调反向拉回仓库审查（自动剥离本地 techSkill 映射与自定义角色名）
node scripts/sync.mjs export
```

---

## 后续升级（含 `v1.3.x → v2.0.0` 说明）

当仓库发布新版本（例如 `v2.0.1`）时，接收方只需 `git pull` 或再次把仓库链接与同一段导入 Prompt 发给 Agent，Agent 会对比差异、自动备份旧文件并增量更新受管的 Skill 与 `SOUL.md`，保留全部个人记忆与自定义配置。

> **从 `v1.3.x` 升级至 `v2.0.0` 注意事项**：`v2.0.0` 将运行配置核验由 v1 接收方自检重构为 Coordinator 单侧 `preflight` + 签收前复核，**必须通过 `IMPORT.md` 或 `sync.mjs apply` 一次性全量同步 Coordinator、全部专职 Bot 与 `squad-orchestration`**，切勿只升级其中一部分以免核验断链。
