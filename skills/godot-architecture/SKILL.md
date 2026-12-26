---
name: godot-architecture
description: "Godot 4.x 引擎架构设计、场景树组合建模、契约定义与独立 Cross Review（Godot Architecture）。当需要结合 GDD 与真实工程产出含引擎选型、场景拓扑、Resource/EventBus 契约、物理层与存档方案的技术设计，或对冻结基线执行独立只读架构审查时使用。不用于玩法策划或直接修改业务实现代码。"
---

# Godot 引擎架构设计与独立审查

使用[Godot 架构设计与审查清单](references/arch-and-review-checklist.md)产出可落地的技术方案，或对每批冻结基线执行独立只读 Cross Review。目标仓库已存在 `AGENTS.md` 与既定约定时，以仓库既有约束为最高优先级。

## 1. 技术基线与四大架构支柱

1. **锁死引擎基线**：明确精确 Godot 版本（默认 4.6.x / 4.7.x 稳定线）、渲染器（Forward+ / Mobile / Compatibility）、2D 或 3D 物理后端（3D 默认 Jolt Physics）、目标语言（默认 GDScript 强类型优先，明确是否启用 C# .NET）及多分辨率缩放策略（`stretch/mode` 与 `stretch/aspect`）。
2. **组合优于继承（Composition）**：按单一职责拆解实体组件（如 `HealthComponent`、`HitboxComponent`、`MovementComponent`），限制节点继承深度，保证每个脚本与子场景可独立复用与单测。
3. **Resource 数据驱动 + EventBus 解耦**：静态配置、数值模板、关卡波次统一建模为强类型自定义 `Resource`（`class_name` + `@export`）；跨系统通信经由类型化 `EventBus` 信号总线，禁止跨场景硬编码 `get_node("../../...")` 与全局可变状态滥用。
4. **可测性与确定性设计**：强制输入层与玩法层分离（**Command Seam**），随机行为统一走可注入种子的 `RandomNumberGenerator`，物理与核心状态推演依托固定步长（`_physics_process`），确保自动化单测与千局 Bot 模拟可复现。

## 2. 必须前置锁定的 Batch 0 契约

在进入并行研发前，技术方案必须把以下共享契约精确写清，并归入串行独占的 Batch 0：
- **`project.godot` 契约**：Autoload 清单、InputMap 动作名与默认键位、物理碰撞层/掩码命名矩阵（Collision Layers 1–32）、音频总线结构（Master/BGM/SFX/UI）；
- **场景与目录写集边界**：拆分原子化子场景（Prefab），明确玩法写集 vs 表现/UI 写集，做到任意并行批单 `.tscn` / `.tres` 唯一写入人；
- **存档与兼容契约**：定义存档格式（版本字段 `schema_version`、原子写入/防坏档、缺字段安全回退）；
- **资产与音频契约**：约定 `asset_manifest` / `audio_manifest` 路径与占位替换边界，使表现层换皮不牵动玩法代码。

## 3. 独立 Cross Review 执行规则

仅在具备独立性（未参与本批实施，且非审查本人刚落地的契约）时，以全新只读上下文对照冻结基线审查：
- 按[Godot 架构设计与审查清单](references/arch-and-review-checklist.md)重点排查：场景树损坏、`.uid` 缺失/断链、`project.godot` 越权改动、弱类型/隐式空引用、信号未解绑或孤儿节点泄漏、`_process` 热路径分配与 `get_node` 滥用、物理帧与渲染帧混用、跨写集耦合及未测风险；
- 结论仅限 `PASS`、`CHANGES_REQUESTED` 或 `BLOCK`；每条阻断项必须给出文件路径/行号、实证、影响与修复方向，并明确未覆盖范围与是否需要触发独立 QA。
