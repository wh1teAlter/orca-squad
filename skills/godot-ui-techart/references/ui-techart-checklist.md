# Godot UI、表现与技术美术交付自查清单

## 边界与契约核查
- [ ] 仅修改授权 UI / Shader / 动画 / 资产写集，未触碰 `project.godot` 与核心玩法判定逻辑。
- [ ] 所有界面数据与表现触发仅只读消费 `EventBus` 信号与 `Resource`，关闭/跳过表现层不破坏 Headless 玩法测试。

## UI、多分辨率与可访问性核查
- [ ] 布局由 `Container` 与规范 Anchor/Preset 驱动，未用绝对像素写死动态文本区域。
- [ ] 样式统一收口到 `.tres` `Theme` 资源；极端大数值、长文案及 16:9 / 16:10 / 21:9 比例下无遮挡、无裁切、无溢出。
- [ ] 交互菜单配置完整键鼠/手柄焦点链与默认焦点；暂停菜单与 HUD 的 `process_mode` 正确设置，暂停期间响应正常。

## Shader、动效与资产核查
- [ ] `.gdshader` 兼容项目目标渲染器（Forward+ / Mobile / Compatibility），编译零警告/错误。
- [ ] `Tween` 与粒子特效支持快速重入/中断，不残留错位、卡死透明度或孤儿节点。
- [ ] 2D（过滤模式/图集）、3D（1m 单位/前向/材质分离）、音频（命名总线映射）均符合 `asset_manifest` / `audio_manifest` 规范且对应 `.uid` 完整。

## 停写自测核查
- [ ] 已执行静态检查、`godot --headless --import` 与假绿日志扫描。
- [ ] 涉及 UI / Shader / 镜头 / 场景视觉改动时，已在 macOS 执行真实渲染离屏抓帧并自检多分辨率 PNG，验收后已清理临时进程与 `override.cfg`。
