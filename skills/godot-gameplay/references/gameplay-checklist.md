# Godot 玩法与核心系统交付自查清单

## 实施前核查
- [ ] 已确认对齐方案（或低风险授权）、精确 Godot 版本、分支、起始 `HEAD` 与工作区既有改动。
- [ ] 明确本批授权写集，确认无其他执行者共享同一 `.tscn` / `.tres` / `project.godot`。

## 编码与架构核查
- [ ] GDScript 全量显式类型标注，无 Godot 3 过时语法；若使用 C#，所有 Godot 类均为 `partial` 且生命周期使用 PascalCase。
- [ ] 核心位移、物理碰撞、状态机与冷却推进位于 `_physics_process(delta)`，与渲染帧率解耦。
- [ ] 输入采集经由 Command Seam 转为高层语义命令，逻辑组件可脱离硬件输入独立单测。
- [ ] 随机行为通过可注入种子的 `RandomNumberGenerator` 驱动，支持确定性复现。
- [ ] 自定义 `Resource` 保留合法默认值与 `schema_version`（如涉及持久化），缺字段可安全回退。
- [ ] 动态生成节点与全局信号连接具备明确清理路径，无孤儿节点与悬空回调。
- [ ] 凡新增/移动/重命名资产均已同步处理 `.uid` 文件。

## 停写自测核查（日志落盘 `debug/logs/`）
- [ ] 已执行 `gdformat --check` 与 `gdlint`（C# 加 `dotnet build`）。
- [ ] 已执行 `godot --headless --import --path .` 且零导入/UID 断链报错。
- [ ] 已通过统一校验脚本运行脚本检查与 GUT/GdUnit4 单元/集成测试，确认无假绿 `SCRIPT ERROR` / `ERROR:`。
- [ ] 已保留首次失败记录（如有）与最终真实通过命令摘要，未擅自提交/推送/修改授权外文件。
