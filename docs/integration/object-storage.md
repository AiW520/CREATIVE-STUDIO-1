# Studio 私有对象存储

## 数据与权限

SQLite 仍保存账号、项目、画布、任务、账本和素材元数据。schema 6 沿用现有字段。旧的 `assets.path` 是本地文件名，桶内使用 `assets/<文件名>`。素材 ID、引用和下载地址保持不变。新上传的图片、视频、音频以及图片和视频生成结果走同一存储接口。FFmpeg 处理时会使用临时文件。音频支持上传、播放和画布引用，导演模型的参考输入仍限图片和视频。

测试机独立 Compose 服务位于 `/opt/muse-minio`，数据挂载到该目录下的 `data/`。控制台关闭，服务仅绑定 `127.0.0.1:13216`。Studio 以 host 网络连接，桶名为 `muse-studio`。浏览器通过 Studio 登录后读取自己的文件。复制的链接仍需原账号登录。HTTP 内网站点对图片剪贴板的支持取决于浏览器，无法复制图片时会提示已复制链接或引导下载。

按仓库根目录的 `.env.example` 配置。生产密钥仅放在受限的服务器环境文件中，MinIO 管理员凭据与应用凭据分离。Studio 专用账号仅需对 `arn:aws:s3:::muse-studio/assets/*` 授予 GetObject、PutObject、DeleteObject。关闭匿名读写。使用其他 S3 兼容服务时请配置 HTTPS、区域、寻址模式并验证条件写入和范围读取。启动和 systemd 升级预检会检测已有对象并写入、回读、删除独立探针。

## 全量迁移与回退

在测试机的 `/opt/muse-studio` 下操作，先确认目标镜像包含迁移工具、数据目录可写、空间充足、任务排空。保留原配置和旧镜像。先停写并完整备份 data 目录、.env 和 Compose 配置。将 S3 配置和新镜像名合入 .env，保留现场模型与网关设置，文件权限设为 0600。禁止新旧进程同时写入。

```sh
studio_compose() {
  docker compose --env-file .env -p muse-studio -f deploy/docker-compose.yml "$@"
}
migrate_assets() {
  studio_compose run --rm --no-deps studio node lib/migrate-assets-to-s3.mjs "$1"
}
studio_compose stop studio
# 在此完成备份及配置核对，确认每步成功后继续
migrate_assets --to-s3
migrate_assets --verify
studio_compose up -d --no-deps studio
```

迁移覆盖回收站，逐个核对字节数和 SHA-256。已存在的对象只读回校验。所有对象通过且数据库记录没有变化后才在单次事务中更新路径。源文件保留。中断可重跑，冲突时先查明差异。启动后检查健康、页面引用的 JS/CSS、登录、下载、视频拖动以及上传。

回退前再次排空任务、停写并备份当前数据库和桶。保持 S3 配置与新镜像，先执行 `migrate_assets --to-local`，其中包含切换后新增的对象。核对成功后才可改为 local 并重建容器。旧镜像无法识别桶内路径。不要直接恢复旧数据库覆盖新增任务和账本。恢复到本地不会删除桶内文件。

## 备份与验收

同机 MinIO 与 Studio 共用主机故障风险。升级脚本及 `deploy/snapshot.py` 复制的本地目录无法覆盖新桶对象。定期在停写窗口使用独立备份权限将桶内容和数据库一致快照存至另一台机器，保留对应配置和版本，定期演练恢复并运行 `--verify`。不要手工修改 MinIO 内部文件。

2026-12-16 测试站迁移 26 份，共 35,367,855 字节。18 张图片和 8 段视频全部通过 SHA-256 校验、登录后下载与范围读取。演练副本通过重复迁移、反向恢复和逐文件比对。独立测试数据库通过 PNG、MP4、WAV 上传及下载，匿名访问桶被拒绝，测试对象已清理。原库无音频。这轮存储验收未重新调用付费生成模型。
