# CREATIVE-STUDIO-1

MUSE Studio 0.2 · 前后端一体的 AI 创作平台。

独立的 AI 创作工作区。浏览器只访问 MUSE，Tuzi API 密钥保存在服务端。测试积分不是人民币，不接入收款。

[查看创作样片与参考素材](docs/samples/README.md) · GPT Image 2 图片、MiniMax-H3 和 Seedance 2.5 视频。

## 运行

Node.js 22.13+（内置 SQLite）、npm。

```sh
npm ci
cp .env.example .env
# 在 .env 设置管理员初始密码（至少 10 位）与服务端 API Key
npm run build
npm run server
```

开发使用 `npm run dev:all`，Vite 在 5173，后端默认 8787。`npm test` 运行隔离的 mock 集成测试，不调用付费模型。

## 兔子网关与无限画布

在服务端配置 `MUSE_NEW_API_BASE_URL=https://api.tu-zi.com` 和 `MUSE_NEW_API_KEY`。当前测试机统一使用 `MUSE_IMAGE_PROVIDER=tuzi`、`MUSE_AGENT_MODEL=gpt-4o-mini`、`MUSE_IMAGE_MODEL=gpt-image-2`、`MUSE_VIDEO_MODEL=MiniMax-H3`，并设置 `MUSE2_ENABLED=false`。供应商密钥、渠道分组和上游模型在 tuzi-api 管理，Studio 保留自己的账号、资产、画布和测试积分账本。渠道新增模型后，还需配置 Studio 默认模型并确认其能力契约。重启前请等待已提交的同步请求返回。

在「无限画布」中选择 AI 导演，描述场景和所需的图片与视频。导演能创建节点、连线及修改参数。点击「预检并运行」核对范围和积分后提交生成。文字对话也会调用上游模型。导演消息可带图片或 MP4。视频分析使用抽取的四帧，提交原视频作为生成参考需要额外配置。

## 从创作 Skills 开始

1. 进入「工作台」或「创作 Agent」，在「创作 Skills」展开全部 14 个流程。支持按名称、用途搜索，也可以筛选分镜与故事、短视频与镜头、商品广告、海报与主视觉、角色与场景设定。
2. 选择流程，修改画布名称、简报及适用的角色、场景和分镜。示例镜头需要自行替换，改写大纲不会自动重写分镜。可直接上传参考图或选择当前项目图片。上传的文件会保留在资产库。
3. 点击「创建并打开画布」。这一步只保存节点和连线。内置流程按媒体类型使用已配置的默认模型，缺少相应能力时保留 Muse 节点，运行前请检查模型可用性。打开已有画布或导入 JSON 时保留原路由。
4. 检查参考节点及各镜头，再点击「运行画布」。核对新增任务、可复用结果和测试积分，确认后才会运行。可从右侧「模板」导出工作流 JSON，跨项目导入后需要重新绑定素材。

从导航进入「无限画布」默认打开空白画布，已保存的作品可从顶部选择器或工作台重新打开。右侧导演面板可展开、收起，桌面端可拖动分隔条调整宽度，双击恢复默认。要让导演分析视频，服务端需安装 FFmpeg 和 FFprobe。每条消息最多 4 份附件，合计不超过 30 MB，单份不超过 20 MB，其中最多 1 段 2–15 秒的 H.264 MP4。

## 功能范围

