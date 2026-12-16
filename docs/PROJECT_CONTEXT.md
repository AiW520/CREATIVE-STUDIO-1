# 项目认知

审查日期：2026-12-13。基于本地 `main` 的 `401c0e5`。本文件描述当前创作平台，不代表 `muse-2` 或 `tuzi-api3` 已完成联调。

## 产品定位

MUSE Studio 是面向创作者的 AI 创作工作区。当前代码将前端、业务 API、任务 worker、SQLite 数据库及本地资产目录部署为单体 Node.js 服务。用户流程为登录或注册 → 选择项目 → 填写创作描述及模型参数 → 确认测试积分 → 创建幂等任务并冻结额度 → worker 调用模型后台 → 存储结果并结算或进入待核对状态。

产品范围由 `README.md` 定义。当前积分明确是测试额度，不是现金或供应商费用。当前能力包括图片生成和单图编辑、视频生成、Agent 图片计划、商品多场景批量生成、有限 DAG 画布、资产库、项目、历史、用户和管理员设置。

## 核心架构

```text
React / Vite 浏览器
  └─ 同源 /api（Cookie 会话、请求标记、Origin 校验）
       └─ server.mjs（HTTP 路由、输入校验、用户授权、预算、画布验证）
            ├─ lib/db.mjs → SQLite WAL（用户、项目、任务、资产索引、画布、追加式账本）
            ├─ lib/worker.mjs → 当前单一 MUSE_NEW_API_BASE_URL / MUSE_NEW_API_KEY
            └─ lib/media.mjs → 本地磁盘资产、媒体下载与 SSRF 防护
```

`src/main.jsx` 管理会话状态和导航；`src/Creator.jsx` 实现图片、视频、Agent 与商品工作室；`src/Dashboard.jsx` 实现工作台；画布、资产、历史、积分及设置主要位于 `src/main.jsx`。数据库 schema 与迁移在 `lib/db.mjs`，任务执行在 `lib/worker.mjs`，模型选项契约在 `lib/model-capabilities.mjs`，媒体安全和存取在 `lib/media.mjs`。

## 部署和限制

- Node.js 22.13+，运行时使用内置 `node:sqlite`；`npm run build` 构建，`npm run server` 启动，`npm test` 运行测试。
- 单一服务进程、SQLite、本地媒体目录、进程内 worker 队列。多个实例不可共享 SQLite 并同时运行 worker。
- 测试机及备份、systemd 部署约定见 `README.md` 和 `deploy/`。文档描述的是测试环境，不能据此认定当前环境可公网生产使用。
- 当前使用一组上游地址和 Key；`jobs` 保存模型、上游 ID 和结果，但没有后台/provider 身份。

## 相关后台

- `/Users/sdy09/Documents/ChatGPT/muse` 是 `AiW520/muse-2`。本地 `main` 工作区干净，当前提交 `7719c86`。源码提供 `/v1/chat/completions`、`/v1/images/generations`、`/v1/images/edits`、`/v1/images/tasks` 和 `/v1/videos` 家族接口。视频任务状态使用 queued/processing/completed/failed 一类状态，结果字段与 Tuzi 的视频 API 不同。
- `/Users/sdy09/Documents/ChatGPT/tuzi-api3` 是 Tuzi Go 网关，本地 HEAD 为 `cacad47b5`、分支 `codex/tuzi-assistant-system-token`。工作树有大量未提交改动。其 HEAD 路由包含聊天、图片生成/编辑和 Tuzi 视频生成/查询入口。任何联调或修改须采用独立 worktree，现有改动不应重置或覆盖。
- 两个路径与本仓库是独立 Git 项目。上述接口认知来自本地源码和 README，实际部署版本、鉴权 Key 范围、可用模型、网络可达性及媒体可访问性尚未在线核验。

## 验证基线

2026-12-13 本地 `npm test` 通过 21 项，`npm run build` 通过。浏览器在桌面 1440px 与窄屏 390px 检查 10 个主要页面，没有页面级横向溢出，并完成草稿和画布保存/页面切换操作。没有在本轮调用付费模型、部署服务或访问生产数据库。

