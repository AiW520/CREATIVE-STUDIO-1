# tuzi-api 统一接入与部署记录

2026-12-14，Asia/Shanghai。

## 访问与职责

- Studio 为 [192.168.1.150 的 8787 服务](http://192.168.1.150:8787/)。现有账号、素材、画布和测试积分账本继续保存在 `/opt/muse-studio/data`。
- 供应商渠道统一在 [tuzi-api 渠道管理](http://192.168.1.150:3210/console/channel) 配置。管理台使用其自身登录凭据，Studio 不复制管理账号或供应商密钥。
- Studio 通过服务端专用、限定模型的 API Key 调用 `http://127.0.0.1:3210`，不向浏览器返回 Key。现有独立 Muse 代码保留，但本机设为关闭。
- 添加网关渠道不会自动添加 Studio 模型参数界面。更换默认模型前仍需确认 `lib/model-capabilities.mjs` 支持其请求契约。

## 生效配置

| 配置 | 值 |
| --- | --- |
| `MUSE_NEW_API_BASE_URL` | `http://127.0.0.1:3210` |
| `MUSE_IMAGE_PROVIDER` | `tuzi` |
| `MUSE_AGENT_MODEL` | `gpt-4o-mini` |
| `MUSE_IMAGE_MODEL` | `gpt-image-2` |
| `MUSE_VIDEO_MODEL` | `MiniMax-H3` |
| `MUSE2_ENABLED` | `false` |
| `MUSE_GATEWAY_ADMIN_URL` | `http://192.168.1.150:3210/console/channel` |

MiniMax-H3 使用原生 MiniMax 渠道 61。原通用 OpenAI 渠道不满足这次视频接入，已新增原生渠道并真实验证。专用 Key 限定 `gpt-4o-mini`、`gpt-image-1`、`gpt-image-2`、`MiniMax-H3`。当前未启用 Seedance 原视频参考，不把该路径列为本次通过项目。

## 真实验收

作品位于管理员项目「星夜指南针 · 网关联调 12.14」。

| 功能 | 结果 |
| --- | --- |
| 文本 | `gpt-4o-mini` 完成导演对话 |
| 画布操作 | 导演自动创建提示词、图片节点及连线，版本 1→2，执行状态 applied |
| 文生图 | `gpt-image-2`，PNG 1,989,858 字节，1536×864，私有下载内容与存储 SHA-256 一致 |
| 参考图编辑 | 首次请求上游临时故障。网关日志确认 error、not_charged、refunded、扣额 0 后，管理员接口释放对应 12 测试积分。随后以 768×432 JPEG 参考提交独立测试，成功返回 PNG 2,323,019 字节。没有自动重发未知结果请求 |
| 文生视频 | `MiniMax-H3`，MP4 696,926 字节，H.264 / AAC，1280×720、约 4.46 秒，私有下载和 SHA-256 验证通过 |
| 服务 | Studio /healthz 200，Docker healthcheck healthy，tuzi-api /api/status 200 |

参考图编辑的首次故障原因未确定。缩小参考图后的成功不能证明原尺寸导致故障。该路径仍受上游可用性影响。

## 发布检查与兼容

- `npm run release:check` 检查类型、45 项 Node 测试、生产构建和 17 项部署测试。
- 新增配置 `MUSE_GATEWAY_ADMIN_URL` 为可选项，默认空字符串，无历史数据需要补齐，无数据库字段或 schema 变更。`/api/config` 只向管理员增加该字段，普通用户与未登录请求不可获取。
- URL 只允许 HTTP / HTTPS，拒绝凭据、查询参数、片段及可执行协议。升级预检同样检查该项，避免切换后才启动失败。
- 未配置管理地址的旧服务保持可启动，旧前端可忽略新增字段，新前端缺字段时隐藏链接。
- Compose 默认关闭独立 Muse，并允许通过环境变量显式启用。既有历史任务仍按渠道指纹固定路由，不把旧任务改指向新网关。
- 本次真实测试结束后，无 queued / running 任务。2026-12-07 的 1 笔历史待核对图片任务仍保留 12 测试积分冻结，未因本次接入擅自释放。

## 证据与回滚

- 切换前完整备份位于 `/opt/muse-studio/evidence/tuzi-unified-backup-20261214T113122Z`，包括原 `.env`、Compose、SQLite 在线备份和素材归档。
- 新镜像发布前另存配置、数据库与素材快照，镜像切换失败时恢复发布前环境和 Compose，使用原镜像和同一数据卷。
- 本次无数据库迁移。若新版已接收用户写入，单纯回滚界面与代码无需覆盖数据。恢复较早数据快照前必须停写，并核对新增资产、上游任务和账本，不能直接覆盖现有数据。
- 服务器原始证据为 `tuzi-live-studio.json`、`tuzi-unify-probes.json`、`tuzi-h3-channel.json` 及发布后的最终核验记录，均在 `evidence/`。不把原始密钥或环境配置提交到 Git。
- 测试机仍使用内网 HTTP，公网部署需 HTTPS、Secure Cookie、访问控制与备份监控。
