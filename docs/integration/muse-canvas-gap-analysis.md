# Muse-Canvas 对照

研究在独立临时目录完成。以下固定版本均完成 Git 克隆与源码检查，未运行安装脚本或启动参考应用。

| 仓库 | Commit |
| --- | --- |
| [Muse-Canvas](https://github.com/huwanbin/Muse-Canvas/tree/46d217189d13aeee690b6211f8a87674d70e4536) | `46d217189d13aeee690b6211f8a87674d70e4536` |
| [infinite-canvas](https://github.com/basketikun/infinite-canvas/tree/63f6c597911a18954ea7ae26aa0b56dea27fbfce) | `63f6c597911a18954ea7ae26aa0b56dea27fbfce` |
| [muse2api](https://github.com/czg86389-hub/muse2api/tree/ba547d04a54c1bd5bb5ca8714c82e39fb35322f8) | `ba547d04a54c1bd5bb5ca8714c82e39fb35322f8` |

| 源码依据 | 可用设计与本次决策 |
| --- | --- |
| `source/infinite-canvas/web/src/components/canvas/canvas-connections.tsx`、`web/src/stores/canvas/use-canvas-store.ts` | 对照节点连线和视口交互。参考项目用 Zustand 持久化浏览器状态，Studio 保留服务端项目、版本和媒体归属。 |
| `web/src/services/api/{model-plugin,image,video}.ts` 与 `muse2api/app.py` | 参考实现上传图像及多个视频参考字段。Studio 采用本机公开的异步 JSON 合同，避免让浏览器持有渠道密钥。 |
| `canvas-agent/src/{canvas,server}`、`canvas-agent/src/agent/codex-client.ts` | 参考项目在 CanvasSession、SSE 和 MCP 之间转发操作。Studio 本期复用账号和任务系统，限制为三类无副作用的预览工具，保留手工导入 Codex 方案。 |
| `canvas_server.py`、`install.sh`、`NOTICE` | 核对渠道锁定和部署结构。没有把分发版本、Agent 运行配置或安装脚本并入 Studio。 |

三套参考源码为 MIT。其 LICENSE、NOTICE 与上游归属保留在研究副本，未复制第三方源码或分发资产进入 Studio。本机的 Muse 网关合同以本地 `app/routers/v1.py` 为准，详见 [接口差异](muse-provider.md)。

与参考仓库相比，Studio 这次新增的差异是账号和项目隔离下的同一数据库、版本冲突检测、任务积分账本、依赖调度、跟踪生成素材和审核锁定。参考仓库更完整的 Codex App Server、实时工具往返、多媒体插件和专用 multipart 兼容仍属于差距。
