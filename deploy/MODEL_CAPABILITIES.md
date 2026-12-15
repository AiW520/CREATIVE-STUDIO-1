# 模型参数与兼容性 · 2026-12-13

本轮覆盖 GPT Image 系列和 MiniMax-H3。导演对话使用独立的文本模型。详见[真实生成验收](../docs/integration/acceptance-report.md)。

## 能力来源

- OpenAI Images API / GPT Image 参数契约：<https://platform.openai.com/docs/api-reference/images/create>；官方 SDK 历史类型：<https://github.com/openai/openai-python/blob/v1.99.0/src/openai/types/image_generate_params.py>。GPT Image 1 的三种固定尺寸及 auto 不与 DALL·E 的 256/512 尺寸混用。旧配置通过兔子网关调用 `gpt-image-1` ID，不据此保证 OpenAI 原生端点或其他网关同名模型的可用性。
- 兔子官方文档：<https://api.tu-zi.com/docs/api/video-minimax>，通过文档 MCP 读取，版本更新日 2026-11-17；对应厂商入口 <https://platform.minimax.io/docs/api-reference/video-generation-v2-create>。
- 兔子通用图像协议 <https://api.tu-zi.com/docs/api/reference-relay-image-generation> 明确通用枚举不能作为所有模型的能力；每个模型必须单独定义。

| 模型与场景 | 前端可选项 | 自动的实际含义 |
| --- | --- | --- |
| gpt-image-2 文生图 / 参考图编辑 | 自动、1:1、16:9、9:16、3:2、2:3、4:3、3:4、5:4、4:5、21:9、9:21 | 以 b64_json 接收图像，请求尺寸不保证与输出一致 |
| gpt-image-1 文生图 / 参考图编辑 | auto、1024×1024、1024×1536、1536×1024 | 原样传 size=auto，由上游模型选择 |
| MiniMax-H3 文生视频比例 | 16:9、9:16、1:1、4:3、3:4、21:9 | UI 标明默认16:9，服务端解析为16:9；不传adaptive |
| MiniMax-H3 时长 | 4至15每个整数秒 | UI 标明默认5秒，服务端解析为5 |
| MiniMax-H3 清晰度 | 768P、2K | UI 标明默认768P，服务端解析为768P |

H3 支持文字和图片参考，界面使用固定比例，未开放 adaptive。原视频参考需配置 Seedance 路由，确认后才会上传原片。768P/2K是请求档位，不承诺输出文件精确像素或时长。测试积分仍按任务收费，不表示不同参数的真实上游成本相同。

## GPT Image 2 尺寸预设

[兔子图像生成与编辑 API](https://api.tu-zi.com/docs/api/images) 的文生图和参考图编辑都使用 `size`。Studio 发送像素对，避免网关把 16:9 的文本别名映射到 3:2。1:1 使用 1024×1024，横版 16:9、3:2、4:3、5:4、21:9 分别请求 1536×864、1536×1024、1280×960、1280×1024、1792×768，竖版交换宽高。实际输出受渠道限制。

沿用原有 size 字段，无需数据迁移。回滚到仅支持旧尺寸的版本前，应排空相关任务。包含新比例的画布在旧版本保存或执行前需改回旧尺寸。

## 字段补齐与历史数据

- 新增 `/api/config.capabilities` 只包含非敏感静态选项；UI 和提交校验使用相同模型能力定义 `lib/model-capabilities.mjs`。
- `jobs.params.resolution` 是已有 JSON 列的可选键；旧任务缺失时，worker 与详情显示均补齐为原契约768P。新UI显式发送所选值。没有新增 SQL 列，本次尺寸能力更新未增加 SQL 列；当前系统另在 schema v6 增加运营角色约束迁移。
- 旧请求不传 resolution 时仍不向持久化 params 写入该键；图片请求不传 size 时保留原1024×1024。这样旧幂等键对应的规范化请求及哈希不会因新增默认字段而改变；不批量改写旧任务、账本或幂等哈希。
- 画布图片节点新增可选 size 键。旧节点缺失时，显示/执行按原1024×1024；新节点和新模板显式使用auto。保存时校验尺寸，运行时传给图片任务。旧画布读取无需破坏性改写。
- 新草稿默认auto；已存在的手动选项继续保留。旧草稿缺失resolution时补齐auto。
- 前后端需要作为同一release发布；不要把新前端单独放到旧后端。回滚到不支持2K/新比例的旧版本前，停止创建新任务并排空新参数的排队/运行任务，避免旧worker按768P处理2K请求；已提交的未知结果不能重新生成。

## 2026-12-07 隔离验证范围

21项自动测试通过。新增参数矩阵覆盖：4种图片尺寸，multipart编辑auto，全部12个视频秒数、6种比例、两种清晰度、自动值展开、旧视频默认、非法值在冻结前拒绝、画布auto保存/执行、重启持久化。

上述验证采用隔离mock上游，证明应用校验、持久化与请求序列化；新增auto、2K及其他比例未重新消费真实上游额度完成出片，不标记为真实生成验收通过。原有真实验收及待核对任务见VALIDATION.md。
