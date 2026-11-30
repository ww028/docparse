import { registerTranslations } from '../i18n.js';

/**
 * core 层英文词表：默认系统提示、模型元数据、错误文案与校验提示。
 * 以中文原文为 key；未列出的条目自动回退中文。
 */
registerTranslations('en-US', {
  // ── 默认提示词与会话标题 ─────────────────────────────────────────────
  '你是一个严谨的助手，用中文回答。': 'You are a rigorous assistant. Answer in English.',
  '新对话': 'New chat',

  // ── 会话导出 ────────────────────────────────────────────────────────
  '会话 ID': 'Conversation ID',
  '创建时间': 'Created',
  '更新时间': 'Updated',
  '默认模型': 'Default model',
  '用户': 'User',
  '助手': 'Assistant',
  '错误': 'Error',
  '（暂无正文）': '(no content)',
  '（图片已生成）': '(image generated)',
  '生成图片：{count} 张（见文件管理）': 'Generated images: {count} (see Files)',
  '附件：{count} 个': 'Attachments: {count}',
  '生成中': 'Generating',
  '已完成': 'Completed',
  '已停止': 'Stopped',
  '请求失败': 'Request failed',
  '画面描述': 'Prompt',
  '生图模型': 'Image model',
  '图片助手': 'Image assistant',
  '排队中': 'Queued',
  '生成图片中': 'Generating image',
  '已取消': 'Canceled',
  '已中断': 'Interrupted',
  '生成失败': 'Generation failed',
  '图片排队中': 'Image queued',
  '图片排队中…': 'Image queued…',
  '正在生成图片…': 'Generating image…',
  '生成失败，可重新生成。': 'Generation failed. You can regenerate.',
  '生成已取消。': 'Generation canceled.',
  '生成被中断，可重试。': 'Generation interrupted. You can retry.',
  '未收到图片，请重试。': 'No image received. Please retry.',
  '生图未完成，请重试。': 'Image generation did not finish. Please retry.',
  '图片任务已失效，请重试。': 'The image job expired. Please retry.',
  '图片编辑功能暂未开启。': 'Image editing is currently disabled.',
  '提示词重绘 · 非像素级编辑': 'Prompt-based redraw · not pixel-level editing',
  '当前模式不支持图片任务，请通过服务端通道使用。': 'Image jobs require the server channel.',
  '{seconds} 秒后可重试。': 'Retry in {seconds}s.',
  '{model} {status}': '{model} {status}',
  '【图片会话摘要】最近生成过图片：{prompt}': '[Image session summary] Recently generated image: {prompt}',
  '你想接下来做什么？': 'What would you like to do next?',
  '再生成一张': 'Generate another',
  '基于这张图修改': 'Edit this image',
  '基于此图修改': 'Edit this image',
  '继续文字对话': 'Continue with text',
  '生成图片': 'Generate image',
  '参考图': 'Reference',
  '描述要怎么改，例如：改成远景、换成夜晚…': 'Describe the change, e.g. wide shot, night scene…',
  '改图要求': 'Edit instruction',
  '生成': 'Generate',
  '可选操作': 'Available actions',
  '{seconds} 秒后可重试': 'Retry in {seconds}s',
  '你想接下来做什么？\n\n1. 再生成一张图\n2. 基于这张图修改\n3. 继续文字对话\n\n直接说「再画一张」「改成远景」或继续提问即可。':
    'What would you like to do next?\n\n1. Generate another image\n2. Edit this image\n3. Continue with text chat\n\nSay “generate another”, “change it to a wide shot”, or keep chatting.',
  'temperature 需在 {min} 到 {max} 之间。':
    'temperature must be between {min} and {max}.',
  'maxTokens 需为 {min} 到 {max} 之间的整数。':
    'maxTokens must be an integer between {min} and {max}.',

  // ── 模型元数据 ───────────────────────────────────────────────────────
  '智谱': 'Zhipu',
  '硅基流动': 'SiliconFlow',
  '未识别的模型，请从模型列表重新选择。': 'Unknown model. Choose another model from the list.',
  '暂不可用于对话': 'is not available for chat',
  '暂不可对话': 'Not available for chat',
  '支持低层图片调用，文本会话暂不开放此模型': 'Supports low-level image calls; not yet available in text chat',
  '支持低层 OCR 调用，需要调用方提供图片': 'Supports low-level OCR calls; requires caller-supplied images',

  '商用旗舰 · 200K 上下文 · Tools 工具调用': 'Commercial flagship · 200K context · Tool calling',
  '29B MoE · 4B 激活 · 256K 上下文': '29B MoE · 4B active · 256K context',
  '9B 开源 · 128K 上下文 · 工具型降级': '9B open source · 128K context · Tool-oriented fallback',
  '7B 开源 · 32K 上下文 · 兜底': '7B open source · 32K context · Last-resort fallback',
  '8B 推理模型 · 128K 上下文 · 数学/逻辑专项': '8B reasoning model · 128K context · Math/logic specialist',
  '4B 多模态 · 256K 上下文 · 图片/视频理解': '4B multimodal · 256K context · Image/video understanding',
  '0.9B 视觉 OCR · 文档解析 · 印章识别': '0.9B visual OCR · Document parsing · Seal recognition',
  '3B 视觉 OCR · 文档转 Markdown': '3B visual OCR · Document to Markdown',
  '7B 翻译模型 · 32K 上下文 · 33 语言': '7B translation model · 32K context · 33 languages',

  '商用旗舰': 'Commercial flagship',
  '200K 上下文': '200K context',
  'Tools 工具调用': 'Tool calling',
  '通用助手': 'General assistant',
  '付费': 'Paid',
  '29B MoE': '29B MoE',
  '4B 激活': '4B active',
  '256K 上下文': '256K context',
  '9B 开源': '9B open source',
  '128K 上下文': '128K context',
  '7B 开源': '7B open source',
  '32K 上下文': '32K context',
  '29+ 语言': '29+ languages',
  'JSON 输出': 'JSON output',
  '8B 开源': '8B open source',
  '推理模型': 'Reasoning model',
  '数学推理': 'Math reasoning',
  '4B 开源': '4B open source',
  '多模态': 'Multimodal',
  '0.9B 开源': '0.9B open source',
  '视觉 OCR': 'Visual OCR',
  '文档解析': 'Document parsing',
  '印章识别': 'Seal recognition',
  '3B 开源': '3B open source',
  '8K 上下文': '8K context',
  '限免': 'Limited free',
  '内容翻译': 'Content translation',
  '33 语言': '33 languages',

  '智谱 GLM 商用旗舰系列 Flash 版本，综合能力与稳定性最高': "Flash edition of Zhipu's commercial GLM flagship, with the strongest overall capability and stability",
  '200K 长上下文，支持长文档与多轮对话': '200K long context for long documents and multi-turn conversations',
  '原生支持 Tools 工具调用，函数调用成熟可靠': 'Native tool calling with mature, reliable function calls',
  '付费模型，主问答链路主力，承担复杂问答与兜底': 'Paid model; primary workhorse for complex Q&A and fallback',
  'MoE 架构，总参数 29B、单次激活 4B，兼顾能力与响应速度': 'MoE architecture with 29B total and 4B active parameters, balancing capability and speed',
  '原生 256K 上下文，外推可达 512K，适合长文本处理': 'Native 256K context, extensible to 512K, suited to long-text processing',
  '支持 Tools 工具调用，具备复杂推理与长程任务执行能力': 'Supports tool calling, complex reasoning, and long-horizon tasks',
  '免费模型，作为长上下文兜底（推理模型，首字较慢）': 'Free model used as a long-context last resort (a reasoning model, slow to first token)',
  'GLM 系列 90 亿参数小模型，同规格开源模型中性能领先': '9B-parameter GLM model that leads open-source models of the same size',
  '数学推理与通用任务表现出色，效率与效果平衡': 'Strong on math reasoning and general tasks, balancing efficiency and quality',
  '支持 Tools 工具调用、长文本处理与 RAG': 'Supports tool calling, long-text processing, and RAG',
  '适合资源受限场景的轻量级部署，定位工具型降级': 'Lightweight for resource-constrained deployments; tool-oriented fallback',
  '阿里开源 7B 模型，编码与数学能力显著改进': "Alibaba's open-source 7B model with notably improved coding and math",
  '支持 29+ 种语言（含中英文），多语言任务表现均衡': 'Supports 29+ languages (including Chinese and English) with balanced multilingual performance',
  '指令跟随与 JSON 结构化输出显著提升': 'Improved instruction following and structured JSON output',
  '轻量可本地部署，成本低，适合通用助手与文案创作': 'Lightweight and locally deployable at low cost; good for general assistants and copywriting',
  '由 DeepSeek-R1-0528 蒸馏思维链到 Qwen3 8B 获得': 'Distilled from DeepSeek-R1-0528 chain-of-thought into Qwen3 8B',
  '开源模型中达到 SOTA，AIME 2024 超越 Qwen3 8B 10%': 'State of the art among open models; beats Qwen3 8B by 10% on AIME 2024',
  '数学推理、编程与通用逻辑基准表现出色': 'Strong on math reasoning, coding, and general logic benchmarks',
  '适合数学、编程、逻辑推理专项任务': 'Suited to math, coding, and logic-focused tasks',
  'Qwen3.5 系列最轻量 Dense 模型，原生支持文/图/视频理解': 'The lightest dense model in the Qwen3.5 family, with native text/image/video understanding',
  '原生 256K 上下文，可扩展至约 100 万 token': 'Native 256K context, extensible to about 1M tokens',
  '默认思考模式，支持工具调用，覆盖 201 种语言': 'Thinking mode by default, tool calling, and 201 languages',
  '同规模指标超越 GPT-5-Nano 与 Gemini-2.5-Flash-Lite': 'Outperforms GPT-5-Nano and Gemini-2.5-Flash-Lite at the same scale',
  'OmniDocBench v1.5 精度 94.5%，保持 SOTA': '94.5% accuracy on OmniDocBench v1.5, keeping SOTA',
  '支持文档元素异形框定位，扫描/倾斜/屏幕拍摄表现稳定': 'Locates irregular document elements; stable on scans, skew, and screen photos',
  '集成印章识别与文本检测识别，关键指标领先': 'Integrated seal recognition and text detection with leading key metrics',
  '适合复杂版面文档解析与入库': 'Suited to complex-layout document parsing and ingestion',
  'DeepSeek 推出的视觉语言模型，专注 OCR 与上下文光学压缩': "DeepSeek's vision-language model focused on OCR and optical context compression",
  '高效处理文档并转换为 Markdown 等结构化文本': 'Efficiently processes documents into Markdown and other structured text',
  '探索从图像中压缩上下文信息的边界': 'Explores the limits of compressing context from images',
  '适合文档结构化提取与 Markdown 转换': 'Suited to structured document extraction and Markdown conversion',
  '腾讯混元 70 亿参数轻量翻译模型': "Tencent Hunyuan's lightweight 7B translation model",
  '支持 33 种语言及 5 种中国少数民族语言互译': 'Translates among 33 languages plus 5 Chinese minority languages',
  'WMT25 参与 31 个类别获 30 个第一': 'Placed first in 30 of 31 categories at WMT25',
  '计算效率高、易部署，适合多语言翻译场景': 'Compute-efficient and easy to deploy for multilingual translation',

  // ── store 提示 ──────────────────────────────────────────────────────
  '{model} {reason}。请先在模型列表里切换其他模型。': '{model} {reason}. Switch to another model from the list first.',
  '服务端尚未配置 {provider} 的 API key，请在 server 环境变量中配置后重启服务；当前不会发送请求。':
    'The server has no API key configured for {provider}. Add it to the server environment variables and restart; no request was sent.',
  '消息格式不正确。': 'Invalid message format.',
  '{model} {reason}。': '{model} {reason}.',
  '当前正在回复中，请等回复结束后再编辑。': 'A reply is still being generated. Wait for it to finish before editing.',
  '上下文接近上限，已自动丢弃最早的 {turns} 轮对话以适配 {model} 的窗口。':
    'Context is near the limit. Dropped the earliest {turns} turns to fit the {model} window.',
  '内容超过上下文上限，请精简后重试。': 'Content exceeds the context limit. Shorten it and try again.',

  // ── 上下文估算 ──────────────────────────────────────────────────────
  '当前内容已超过模型上下文上限（约 {limit} tokens），请精简内容或开启新对话。':
    'The content exceeds the model context limit (about {limit} tokens). Shorten it or start a new chat.',

  // ── llm 错误 ────────────────────────────────────────────────────────
  '模型响应中断（长时间无数据），已尝试自动切换模型，请稍后再试。':
    'The model response stalled (no data for a long time). Automatic model switching was attempted; try again later.',
  '无法连接后端服务，请确认 model-hub-server 已启动（开发环境经 Vite 代理 /api 转发）。':
    'Cannot reach the backend. Make sure model-hub-server is running (in development, Vite proxies /api).',
  '模型响应中断，请重试。': 'The model response was interrupted. Try again.',
  '响应未收到正常结束标记，可能发生断流。': 'The response ended without a normal finish marker; the stream may have broken.',
  '回复达到长度限制，已保留收到的内容。': 'The reply hit the length limit; received content was kept.',
  '生成未正常完成（{reason}），已保留收到的内容。': 'Generation did not finish normally ({reason}); received content was kept.',
  '文档引用需要服务端 chatEndpoint。': 'Document references require a server chatEndpoint.',
  '消息不能为空。': 'Messages cannot be empty.',
  'idleTimeoutMs 必须是正数。': 'idleTimeoutMs must be a positive number.',
  '前端直连仅限本机开发。联调或上线前请切换代理模式（key 收归服务端）。':
    'Direct browser access is for local development only. Switch to proxy mode before integration or release (keys belong on the server).',
  '未配置对话通道。请二选一：\n1. 直连模式：传 apiKey 或通过 getEnv 提供 {keyEnv}（浏览器直连大模型，仅限本机开发）；\n2. 代理模式：传 chatEndpoint（如 \'/api/chat\'），由服务端持有 key 转发请求。':
    'No chat channel configured. Choose one:\n1. Direct mode: pass apiKey or expose {keyEnv} via getEnv (browser-to-model, local development only);\n2. Proxy mode: pass chatEndpoint (e.g. \'/api/chat\') and let the server hold the key and forward requests.',
  '模型没有返回正文，请重试。': 'The model returned no content. Try again.',
  '当前模型仍然繁忙，已自动重试并失败，等待上层切换模型或稍后再试。（错误码 1305）':
    'The model is still busy after automatic retries. Wait for a model switch or try again later. (Code 1305)',
  '请求失败，请重试。': 'Request failed. Try again.',
  '连接失败，请检查网络和本地开发服务，确认能够访问上游接口。':
    'Connection failed. Check your network and local development service, and make sure the upstream API is reachable.',
  '硅基流动 API key 无效或已过期，请检查服务端环境变量 {keyEnv} 后重启服务。':
    'The SiliconFlow API key is invalid or expired. Check the server environment variable {keyEnv} and restart.',
  '硅基流动拒绝访问，请检查账户状态与模型权限。': 'SiliconFlow denied access. Check the account status and model permissions.',
  '硅基流动请求受限，请查看平台限额与账户状态，稍后重试。（HTTP 429）':
    'SiliconFlow rate limit reached. Check platform limits and account status, then retry. (HTTP 429)',
  '硅基流动请求参数或模型不可用，请核对所选模型的可用权限。':
    'The SiliconFlow request parameters or model are unavailable. Verify the selected model permissions.',
  '硅基流动请求失败（HTTP {status}），请稍后重试。': 'SiliconFlow request failed (HTTP {status}). Try again later.',
  '已达到套餐使用上限或消费限额，请查看智谱控制台的限额与重置时间。（错误码 {code}）':
    'The plan or spending limit has been reached. Check the Zhipu console for limits and reset time. (Code {code})',
  'API key 无效或已过期，请检查服务端环境变量 {keyEnv} 后重启服务。':
    'The API key is invalid or expired. Check the server environment variable {keyEnv} and restart.',
  '请求受限，具体原因尚未识别，请查看 {platform} 控制台后再重试。（错误码 {code}）':
    'The request was rate-limited for an unknown reason. Check the {platform} console and retry. (Code {code})',
  '请求受限，具体原因尚未识别，请查看 {platform} 控制台后再重试。（HTTP 429）':
    'The request was rate-limited for an unknown reason. Check the {platform} console and retry. (HTTP 429)',
  '请求参数或模型配置不正确，请核对服务端模型白名单与账号权限。':
    'Request parameters or model configuration are incorrect. Verify the server model allowlist and account permissions.',
  '服务请求失败（HTTP {status}），请稍后重试。': 'Service request failed (HTTP {status}). Try again later.',

  '账户已欠费，请检查智谱账户余额并充值后重试。（错误码 1113）':
    'The account is in arrears. Check the Zhipu balance, top up, and retry. (Code 1113)',
  '请求频率已达到限制，请降低发送频率，稍后重试。（错误码 1302）':
    'Request rate limit reached. Slow down and retry later. (Code 1302)',
  '当前模型访问量过大，服务繁忙，请稍后重试，避免连续点击重新生成。（错误码 1305）':
    'The model is overloaded. Retry later and avoid repeated regenerate clicks. (Code 1305)',
  '已达到当前使用上限，请查看智谱控制台的限额与重置时间。（错误码 1308）':
    'Current usage limit reached. Check the Zhipu console for limits and reset time. (Code 1308)',
  '编程套餐已到期，请检查智谱套餐状态。（错误码 1309）':
    'The coding plan has expired. Check the Zhipu plan status. (Code 1309)',
  '已达到每周或每月使用上限，请查看套餐限额与重置时间。（错误码 1310）':
    'Weekly or monthly usage limit reached. Check the plan limits and reset time. (Code 1310)',
  '当前订阅套餐未开放该模型权限，请核对套餐与模型配置。（错误码 1311）':
    'The current plan does not include this model. Verify the plan and model configuration. (Code 1311)',
  '账户请求频率受到限制，请查看智谱控制台的使用策略提示。（错误码 1313）':
    'Account request rate is limited. Check the usage policy hints in the Zhipu console. (Code 1313)',
  '企业套餐已失效，请联系套餐管理员。（错误码 1314）':
    'The enterprise plan is inactive. Contact the plan administrator. (Code 1314)',
  '当前 API key 仅限企业编程套餐场景，请更换适用于当前接口的 key。（错误码 1315）':
    'This API key only works for enterprise coding plans. Use a key valid for this endpoint. (Code 1315)',

  // ── messages 校验 ───────────────────────────────────────────────────
  '图片消息必须是非空的 user 内容数组。': 'Image messages must be a non-empty user content array.',
  '文档引用需要配置支持文档解析的服务端 chatEndpoint。':
    'Document references require a server chatEndpoint that supports document parsing.',
  '文档引用需要有效的上传地址和文件名。': 'Document references need a valid upload URL and filename.',
  '消息内容仅支持 text、image_url 和 document。': 'Message content supports only text, image_url, and document.',
  '图片需要 HTTP(S) URL 或完整的 Base64 图片 data URL，不能使用本地路径或 blob URL。':
    'Images require an HTTP(S) URL or a complete Base64 data URL; local paths and blob URLs are not allowed.',
  '图片 detail 仅支持 auto、low 或 high。': 'Image detail supports only auto, low, or high.',
  '当前模型不支持图片输入，请选择具备 image 能力的模型。':
    'The current model does not accept image input. Choose a model with image capability.',
  '当前模型需要图片输入。': 'The current model requires image input.',

  // ── transport ───────────────────────────────────────────────────────
  '当前环境不支持流式响应，请更换浏览器后重试。':
    'Streaming responses are not supported in this environment. Try another browser.',
});
