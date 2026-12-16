# 代码地图与阅读覆盖

## 关键文件

| 路径 | 职责 |
|---|---|
| `src/main.jsx` | 导航、登录、前端 API 封装、工作区状态、管理和画布页面。 |
| `src/Creator.jsx` | 图片、视频、Agent、商品工作室创作表单、参数选择、预算、结果呈现。 |
| `src/Dashboard.jsx` | 工作台、入口、项目、最近作品及创作草稿。 |
| `src/styles.css`、`src/creator.css`、`src/dashboard.css` | 全局、创作页和工作台视觉/响应式样式。 |
| `server.mjs` | 单体 HTTP 服务、登录会话、CSRF/Origin 校验、资源授权、参数验证、API 路由、静态文件、管理功能。 |
| `lib/db.mjs` | SQLite schema v1、v2 迁移、用户/项目/任务/资产/画布/账本操作及事务。 |
| `lib/worker.mjs` | 上游调用、任务轮询和恢复、响应解析、媒体落盘、任务结算。当前是单 provider 配置。 |
| `lib/media.mjs` | 图像/视频内容检查、文件读写、下载、DNS/IP SSRF 防护。 |
| `lib/model-capabilities.mjs` | 当前图片与视频模型可用参数的共享约束。 |
| `tests/integration.test.mjs` | HTTP 集成、认证隔离、任务与账本、上游 mock、画布、幂等、迁移等。 |
| `tests/resilience.test.mjs` | 存储失败恢复、worker 并发上限和用户隔离。 |
| `deploy/install.py`、`deploy/snapshot.py`、`deploy/muse-studio.service` | 测试机发布、备份与 systemd 服务配置。 |
| `README.md`、`deploy/MODEL_CAPABILITIES.md`、`deploy/VALIDATION.md` | 产品范围、安装/数据边界、模型参数和历史验收。 |

## 主要调用链

- 图片：`src/Creator.jsx` → `/api/jobs` 或 `/api/jobs/batch` → `server.mjs:jobInput/enqueue` → `lib/db.mjs:enqueue` 原子冻结 → `lib/worker.mjs` 调生成或编辑接口 → `lib/media.mjs` 取图和落盘 → `lib/db.mjs:settle` 原子记账。
- 视频：相同任务入口 → worker 提交 `/v2/video_generation` → 查询 `/v2/query/video_generation/{id}` → 下载任务视频 → 资产和积分结算。
- Agent：worker 调 `/v1/chat/completions` 取得计划 → 成功存计划文本 → 用户确认后 `/jobs/{id}/execute` 建立图片任务。
- 画布：前端保存版本号 → `server.mjs` 校验 DAG 并条件更新 → 每个图片节点分别创建任务和账本记录。
- 登录：`src/main.jsx` 登录表单 → `/api/auth/login` → scrypt 密码校验 → 随机会话 token 仅以 SHA-256 摘要存入 SQLite → HttpOnly/SameSite Cookie。

## 覆盖边界

本轮逐项阅读了所有被 Git 跟踪的应用源文件、测试、部署脚本及主文档，并查阅了 `unpacked_20261206` 中的产品设计 Markdown。未将 `node_modules`、构建产物和解包后的 DOCX 二进制作为应用源代码。相关后台只作接口层只读检查，未完成其全仓库审计，也未核实运行中实例的实际配置。

