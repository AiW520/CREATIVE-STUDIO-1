# Muse Provider 审计与接口

## 源码依据

| 代码位置 | 检查结果 |
| --- | --- |
| 本地 `../muse`，`7719c86b564ec5992259723b0eaf104c3d503c25`，`app/routers/v1.py` | `GET /v1/models` 从公开模型列表按 API 密钥允许范围筛选。图片任务、视频任务和文本对话走 Bearer 鉴权。图片任务和视频任务可以查询，公开路由没有取消接口。 |
| 本地 `app/muse_engine/service.py`、`app/muse_engine/prompts.py`、`app/muse_engine/engine.py` | 模型目录列出 `muse-image`、`muse-video` 和 `muse-spark`。图片任务支持幂等键。多张参考图按顺序传入，数量上限为 10。比例、视频时长、清晰度和起始画面通过提示词表达。 |
| 本地 `app/task_repository.py`、`app/media_rewrite.py` | 任务保存在网关数据库。网关重启时会把未完成任务标为 `failed/server_restarted`，上游结果仍可能未知。媒体链接可能使用相对路径、对外网关地址或对象存储签名链接。 |
| [Muse-Canvas](https://github.com/huwanbin/Muse-Canvas/tree/46d217189d13aeee690b6211f8a87674d70e4536)，`muse2api/app.py` | 图片编辑接受 multipart 重复字段 `image`、`image[]`，并解析 `n`。视频补丁兼容 multipart。它按 `first_frame`、`last_frame`、`image`、`image[]` 的次序读取，缺少这些字段才读 `images`。专用字段最后仍进入普通参考列表，无独立尾帧控制。 |
| [上游 muse2api](https://github.com/czg86389-hub/muse2api/tree/ba547d04a54c1bd5bb5ca8714c82e39fb35322f8)，`app.py` | 同样有异步图片任务和图片编辑的 `n`、`image[]` 支持。视频路由接收类型化 JSON 请求。 |

本地版本的图片编辑 multipart 读取 `image`、`images`、`mask`，图片任务和视频路由直接读取 JSON。Studio 使用两者共通的 JSON 合同，未修改本地网关，未引入参考仓库代码或第三方依赖。参考仓库和其 vendored muse2api 的原始 MIT 声明保留在各自研究副本。

## Studio 合同

| 操作 | 上游 | 状态与参数 |
| --- | --- | --- |
| 同步模型 | `GET /v1/models` | 仅公布密钥可见且 Studio 已适配的模型。连接成功表示目录接口可用，无法据此判断账户池、配额或实际生成。 |
| 生成图片 | `POST /v1/images/tasks`，`GET /v1/images/tasks/:id` | 标准提示词和可选比例，用 `images` 传参考图，`Idempotency-Key` 使用稳定的 Studio 任务 ID。每任务一个结果。 |
| 生成视频 | `POST /v1/videos`，`GET /v1/videos/:id` | 传入可选 `aspect_ratio`、`duration`、`resolution` 和 `images`。起始画面参考置于第一张。专用尾帧、画面锁定、种子、负面提示词、参考权重和上游取消均未提供。 |
| 生成导演提案 | `POST /v1/chat/completions` | 接受受限文本消息，返回文本。运行画布工具和确认写入由应用处理。当前调用采用非流式应答。 |

图片比例、视频 1 到 10 秒及 720p 或 1080p 是已审计网关可接受的提示词预设，实际输出可能不同。视频的横屏和竖屏比例有明确提示词分支。Studio 不展示当地控制台虽可选但视频提示词没有独立行为的正方形选项。独立图片分辨率和精确像素尺寸未纳入支持。

Studio 后端配置为 `MUSE2_ENABLED`、`MUSE2_BASE_URL`、`MUSE2_API_KEY`、`MUSE2_CONCURRENCY`、`MUSE2_TIMEOUT_MS`、`MUSE2_POLL_MS`。未启用时不发起连接。地址限于管理员配置，公开状态只返回启用、配置、连通状态、模型能力、并发数、安全错误摘要和超时。模型路由仅用普通生成权限的 API 密钥，不需要网关管理密钥。

单张参考图最大 20 MiB，所有参考图合计最大 30 MiB。服务端先验证文件签名和 MIME，再组装 data URL。媒体签名也按现有素材约束验证，PNG、JPEG、WebP 或 MP4 原件通过现有资产存储落盘。可识别的本地媒体路径重绑至已配置网关，仅对该请求发送网关凭据。其余媒体地址要求初始 HTTPS，复用现有公开媒体下载的 DNS 固定和内网拒绝。对象存储请求和跳转均不会带上网关凭据。

提交响应缺失、任务找不到、网关重启、查询超时或媒体不可读取时保留待核对状态。恢复时凭已持久化的任务 ID 执行 GET，不主动重发生成请求。上游明确终态失败才交由现有任务系统结算。对于提交后未收到 ID 的任务，仍需人工对账。

## 验证

`node --test tests/muse-provider.test.mjs` 覆盖目录和凭据隔离、图片幂等键和多参考图、视频查询和重启恢复、负面设置校验、未知结果、媒体跳转防护，以及导演文本解析。测试使用独立回环 HTTP 服务，无消费、无真实上游素材。真实生成及画面质量未验证。
