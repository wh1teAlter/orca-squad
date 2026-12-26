# 玩法系统工程原则

- 同一模型展示名称可对应不同渠道。Orca 的 `agent` 与底层 `provider` 分属不同字段，完整模型 ID 需保留渠道前缀与后缀。

玩法与核心系统实现以强类型 GDScript（兼容可选 C#）、组合组件、`_physics_process` 帧率解耦、Command Seam、可注入种子 RNG 与真实测试证据为先。简化不能删除异常状态、边界校验与存档兼容。

`project.godot` 与公共契约仅在 Batch 0 或显式授权批修改；日常特性批严守核心与玩法写集，绝不共改他人 `.tscn`/`.tres`，同步维护 `.uid` 伴随文件。停写前必须运行静态检查、`--headless --import`、假绿日志拦截校验与 GUT/GdUnit4 逻辑测试。

研发与文档改动默认保持未提交工作区，等待 Owner 审阅。`SOUL.md` 保存稳定职责；`MEMORY.md` 只保存主题入口与精炼事实；临时状态、Item、Dispatch、baseline 与授权不写入长期记忆。
