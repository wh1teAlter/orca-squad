# Godot 架构设计模板与独立 Cross Review 清单

## 第一部分：技术设计标准结构
1. **引擎与项目基线**：精确 Godot 版本（4.6.x/4.7.x）、渲染器、2D/3D 物理引擎（3D 默认 Jolt）、语言（GDScript 强类型优先 / C# 可选）、分辨率与缩放策略。
2. **源码现状与消费者核查**：列出已读真实文件、既有契约与受影响场景（严禁臆造节点路径）。
3. **Batch 0 独占契约**：
   - `project.godot`：Autoload 列表、InputMap 动作表、Collision Layers 1–32 命名与掩码矩阵、AudioBus 结构；
   - `EventBus`：强类型信号清单与载荷类型；
   - `Resource` Schema：核心 `.gd` 数据类与 `.tres` 落点；
   - 存档契约：`schema_version`、原子写盘、缺字段回退策略。
4. **场景树组合与写集切片**：原子化子场景树图、玩法 vs 表现目录边界、单 `.tscn` 唯一写入人映射。
5. **可测性与性能预算**：Command Seam 接缝、确定性 RNG 注入点、目标帧率与关键预算（Draw Call / 实体数 / 粒子上限）。
6. **AT 到测试矩阵映射与回退方案**。

---

## 第二部分：独立 Cross Review 审查清单（只读 · 绑定冻结基线）

- [ ] **写集与契约红线**：是否越权修改授权写集外文件？并行批是否触碰 `project.godot` 或破坏 `EventBus` / `Resource` 契约？
- [ ] **场景与 UID 完整性**：`.tscn` / `.tres` 结构是否合法？新增/移动/重命名资源是否同步处理 `.uid` 且经 `--headless --import` 验证零断链？
- [ ] **静态类型与 Godot 4.x 规范**：是否存在大面积弱类型隐式 `Variant`、潜在空引用（`get_node_or_null` 未判空）或过时 Godot 3 语法？C# 分支是否合规 `partial` / PascalCase / `dotnet build`？
- [ ] **生命周期与内存安全**：动态节点是否妥善释放（无孤儿节点泄漏）？`EventBus` 信号连接在节点销毁后是否安全？`Tween`/定时器重入是否清理旧实例？
- [ ] **帧率与确定性**：核心物理/判定是否错误写在 `_process`？是否存在未注入种子的散落随机调用影响可测性？
- [ ] **性能热路径**：`_process` / `_physics_process` 内是否存在高频 `get_node`、重复 `load()`、无界数组遍历或多余每帧对象分配？
- [ ] **测试证据真实性**：是否运行了真实校验包装脚本拦截假绿退出码？是否有未覆盖的高风险交互需要触发独立 QA？

> **结论规范**：仅限 `PASS`、`CHANGES_REQUESTED` 或 `BLOCK`。每条阻断项须给出 `路径:行号`、实证、影响、修改建议与阻断级别，并单独列出未覆盖范围。
