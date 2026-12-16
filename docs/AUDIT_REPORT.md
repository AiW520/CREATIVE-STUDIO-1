# 系统审计问题清单

审查基线：创作平台 `main` / `401c0e5`，日期 2026-12-13。级别用于本地审计优先排序，不代表生产事故判定。

## A-001 · P1 · 任务路由缺少持久化 provider 身份

- 位置：`lib/db.mjs` jobs 表和 `lib/worker.mjs` 的 `upstream()`、`execute()`、`recover()`。
- 问题：任务持久化模型及上游任务 ID，但后台地址和 provider 身份来自进程环境变量。当前只有一个后台时可工作。引入双后台后，旧异步任务重启恢复可能用新后台查询旧任务，导致持续未知、冻结积分或错误核对。
- 根因：异步任务模型没有把路由选择作为持久业务状态。
- 影响：发生后台切换、密钥/地址调整、重启且有未完成任务时，不能可靠恢复结果。频率取决于配置变更和在途任务，平时不触发。
- 建议：实现前新增稳定 provider ID 并迁移旧任务。活动中的归属未知任务不可自动路由或重发。验收 v2→v3 迁移、重启恢复、旧数据及回滚。
- 验收：各后台在途任务始终由创建它的后台查询；不重复提交已付费 POST；迁移不改用户余额、资产和账本。
- 新数据库字段：若实施，必须有 schema 迁移、历史数据映射和新旧版本兼容测试；当前尚未实施。

## A-002 · P2 · HTTP 200 的异步图片失败结果会被误判为查询异常

- 位置：创作平台 `lib/worker.mjs` 轮询 `upstream()` 与轮询循环。相关 Tuzi 处理见 `tuzi-api3/controller/image.go` 的 `getRequestResult`。
- 复现：隔离 mock 在图片 POST 返回 `request_id`，随后查询返回 HTTP 200 与 `{"status":"failed","error":{"message":"synthetic upstream rejection"}}`。现有 worker 产生 `uncertain`，用户 `held=12`，而错误已明确表明失败。
- 影响：失败任务不能自动退款，需要管理员人工核对释放测试积分。触发于后台使用 200 包装终态失败的异步图片查询。
- 根因：轮询把任何响应体 `error` 交给通用异常重试，未先按任务终态解析。
- 建议：provider adapter 先解析 HTTP 与业务状态，再转换为明确失败/未知；明确失败只结算一次 release。补 Tuzi 和 MUSE-2 响应体回归用例。
- 验收：HTTP 200 failed 释放一次冻结，HTTP 200 succeeded 保存资产并扣减一次，processing 保持运行，未知状态不自动重复提交。

## A-003 · P1 · MUSE-2 媒体地址与当前 SSRF 防护存在互操作边界

- 位置：创作平台 `lib/media.mjs:download` 与 `lib/worker.mjs:materialize`；MUSE-2 `/Users/sdy09/Documents/ChatGPT/muse/app/routers/v1.py` 及 README 的媒体路由说明。
- 问题：当前下载器拒绝 DNS 解析到私网的媒体目标；MUSE-2 可配置其媒体 URL 基址，媒体也可受 Bearer 保护。若生产环境返回内网媒体 URL，创作平台会拒绝下载。简单允许私网 URL 会打开 SSRF 风险。
- 影响：模型任务已成功但结果无法落盘，进入 uncertain 并冻结积分。仅在 MUSE-2 返回不可公网访问或需后台凭证的媒体 URL 时发生。
- 建议：优先对支持的图片接口使用内联 base64；对视频或受保护媒体实现专用 provider 媒体获取器，限制固定 origin、协议、端口、DNS 解析和重定向，且不转发凭证到其他 origin。不要全局放宽 `download()`。
- 验收：内网恶意 URL 仍拒绝；已配置 provider 媒体主机可安全取回；跨源重定向不带凭证；媒体错误不触发重复付费 POST。

## A-004 · P1 · 视频任务响应契约不兼容，须 provider 专属映射

- 位置：`lib/worker.mjs` 对 `/v2/video_generation` 和 `/v2/query/video_generation/{id}` 的固定路径及 `payload.task.content.url` 假设；MUSE-2 的 `/v1/videos` 与 `/v1/videos/{id}` 见其 `app/routers/v1.py` 和 `app/muse_engine/service.py`。
- 问题：MUSE-2 创建返回 `id/task_id/status=queued`，完成状态和视频地址字段与 Tuzi worker 假设不同。将 base URL 切换到 MUSE-2 并不会让现有视频任务自动兼容。
- 影响：视频提交后无法查询或识别成功结果，可能进入 uncertain、冻结额度并遗留上游成品。调用该后台视频能力时必然需要专属映射。
- 建议：每个 adapter 实现创建、轮询、状态转换、媒体抽取和错误语义；模型 capability 声明不可只按模型名字共用。
- 验收：两个后台各自通过真实协议 fixture 覆盖 queued、processing、成功、失败、超时、媒体取回及重启恢复。

## A-005 · P2 · 产品和线上验收文档陈旧或包含历史状态

- 位置：`deploy/VALIDATION.md`、`deploy/MODEL_CAPABILITIES.md`、`README.md`。
- 问题：验证记录截至 2026-12-07，README 指向测试机，无法作为本次双后台现状、当前部署版本或生产准入证明。
- 影响：维护者可能将历史测试结果误认为新后台已验收，或按过时部署事实操作。每次版本/后台变化都需更新。
- 建议：每次接入保留日期、commit、backend、模型、环境、mock/真实边界、数据库迁移和回滚结果；不把历史结果改写为当前事实。
- 验收：报告的版本与实际 Git、运行配置可核对；未实测项目明确标为未验收。

## 无新增字段缺陷

本轮未改数据库或业务代码。目标方案需要的 provider 身份字段仍是提案，不能跳过迁移、在途任务历史补齐及版本兼容验证。