- 开放注册、密码哈希、服务器会话、修改密码与账号停用。注册赠送默认 100 测试积分；同网络每天最多 5 次注册、全站每天 50 次，限额落库且可配置。未提供邮箱验证或自助密码找回。
- 角色分为管理员、运营和平台用户。管理员配置模型、默认值和人员角色；运营处理平台用户支持、积分与待核对任务；平台用户只能访问自己的创作数据。运营无权配置模型或调整角色，相关权限由服务端接口校验。
- 项目创建、重命名、归档；所有任务、资产、画布、账本按账号隔离。
- `gpt-image-2` 和 `gpt-image-1` 文生图和 Multipart 参考图编辑；商品工作室按 1–4 个场景批量编辑，不保证商品标识完全一致。
- `MiniMax-H3` 支持文字和图片参考，工作区提供 4–15 秒、768P / 2K 等请求选项。实际输出以供应商结果为准。原视频参考需设置 `MUSE_REFERENCE_VIDEO_MODEL=doubao-seedance-2-5-260628` 并使用默认视频路由，运行确认会提示原片上传。
- Agent 调用聊天模型返回图片计划；用户确认图片预算后执行。没有无限自动工具调用。
- 左侧「无限画布」支持平移、缩放、分组、撤销、自动保存及版本恢复。图片和视频通过任务队列执行。启用 Muse 后可选择多参考图、将静帧接入视频节点，并在同一画布完成分镜、审核和时间线。
- Muse 可通过服务端环境变量启用，设置页可检查目录连通性及同步模型。详见 [Studio 集成与回滚](docs/integration/implementation-plan.md)。
- 原文件落盘、私有下载、视频范围请求、资产重命名/回收站/恢复、历史分页。回收站仍占空间；没有永久清理入口。
- 账本只追加：任务冻结、成功扣减、明确失败/取消释放。管理员可发放额度和人工处理待核对任务。

## 持久化与迁移

`MUSE_DATA_DIR` 内保存 `muse.sqlite`（WAL）和 `assets/`，必须位于 release 目录之外。默认将素材写入本地。测试站使用独立 MinIO 私有桶，SQLite 仍由单个服务进程管理。配置、全量迁移、校验、备份和回退见[对象存储手册](docs/integration/object-storage.md)。请勿让多个 worker 共用此数据库。

Schema v1 创建完整业务表；v2 增加注册限额事件表与索引，既有用户/资产/余额保持不变。v6 扩展角色约束以支持运营，v7 增加图片供应商、渠道和任务路由审计表，v8 增加渠道模型绑定锁定标记，并保留既有账号、会话关联和业务数据。迁移使用事务，重复启动无副作用；新字段有默认值或插入时显式写入。旧版内存任务和演示余额不是可核验账本，不伪造历史消费；首次启动管理员获得有记录的测试额度。`MUSE_ACCESS_USER/PASSWORD` 兼容旧部署的一次性管理员引导。

本集成支持从 v2、v3、v4、v5、v6、v7 迁到 v8。迁移补录画布版本、任务渠道和已有 tuzi 图片任务的历史路由审计记录，保留已有的渠道指纹。没有指纹的历史任务标为 legacy，需要核对原渠道再恢复查询。更换默认模型无需改写历史记录。供应商与渠道管理嵌入设置页，仅管理员可见，平台用户和运营账号没有渠道管理接口权限。渠道同步只更新未被管理员手动锁定的模型绑定。

任务有幂等键和请求摘要，批量冻结/结算通过事务完成。上游付费 POST 不自动重试。提交超时、5xx 或服务中断且结果不明时标记 `uncertain`，保留冻结。已记录上游任务 ID 或待存储响应可恢复查询/存储；没有结果依据的任务由管理员在上游核对后释放。

备份须停止服务后同时复制数据库目录和资产，或采用 SQLite 在线备份加一致的资产快照。恢复不能只复制 `muse.sqlite` 而漏掉 WAL。较低 schema 的服务拒绝打开较新的数据库。回滚时先保留新数据目录，再将旧代码与升级前的一致快照配套使用。新版开放写入后须先核对新增任务、资产和账本。

## 发布准备

使用 Node 22.13+、npm、Python 3.9+、FFmpeg 和 FFprobe，在 macOS 或 Linux 上运行 `npm ci`、`npm run release:check`，依次验证类型、应用测试、生产构建、SQLite 升级和回滚。需要候选包时直接运行 `npm run release:package`，它会先执行同一套检查。产物和 SHA-256 校验文件保存在 `data/verification/`，只包含运行资源、服务端模块、升级脚本和 systemd 单元。

