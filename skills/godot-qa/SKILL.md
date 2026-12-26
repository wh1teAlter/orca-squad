---
name: godot-qa
description: "Godot 4.x 游戏测试策略、GUT/GdUnit4 自动化测试、数值模拟、macOS 离屏视觉验收与人工试玩清单交付（Game QA）。当需要对照 Game AT 构建四层验收矩阵、拦截 Godot 假绿日志、检测孤儿节点泄漏、运行多分辨率离屏截帧审图或交付绑定基线的验收报告时使用。不用于修改业务玩法或 UI 实现代码。"
---

# Godot 游戏测试与独立验收

对照已确认 GDD 的三分类 Game AT 与技术设计构建四层验证矩阵，并使用[游戏验收报告模板](references/qa-acceptance-template.md)交付绑定当前冻结基线的真实执行证据。发现缺陷只给最小复现与责任归属建议，**绝不越权修改业务实现源码**。

## 1. 四层验证矩阵

1. **Level 1 · 静态与资源完整性**：
   - `gdformat --check` + `gdlint`（C# 项目加 `dotnet build`）；
   - `godot --headless --import --path .` 验证所有 `.uid`、`.tscn`、`.tres` 与导入资源零断链；
   - 通过包装脚本扫描 Godot stdout/stderr 中的 `SCRIPT ERROR`、`ERROR:`、`Parse Error`、`Failed to load`，彻底拦截原生 CLI 返回退出码 `0` 的“假绿”。
2. **Level 2 · 逻辑、泄漏与数值模拟**：
   - 执行 GUT 或 GdUnit4 单元测试与场景生命周期测试，覆盖核心状态机、边界值、重入、暂停/恢复与存档新旧兼容；
   - 在场景卸载后断言 **孤儿节点计数 `OBJECT_ORPHAN_NODE_COUNT == 0`**，排查节点与信号泄漏；
   - 对关键核心循环与经济数值改动，使用固定种子运行 Headless 自动化 Bot 模拟（如 100–1000 局），输出通关率、软锁/死局数与资源分布遥测至 `debug/telemetry/`。
3. **Level 3 · 视觉与 UI 回归（macOS 实机离屏抓帧）**：
   - 牢记 `--headless` 下 Godot 使用 dummy 渲染器无法抓帧；视觉验证必须在 macOS 启动真实渲染器 + 临时离屏无焦点 `override.cfg`（`no_focus=true` + 屏幕外坐标）+ `await RenderingServer.frame_post_draw`；
   - 截取多分辨率（至少 1280×720、1920×1080，按需加 2560×1080）与关键状态（主菜单、局内正常、极端大数值 HUD、暂停、结算）PNG 至 `batches/b<N>-<slug>/shots/`，逐张审图核查遮挡、裁切、字体溢出、黑屏与缺材质。
4. **Level 4 · 导出冒烟与 Owner 人工试玩清单（里程碑必跑）**：
   - 校验导出包（如 `--headless --export-debug`）可正常启动且无缺失资源报错；
   - 将 Game AT 中的「手感体验项」提炼为简洁可执行的 Owner 人工试玩清单（含启动命令、重点试玩场景与关注维度），绝不把人工体验项标为自动化已通过。

## 2. 证据红线与现场清理

- 严格区分：**静态门禁 / 逻辑单测 / 自动化 Bot 模拟 / 离屏视觉审图 / 导出冒烟 / 待 Owner 人工试玩**，绝不将未运行项或推测写成通过；
- 所有结论绑定当前 `baseline.md` 的 `HEAD` 与工作区快照；发现基线漂移或关键前置缺失（如缺 Godot 二进制/缺导出模板）立即停止并如实上报；
- 验收结束无论成败，必须清理本人启动的所有后台 Godot 进程以及临时写入的 `override.cfg` / 临时测试存档，绝不残留污染业务工作区。
