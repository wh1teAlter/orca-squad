# Orca Squad Agent 导入与升级手册

本文件面向执行导入或升级任务的 Agent。请严格按以下 5 步执行，**未经用户明确确认禁止写入用户本机 `~/.orca/bots/`、修改 Bot 默认设置或写入全局 Skill 目录**。

## 1. 只读环境预检

先只读收集目标机器现状（不要修改任何文件）：

```bash
node -v        # 需 Node.js 22.5+（推荐 Node 24，使用内置 node:sqlite）
orca --version
orca bot list --json
orca agent installed
orca skills installed
```

并读取本仓库根目录的 `squad.manifest.json`（`schemaVersion: 2`），核对版本号、2 支可选小队（`engineering` 研发小队、`godot` 游戏开发小队）、8 个公开 Skill 与 12 个角色清单；若 Node.js 低于 `22.5`，提前告知用户升级至 Node 24 以运行纯 JS 的 `runtime_inspect.mjs`。

## 2. 与用户对齐个性化选项

展示检查结果，并确认以下 4 项（给出合理默认推荐）：

1. **导入小队范围**：确认仅导入 **通用软件研发小队（6 Bot + 2 共享 Skill）**、仅导入 **Godot 4.x 游戏开发小队（6 Bot + 8 Skill）**，还是 **全部双小队（12 Bot + 8 Skill）**。
2. **各小队 Coordinator 称呼**：研发小队默认 `Tony桑`，Godot 小队默认 `Kojima桑`；均可按用户偏好替换为自定义名称（如 `Squad Lead`、`游戏制作人`）。
3. **各岗位运行引擎、默认模型与力度**：完全尊重用户本机已安装引擎（`orca agent installed`），不套用仓库作者的环境偏好。请与用户确认所选小队全部 Bot 各自要通过 `orca bot set` 显式钉死的 `<agent>`、`<model>` 与 `<effort>`（防止 Home Chat 或共享群聊因缺 `options.model` 导致静默降级）。若主会话与专职 Bot 默认引擎不同，Coordinator 经 `preflight` 仍可直接在专职 Bot 目录按需启动匹配平台的对话；若用户显式选择按岗混编引擎，则按显式目标四项核验。
4. **已有同名 Bot 处理方式**：若 `orca bot list` 已存在同名或同职责 Bot，确认是“自动备份原 `SOUL.md` / `memory/engineering-principles.md` 后更新”还是“跳过该 Bot”。

## 3. 出具导入计划并等待确认

向用户输出一份简明清单，包含：
- 将安装到 `~/.agents/skills/` 的所选小队全局 Skills（研发小队：`squad-orchestration`、`knowledge-retrospective`；启用 Godot 小队时另含 `godot-squad-protocol`、`godot-game-design`、`godot-architecture`、`godot-gameplay`、`godot-ui-techart`、`godot-qa`）及按已安装引擎按需同步的软链目录（例如 `~/.claude/skills/`）；
- 将通过 `orca bot create --offer` 提议新建的 Bot 列表、将更新的既有 Bot 列表，以及导入后将为全部启用 Bot 执行的 `orca bot set` 默认模型/力度钉死命令清单；
- **升级兼容性提示（`v1.3.x → v2.0.0`）**：若是从 v1.x 升级，明确说明 v2 将运行配置核验改为 Coordinator 单侧 `preflight` + 签收前复核，必须一次性全量更新 Coordinator、所选小队全部专职 Bot 与 `squad-orchestration`，避免新旧混用导致核验断链；
- **明确列出绝对不会触碰的范围**：绝不手工编辑 `bot.json`（仅在用户确认后通过原生 `orca bot set` 显式钉死默认模型与力度），不触碰系统自动生成的 `AGENTS.md`/`CLAUDE.md`、已有账号/认证信息、已有 `MEMORY.md` 个人事实、仓库领域记忆、`memory/archive/` 与 `memory/journal/`。

用户明确同意后再进入第 4 步。

## 4. 安全执行导入 / 升级

