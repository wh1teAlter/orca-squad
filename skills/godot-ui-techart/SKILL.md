---
name: godot-ui-techart
description: "Godot 4.x UI/HUD、多分辨率适配、GDShader、动画粒子打击感与占位优先资产管线实现（UI & Tech Art）。当需要开发界面组件、主题与焦点导航、编写着色器/粒子/相机反馈、接入 2D/3D/音频资产并做 macOS 离屏视觉自检时使用。不用于修改核心玩法判定、存档逻辑或越权改写 project.godot。"
---

# Godot UI、表现与技术美术实现

先核实已对齐方案、仓库 `AGENTS.md`、视觉规范（`art_bible.md`）与授权写集，再实施。表现层只读消费 `EventBus` 信号与 `Resource` 数据，**不越权改写核心玩法判定、物理规则或 `project.godot`**。交付前按[UI 与表现自查清单](references/ui-techart-checklist.md)核对。

## 1. Control UI、多分辨率与可访问性红线

1. **容器驱动布局**：优先使用 `MarginContainer`、`VBoxContainer`/`HBoxContainer`、`GridContainer` 与规范 Anchor/Preset，禁止在动态文本与多分辨率场景下写死绝对像素坐标。
2. **多比例与极端值安全**：HUD 与弹窗必须承受长文案、大数值（如 `999,999`）与常见宽高比（16:9 / 16:10 / 21:9）不重叠、不裁切、不溢出屏幕；统一使用 `.tres` `Theme` 资源管理字体、间距与状态样式。
3. **焦点导航与暂停隔离**：交互菜单配置清晰的键鼠/手柄焦点链（`focus_neighbor_*`）与默认焦点；暂停菜单与游戏内 HUD 明确设置 `process_mode`（如 `PROCESS_MODE_WHEN_PAUSED` / `ALWAYS`），防止暂停时界面卡死。

## 2. Tech Art、GDShader 与打击感（Juice）

1. **GDShader 兼容与预算**：编写 `.gdshader` 时明确目标渲染器兼容性（Forward+ / Mobile / Compatibility），避免在移动端或兼容性渲染器中使用不支持的采样/特性；控制透明叠层（Overdraw）与动态光源数量。
2. **表现与逻辑解耦**：受击闪白、顿帧、屏幕震动、粒子爆发（`GPUParticles2D/3D`）、音效触发与 `AnimationTree` 切换全部由玩法发出的事件驱动，保证关闭/跳过表现层时玩法逻辑仍可独立在 Headless 下跑通。
3. **动效可中断与防重入**：`Tween` 动画触发前清理/覆盖旧实例，状态快速切换时不错位、不残留缩放或透明度异常。

## 3. Placeholder-First 资产与音频管线

1. **先占位后替换**：M0/M1 阶段使用程序化几何体、纯色/网格占位图或程序化占位 `.wav`，严禁因等美术/音频停滞玩法联调。
2. **Manifest 驱动替换**：图片/精灵表、3D `.glb` 与音效/BGM 统一登记在 `asset_manifest` / `audio_manifest` 中，规范导入参数：
   - **2D**：明确像素风过滤模式（`Nearest` 防糊边）vs 高清矢量/线性过滤、Mipmap 与图集切分；
   - **3D**：统一 `1 unit = 1 meter`、面向约定（Godot 标准 `-Z` 前向、Y-up）、材质与碰撞网格分离；
   - **音频**：统一挂载命名音频总线（BGM/SFX/UI），支持静音与音量独立调节。

## 4. 停写自测（含 macOS 离屏视觉自检）

- 运行静态与导入检查（`gdformat --check`、`gdlint`、`godot --headless --import`，确认 `.uid` 与着色器编译零报错）；
- 涉及 UI/Shader/相机/关卡表现改动时，在 macOS 本机使用离屏无焦点 `override.cfg` + 真实渲染器抓取关键状态与多分辨率 PNG 落盘 `debug/shots/`，自检无黑屏、无材质丢失、无文本截断与重叠，结束后立即清理临时进程与 `override.cfg`。
