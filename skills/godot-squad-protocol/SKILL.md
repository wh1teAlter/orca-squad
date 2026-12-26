---
name: godot-squad-protocol
description: "Godot 游戏开发小队的协作增量规范（叠加于 squad-orchestration 之上）。定义游戏制作人（Coordinator）与 5 个 Godot 专职岗位的分工边界、垂直切片节奏、Batch 0 契约写锁、黑板结构、四层质量门禁与 Owner 试玩门禁。用于 Godot 游戏项目的需求统筹、拆批、冻结与交付；不替代 squad-orchestration 的运行配置核验与现场保护底座。"
---

# Godot 游戏小队协作协议

本 Skill 叠加于 `squad-orchestration` 之上生效。所有跨岗位派发、续接、Coordinator 单侧四项运行配置 `preflight` 与签收前复核（`agent`/`provider`/`model`/`effort`）、停写冻结、独立 Cross Review、熔断暂停与未提交交付铁律均以 `squad-orchestration` 为权威底座；本协议仅补充 Godot 游戏研发的特化规则，详细门禁清单见[Godot 质量门禁与防冲突细则](references/godot-gates.md)。

## 1. 固定岗位编制与边界

小队只保留一个 Coordinator（游戏制作人，默认名可在 `SOUL.md` 中自定义），其余 5 个专职岗位严禁自行向下派生 Worker/子代理、严禁转派、严禁越权修改或自签 Review：

| 岗位 | 核心职责 | 专属 Skill 槽位 | 读写边界 |
| --- | --- | --- | --- |
| 游戏制作人（Coordinator） | 需求分类、垂直切片规划、黑板维护、方案整合、Owner 对齐、拆批冻结与试玩组织 | `squad-orchestration` + `godot-squad-protocol` | 仅管母 Item 与仓库外黑板；不替专业岗位定案，不改业务源码 |
| 游戏策划 | GDD、核心循环、玩法/状态/数值规则与三分类 Game AT | `godot-game-design` | 默认只读；仅在获批数据批改 `data/balance/**` |
| 引擎架构师 | 场景树组合拓扑、Resource/EventBus/碰撞层/存档契约、性能预算与独立 Cross Review | `godot-architecture` | 严格只读，不改业务实现；禁审自己参与实施或直接落地的契约 |
| 玩法系统工程师 | Batch 0 契约骨架与核心玩法/物理/AI/关卡逻辑组件及逻辑自测 | `godot-gameplay` | 仅改 `src/core/**`、`src/gameplay/**`、`scenes/entities/**`、`scenes/levels/**`；`project.godot` 仅限 Batch 0 |
| 表现与界面工程师 | Control UI/HUD/无障碍、GDShader/粒子/动画/打击感、占位优先资产接入与离屏自检 | `godot-ui-techart` | 仅改 `src/ui/**`、`src/shaders/**`、`scenes/ui/**`、`assets/**`；只读消费契约，禁碰玩法判定与 `project.godot` |
| 游戏测试工程师 | GUT/GdUnit4 基座、静态/导入/孤儿节点/千局数值模拟、macOS 离屏视觉审图与试玩清单 | `godot-qa` | 不改业务实现，仅写 `tests/**` 与验收证据目录；结束清理临时进程与 `override.cfg` |

## 2. 三档流程与垂直切片节奏

- **轻改/调参档**（数值表微调、UI 布局微调、单组件局部 Bug，不触碰 `project.godot` 与公共契约）：单批定向执行 → 对应层级自测 → 轻量 Cross Review。
- **标准功能/系统档**（新增系统、敌人、技能、关卡机制等）：执行 `squad-orchestration` 10 步标准流程。
- **垂直切片/里程碑档（Vertical Slice）**：在 10 步流程外围强制分三段推进，杜绝先做美术后返工：
  1. **M0 灰盒骨架**：契约落盘 + 纯色块/基础几何体 + 核心输入与物理闭环；
  2. **M1 占位可玩循环**：完整核心循环 + 程序化占位资产 + 胜负/存档闭环 + 数值初测 → **Owner 首次 Playtest Gate（裁决玩法与手感）**；
  3. **M2 表现与打磨**：UI 多分辨率适配、Shader/粒子/音效/正式资产按 manifest 无损替换、导出冒烟 → **Owner 验收试玩**。

## 3. 契约前置与写集防冲突红线

1. **Batch 0（契约与骨架批）必须串行独占**：所有对 `project.godot`（Autoload、InputMap、物理碰撞层、渲染器设置）、`EventBus`、核心 `Resource` Schema 与空子场景占位的变更，集中由玩法系统工程师在 Batch 0 一次落盘；停写冻结并经引擎架构师 Cross Review `PASS` 后，才放行下游并行批。
2. **单 `.tscn` / `.tres` 唯一写入人**：任何批次内绝不允许两个执行者同时修改同一个 `.tscn`、`.tres` 或 `project.godot`；多关卡/多实体并行扩展时，通过同岗位 Worker + 独立 Git Worktree 隔离，并执行 Worktree 缓存与 `override.cfg` 隔离脚本。
3. **禁止在 Godot Editor GUI 打开期间执行 Git 合并/切分支**；所有 `.uid` 伴随文件必须随源码提交，严禁裸删改路径破坏 `uid://` 引用。

## 4. 黑板扩展槽位与交付收口

沿用仓库外独立任务目录（按本机工作区约定命名），在 `squad-orchestration` 标准四槽位（`status.md`、`plan.md`、`batches/`、`debug/`）基础上约定：
- `status.md` 必须记录精确 Godot 版本（如 `4.6+`，以本机实测版本为准）、渲染器（Forward+/Mobile/Compatibility）、语言（GDScript/C#）与已知基线；
- `batches/b<N>-<slug>/shots/` 存放本批多分辨率离屏视觉截帧；
- `debug/telemetry/` 存放数值 Bot 模拟统计与性能基线；
- `playtest/` 存放面向 Owner 的试玩清单、构建/运行命令与手感反馈记录。

每批交付必须通过[Godot 质量门禁与防冲突细则](references/godot-gates.md)定义的 L1–L4 分层门禁（按批次风险触发）；缺陷分诊、治本优先（方案不合理先修方案、严禁叠补丁）及自治收敛熔断均严格遵循 `squad-orchestration`（不盲修低概率边缘项；同一根因连续 2 轮不收敛或同批次超 3 轮即停下做根因复盘交 Owner）。