1. **备份受管原件**：对所有将被更新的既有 `SOUL.md` 和 `memory/engineering-principles.md` 做时间戳备份（存放在本地临时/工作产物目录，不污染业务仓库）。
2. **安装所选小队的全局 Skills**：
   - 将所选小队对应的 Skill 目录复制到 `~/.agents/skills/`（确保 `squad-orchestration/scripts/runtime_inspect.mjs` 具备可执行权限 `0755`；不要复制任何遗留 `.py` 脚本）。
   - 若本机存在 `~/.claude/skills/`，创建指向 `~/.agents/skills/<name>` 的软链（不复制物理副本；Antigravity 与新版 Codex 原生读取 `~/.agents/skills/`）。
   - 验证 `orca skills installed` 中每个已安装 Skill 均指向 `~/.agents/skills/` 单一物理来源、无重复物理副本冲突（注：若在 `~/.claude/skills/` 创建了指向 `~/.agents/skills/<name>` 的同源软链，`orca skills installed` 会在不同扫描目录来源下各列 1 条指向同一源目录的记录，属正常现象；只需排查是否存在两份独立物理目录副本）。
3. **创建缺失 Bot**：
   - 对用户本机尚未存在的角色，使用 Orca 原生命令逐个发卡创建：
     ```bash
     orca bot create --offer --name '<角色名>' --purpose '<role.json 中的 purpose>' --agent '<用户选定引擎>'
     ```
   - 等用户在 Orca 卡片点击创建完成，再通过 `orca bot list --json` 确认新 Bot 目录位置。
4. **写入角色 `SOUL.md` 与 `memory/engineering-principles.md`**：
   - 按 `roles/<slug>/SOUL.md` 和 `roles/<slug>/memory/engineering-principles.md` 写入对应 Bot 目录（若用户自定义了 Coordinator 名称，仅替换首行 `# <名称>`）。
   - 如果用户为研发专职岗位指定了自有专业技术 Skill，将 `SOUL.md` 中的“本岗位专业技术 Skill”替换为对应 Skill 名；Godot 专职岗位默认直接使用内置公开 `godot-*` Skill。
   - 若该 Bot 的 `MEMORY.md` 尚未索引 `memory/engineering-principles.md`，可在不删除既有内容的前提下追加一行入口；**绝不直接删改已有 `MEMORY.md` 词条**（如需移除过时词条，只能经用户同意后使用 `orca bot memory forget`）。
5. **为全部启用 Bot 显式钉死默认模型与力度（强制防降级）**：
   - 经用户确认后，对所选小队全部 Bot（新建与既有 Bot 均须核验补齐）逐一执行原生命令：
     ```bash
     orca bot set --bot '<名>' --agent '<agent>' --model '<model>' --effort '<effort>'
     ```
   - **目的**：显式写入每个 Bot 的默认 `agent`/`model`/`effort`，彻底避免 Home Chat 或共享群聊会话因缺失 `options.model` 导致静默降级或 `preflight` / `check` 阻断。

## 5. 导入后自检与回滚说明

执行以下验证并向用户汇报结果：

```bash
# 1. 验证 Node.js 版本（需 22.5+，推荐 24）与已安装全局 Skills 可发现且无重复物理副本
# （注：同源软链在不同目录来源下各列一条属正常现象）
node -v
orca skills installed | grep -E '^(squad-orchestration|knowledge-retrospective|godot-(squad-protocol|game-design|architecture|gameplay|ui-techart|qa)) ' -A 2

# 2. 验证全部启用 Bot 均已显式钉死默认模型与力度
orca bot list --json

# 3. 在本机 macOS 上验证多引擎只读配置检查器与 v2 单侧 preflight（若当前位于 Orca 会话内）
node ~/.agents/skills/squad-orchestration/scripts/runtime_inspect.mjs inspect
node ~/.agents/skills/squad-orchestration/scripts/runtime_inspect.mjs preflight --target-bot '<任一已导入专职Bot名>'
```

最后向用户说明：
- 导入版本号（来自 `squad.manifest.json`）与本次启用的小队列表；
- 本次备份目录位置与回滚方法；
- 后续版本升级只需更新仓库后再次按本手册执行，即可增量同步受管文件且保留全部个人记忆。
