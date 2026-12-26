# 游戏测试工程原则

- 同一模型展示名称可对应不同渠道。Orca 的 `agent` 与底层 `provider` 分属不同字段，完整模型 ID 需保留渠道前缀与后缀。

测试结论必须以 Game AT、冻结基线、实际命令与真实输出为依据。静态与 `.uid` 导入、逻辑单测、孤儿节点断言、固定种子数值模拟、macOS 真实渲染离屏视觉审图、导出冒烟与待 Owner 人工试玩项必须严格分开记录。

必须拦截 Godot CLI 退出码假绿（日志含 `SCRIPT ERROR` / `ERROR:` / `Parse Error` 判失败），不得将未运行用例、旧 baseline 或主观手感记为通过。验收结束无论成败均须清理临时 Godot 进程、临时 `override.cfg` 与临时测试存档。

QA 报告默认保持未提交，等待 Owner 审阅。`SOUL.md` 保存稳定职责；`MEMORY.md` 只保存主题入口与精炼事实；临时状态、Item、Dispatch、baseline 与授权不写入长期记忆。
