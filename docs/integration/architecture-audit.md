# MUSE Studio 集成审计

审计基线为 Studio `401c0e5`、本地 Muse 网关 `7719c86b564ec5992259723b0eaf104c3d503c25`。检查了两个关联会话最近的工作记录。它们各自在其他 worktree 开发，本次没有合并那些未完成的改动。Studio 集成在 `codex/muse-studio-integration` 完成，源码与相关设计、验收文档已纳入 `main`。

| 领域 | 现有实现 | 集成决定 |
| --- | --- | --- |
| 页面与画布 | `src/main.jsx` 中的 React Canvas，DOM 节点与 SVG 曲线，本地组件状态，固定坐标范围 | 保留左侧「无限画布」入口及 DOM/SVG 结构。将组件拆到 `src/StudioCanvas.jsx`，加入可移动视口、按可见范围渲染、保存与任务状态。 |
| 事实数据 | `lib/db.mjs` 的 SQLite schema 2，`canvases.document` 为节点和边 JSON，`version` 做比较更新 | 沿用主项目数据和项目归属。设定、分镜和时间线读取同一份画布文档。 |
| 权限与资产 | `server.mjs` 的账号会话、CSRF 和归属检查，`lib/media.mjs` 校验、保存并私有下载媒体 | Muse 参考图仅从当前项目的资产 ID 解析。输出交给现有资产中心。 |
| 模型、任务、积分 | `lib/worker.mjs` 以现有 SQLite 队列调用 New API，`lib/db.mjs` 负责幂等冻结和结算 | 扩展 worker 的 Muse 分支。沿用已验证的 New API 请求和账本，不启动独立 Studio worker。 |
| Agent | `src/Creator.jsx` 和 `lib/worker.mjs` 以模型文本产出图片计划 | 画布内提供独立导演对话。新请求可启用自动执行，服务端原子保存和审计，修改未选节点或素材绑定需预览确认。 |
| 影视后期 | 当前没有时间线与 FFmpeg 持久化任务 | 先支持审核资产固定、顺序、裁剪和有上限的本地 MP4 导出。 |

本地 Muse 网关是 FastAPI，当前默认协议引擎在本机启动无需 Chromium。仅使用 `app/routers/v1.py` 的公开 Bearer 路由。号池、管理接口、调度和网关数据库全部由原服务管理。详见 [Muse Provider](muse-provider.md)。

兼容性检查覆盖旧任务参数、旧 API 调用以及 SQLite v1/v2 升级。v4 为现有画布补录当前版本，新增版本表、导演预览审计和查询索引。工作流元数据继续写入既有 JSON 列。v5 支持从 v3 和 v4 升级，保留已有渠道指纹，缺失指纹时标记为 `legacy`。回滚旧 worker 使用升级前一致快照。
