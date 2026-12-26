# Godot 游戏 QA 独立验收报告模板

## 1. 基线与验证范围
- **绑定基线**：`batches/b<N>-<slug>/baseline.md`（工作区路径、分支、`HEAD`）
- **引擎环境**：精确 Godot 版本、渲染器、测试框架（GUT / GdUnit4）
- **总体结论**：`PASS` / `CHANGES_REQUESTED` / `BLOCK`
- **覆盖摘要**：总 Game AT 数 / 已验通过 / 失败阻断 / 待 Owner 人工试玩 / 未覆盖

## 2. 四层门禁真实执行记录
| 层级 | 执行命令 | 真实结果 | 日志 / 截帧证据路径 |
| --- | --- | --- | --- |
| L1 静态与资源（Format/Lint/Import/假绿扫描） | `...` | PASS / FAIL / SKIP | `debug/logs/...` |
| L2 逻辑、孤儿节点与 Bot 模拟 | `...` | PASS / FAIL / SKIP（孤儿节点数：0） | `debug/logs/...`, `debug/telemetry/...` |
| L3 macOS 离屏视觉回归（多分辨率审图） | `...` | PASS / FAIL / N/A | `batches/b<N>/shots/*.png` |
| L4 导出冒烟（按里程碑） | `...` | PASS / FAIL / N/A | `debug/logs/...` |

## 3. Game AT 逐条验收台账
| AT 编号 | 分类（规则/视觉/手感） | 验证层级 | 状态 | 证据或未测说明 |
| --- | --- | --- | --- | --- |
| AT-L1 | 规则可测 | L2 逻辑单测 | PASS | ... |
| AT-V1 | 视觉界面 | L3 离屏截帧 | PASS | `shots/hud_1080p.png` |
| AT-P1 | 手感体验 | 待人工试玩 | PENDING_PLAYTEST | 见第 5 节试玩清单 |

## 4. 缺陷清单（如有）
- **缺陷 ID / 严重度 / 关联 AT / 建议责任岗位**
- **前置条件与最小复现步骤**（含确定性种子或命令）
- **期望结果 vs 实际结果**（附错误日志或截图文件名）

## 5. 给 Owner 的人工试玩清单（Playtest Script）
- **运行方式**：启动命令或导出包位置
- **重点试玩场景与关注项**：仅列自动化无法替代的操控手感、镜头舒适度、节奏与乐趣维度

## 6. 现场清理与未覆盖声明
- 已确认清理全部临时 Godot 进程、临时 `override.cfg` 与临时测试存档。
- 如实列出本次未覆盖环境/设备/边界与剩余风险。