对于现有单机部署，在独立的新版本目录运行 `python3 deploy/install.py --check` 做预检。保留现场 `.env`，缺必要项时阻止切换。此脚本不适用于首次安装。适用目录、备份空间、回滚限制和最新验证见[上线审查报告](docs/integration/release-review.md)。

### 同机 tuzi-api 的 Docker 部署

`Dockerfile` 会打包生产前端、Node 服务及 FFmpeg/FFprobe。`deploy/docker-compose.yml` 使用 Linux host 网络。测试机通过 `MUSE_NEW_API_BASE_URL=http://127.0.0.1:3210` 和 `MUSE_NEW_API_KEY` 连接同机 tuzi-api，`MUSE_IMAGE_PROVIDER=tuzi`、`MUSE2_ENABLED=false`。将 Key 放在服务器 `.env`，不要放入镜像或提交到 Git。数据挂载在项目 `data/` 目录。可选的 `MUSE_GATEWAY_ADMIN_URL` 指向浏览器可访问的渠道管理页面，只向 Studio 管理员返回。留空时隐藏入口。现有数据升级时会自动执行全部兼容迁移到当前 schema v8。独立 Muse 的旧代码保留，显式启用时才使用。

```sh
docker build -t muse-studio:local .
MUSE_STUDIO_IMAGE=muse-studio:local MUSE_STUDIO_UID="$(id -u)" MUSE_STUDIO_GID="$(id -g)" docker compose -f deploy/docker-compose.yml up -d
```

此 Compose 配置面向 Studio 与 tuzi-api 同机的单实例部署。远程容器编排或多副本部署需要单独设计网络和共享存储。

## 测试机

- [Studio](http://192.168.1.150:8787/)，沿用现有页面账号。
- [tuzi-api 渠道管理](http://192.168.1.150:3210/console/channel)，使用 tuzi-api 自身管理员账号登录。
- Studio 的文本、视频及 GPT Image 1 使用主网关 `127.0.0.1:3210`。GPT Image 2 使用 [专用 tuzi-api 双渠道](docs/integration/studio-channel-failover.md)，两套实例单独计量。
- Studio 镜像由 `/opt/muse-studio/deploy/docker-compose.yml` 运行，数据库保存在 `/opt/muse-studio/data`，素材保存在 `/opt/muse-minio` 下独立服务管理的私有桶。升级备份和原始验收证据保存在 `/opt/muse-studio/evidence/`。
- `/opt/muse-studio/.env` 权限为 root-only 0600，含 Studio 专用网关 Key，模型限定为当前使用的型号。容器以运行用户 UID/GID 写入持久化目录。
- 独立 Muse 路由已关闭。原 `muse-studio.service` 已停用，旧网关和镜像保留用于回滚。
- 原 3229 测试实例保持独立。本次未修改 tuzi-api 源码或数据库结构。
- 使用 `docker ps`、`docker logs --tail 50 muse-studio` 查看当前运行状态。
- 参数调整后重建容器使环境生效，先核对在途任务。管理员引导密码只在首次创建用户时生效，已有账号密码通过页面修改。

最新真实验收与兼容边界见 [统一网关部署记录](docs/integration/tuzi-unified-deployment.md)。

测试环境使用内网 HTTP。对公网开放前需 HTTPS、Secure Cookie、注册验证/反滥用策略及备份监控；当前注册限额按直连 IP 计算，放到反向代理后需明确可信代理策略。

## 验证边界

自动测试覆盖真实 HTTP 与 SQLite 的账号隔离、会话失效、上传下载、幂等任务、冻结/扣减/释放、明确和不确定失败、重启恢复、画布版本、适配器格式和数据库迁移。mock 通过不代表上游模型一定可用；每次部署的真实验证结果记录在 `deploy/VALIDATION.md`。
