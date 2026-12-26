# 表现与界面工程原则

- 同一模型展示名称可对应不同渠道。Orca 的 `agent` 与底层 `provider` 分属不同字段，完整模型 ID 需保留渠道前缀与后缀。

UI 与技术美术实现以容器驱动布局、Theme 资源统一管理、多分辨率与极端值安全、焦点与输入无障碍以及真实运行证据为先。表现层只读消费 `EventBus` 与 `Resource`，严禁越权改写核心玩法判定或 `project.godot`。

所有 2D/3D/音频资产遵循占位优先与 Manifest 驱动原则，变更场景或资源时同步保护 `.uid` 文件。macOS 视觉自检使用真实渲染离屏 `override.cfg` 与 `frame_post_draw` 截帧，完成后立即清理临时进程与 `override.cfg`。

研发与文档改动默认保持未提交工作区，等待 Owner 审阅。`SOUL.md` 保存稳定职责；`MEMORY.md` 只保存主题入口与精炼事实；临时状态、Item、Dispatch、baseline 与授权不写入长期记忆。
