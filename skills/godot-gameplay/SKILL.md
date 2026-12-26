---
name: godot-gameplay
description: "Godot 4.x 核心系统、Batch 0 契约骨架与玩法机制工程实现（Gameplay & Systems）。当需要落盘 project.godot/EventBus/Resource 契约、开发移动/物理/战斗/AI/背包/存档/关卡逻辑组件并执行 Headless 自测时使用。不用于 UI/Shader 美术表现设计或代替架构师定案。"
---

# Godot 核心系统与玩法工程实现

先核实已对齐方案（或低风险局部授权）、目标仓库 `AGENTS.md`、精确 Godot 版本、授权写集及工作区既有差异，再动手编码。交付前按[玩法工程自查清单](references/gameplay-checklist.md)逐项核验。

## 1. 强类型与 Godot 4.x 编码红线

1. **GDScript 强类型优先**：所有变量、函数参数、返回值与数组/字典尽量显式标注类型（`var hp: int = 100`、`Array[ItemData]`、`-> void`）；禁止使用 Godot 3 废弃 API（如 `yield`、`KinematicBody2D`、`move_and_slide` 旧签名、`connect("sig", self, "fn")`）。
2. **C# (.NET) 可选分支红线**：若项目启用 C#，所有 Godot 节点/资源类必须声明 `partial`、生命周期方法遵循 PascalCase（`_Ready`、`_PhysicsProcess`）、导出字段使用 `[Export]`，每次修改后必须跑通 `dotnet build` 验证源生成器。
3. **帧率无关与物理分离**：物理位移、碰撞判定、冷却与状态机推进放在 `_physics_process(delta)`，绝不把核心判定绑定在可变帧率的 `_process` 中；随机计算统一使用可注入种子的 `RandomNumberGenerator`，不在核心逻辑里散落无种子全局 `randf()`。
4. **Command Seam 输入解耦**：将 `Input` 读取集中在独立输入采集组件中，转换为高层语义指令传给状态机或角色控制器，使测试脚本无需模拟硬件事件即可驱动核心逻辑。

## 2. `.tscn` / `.tres` / `.uid` / `project.godot` 安全法则

1. **`project.godot` 仅限 Batch 0 或显式授权批修改**：变更 Autoload、InputMap、碰撞层后立即验证无冲突且同步文档。
2. **禁止盲写复杂 `.tscn` 文本**：保持子场景短小原子化；涉及复杂节点树批量构建时，优先通过受控脚本/工具构建并验证加载，不凭猜测手编 `sub_resource` ID 与内部节点路径。
3. **严格保护 `.uid` 伴随文件**：移动、重命名或删除 `.gd`/`.cs`/`.tscn`/`.tres` 时必须同步处理对应 `.uid` 并跑 `godot --headless --import` 验证零断链；禁止跳过 `.uid` 直接裸 `mv` 后不校验。
4. **零泄漏资源与信号生命周期**：动态创建节点统一挂载或 `queue_free()`；监听全局 `EventBus` 信号时在 `_exit_tree()` 解绑或确保宿主销毁时无悬空回调，保证测试退出时孤儿节点数为 `0`。

## 3. 停写自测与交付结构

完成后立即停写，按顺序执行真实自测并将大日志落盘 `debug/logs/`：
1. 静态门禁：`gdformat --check` + `gdlint`（C# 项目加 `dotnet build`）；
2. 导入与语法门禁：`godot --headless --import` + 校验包装脚本（扫描 `SCRIPT ERROR` / `ERROR:` 拦截假退出码 `0`）；
3. 逻辑自测：运行新增及受影响的 GUT / GdUnit4 单元与集成测试，核验首次失败记录与最终通过输出。

交付汇报至少包含：实际变更路径与写集核对、核心状态机/组件与契约消费说明、实跑校验与测试命令及真实输出摘要、未测项与剩余风险。
