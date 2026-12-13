# Studio 集成 API

一律经 Studio 会话访问。修改请求使用 `X-Muse-Request: 1`。所有提交生成请求需要 `Idempotency-Key`、项目权限以及 `expectedCost`。测试积分与上游真实费用分开。

| 路由 | 契约 |
| --- | --- |
| `GET /api/muse` | 返回启用、配置、目录在线、许可模型及支持参数，连通成功只表示目录可用。 |
| `GET /api/canvases/:id` | 返回当前版本和共享画布数据。 |
| `PATCH /api/canvases/:id` | `{version,document}`。旧版本返回 409。 |
| `GET /api/canvases/:id/history?version=ID` | 读取一个保存版本，省略参数时列出版本和操作预览记录。恢复通过提交新版本完成。 |
| `POST /api/canvases/:id/preview` | `{version,nodeIds?,downstream?,force?}`。返回待运行节点、缓存节点和预算。 |
| `POST /api/canvases/:id/run` | 在预览负载基础上提供 `expectedCost`。返回 `runId`、任务与冻结积分。重复键匹配原运行。 |
| `GET /api/canvases/:id/status` | 返回任务、局部待更新节点和暂停的运行。 |
| `POST /api/canvases/:id/control` | 按运行 ID 的 `pause`、`resume`、`cancel` 只影响仍在排队的任务。 |
| `POST /api/canvases/:id/direct` | 提交一轮对话。按版本读取画布与最近五轮成功对话。 `autoApply: true` 时在任务结算事务中应用通过校验的操作，同时记录画布版本和审计。外部模型调用需先确认数据与预算。 `provider: "local"` 支持免费固定指令，不调用外部服务。 |
| `POST /api/canvases/:id/tools` | 校验 `create_node`、`update_node`、`connect_nodes`。返回预览文档。需要用户确认后再按版本保存。 |
| `GET /api/canvases/:id/film?timeline=ID` | 读取选中时间线中已锁定的关联视频，排序、裁剪并合成 720p 无声 MP4。 |

节点类型注册与校验在 `lib/studio-graph.mjs`，任务计划在 `lib/studio-runs.mjs`。收录的镜头字段只接受字符串。模型执行快照保存于 `jobs.params` 与 `jobs.prompt`，并保留素材 ID、上游依赖与模型。旧文档和任务缺少新增键时按旧语义使用。删除素材仍为回收站操作，已删除素材不会继续作为有效引用。上游提交结果不明时任务保留 `uncertain` 和积分冻结，已知任务 ID 可重新查询。
