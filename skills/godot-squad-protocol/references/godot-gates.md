# Godot 质量门禁与防冲突细则

## 1. 批次写锁与防冲突矩阵

| 目标路径 / 资源 | 唯一维护阶段 / 写入人 | 严禁行为 |
| --- | --- | --- |
| `project.godot`（Autoload/InputMap/物理层/渲染器） | Batch 0（串行独占，玩法系统工程师） | 并行特性批修改、双人同改 |
| `src/core/event_bus.gd`、`src/data/*.gd`（公共 Resource Schema） | Batch 0 契约批（玩法系统工程师） | 消费方私自改签名不通知上游 |
| 任意 `.tscn` / `.tres` 文件 | 单批唯一指定写入人 | 两名执行者同批修改同一场景/资源 |
| `*.uid` 伴随文件 | 跟随对应源码/资源同批写入 | 裸 `mv`/`rm` 留孤儿 `.uid` 或漏提交 `.uid` |
| `override.cfg`（本地离屏/Worktree 隔离配置） | `.gitignore` 忽略，仅临时生成并清理 | 提交进 Git 仓库 |

## 2. Worktree 并发与环境隔离规程

1. **缓存同步**：同岗位并发 Worker 创建新 Git Worktree 后，先从主仓复制 `.godot/imported/` 到新 Worktree，避免重复全量导入资产。
2. **`user://` 隔离**：每个并行 Worktree 在根部写入被 `.gitignore` 忽略的 `override.cfg`，将 `application/config/custom_user_dir_name` 指向独立目录，防止并行跑测互相踩存档。
3. **Editor 互斥**：Godot Editor GUI 处于打开状态时，严禁对该目录执行 `git checkout`、`git merge`、`git rebase` 或批量改动 `.tscn`/`.uid`。
4. **MCP 端口隔离（后续按需启用时）**：并发 Worker 优先使用无头 CLI 或文件级 MCP；实时编辑器 WebSocket MCP 仅绑单一主编辑实例或显式分配不冲突的 `127.0.0.1` 端口。

## 3. 四层门禁触发条件

| 门禁层级 | 核心内容 | 默认触发时机 |
| --- | --- | --- |
| **L1 静态与资源** | `gdformat --check`、`gdlint`（C# 加 `dotnet build`）、`godot --headless --import`、假绿日志扫描 | 每批停写必跑 |
| **L2 逻辑与模拟** | GUT/GdUnit4 单元与场景测试、孤儿节点 `== 0` 断言、固定种子 Bot 模拟 | 玩法/核心/数值/存档批必跑 |
| **L3 macOS 离屏视觉** | 真实渲染器 + 离屏 `override.cfg` + `frame_post_draw` 多分辨率截帧审图 | UI/HUD/Shader/相机/关卡表现高风险批、Owner 指定或 Review 要求时必跑 |
| **L4 导出与人工试玩** | `--headless --export-debug` 冒烟 + Owner Playtest 清单 | 垂直切片（M1/M2）及发版里程碑必跑 |

## 4. 独立 QA 触发口径（对齐 `squad-orchestration`）

常规低风险批次不默认双开 QA，仅在满足以下任一条件时对冻结基线启动独立 QA：
1. 命中高风险：涉及 `project.godot` 契约、存档兼容、核心状态机、数值经济、多分辨率 UI/Shader 或里程碑集成；
2. Owner 明确要求；
3. 引擎架构师独立 Cross Review 明确要求行为或视觉验收。
