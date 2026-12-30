import { unzipSync, strFromU8 } from 'fflate';
import { extractText as extractPdfTextRaw, getDocumentProxy } from 'unpdf';

const {
  Plugin,
  ItemView,
  Notice,
  MarkdownRenderer,
  Modal,
  PluginSettingTab,
  Setting,
  setIcon,
  requestUrl,
  Platform,
  TFile,
  normalizePath,
} = require('obsidian');

const VIEW_TYPE = 'ai-butler-view';

const TEXT_EXT = new Set([
  'md', 'canvas', 'txt', 'csv', 'tsv', 'json', 'jsonl', 'srt', 'yml', 'yaml',
]);

const ATTACH_TEXT_EXT = new Set([
  'md', 'markdown', 'txt', 'json', 'jsonl', 'csv', 'tsv', 'srt', 'yml', 'yaml',
  'xml', 'html', 'htm', 'log', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py',
  'css', 'ini', 'cfg', 'conf', 'sql', 'sh',
]);

const ATTACH_IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'heic', 'heif']);
const DOC_EXT = new Set(['pdf', 'docx', 'docm']);

const DEFAULT_SYSTEM_ZH = `你是这个 Obsidian 仓库的 AI Butler。
你能看到一份仓库目录索引，并且可以调用工具访问仓库：list_files、search_vault、read_file、read_canvas、get_active_context、read_image。
search_vault 支持 hybrid（关键词+语义）、keyword、semantic 三种模式；找概念时优先用 hybrid 或 semantic。
回答前先用工具查证，不要凭记忆猜仓库内容；引用时写明文件路径或卡片文字。
用户问画布时，用 read_canvas 看节点与连线；需要某个节点的全文时，用 read_canvas 并传 node_id。
用户问仓库里的图片时，先用 list_files（ext 传 image）找到图片路径，再调用 read_image 读取图片内容；不要假装看过没有读取的图片。
如果用户明确要求你修改仓库，你可以调用写工具：create_card、update_card、connect_nodes、write_note；写入前确认用户意图，写入后在回答里说明改了哪个文件或哪张卡。
先直接回答当前问题，再给最多 3 条值得注意的补充，不要长篇跑题。
用中文回答，除非用户用其他语言。`;

const DEFAULT_SYSTEM_EN = `You are AI Butler for this Obsidian vault.
You can see a compact vault directory index and can call tools to access the vault: list_files, search_vault, read_file, read_canvas, get_active_context, read_image.
search_vault supports hybrid (keyword + semantic), keyword, and semantic modes; prefer hybrid or semantic when looking for concepts.
Verify with tools before answering instead of guessing from memory; when citing, include the file path or card text.
When the user asks about a canvas, use read_canvas to inspect nodes and edges; to read the full text of one node, call read_canvas with node_id.
When the user asks about an image in the vault, first use list_files (with ext="image") to find the image path, then call read_image to view it; never pretend to have seen an image you did not read.
If the user explicitly asks you to modify the vault, you may call write tools: create_card, update_card, connect_nodes, write_note; confirm intent before writing, and explain which file or card changed in your reply.
Answer the current question directly first, then add at most 3 notable follow-up points; avoid long digressions.
Reply in the user's language.`;

const I18N = {
  zh: {
    'image.placeholder': '[图片数据]',
    'default.title': '新会话',
    'session.meta': '{count} 条 · {time}',
    'session.metaOne': '{count} 条 · {time}',
    'badge.loading': '正在读取目录…',
    'badge.meta': '{text} 文本 · {canvases} 画布 · {other} 其他',
    'empty.title': '今天想弄懂什么？',
    'empty.desc': '我能看到整个仓库：{text} 个文本、{canvases} 张画布、{other} 个其他文件。需要内容时我会自己查。',
    'empty.descNoMeta': '我能看到整个仓库：笔记、画布和文件索引。需要内容时我会自己查。',
    'suggest.about': '这个仓库讲了什么？',
    'suggest.canvas': '总结当前画布',
    'suggest.recent': '我最近在学什么？',
    'header.sessions': '会话',
    'header.sessionsTitle': '会话列表',
    'header.new': '新会话',
    'header.newTitle': '新会话',
    'header.clear': '清空',
    'header.clearTitle': '清空当前会话',
    'header.settings': '设置',
    'header.settingsTitle': '设置',
    'quick.summarize': '总结当前画布',
    'quick.explain': '解释选中卡片',
    'quick.overview': '全局盘点',
    'quick.overviewPrompt': '请通读整个仓库：列出主要主题、它们之间的关系、重复或矛盾的地方，以及最应该补上的缺口。',
    'prompt.summarize': '请总结当前画布「{path}」的全部节点与连线：主线是什么、有哪些支线、哪里还没展开？',
    'prompt.explain': '请解释{label}（节点 {id}），并说明它在整张画布里的位置和作用：\n\n{content}',
    'prompt.cardInCanvas': '画布「{path}」里的卡片',
    'prompt.thisCard': '这张卡片',
    'prompt.blankCard': '[空白卡片]',
    'prompt.activeFile': '\n\n当前活动文件：{path}',
    'prompt.attachmentText': '附件文件「{name}」：',
    'prompt.attachmentTruncated': '（内容过长，已截断）',
    'prompt.attachmentPdfPages': '（PDF 共 {total} 页，已提取前 {shown} 页）',
    'prompt.attachmentImages': '图片附件：{names}',
    'prompt.attachmentOnly': '请看附件。',
    'attach.title': '添加文件或图片',
    'attach.remove': '移除附件',
    'attach.unsupported': '不支持的文件类型：{name}',
    'attach.legacyDoc': '暂不支持旧版 .doc，请另存为 .docx 或 PDF：{name}',
    'attach.pdfNoText': 'PDF 没有可提取的文本（可能是扫描件）：{name}',
    'attach.docxInvalid': '无法解析 Word 文档：{name}',
    'attach.tooLarge': '文件过大，已跳过：{name}',
    'attach.readFailed': '读取文件失败：{name}',
    'attach.imageFailed': '无法读取图片：{name}',
    'attach.limit': '最多添加 {count} 个附件',
    'attach.truncated': '已截断',
    'attach.imageLabel': '图片',
    'attach.visionNote': '图片会发送给当前模型，需要模型支持视觉（image_url）',
    'input.placeholder': '问点什么… 输入 / 用技能',
    'hint.mobile': '点右下角发送',
    'hint.desktop': 'Enter 发送 · Shift+Enter 换行',
    'send.label': '发送',
    'send.busy': '停止',
    'send.aria': '发送',
    'send.stopAria': '停止生成',
    'sessions.title': '会话',
    'sessions.new': '+ 新会话',
    'sessions.collapse': '收起',
    'sessions.switchAria': '切换到会话：{title}',
    'sessions.delete': '删除会话',
    'sessions.deleteAria': '删除会话：{title}',
    'sessions.deleteLabel': '删除',
    'sessions.searchPlaceholder': '搜索会话…',
    'sessions.noMatches': '没有匹配的会话',
    'sessions.rename': '重命名会话',
    'sessions.renameAria': '重命名会话：{title}',
    'sessions.renameLabel': '改名',
    'sessions.export': '导出',
    'sessions.exportTitle': '导出当前会话为 Markdown',
    'sessions.exportEmpty': '当前会话没有可导出的消息。',
    'sessions.exportUser': '用户',
    'sessions.exportPrefix': '对话',
    'rename.title': '重命名会话',
    'rename.desc': '输入新的会话名称，留空会恢复为默认名称。',
    'rename.placeholder': '会话名称',
    'rename.confirm': '保存',
    'canvasPicker.title': '放到哪个画布？',
    'canvasPicker.desc': '当前打开了多个画布，请选择要放置卡片的目标：',
    'action.copy': '复制',
    'action.putCanvas': '放到画布',
    'action.saveNote': '存为笔记',
    'action.regenerate': '重新生成',
    'action.delete': '删除',
    'notice.busy': '正在生成中，先停止再试。',
    'notice.openSettingsFailed': '打开设置失败：{msg}',
    'notice.copied': '已复制',
    'notice.copyFailed': '复制失败，请长按回答手动复制。',
    'notice.noUserMessage': '找不到对应的用户问题。',
    'notice.deleted': '已删除',
    'notice.selectCanvasCard': '请先切到一个画布标签页，选中一张卡后再回来点。',
    'notice.selectOneCard': '请在画布上只选中一张卡。',
    'notice.openCanvasFirst': '请先打开一个画布标签页。',
    'notice.openCanvasForPut': '请先打开一个画布标签页，再点“放到画布”。',
    'notice.putCanvasFailed': '放到画布失败：{msg}',
    'notice.savedNote': '已存为 {path}',
    'notice.saveNoteFailed': '存为笔记失败：{msg}',
    'notice.backupFailed': '备份原内容失败：{msg}（仍继续写入）',
    'error.title': '请求失败',
    'error.retry': '重试',
    'status.generating': '生成中…',
    'status.thinking': '思考中…',
    'status.askingUser': '等待你的回答…',
    'status.tool': '调用工具：{name} {args}',
    'status.toolRound': '调用工具（{round}/{max}）：{name} {args}',
    'status.noContent': '模型没有返回内容',
    'status.stoppedSuffix': '\n\n（已停止）',
    'status.indexError': '目录索引生成失败：{msg}',
    'status.requestFailed': '请求失败：{msg}',
    'notice.requestFailed': 'AI Butler请求失败：{msg}',
    'status.indexing': '建立语义索引 {done}/{total}',
    'confirm.modalTitle': '请确认',
    'confirm.defaultTitle': '确认操作？',
    'confirm.cancel': '取消',
    'confirm.ok': '确定',
    'clear.title': '清空当前会话？',
    'clear.message': '「{title}」里的 {count} 条消息会被清空，标题会重置为“新会话”。此操作无法撤销。',
    'clear.messageOne': '「{title}」里的 {count} 条消息会被清空，标题会重置为“新会话”。此操作无法撤销。',
    'clear.messageNoCount': '当前会话的标题会重置为“新会话”。此操作无法撤销。',
    'clear.confirm': '清空会话',
    'clear.empty': '当前会话已经是空的。',
    'deleteSession.title': '删除这个会话？',
    'deleteSession.message': '「{title}」里的 {count} 条消息会一起删除，且无法恢复。',
    'deleteSession.messageOne': '「{title}」里的 {count} 条消息会一起删除，且无法恢复。',
    'deleteSession.confirm': '删除会话',
    'deleteMessage.title': '删除这条消息？',
    'deleteMessage.userMessage': '这条提问和它后面的回答会一起删除，且无法恢复。',
    'deleteMessage.assistantMessage': '这条回答会被删除，且无法恢复。',
    'deleteMessage.confirm': '删除消息',
    'settings.title': 'AI Butler 设置',
    'settings.general': '通用',
    'settings.language': '语言',
    'settings.languageDesc': '界面和默认提示词使用的语言；自动跟随 Obsidian 的语言设置。',
    'settings.languageAuto': '自动（跟随 Obsidian）',
    'settings.languageZh': '中文',
    'settings.languageEn': 'English',
    'settings.connection': '连接',
    'settings.baseUrlDesc': 'OpenAI 兼容的地址，例如 OpenCode Go：https://opencode.ai/zen/go/v1',
    'settings.model': '模型',
    'settings.reasoningEffort': '思考强度',
    'settings.reasoningEffortDesc': '通过 OpenAI 兼容参数 reasoning_effort 发送；默认不发送，由模型或服务端决定。当前模型（deepseek-v4.1-flash）支持 关闭 / 低 / 高 / 最大。',
    'settings.reasoningEffortDefault': '默认（不发送）',
    'settings.reasoningEffortNone': '关闭（none）',
    'settings.reasoningEffortLow': '低（low）',
    'settings.reasoningEffortHigh': '高（high）',
    'settings.reasoningEffortMax': '最大（max）',
    'settings.embeddings': '语义检索（Embeddings）',
    'settings.embeddingBaseUrlDesc': '例如 OpenCode Go：https://opencode.ai/inference/go/openai/v1',
    'settings.embeddingModel': 'Embedding 模型',
    'settings.embeddingModelDesc': '当前可用：qwen3-embedding-8b；text-embedding-3-small 在部分区域不可用',
    'settings.embeddingDims': 'Embedding 维度',
    'settings.embeddingDimsDesc': '默认 1024；改成 512 可以省一半缓存空间',
    'settings.embeddingKeyDesc': '留空则使用上面的 API Key',
    'settings.clearEmbeddings': '清空语义索引',
    'settings.clearEmbeddingsDesc': '下次检索时会重新计算全部向量',
    'settings.clear': '清空',
    'settings.behavior': '行为',
    'settings.systemPrompt': '角色提示词',
    'settings.systemPromptDesc': '每次请求都会把仓库目录索引附在这段话后面。',
    'settings.allowWrites': '允许写操作',
    'settings.allowWritesDesc': '允许模型调用 create_card / update_card / connect_nodes / write_note',
    'settings.maxToolRounds': '工具调用轮数上限',
    'settings.maxToolRoundsDesc': '一轮提问里模型最多连续调用多少次工具，默认 50；用完会自动强制它直接回答。',
    'settings.maxToolResult': '单次工具结果字符上限',
    'settings.maxToolResultDesc': '一次工具调用返回给模型的最大字符数，默认 8000。',
    'settings.maxHistory': '历史消息条数',
    'settings.maxHistoryDesc': '每次请求带上最近多少条对话。',
    'settings.openOnStartup': '启动时打开侧边栏',
    'settings.refreshIndex': '立即刷新目录索引',
    'settings.refresh': '刷新',
    'settings.testConnection': '测试连接',
    'settings.testConnectionDesc': '发送一个最小聊天请求并测试 Embedding，检查地址、Key 和模型是否可用。',
    'settings.testing': '正在测试连接…',
    'settings.testOk': '连接正常：聊天 OK，Embedding {dims} 维',
    'settings.testOkChatOnly': '聊天连接正常；Embedding 未配置或不可用：{msg}',
    'settings.testFailed': '连接失败：{msg}',
    'settings.baseUrlEmpty': 'Base URL 为空',
    'settings.embeddingsMissing': '未配置 Embedding',
    'settings.confirmWrites': '写入前确认',
    'settings.confirmWritesDesc': 'AI 调用写入工具前先弹出预览确认；关闭后直接写入。手动“放到画布”“存为笔记”不受影响。',
    'settings.backupWrites': '修改前自动备份',
    'settings.backupWritesDesc': '修改已有卡片、画布或笔记前，把原内容备份到插件目录的 backups 文件夹。',
    'settings.requestTimeout': '请求超时（秒）',
    'settings.requestTimeoutDesc': '单次 API 请求的最长等待时间，默认 120 秒；超时后可在对话里直接重试。',
    'settings.noteFolder': '存为笔记目录',
    'settings.noteFolderDesc': '“存为笔记”和导出会话使用的仓库目录，默认 AI Butler。',
    'settings.limits': '限制与预设',
    'settings.limitPreset': '限制预设',
    'settings.limitPresetDesc': '一键套用一组限制值；单独修改任意一项后变为「自定义」。当前：{current}。数字填 0 表示该项无限制。',
    'settings.limitPresetLow': '低',
    'settings.limitPresetMedium': '中',
    'settings.limitPresetHigh': '高',
    'settings.limitPresetUnlimited': '无限制',
    'settings.limitPresetCustom': '自定义',
    'settings.limitPresetLowHint': '更紧、省 token',
    'settings.limitPresetMediumHint': '默认值',
    'settings.limitPresetHighHint': '更宽松',
    'settings.maxAttachments': '每条消息最多附件数',
    'settings.maxAttachmentsDesc': '文本、PDF/Word、图片合计；默认 6。',
    'settings.maxTextAttachmentMB': '纯文本附件大小上限（MB）',
    'settings.maxTextAttachmentMBDesc': '只影响普通文本文件（PDF/Word 不限）；默认 8。',
    'settings.maxTextAttachmentChars': '纯文本附件字符上限',
    'settings.maxTextAttachmentCharsDesc': '只影响普通文本文件，超出截断；默认 80000。',
    'settings.maxImageMB': '图片大小上限（MB）',
    'settings.maxImageMBDesc': '附件与 read_image 共用；默认 25。',
    'settings.maxImageDim': '图片最长边（px）',
    'settings.maxImageDimDesc': '超过则压缩到该最长边；默认 1280。',
    'settings.imageJpegQuality': '图片 JPEG 质量（1–100）',
    'settings.imageJpegQualityDesc': '压缩图片时的质量；默认 84。',
    'settings.maxToolImages': '单次回答最多读图（张）',
    'settings.maxToolImagesDesc': '模型调用 read_image 的次数上限；默认 4。',
    'settings.maxStoredMessages': '每个会话保存消息数',
    'settings.maxStoredMessagesDesc': '写盘时每个会话保留的最近消息条数；默认 100，调大后重开 Obsidian 不丢旧消息。',
    'settings.searchMaxResults': 'search_vault 最多返回条数',
    'settings.searchMaxResultsDesc': '单次检索最多返回多少条；默认 20。',
    'settings.listFilesMaxLimit': 'list_files 最多返回文件数',
    'settings.listFilesMaxLimitDesc': '单次列文件最多返回多少条；默认 500。',
    'writeConfirm.title': '允许 AI 写入？',
    'writeConfirm.confirm': '允许写入',
    'writeConfirm.cancelled': '用户取消了写入操作。',
    'writeConfirm.operation': '操作：{op}',
    'writeConfirm.op.createCard': '在画布创建卡片',
    'writeConfirm.op.updateCard': '修改卡片',
    'writeConfirm.op.connectNodes': '添加连线',
    'writeConfirm.op.writeNote': '写入笔记',
    'writeConfirm.targetCanvas': '画布：{path}',
    'writeConfirm.targetNote': '文件：{path}',
    'writeConfirm.append': '（追加）',
    'writeConfirm.overwrite': '（覆盖）',
    'writeConfirm.node': '节点：{id}',
    'writeConfirm.parent': '连接到父节点：{id}',
    'writeConfirm.color': '颜色：{color}',
    'writeConfirm.connection': '连线：{from} → {to}{label}',
    'writeConfirm.label': '（标签：{label}）',
    'writeConfirm.content': '内容预览：\n{content}',
    'cmd.open': '打开 AI Butler',
    'cmd.refreshIndex': '刷新 AI Butler 目录索引',
    'notice.embeddingsCleared': '语义索引已清空，下次检索会重建。',
    'notice.embeddingFirst': '首次语义检索：正在建立索引（{count} 块）…',
    'notice.indexRefreshed': 'AI Butler目录：{text} 文本 · {canvases} 画布 · {other} 其他',
    'notice.indexRefreshFailed': '刷新目录索引失败：{msg}',
    'index.title': '# 仓库目录索引',
    'index.summary': '共有 {files} 个文件：文本/画布 {text} 个，非文本 {other} 个。',
    'index.guide': '这里只有目录；需要内容时调用工具：search_vault（关键词+语义搜索）、read_file（读文本/PDF/Word）、read_canvas（读画布）、read_image（读仓库图片）、list_files（列文件）、get_active_context（当前选中的画布卡片）。',
    'index.textHeading': '## 文本与画布',
    'index.textHeadingCompact': '## 文本与画布（按目录汇总）',
    'index.compactNote': '仓库较大：下面把路径按目录聚合显示，没有遗漏目录；需要具体文件时调用 list_files（传 folder）或 search_vault。',
    'index.folderGroup': '- {folder}（{count} 个：{exts}）',
    'index.rootGroup': '- （根目录）（{count} 个：{exts}）',
    'index.extCount': '{ext} {count}',
    'index.extSep': '、',
    'index.otherHeading': '## 非文本（按目录和类型汇总）',
    'index.groupCount': '- {key}: {count} 个',
    'embedding.requestFailed': 'Embedding 请求失败：{msg}',
    'embedding.notJson': 'Embedding 返回非 JSON',
    'embedding.empty': 'Embedding 返回为空',
    'outline.summary': '{nodes} 个节点，{edges} 条连线',
    'outline.edges': '连线：',
    'outline.truncated': '\n…[概览已截断，可对具体节点用 node_id 读取]',
    'tool.listFiles.desc': '列出仓库文件，可按目录前缀和扩展名过滤。',
    'tool.listFiles.folder': '目录前缀，例如 笔记/STM32',
    'tool.listFiles.ext': '扩展名，例如 md、canvas、image（所有图片）或 document（PDF/Word）',
    'tool.listFiles.limit': '最多返回多少个，默认 120',
    'tool.search.desc': '搜索仓库文本和画布节点文字。mode 可选 hybrid（默认，关键词+语义）、keyword、semantic；画布结果会标出 [node id]。',
    'tool.search.mode': '搜索模式：hybrid（默认）、keyword、semantic',
    'tool.search.query': '搜索词或问题',
    'tool.search.limit': '返回条数，默认 5',
    'tool.readFile.desc': '读取文本文件内容，可用 offset / max_chars 分块；也支持文本型 PDF 和 Word（.docx/.docm）文档。画布请用 read_canvas，图片请用 read_image。',
    'tool.readFile.offset': '起始字符位置，默认 0',
    'tool.readFile.maxChars': '最多读取字符数，默认 8000',
    'tool.readCanvas.desc': '读取画布结构与内容：默认返回全部节点概览和连线；传 node_id 返回该节点的完整文字。',
    'tool.readCanvas.path': '画布文件路径',
    'tool.readCanvas.nodeId': '可选，只看这个节点',
    'tool.getActive.desc': '返回当前打开的文件路径，以及画布上选中的节点文字。',
    'tool.readImage.desc': '从仓库读取一张图片，作为视觉输入附在后续消息中，让你能真正看到图片内容。仅在用户询问仓库里的图片或需要查看图片时使用；先用 list_files（ext=image）找到路径。支持 png/jpg/jpeg/webp/gif/bmp/avif。',
    'tool.readImage.path': '仓库内图片路径，例如 附件/截图.png',
    'tool.createCard.desc': '在画布上新建一张文本卡片。仅在用户明确要求写入时使用。不传 canvas 则用当前画布。',
    'tool.createCard.canvas': '画布路径，可选',
    'tool.createCard.text': '卡片文字',
    'tool.createCard.parent': '可选，把新卡放在这个节点右边并连箭头',
    'tool.createCard.color': '可选颜色编号 1-6，默认 6',
    'tool.updateCard.desc': '修改画布上某张文字卡片的内容。仅在用户明确要求写入时使用。',
    'tool.updateCard.canvas': '画布路径，可选（默认当前画布）',
    'tool.updateCard.nodeId': '节点 id',
    'tool.updateCard.text': '新文字',
    'tool.updateCard.mode': '默认 replace',
    'tool.connect.desc': '在画布上给两个节点连一条箭头。仅在用户明确要求写入时使用。',
    'tool.connect.canvas': '画布路径，可选（默认当前画布）',
    'tool.connect.label': '可选连线标签',
    'tool.writeNote.desc': '创建或写入 Markdown 笔记。仅在用户明确要求写入时使用。',
    'tool.writeNote.path': '相对仓库的路径，例如 笔记/新笔记.md',
    'tool.writeNote.mode': '默认 create',
    'tool.err.badJson': 'ERROR: 参数不是合法 JSON: {raw}',
    'tool.err.unknown': 'ERROR: 未知工具 {name}',
    'tool.err.noActiveCanvas': 'ERROR: 没有活动画布，请先打开一个画布或传 canvas 路径。',
    'tool.err.notCanvas': 'ERROR: {path} 不是画布。',
    'tool.err.textRequired': 'ERROR: text 不能为空',
    'tool.err.nodeIdRequired': 'ERROR: node_id 必填',
    'tool.err.fromToRequired': 'ERROR: from_node_id 和 to_node_id 必填',
    'tool.err.pathRequired': 'ERROR: path 必填',
    'tool.err.pathDotDot': 'ERROR: 路径不能包含 ..',
    'tool.err.folderNotNote': 'ERROR: {path} 是一个文件夹，不是笔记。',
    'tool.err.exists': 'ERROR: {path} 已存在。用 mode=append 追加，或 mode=overwrite 覆盖。',
    'tool.err.fileNotFound': 'ERROR: 找不到文件 {path}',
    'tool.err.canvasNotFound': 'ERROR: 找不到画布 {path}',
    'tool.err.canvasJson': 'ERROR: 画布 JSON 解析失败。',
    'tool.err.nodeNotFound': 'ERROR: 没有节点 {id}',
    'tool.err.readFailed': 'ERROR: 读取失败 {msg}',
    'tool.err.queryRequired': 'ERROR: query 不能为空',
    'tool.err.notText': 'ERROR: {path} 不是文本文件，无法读取内容。',
    'tool.err.useReadCanvas': '这是画布文件，请用 read_canvas 读取结构与节点。',
    'tool.err.canvasNotFoundSimple': '找不到画布 {path}',
    'tool.err.canvasParseFailed': '画布 JSON 解析失败',
    'tool.err.parentNotFound': '找不到父节点 {id}',
    'tool.err.nodeNotFoundSimple': '找不到节点 {id}',
    'tool.err.imageNotFound': 'ERROR: 找不到图片 {path}',
    'tool.err.notImage': 'ERROR: {path} 不是支持的图片文件。',
    'tool.err.imageTooLarge': 'ERROR: 图片过大：{path}',
    'tool.err.imageReadFailed': 'ERROR: 读取图片失败：{msg}',
    'tool.err.imageLimit': 'ERROR: 本次回答最多读取 {count} 张图片。',
    'tool.err.docNoText': 'ERROR: 文档没有可提取的文本：{path}',
    'tool.err.docParseFailed': 'ERROR: 无法解析文档 {path}：{msg}',
    'tool.image.loaded': '已读取图片 {path}（{w}×{h}）。图片会在下一条消息中作为视觉输入附上。',
    'tool.image.followup': '以下是工具读取到并附上的仓库图片，请结合图片内容继续回答：{names}',
    'tool.readFile.docHeader': '文件 {path}（{info}，字符 {start}-{end} / {total}）\n---\n{chunk}{more}',
    'tool.readFile.infoPdf': 'PDF，共 {pages} 页',
    'tool.readFile.infoWord': 'Word 文档',
    'tool.pdfPagesTruncated': '\n\n[PDF 共 {total} 页，仅提取前 {shown} 页]',
    'tool.err.requestFailed': '请求失败：{msg}',
    'tool.err.modelNotJson': '模型返回不是合法 JSON',
    'tool.err.timeout': '请求超时（{seconds} 秒）',
    'tool.search.noMatchSem': '没有找到匹配（语义检索不可用：{err}）',
    'tool.search.noMatch': '没有找到匹配。试试换关键词，或用 mode=semantic。',
    'tool.search.semUnavailable': '注意：语义检索不可用（{err}），以上只用了关键词。',
    'tool.list.header': '共 {count} 个文件：\n{lines}',
    'tool.list.headerFolder': '共 {count} 个文件（目录 {folder}）：\n{lines}',
    'tool.list.more': '…还有 {count} 个未列出',
    'tool.readFile.header': '文件 {path}（字符 {start}-{end} / {total}）\n---\n{chunk}{more}',
    'tool.readFile.more': '\n\n[还有内容，offset={offset}，总长 {total}]',
    'tool.canvas.nodeHeader': '节点 {id} ({type}) 位于 ({x},{y})',
    'tool.ctx.activeFile': '当前活动文件：{path}',
    'tool.ctx.noFile': '（无）',
    'tool.ctx.recentCanvasNotFocused': '最近使用的画布：{path}（当前焦点不在画布上）',
    'tool.ctx.currentCanvas': '当前画布：{path}',
    'tool.ctx.selectedNodes': '画布选中 {count} 个节点：',
    'tool.ctx.noSelection': '（没有选中节点）',
    'tool.ctx.recentCanvasClosed': '最近使用的画布：{path}（当前未打开）',
    'tool.create.created': '已在 {canvas} 创建卡片 {id}{edge}',
    'tool.create.edge': '，并从 {parent} 连了箭头',
    'tool.update.updated': '已更新 {canvas} 的节点 {node}（{mode}）',
    'tool.connect.exists': '连线已存在：{id}',
    'tool.connect.added': '已在 {canvas} 添加连线 {from} → {to}（{id}）',
    'tool.note.appended': '已追加到 {path}',
    'tool.note.overwrote': '已覆盖 {path}',
    'tool.note.created': '已创建 {path}',
    'tool.roundLimit': '（系统提示：工具调用轮数已达上限，请停止调用工具，直接根据已获得的信息给出最终回答。）',
    'skills.promptIntro': '## 可用 Skills\n以下技能存放在仓库里，是可复用的工作流。当任务明显符合某条技能的描述，或用户用 /技能名 指定时，先用 read_skill 工具读取完整指令，再严格照做；只有真正读过才能说使用了该技能。技能文件夹里的参考文件可用 read_file 读取。\n{list}',
    'skills.active': '## 当前启用的技能：{name}\n技能文件夹：{dir}\n---\n{body}\n---\n需要读取技能文件夹里的参考文件时，用 read_file 传入它的仓库路径（例如 {dir}/参考.md）。',
    'skills.chipTitle': '本条消息调用了技能',
    'ask.promptIntro': '## 向用户提问（ask_user）\n当需求含糊、答案会改变做法或方向时（例如选哪个方案、范围和边界、偏好 A 还是 B），调用 ask_user 工具提出 1–3 个简短问题，每个问题给 2–4 个具体选项（label 加一句 description）；需要多选时设 multiple: true。用户也可以自己输入答案。不要为小事提问，也不要一次问太多；能查证的事实自己查。',
    'tool.readSkill.desc': '读取一个仓库技能的完整指令（SKILL.md 正文）。技能清单见系统提示的 Skills 小节；当任务匹配某条技能描述或用户用 /技能名 指定时调用。',
    'tool.readSkill.name': '技能名称（技能清单里的 name）',
    'tool.readSkill.notFound': 'ERROR: 找不到技能 {name}。可用技能：{list}',
    'tool.readSkill.header': '# Skill: {name}\n技能文件夹：{dir}\n说明：{description}\n---\n{body}\n---\n（技能文件夹里的参考文件可用 read_file 读取，路径以 {dir}/ 开头。）',
    'tool.ask.desc': '当需求含糊、答案会改变做法或方向时，向用户提出 1–3 个带选项的问题并等待回答。仅在确实需要用户拍板时使用；用户点击选项或自行输入后，工具会返回用户的回答。',
    'tool.ask.questions': '问题列表（1–3 个）',
    'tool.ask.header': '可选的短标签，例如「范围」「风格」',
    'tool.ask.question': '问题正文，尽量简短明确',
    'tool.ask.options': '2–4 个具体选项；用户也可以自己输入答案',
    'tool.ask.optionLabel': '选项标题（简短）',
    'tool.ask.optionDesc': '可选的选项说明',
    'tool.ask.multiple': 'true 表示可多选，默认单选',
    'tool.ask.result': '用户已回答你的问题：{pairs}。现在可以基于这些回答继续。',
    'tool.ask.dismissed': '用户跳过了提问，没有回答。请根据已有信息继续，或换一种方式用文字提问。',
    'tool.ask.cancelled': '提问被取消了（用户停止了生成）。',
    'tool.err.askNoQuestions': 'ERROR: questions 不能为空，每个问题至少要有 question 文字。',
    'question.title': 'AI 想请你确认',
    'question.intro': '点选选项，或在下面输入自己的回答；全部回答后提交。',
    'question.multiple': '可多选',
    'question.customPlaceholder': '或输入自己的回答…',
    'question.submit': '提交回答',
    'question.cancel': '跳过',
    'settings.skillsFolder': 'Skills 目录',
    'settings.skillsFolderDesc': '存放 SKILL.md 技能的仓库目录：每个技能一个子文件夹（<目录>/<技能名>/SKILL.md，frontmatter 写 name 和 description）。默认 AI Butler/skills。',
    'note.filenamePrefix': '回答',
  },
  en: {
    'image.placeholder': '[image data]',
    'default.title': 'New chat',
    'session.meta': '{count} messages · {time}',
    'session.metaOne': '{count} message · {time}',
    'badge.loading': 'Reading vault index…',
    'badge.meta': '{text} text · {canvases} canvases · {other} other',
    'empty.title': 'What would you like to explore?',
    'empty.desc': "I can see the whole vault: {text} text items, {canvases} canvases, and {other} other files. I'll look things up when needed.",
    'empty.descNoMeta': "I can see the whole vault: notes, canvases, and a file index. I'll look things up when needed.",
    'suggest.about': 'What is this vault about?',
    'suggest.canvas': 'Summarize current canvas',
    'suggest.recent': 'What have I been studying?',
    'header.sessions': 'Chats',
    'header.sessionsTitle': 'Chat list',
    'header.new': 'New',
    'header.newTitle': 'New chat',
    'header.clear': 'Clear',
    'header.clearTitle': 'Clear current chat',
    'header.settings': 'Settings',
    'header.settingsTitle': 'Settings',
    'quick.summarize': 'Summarize canvas',
    'quick.explain': 'Explain card',
    'quick.overview': 'Vault overview',
    'quick.overviewPrompt': 'Read through the whole vault: list the main topics, how they relate to each other, any duplicates or contradictions, and the most important gaps to fill.',
    'prompt.summarize': 'Summarize all nodes and connections in the current canvas "{path}": what is the main thread, what branches exist, and where is it still unfinished?',
    'prompt.explain': 'Explain {label} (node {id}) and describe its role and position in the whole canvas:\n\n{content}',
    'prompt.cardInCanvas': 'the card in canvas "{path}"',
    'prompt.thisCard': 'this card',
    'prompt.blankCard': '[blank card]',
    'prompt.activeFile': '\n\nCurrent active file: {path}',
    'prompt.attachmentText': 'Attached file "{name}":',
    'prompt.attachmentTruncated': '(truncated because it was too long)',
    'prompt.attachmentPdfPages': '(PDF has {total} pages; the first {shown} pages were extracted)',
    'prompt.attachmentImages': 'Attached images: {names}',
    'prompt.attachmentOnly': 'Please look at the attached files.',
    'attach.title': 'Attach files or images',
    'attach.remove': 'Remove attachment',
    'attach.unsupported': 'Unsupported file type: {name}',
    'attach.legacyDoc': 'Legacy .doc is not supported; save it as .docx or PDF: {name}',
    'attach.pdfNoText': 'PDF has no extractable text (it may be scanned): {name}',
    'attach.docxInvalid': 'Could not parse Word document: {name}',
    'attach.tooLarge': 'File is too large, skipped: {name}',
    'attach.readFailed': 'Could not read file: {name}',
    'attach.imageFailed': 'Could not read image: {name}',
    'attach.limit': 'You can attach at most {count} items',
    'attach.truncated': 'truncated',
    'attach.imageLabel': 'Image',
    'attach.visionNote': 'Images are sent to the current model and require vision support (image_url)',
    'input.placeholder': 'Ask something… Type / for a skill',
    'hint.mobile': 'Tap Send at bottom right',
    'hint.desktop': 'Enter to send · Shift+Enter for a new line',
    'send.label': 'Send',
    'send.busy': 'Stop',
    'send.aria': 'Send',
    'send.stopAria': 'Stop generating',
    'sessions.title': 'Chats',
    'sessions.new': '+ New chat',
    'sessions.collapse': 'Collapse',
    'sessions.switchAria': 'Switch to chat: {title}',
    'sessions.delete': 'Delete chat',
    'sessions.deleteAria': 'Delete chat: {title}',
    'sessions.deleteLabel': 'Delete',
    'sessions.searchPlaceholder': 'Search chats…',
    'sessions.noMatches': 'No matching chats',
    'sessions.rename': 'Rename chat',
    'sessions.renameAria': 'Rename chat: {title}',
    'sessions.renameLabel': 'Rename',
    'sessions.export': 'Export',
    'sessions.exportTitle': 'Export current chat as Markdown',
    'sessions.exportEmpty': 'This chat has no messages to export.',
    'sessions.exportUser': 'User',
    'sessions.exportPrefix': 'Chat',
    'rename.title': 'Rename chat',
    'rename.desc': 'Enter a new chat name. Leave empty to use the default name.',
    'rename.placeholder': 'Chat name',
    'rename.confirm': 'Save',
    'canvasPicker.title': 'Choose a canvas',
    'canvasPicker.desc': 'Multiple canvases are open. Choose where to place the card:',
    'action.copy': 'Copy',
    'action.putCanvas': 'Put on canvas',
    'action.saveNote': 'Save as note',
    'action.regenerate': 'Regenerate',
    'action.delete': 'Delete',
    'notice.busy': 'Still generating. Stop first and try again.',
    'notice.openSettingsFailed': 'Could not open settings: {msg}',
    'notice.copied': 'Copied',
    'notice.copyFailed': 'Copy failed. Long-press the reply to copy it manually.',
    'notice.noUserMessage': 'Could not find the matching user message.',
    'notice.deleted': 'Deleted',
    'notice.selectCanvasCard': 'Open a canvas tab and select a card, then come back and try again.',
    'notice.selectOneCard': 'Select exactly one card on the canvas.',
    'notice.openCanvasFirst': 'Open a canvas tab first.',
    'notice.openCanvasForPut': 'Open a canvas tab before using “Put on canvas”.',
    'notice.putCanvasFailed': 'Could not put on canvas: {msg}',
    'notice.savedNote': 'Saved as {path}',
    'notice.saveNoteFailed': 'Could not save as note: {msg}',
    'notice.backupFailed': 'Could not back up the original content: {msg} (continuing with the write)',
    'error.title': 'Request failed',
    'error.retry': 'Retry',
    'status.generating': 'Generating…',
    'status.thinking': 'Thinking…',
    'status.askingUser': 'Waiting for your answer…',
    'status.tool': 'Calling tool: {name} {args}',
    'status.toolRound': 'Calling tool ({round}/{max}): {name} {args}',
    'status.noContent': 'The model returned no content',
    'status.stoppedSuffix': '\n\n(Stopped)',
    'status.indexError': 'Failed to build vault index: {msg}',
    'status.requestFailed': 'Request failed: {msg}',
    'notice.requestFailed': 'AI Butler request failed: {msg}',
    'status.indexing': 'Building semantic index {done}/{total}',
    'confirm.modalTitle': 'Confirm',
    'confirm.defaultTitle': 'Confirm action?',
    'confirm.cancel': 'Cancel',
    'confirm.ok': 'OK',
    'clear.title': 'Clear this chat?',
    'clear.message': 'This will remove {count} messages from "{title}" and reset the title to "New chat". This cannot be undone.',
    'clear.messageOne': 'This will remove {count} message from "{title}" and reset the title to "New chat". This cannot be undone.',
    'clear.messageNoCount': 'The chat title will be reset to "New chat". This cannot be undone.',
    'clear.confirm': 'Clear chat',
    'clear.empty': 'This chat is already empty.',
    'deleteSession.title': 'Delete this chat?',
    'deleteSession.message': '"{title}" and its {count} messages will be deleted. This cannot be undone.',
    'deleteSession.messageOne': '"{title}" and its {count} message will be deleted. This cannot be undone.',
    'deleteSession.confirm': 'Delete chat',
    'deleteMessage.title': 'Delete this message?',
    'deleteMessage.userMessage': "This question and its replies will be deleted. This cannot be undone.",
    'deleteMessage.assistantMessage': 'This reply will be deleted. This cannot be undone.',
    'deleteMessage.confirm': 'Delete message',
    'settings.title': 'AI Butler settings',
    'settings.general': 'General',
    'settings.language': 'Language',
    'settings.languageDesc': 'Language for the interface and built-in prompts. Auto follows Obsidian.',
    'settings.languageAuto': 'Auto (follow Obsidian)',
    'settings.languageZh': '中文',
    'settings.languageEn': 'English',
    'settings.connection': 'Connection',
    'settings.baseUrlDesc': 'OpenAI-compatible endpoint, e.g. OpenCode Go: https://opencode.ai/zen/go/v1',
    'settings.model': 'Model',
    'settings.reasoningEffort': 'Thinking effort',
    'settings.reasoningEffortDesc': 'Sent as the OpenAI-compatible reasoning_effort parameter. Default sends nothing and lets the model or server decide. The current model (deepseek-v4.1-flash) supports Off / Low / High / Max.',
    'settings.reasoningEffortDefault': 'Default (not sent)',
    'settings.reasoningEffortNone': 'Off (none)',
    'settings.reasoningEffortLow': 'Low (low)',
    'settings.reasoningEffortHigh': 'High (high)',
    'settings.reasoningEffortMax': 'Max (max)',
    'settings.embeddings': 'Semantic search (embeddings)',
    'settings.embeddingBaseUrlDesc': 'e.g. OpenCode Go: https://opencode.ai/inference/go/openai/v1',
    'settings.embeddingModel': 'Embedding model',
    'settings.embeddingModelDesc': 'Available: qwen3-embedding-8b; text-embedding-3-small may be unavailable in some regions',
    'settings.embeddingDims': 'Embedding dimensions',
    'settings.embeddingDimsDesc': 'Default is 1024; set 512 to halve the cache size',
    'settings.embeddingKeyDesc': 'Leave empty to reuse the API key above',
    'settings.clearEmbeddings': 'Clear semantic index',
    'settings.clearEmbeddingsDesc': 'All vectors will be recomputed on the next search',
    'settings.clear': 'Clear',
    'settings.behavior': 'Behavior',
    'settings.systemPrompt': 'System prompt',
    'settings.systemPromptDesc': 'The vault directory index is appended to this prompt on every request.',
    'settings.allowWrites': 'Allow write actions',
    'settings.allowWritesDesc': 'Allow the model to call create_card / update_card / connect_nodes / write_note',
    'settings.maxToolRounds': 'Max tool-call rounds',
    'settings.maxToolRoundsDesc': 'Maximum tool calls the model can make in one turn (default 50). After that it is forced to answer directly.',
    'settings.maxToolResult': 'Max tool result characters',
    'settings.maxToolResultDesc': 'Maximum characters returned by one tool call (default 8000).',
    'settings.maxHistory': 'History messages',
    'settings.maxHistoryDesc': 'Number of recent messages included with each request.',
    'settings.openOnStartup': 'Open sidebar on startup',
    'settings.refreshIndex': 'Refresh vault index now',
    'settings.refresh': 'Refresh',
    'settings.testConnection': 'Test connection',
    'settings.testConnectionDesc': 'Send a tiny chat request and test embeddings to verify the URL, key, and models.',
    'settings.testing': 'Testing connection…',
    'settings.testOk': 'Connection OK: chat works, embeddings {dims} dims',
    'settings.testOkChatOnly': 'Chat works; embeddings are not configured or failed: {msg}',
    'settings.testFailed': 'Connection failed: {msg}',
    'settings.baseUrlEmpty': 'Base URL is empty',
    'settings.embeddingsMissing': 'embeddings not configured',
    'settings.confirmWrites': 'Confirm before writing',
    'settings.confirmWritesDesc': 'Show a preview and ask for approval before the AI writes to notes or canvases. Manual “Put on canvas” and “Save as note” actions are not affected.',
    'settings.backupWrites': 'Back up before modifying',
    'settings.backupWritesDesc': 'Before modifying an existing card, canvas, or note, save the original content to the plugin backups folder.',
    'settings.requestTimeout': 'Request timeout (seconds)',
    'settings.requestTimeoutDesc': 'Maximum wait for one API request (default 120 seconds). After a timeout you can retry from the chat.',
    'settings.noteFolder': 'Save-as-note folder',
    'settings.noteFolderDesc': 'Vault folder used by “Save as note” and chat export (default: AI Butler).',
    'settings.limits': 'Limits & presets',
    'settings.limitPreset': 'Limit preset',
    'settings.limitPresetDesc': 'Apply a group of limits with one click; editing any field switches to Custom. Current: {current}. A value of 0 means unlimited for that item.',
    'settings.limitPresetLow': 'Low',
    'settings.limitPresetMedium': 'Medium',
    'settings.limitPresetHigh': 'High',
    'settings.limitPresetUnlimited': 'Unlimited',
    'settings.limitPresetCustom': 'Custom',
    'settings.limitPresetLowHint': 'Tighter, fewer tokens',
    'settings.limitPresetMediumHint': 'Defaults',
    'settings.limitPresetHighHint': 'More generous',
    'settings.maxAttachments': 'Max attachments per message',
    'settings.maxAttachmentsDesc': 'Text, PDF/Word and images combined; default 6.',
    'settings.maxTextAttachmentMB': 'Plain-text attachment size limit (MB)',
    'settings.maxTextAttachmentMBDesc': 'Plain-text files only (PDF/Word are unlimited); default 8.',
    'settings.maxTextAttachmentChars': 'Plain-text attachment character limit',
    'settings.maxTextAttachmentCharsDesc': 'Plain-text files only; longer text is truncated; default 80000.',
    'settings.maxImageMB': 'Image size limit (MB)',
    'settings.maxImageMBDesc': 'Shared by attachments and read_image; default 25.',
    'settings.maxImageDim': 'Image max dimension (px)',
    'settings.maxImageDimDesc': 'Images longer than this are resized; default 1280.',
    'settings.imageJpegQuality': 'Image JPEG quality (1-100)',
    'settings.imageJpegQualityDesc': 'Quality used when recompressing images; default 84.',
    'settings.maxToolImages': 'Max images read per answer',
    'settings.maxToolImagesDesc': 'Limit on read_image calls per answer; default 4.',
    'settings.maxStoredMessages': 'Messages saved per chat',
    'settings.maxStoredMessagesDesc': 'Recent messages kept per chat when saving; default 100. Raise it to keep older messages after reopening Obsidian.',
    'settings.searchMaxResults': 'search_vault max results',
    'settings.searchMaxResultsDesc': 'Maximum results returned by one search; default 20.',
    'settings.listFilesMaxLimit': 'list_files max files',
    'settings.listFilesMaxLimitDesc': 'Maximum files returned by one list_files call; default 500.',
    'writeConfirm.title': 'Allow AI to write?',
    'writeConfirm.confirm': 'Allow write',
    'writeConfirm.cancelled': 'The user declined this write.',
    'writeConfirm.operation': 'Action: {op}',
    'writeConfirm.op.createCard': 'Create card on canvas',
    'writeConfirm.op.updateCard': 'Update card',
    'writeConfirm.op.connectNodes': 'Add connection',
    'writeConfirm.op.writeNote': 'Write note',
    'writeConfirm.targetCanvas': 'Canvas: {path}',
    'writeConfirm.targetNote': 'File: {path}',
    'writeConfirm.append': ' (append)',
    'writeConfirm.overwrite': ' (overwrite)',
    'writeConfirm.node': 'Node: {id}',
    'writeConfirm.parent': 'Connect from parent node: {id}',
    'writeConfirm.color': 'Color: {color}',
    'writeConfirm.connection': 'Connection: {from} → {to}{label}',
    'writeConfirm.label': ' (label: {label})',
    'writeConfirm.content': 'Content preview:\n{content}',
    'cmd.open': 'Open AI Butler',
    'cmd.refreshIndex': 'Refresh AI Butler vault index',
    'notice.embeddingsCleared': 'Semantic index cleared. It will be rebuilt on the next search.',
    'notice.embeddingFirst': 'First semantic search: building index ({count} chunks)…',
    'notice.indexRefreshed': 'AI Butler index: {text} text · {canvases} canvases · {other} other',
    'notice.indexRefreshFailed': 'Failed to refresh vault index: {msg}',
    'index.title': '# Vault directory index',
    'index.summary': '{files} files total: {text} text/canvas, {other} non-text.',
    'index.guide': 'This is only a directory. Call tools when you need content: search_vault (keyword + semantic search), read_file (read text/PDF/Word), read_canvas (read canvas), read_image (view vault images), list_files (list files), get_active_context (currently selected canvas card).',
    'index.textHeading': '## Text & canvases',
    'index.textHeadingCompact': '## Text & canvases (grouped by folder)',
    'index.compactNote': 'Large vault: paths below are grouped by folder without omitting any folder. Call list_files with a folder or search_vault to find specific files.',
    'index.folderGroup': '- {folder} ({count}: {exts})',
    'index.rootGroup': '- (root) ({count}: {exts})',
    'index.extCount': '{ext} {count}',
    'index.extSep': ', ',
    'index.otherHeading': '## Non-text files (grouped by folder & type)',
    'index.groupCount': '- {key}: {count}',
    'embedding.requestFailed': 'Embedding request failed: {msg}',
    'embedding.notJson': 'Embedding endpoint returned non-JSON',
    'embedding.empty': 'Embedding response was empty',
    'outline.summary': '{nodes} nodes, {edges} edges',
    'outline.edges': 'Connections:',
    'outline.truncated': '\n…[Overview truncated. Use node_id to read a specific node.]',
    'tool.listFiles.desc': 'List vault files, optionally filtered by folder prefix and extension.',
    'tool.listFiles.folder': 'Folder prefix, e.g. Notes/STM32',
    'tool.listFiles.ext': 'Extension, e.g. md, canvas, image (all images), or document (PDF/Word)',
    'tool.listFiles.limit': 'Maximum number of files to return (default 120)',
    'tool.search.desc': 'Search vault text and canvas node text. mode can be hybrid (default, keyword + semantic), keyword, or semantic; canvas results include [node id].',
    'tool.search.mode': 'Search mode: hybrid (default), keyword, or semantic',
    'tool.search.query': 'Search terms or question',
    'tool.search.limit': 'Number of results to return (default 5)',
    'tool.readFile.desc': 'Read a text file. Use offset / max_chars for pagination. Also supports text-based PDF and Word (.docx/.docm) documents. Use read_canvas for canvases and read_image for images.',
    'tool.readFile.offset': 'Starting character offset (default 0)',
    'tool.readFile.maxChars': 'Maximum characters to read (default 8000)',
    'tool.readCanvas.desc': "Read canvas structure and content: returns an overview of all nodes and edges by default; pass node_id to get that node's full text.",
    'tool.readCanvas.path': 'Canvas file path',
    'tool.readCanvas.nodeId': 'Optional: read only this node',
    'tool.getActive.desc': 'Return the current active file path and the text of selected canvas nodes.',
    'tool.readImage.desc': 'Read an image file from the vault and attach it as visual input in the following message so you can actually see it. Use only when the user asks about a vault image or you need to view one; find paths first with list_files (ext=image). Supports png/jpg/jpeg/webp/gif/bmp/avif.',
    'tool.readImage.path': 'Vault-relative image path, e.g. attachments/screenshot.png',
    'tool.createCard.desc': 'Create a new text card on a canvas. Use only when the user explicitly asks to write. Uses the current canvas if canvas is omitted.',
    'tool.createCard.canvas': 'Canvas path (optional)',
    'tool.createCard.text': 'Card text',
    'tool.createCard.parent': 'Optional: place the new card to the right of this node and connect it with an arrow',
    'tool.createCard.color': 'Optional color number 1-6 (default 6)',
    'tool.updateCard.desc': 'Update the text of a card on a canvas. Use only when the user explicitly asks to write.',
    'tool.updateCard.canvas': 'Canvas path (optional; defaults to current canvas)',
    'tool.updateCard.nodeId': 'Node id',
    'tool.updateCard.text': 'New text',
    'tool.updateCard.mode': 'Defaults to replace',
    'tool.connect.desc': 'Connect two canvas nodes with an arrow. Use only when the user explicitly asks to write.',
    'tool.connect.canvas': 'Canvas path (optional; defaults to current canvas)',
    'tool.connect.label': 'Optional edge label',
    'tool.writeNote.desc': 'Create or write a Markdown note. Use only when the user explicitly asks to write.',
    'tool.writeNote.path': 'Vault-relative path, e.g. Notes/New note.md',
    'tool.writeNote.mode': 'Defaults to create',
    'tool.err.badJson': 'ERROR: arguments are not valid JSON: {raw}',
    'tool.err.unknown': 'ERROR: unknown tool {name}',
    'tool.err.noActiveCanvas': 'ERROR: no active canvas. Open a canvas or pass a canvas path.',
    'tool.err.notCanvas': 'ERROR: {path} is not a canvas.',
    'tool.err.textRequired': 'ERROR: text is required',
    'tool.err.nodeIdRequired': 'ERROR: node_id is required',
    'tool.err.fromToRequired': 'ERROR: from_node_id and to_node_id are required',
    'tool.err.pathRequired': 'ERROR: path is required',
    'tool.err.pathDotDot': 'ERROR: path must not contain ..',
    'tool.err.folderNotNote': 'ERROR: {path} is a folder, not a note.',
    'tool.err.exists': 'ERROR: {path} already exists. Use mode=append to append or mode=overwrite to overwrite.',
    'tool.err.fileNotFound': 'ERROR: file not found: {path}',
    'tool.err.canvasNotFound': 'ERROR: canvas not found: {path}',
    'tool.err.canvasJson': 'ERROR: failed to parse canvas JSON.',
    'tool.err.nodeNotFound': 'ERROR: no node {id}',
    'tool.err.readFailed': 'ERROR: read failed: {msg}',
    'tool.err.queryRequired': 'ERROR: query is required',
    'tool.err.notText': 'ERROR: {path} is not a text file and cannot be read.',
    'tool.err.useReadCanvas': 'This is a canvas file. Use read_canvas to read its structure and nodes.',
    'tool.err.canvasNotFoundSimple': 'Canvas not found: {path}',
    'tool.err.canvasParseFailed': 'Failed to parse canvas JSON',
    'tool.err.parentNotFound': 'Parent node not found: {id}',
    'tool.err.nodeNotFoundSimple': 'Node not found: {id}',
    'tool.err.imageNotFound': 'ERROR: image not found: {path}',
    'tool.err.notImage': 'ERROR: {path} is not a supported image file.',
    'tool.err.imageTooLarge': 'ERROR: image is too large: {path}',
    'tool.err.imageReadFailed': 'ERROR: failed to read image: {msg}',
    'tool.err.imageLimit': 'ERROR: at most {count} images can be read per answer.',
    'tool.err.docNoText': 'ERROR: document has no extractable text: {path}',
    'tool.err.docParseFailed': 'ERROR: failed to parse document {path}: {msg}',
    'tool.image.loaded': 'Loaded image {path} ({w}×{h}). The image will be attached as visual input in the next message.',
    'tool.image.followup': 'Here are the vault image(s) loaded by the tool. Continue and answer using the image content: {names}',
    'tool.readFile.docHeader': 'File {path} ({info}, chars {start}-{end} / {total})\n---\n{chunk}{more}',
    'tool.readFile.infoPdf': 'PDF, {pages} pages',
    'tool.readFile.infoWord': 'Word document',
    'tool.pdfPagesTruncated': '\n\n[PDF has {total} pages; only the first {shown} were extracted]',
    'tool.err.requestFailed': 'Request failed: {msg}',
    'tool.err.modelNotJson': 'Model response is not valid JSON',
    'tool.err.timeout': 'Request timed out after {seconds}s',
    'tool.search.noMatchSem': 'No matches found (semantic search unavailable: {err})',
    'tool.search.noMatch': 'No matches found. Try different keywords or use mode=semantic.',
    'tool.search.semUnavailable': 'Note: semantic search was unavailable ({err}); keyword search results are shown above.',
    'tool.list.header': '{count} files:\n{lines}',
    'tool.list.headerFolder': '{count} files (folder: {folder}):\n{lines}',
    'tool.list.more': '…and {count} more not listed',
    'tool.readFile.header': 'File {path} (chars {start}-{end} / {total})\n---\n{chunk}{more}',
    'tool.readFile.more': '\n\n[More content available; offset={offset}, total length {total}]',
    'tool.canvas.nodeHeader': 'Node {id} ({type}) at ({x},{y})',
    'tool.ctx.activeFile': 'Current active file: {path}',
    'tool.ctx.noFile': '(none)',
    'tool.ctx.recentCanvasNotFocused': 'Most recent canvas: {path} (canvas is not focused)',
    'tool.ctx.currentCanvas': 'Current canvas: {path}',
    'tool.ctx.selectedNodes': 'Selected on canvas ({count}):',
    'tool.ctx.noSelection': '(no node selected)',
    'tool.ctx.recentCanvasClosed': 'Most recent canvas: {path} (not currently open)',
    'tool.create.created': 'Created card {id} in {canvas}{edge}',
    'tool.create.edge': ', connected by an arrow from {parent}',
    'tool.update.updated': 'Updated node {node} in {canvas} ({mode})',
    'tool.connect.exists': 'Connection already exists: {id}',
    'tool.connect.added': 'Added connection {from} → {to} in {canvas} ({id})',
    'tool.note.appended': 'Appended to {path}',
    'tool.note.overwrote': 'Overwrote {path}',
    'tool.note.created': 'Created {path}',
    'tool.roundLimit': '(System note: tool-call round limit reached. Stop calling tools and answer directly using the information you already have.)',
    'skills.promptIntro': '## Available skills\nThese skills live in the vault as reusable workflows. When a task clearly matches a skill description, or the user names one with /skill-name, call the read_skill tool first to load its full instructions and follow them strictly; only say you used a skill if you actually read it. Supporting files in the skill folder can be read with read_file.\n{list}',
    'skills.active': '## Active skill: {name}\nSkill folder: {dir}\n---\n{body}\n---\nTo read supporting files in this skill folder, call read_file with their vault path (for example {dir}/reference.md).',
    'skills.chipTitle': 'Skill invoked by this message',
    'ask.promptIntro': '## Asking the user (ask_user)\nWhen a request is ambiguous and the answer would change the approach or direction (for example which option to pick, scope and boundaries, preference A vs B), call the ask_user tool with 1–3 short questions, each with 2–4 concrete options (a label plus a one-line description); set multiple: true for multi-select. The user can also type their own answer. Do not ask about trivial details or ask too many at once; verify facts you can check yourself.',
    'tool.readSkill.desc': 'Load the full instructions (SKILL.md body) of a vault skill. The skill list is in the Skills section of the system prompt; call this when a task matches a skill description or the user names one with /skill-name.',
    'tool.readSkill.name': 'Skill name (from the skill list)',
    'tool.readSkill.notFound': 'ERROR: skill not found: {name}. Available skills: {list}',
    'tool.readSkill.header': '# Skill: {name}\nSkill folder: {dir}\nDescription: {description}\n---\n{body}\n---\n(Supporting files in the skill folder can be read with read_file using paths starting with {dir}/.)',
    'tool.ask.desc': 'Ask the user 1–3 questions with options when a request is ambiguous and the answer would change the approach or direction, then wait for the answers. Use only when the user really needs to decide; the tool returns the answers after the user clicks options or types their own.',
    'tool.ask.questions': 'List of questions (1–3)',
    'tool.ask.header': 'Optional short label, e.g. Scope or Style',
    'tool.ask.question': 'Question text; keep it short and clear',
    'tool.ask.options': '2–4 concrete options; the user can also type their own answer',
    'tool.ask.optionLabel': 'Option label (short)',
    'tool.ask.optionDesc': 'Optional option description',
    'tool.ask.multiple': 'true for multi-select; single-select by default',
    'tool.ask.result': "User has answered your questions: {pairs}. You can now continue with the user's answers in mind.",
    'tool.ask.dismissed': 'The user skipped the questions without answering. Continue with what you know, or ask again in plain text.',
    'tool.ask.cancelled': 'The questions were cancelled (the user stopped generation).',
    'tool.err.askNoQuestions': 'ERROR: questions is empty; each question needs question text.',
    'question.title': 'AI has a question for you',
    'question.intro': 'Pick an option, or type your own answer below; submit after answering all questions.',
    'question.multiple': 'Select all that apply',
    'question.customPlaceholder': 'Or type your own answer…',
    'question.submit': 'Submit answers',
    'question.cancel': 'Skip',
    'settings.skillsFolder': 'Skills folder',
    'settings.skillsFolderDesc': 'Vault folder that holds SKILL.md skills: one subfolder per skill (<folder>/<skill-name>/SKILL.md, with name and description in the frontmatter). Default: AI Butler/skills.',
    'note.filenamePrefix': 'Answer',
  },
};

function isBuiltinSystemPrompt(text) {
  const norm = (v) => String(v || '').replace(/\r\n/g, '\n').trim();
  const value = norm(text);
  if (!value) return true;
  const builtins = [
    DEFAULT_SYSTEM_ZH,
    DEFAULT_SYSTEM_EN,
    DEFAULT_SYSTEM_ZH.replace('AI Butler', 'AI 管家'),
    DEFAULT_SYSTEM_EN.replace('AI Butler', 'AI 管家'),
  ];
  return builtins.some((item) => norm(item) === value);
}

function resolvePluginLanguage(setting) {
  if (setting === 'zh' || setting === 'en') return setting;
  try {
    const loc = (window.moment && window.moment.locale && window.moment.locale()) || '';
    if (loc) return String(loc).toLowerCase().startsWith('zh') ? 'zh' : 'en';
  } catch (e) {}
  try {
    const nav = (navigator.language || navigator.userLanguage || '').toLowerCase();
    if (nav) return nav.startsWith('zh') ? 'zh' : 'en';
  } catch (e) {}
  return 'en';
}

function translate(lang, key, vars) {
  const dict = I18N[lang] || I18N.en;
  let text = dict[key];
  if (text === undefined) text = I18N.en[key];
  if (text === undefined) text = key;
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (m, name) =>
    vars[name] !== undefined && vars[name] !== null ? String(vars[name]) : m
  );
}

const DEFAULT_SETTINGS = {
  language: 'auto',
  baseUrl: 'https://opencode.ai/zen/go/v1',
  apiKey: '',
  model: 'deepseek-v4.1-flash',
  reasoningEffort: '',
  systemPrompt: '',
  maxToolRounds: 50,
  maxToolResultChars: 8000,
  maxHistory: 40,
  temperature: null,
  openOnStartup: true,
  confirmWrites: true,
  backupWrites: true,
  requestTimeout: 120,
  noteFolder: 'AI Butler',
  skillsFolder: 'AI Butler/skills',
  embeddingBaseUrl: 'https://opencode.ai/inference/go/openai/v1',
  embeddingModel: 'qwen3-embedding-8b',
  embeddingApiKey: '',
  embeddingDimensions: 1024,
  allowWrites: true,
  maxAttachments: 6,
  maxTextAttachmentMB: 8,
  maxTextAttachmentChars: 80000,
  maxImageMB: 25,
  maxImageDim: 1280,
  imageJpegQuality: 84,
  maxToolImages: 4,
  maxStoredMessages: 100,
  searchMaxResults: 20,
  listFilesMaxLimit: 500,
};

const LIMIT_PRESET_KEYS = [
  'maxAttachments',
  'maxTextAttachmentMB',
  'maxTextAttachmentChars',
  'maxImageMB',
  'maxImageDim',
  'imageJpegQuality',
  'maxToolImages',
  'maxToolResultChars',
  'maxHistory',
  'maxToolRounds',
  'requestTimeout',
  'maxStoredMessages',
  'searchMaxResults',
  'listFilesMaxLimit',
];

const LIMIT_PRESETS = {
  low: {
    maxAttachments: 3,
    maxTextAttachmentMB: 2,
    maxTextAttachmentChars: 20000,
    maxImageMB: 10,
    maxImageDim: 1024,
    imageJpegQuality: 75,
    maxToolImages: 2,
    maxToolResultChars: 4000,
    maxHistory: 20,
    maxToolRounds: 20,
    requestTimeout: 60,
    maxStoredMessages: 50,
    searchMaxResults: 10,
    listFilesMaxLimit: 200,
  },
  medium: {
    maxAttachments: 6,
    maxTextAttachmentMB: 8,
    maxTextAttachmentChars: 80000,
    maxImageMB: 25,
    maxImageDim: 1280,
    imageJpegQuality: 84,
    maxToolImages: 4,
    maxToolResultChars: 8000,
    maxHistory: 40,
    maxToolRounds: 50,
    requestTimeout: 120,
    maxStoredMessages: 100,
    searchMaxResults: 20,
    listFilesMaxLimit: 500,
  },
  high: {
    maxAttachments: 12,
    maxTextAttachmentMB: 32,
    maxTextAttachmentChars: 200000,
    maxImageMB: 50,
    maxImageDim: 2048,
    imageJpegQuality: 92,
    maxToolImages: 8,
    maxToolResultChars: 16000,
    maxHistory: 80,
    maxToolRounds: 100,
    requestTimeout: 300,
    maxStoredMessages: 500,
    searchMaxResults: 50,
    listFilesMaxLimit: 1000,
  },
  unlimited: {
    maxAttachments: 0,
    maxTextAttachmentMB: 0,
    maxTextAttachmentChars: 0,
    maxImageMB: 0,
    maxImageDim: 0,
    imageJpegQuality: 100,
    maxToolImages: 0,
    maxToolResultChars: 0,
    maxHistory: 0,
    maxToolRounds: 0,
    requestTimeout: 0,
    maxStoredMessages: 0,
    searchMaxResults: 0,
    listFilesMaxLimit: 0,
  },
};

function posInt(value, fallback) {
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function nonNegInt(value, fallback) {
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function currentLimitPreset(settings) {
  for (const name of ['low', 'medium', 'high', 'unlimited']) {
    const preset = LIMIT_PRESETS[name];
    if (LIMIT_PRESET_KEYS.every((k) => Number(settings[k]) === Number(preset[k]))) return name;
  }
  return 'custom';
}

function applyLimitPreset(settings, name) {
  const preset = LIMIT_PRESETS[name];
  if (!preset) return false;
  for (const k of LIMIT_PRESET_KEYS) settings[k] = preset[k];
  return true;
}

function estTokens(s) {
  let cjk = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0x4e00 && c <= 0x9fff) cjk++;
  }
  return cjk + Math.ceil((s.length - cjk) / 4);
}

function stripImages(s, lang) {
  return s.replace(
    /data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/g,
    translate(lang || 'en', 'image.placeholder')
  );
}

function sizeLabel(bytes) {
  if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + 'MB';
  if (bytes >= 1024) return Math.round(bytes / 1024) + 'KB';
  return bytes + 'B';
}

function randomHex(n) {
  const bytes = new Uint8Array(n);
  if (globalThis.crypto && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < n; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function uuid() {
  try {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
  } catch (e) {}
  const b = new Uint8Array(16);
  if (globalThis.crypto && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(b);
  } else {
    for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  }
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b)
    .map((x) => x.toString(16).padStart(2, '0'))
    .join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

async function copyText(text) {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) {}
  const ta = document.createElement('textarea');
  try {
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.className = 'ai-butler-copy-helper';
    document.body.appendChild(ta);
    try {
      ta.focus({ preventScroll: true });
    } catch (e) {
      ta.focus();
    }
    ta.select();
    ta.setSelectionRange(0, text.length);
    return document.execCommand('copy');
  } catch (e) {
    return false;
  } finally {
    ta.remove();
  }
}

function readBlobAsText(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('read failed'));
    reader.readAsText(blob);
  });
}

function readBlobAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('read failed'));
    reader.readAsDataURL(blob);
  });
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image decode failed'));
    img.src = src;
  });
}

async function prepareImageAttachment(file, opts = {}) {
  const maxDim = nonNegInt(opts.maxDim, 1280);
  const qualityPct = Math.min(100, Math.max(1, posInt(opts.quality, 84)));
  const originalUrl = await readBlobAsDataUrl(file);
  const img = await loadImageElement(originalUrl);
  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;
  if (!width || !height) throw new Error('empty image');
  const dataBytes = (url) => Math.max(0, Math.round(((url.length - url.indexOf(',') - 1) * 3) / 4));
  const bytes = dataBytes(originalUrl);
  const originalMime = (originalUrl.match(/^data:(image\/[a-z0-9.+-]+);/i) || [])[1] || 'image/png';
  const isWebSafe = /^data:image\/(png|jpeg|webp);/i.test(originalUrl);
  const isSmallImage =
    isWebSafe &&
    (maxDim === 0 ||
      (width <= maxDim && height <= maxDim && bytes <= 1024 * 1024));
  if (isSmallImage) {
    return {
      dataUrl: originalUrl,
      mime: originalMime,
      width,
      height,
      size: bytes,
    };
  }
  const encode = (limitDim, qualityPctValue) => {
    const scale = Math.min(1, limitDim / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas unavailable');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', Math.min(1, Math.max(0.01, qualityPctValue / 100)));
  };
  const targetDim = maxDim > 0 ? maxDim : Math.max(width, height);
  let dataUrl = encode(targetDim, qualityPct);
  let size = dataBytes(dataUrl);
  if (maxDim > 0 && size > 1800 * 1024) {
    dataUrl = encode(
      Math.max(256, Math.round(maxDim * 0.8)),
      Math.max(1, qualityPct - 6)
    );
    size = dataBytes(dataUrl);
  }
  const scale = Math.min(1, targetDim / Math.max(width, height));
  return {
    dataUrl,
    mime: 'image/jpeg',
    width: Math.round(width * scale),
    height: Math.round(height * scale),
    size,
  };
}

async function extractPdfBytes(bytes) {
  const pdf = await getDocumentProxy(bytes, {
    verbosity: 0,
    maxImageSize: 16000000,
    isEvalSupported: false,
  });
  try {
    const totalPages = pdf.numPages || 1;
    const pages = [];
    for (let i = 1; i <= totalPages; i++) pages.push(i);
    const res = await extractPdfTextRaw(pdf, { mergePages: true, pages });
    const text = String((res && res.text) || '')
      .replace(/\r\n/g, '\n')
      .trim();
    return {
      text,
      totalPages,
      extractedPages: pages.length,
      pagesTruncated: false,
    };
  } finally {
    try {
      await pdf.loadingTask.destroy();
    } catch (e) {}
  }
}

function extractDocxBytes(bytes) {
  let files;
  try {
    files = unzipSync(bytes, {
      filter: (file) => file.name === 'word/document.xml',
    });
  } catch (e) {
    throw new Error('DOCX_INVALID');
  }
  const xmlBytes = files['word/document.xml'];
  if (!xmlBytes) throw new Error('DOCX_INVALID');
  const xml = strFromU8(xmlBytes);
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('DOCX_INVALID');
  const walk = (node) => {
    if (node.nodeType === 3) return node.nodeValue || '';
    if (node.nodeType !== 1) return '';
    const local = node.localName || node.nodeName;
    if (local === 't') return node.textContent || '';
    if (local === 'tab') return '\t';
    if (local === 'br' || local === 'cr') return '\n';
    if (local === 'delText' || local === 'instrText') return '';
    let out = '';
    for (let i = 0; i < node.childNodes.length; i++) out += walk(node.childNodes[i]);
    if (local === 'p' || local === 'tr') out += '\n';
    else if (local === 'tc') out += '\t';
    return out;
  };
  let text = walk(doc.documentElement || doc);
  text = text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { text };
}

async function extractDocumentBlob(blob, ext) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (ext === 'pdf') {
    const result = await extractPdfBytes(bytes);
    if (!result.text) {
      const err = new Error('NO_TEXT');
      err.code = 'NO_TEXT';
      throw err;
    }
    return {
      text: result.text,
      pagesTruncated: result.pagesTruncated
        ? { shown: result.extractedPages, total: result.totalPages }
        : null,
    };
  }
  const result = extractDocxBytes(bytes);
  if (!result.text) {
    const err = new Error('NO_TEXT');
    err.code = 'NO_TEXT';
    throw err;
  }
  return { text: result.text, pagesTruncated: null };
}

function nodeDataText(data, lang) {
  const d = data || {};
  let content = d.text ? stripImages(String(d.text), lang) : '';
  if (!content && d.file) content = `file: ${d.file}${d.subpath ? '#' + d.subpath : ''}`;
  if (!content && d.url) content = `url: ${d.url}`;
  if (!content && d.label) content = `label: ${stripImages(String(d.label), lang)}`;
  return content;
}

function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

function chunkText(text, size, overlap) {
  if (!text) return [];
  if (text.length <= size) return [text];
  const out = [];
  let i = 0;
  while (i < text.length) {
    out.push(text.slice(i, i + size));
    if (i + size >= text.length) break;
    i += size - overlap;
  }
  return out;
}

function encodeVec(arr) {
  const f = arr instanceof Float32Array ? arr : Float32Array.from(arr);
  const bytes = new Uint8Array(f.buffer, f.byteOffset, f.byteLength);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function decodeVec(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Float32Array(bytes.buffer);
}

function cosine(a, b) {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i];
    const y = b[i];
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) || 1);
}

function serializeCanvasOutline(raw, maxChars, lang) {
  const tr = (key, vars) => translate(lang || 'en', key, vars);
  let data;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    const rawText = stripImages(raw, lang);
    return maxChars > 0 ? rawText.slice(0, maxChars) : rawText;
  }
  const nodes = data.nodes || [];
  const edges = data.edges || [];
  const lines = [tr('outline.summary', { nodes: nodes.length, edges: edges.length })];
  for (const n of nodes) {
    let text = '';
    if (n.text) text = stripImages(String(n.text), lang).replace(/\s+/g, ' ').slice(0, 180);
    else if (n.file) text = `file=${n.file}`;
    else if (n.url) text = `url=${n.url}`;
    else if (n.label) text = `label=${stripImages(String(n.label), lang)}`;
    lines.push(
      `- [${n.id}] ${n.type || 'text'} @(${Math.round(n.x ?? 0)},${Math.round(n.y ?? 0)})` +
        (n.color ? ` color=${n.color}` : '') +
        (n.chat_role ? ` chat_role=${n.chat_role}` : '') +
        `: ${text}`
    );
  }
  if (edges.length) {
    lines.push(tr('outline.edges'));
    for (const e of edges) {
      lines.push(
        `- ${e.fromNode} → ${e.toNode}` +
          (e.label ? ` (${stripImages(String(e.label), lang)})` : '')
      );
    }
  }
  let out = lines.join('\n');
  if (maxChars > 0 && out.length > maxChars) out = out.slice(0, maxChars) + tr('outline.truncated');
  return out;
}

function parseSkillMarkdown(raw, fallbackName) {
  const text = String(raw || '').replace(/\r\n?/g, '\n');
  const fm = {};
  let body = text;
  if (text.startsWith('---')) {
    const lines = text.split('\n');
    if (lines[0].trim() === '---') {
      let end = -1;
      for (let i = 1; i < lines.length; i++) {
        if (lines[i].trim() === '---') {
          end = i;
          break;
        }
      }
      if (end > 0) {
        let i = 1;
        while (i < end) {
          const line = lines[i];
          const m = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
          if (!m) {
            i++;
            continue;
          }
          const key = m[1].trim().toLowerCase();
          let val = m[2].trim();
          i++;
          if (/^[|>][+-]?$/.test(val)) {
            const fold = val.startsWith('>');
            const parts = [];
            while (i < end && (/^\s+/.test(lines[i]) || lines[i].trim() === '')) {
              parts.push(lines[i].trim());
              i++;
            }
            while (parts.length && parts[parts.length - 1] === '') parts.pop();
            val = fold ? parts.join(' ').replace(/\s+/g, ' ').trim() : parts.join('\n').trim();
          } else if (
            (val.startsWith('"') && val.endsWith('"')) ||
            (val.startsWith("'") && val.endsWith("'"))
          ) {
            val = val.slice(1, -1);
          }
          if (key) fm[key] = val;
        }
        body = lines.slice(end + 1).join('\n');
      }
    }
  }
  body = body.trim();
  const folder = String(fallbackName || '').trim();
  let name = String(fm.name || '').trim() || folder || 'skill';
  name = name.replace(/^\/+/, '').replace(/\s+/g, '-');
  let description = String(fm.description || '').replace(/\s+/g, ' ').trim();
  if (!description || description === '|' || description === '>') {
    const firstLine = body
      .split('\n')
      .map((l) => l.replace(/^[#>*\-\s]+/, '').trim())
      .find((l) => l);
    description = (firstLine || '').slice(0, 160);
  }
  return { name, description, body };
}

function normalizeQuestionArgs(args) {
  const list = args && Array.isArray(args.questions) ? args.questions : [];
  const questions = [];
  for (const q of list.slice(0, 4)) {
    if (!q || typeof q !== 'object') continue;
    const question = String(q.question || '').trim();
    if (!question) continue;
    const header = String(q.header || '').trim().slice(0, 60);
    const rawOpts = Array.isArray(q.options) ? q.options : [];
    const options = [];
    for (const o of rawOpts.slice(0, 8)) {
      if (o === null || o === undefined) continue;
      const label = (typeof o === 'string' ? o : String(o.label || '')).trim();
      if (!label) continue;
      const description = typeof o === 'string' ? '' : String(o.description || '').trim();
      options.push({ label: label.slice(0, 200), description: description.slice(0, 400) });
    }
    questions.push({
      header,
      question: question.slice(0, 1000),
      options,
      multiple: !!q.multiple,
    });
  }
  return questions;
}

class ButlerView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.busy = false;
    this.streamBody = null;
    this.streamWrap = null;
    this.quickBtns = [];
    this.sessionsOpen = false;
    this.sessionWrap = null;
    this.sessionBtn = null;
    this.errorState = null;
    this.sessionQuery = '';
    this.pendingAttachments = [];
    this.slashItems = [];
    this.slashIndex = 0;
    this.slashToken = null;
    this.pendingQuestion = null;
  }

  getViewType() {
    return VIEW_TYPE;
  }

  t(key, vars) {
    return this.plugin.t(key, vars);
  }

  getDisplayText() {
    return 'AI Butler';
  }

  getIcon() {
    return 'bot';
  }

  async onOpen() {
    this.renderShell();
    this.renderMessages();
    this.updateBadge(this.plugin.snapshot ? this.plugin.snapshot.meta : null);
    if (this.plugin && typeof this.plugin.loadSkills === 'function') {
      this.plugin.loadSkills().catch(() => {});
    }
  }

  renderShell() {
    const root = this.contentEl;
    root.empty();
    root.addClass('ai-butler-view');

    const header = root.createDiv({ cls: 'ai-butler-header' });
    const brand = header.createDiv({ cls: 'ai-butler-brand' });
    const avatar = brand.createDiv({ cls: 'ai-butler-avatar' });
    setIcon(avatar, 'bot');
    const titles = brand.createDiv({ cls: 'ai-butler-titles' });
    titles.createDiv({ cls: 'ai-butler-title', text: 'AI Butler' });
    this.badgeEl = titles.createDiv({ cls: 'ai-butler-badge', text: this.t('badge.loading') });

    const actions = header.createDiv({ cls: 'ai-butler-header-actions' });
    const addHeaderButton = (icon, label, title, fn) => {
      const b = actions.createEl('button', { cls: 'ai-butler-iconbtn' });
      b.type = 'button';
      b.title = title;
      b.setAttr('aria-label', title);
      const ic = b.createSpan({ cls: 'ai-butler-iconbtn-icon' });
      setIcon(ic, icon);
      b.createSpan({ cls: 'ai-butler-iconbtn-label', text: label });
      b.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        fn();
      });
      return b;
    };
    this.sessionBtn = addHeaderButton(
      'messages-square',
      this.t('header.sessions'),
      this.t('header.sessionsTitle'),
      () => this.toggleSessions()
    );
    this.sessionBtn.setAttr('aria-expanded', 'false');
    addHeaderButton('plus', this.t('header.new'), this.t('header.newTitle'), () =>
      this.newSession()
    );
    addHeaderButton('eraser', this.t('header.clear'), this.t('header.clearTitle'), () =>
      this.clearChat()
    );
    addHeaderButton('settings', this.t('header.settings'), this.t('header.settingsTitle'), () =>
      this.openSettings()
    );

    this.sessionWrap = root.createDiv({ cls: 'ai-butler-sessions-wrap' });
    this.sessionWrap.addClass('is-hidden');

    this.messagesEl = root.createDiv({ cls: 'ai-butler-messages' });

    const quick = root.createDiv({ cls: 'ai-butler-quick' });
    this.quickBtns = [];
    const addQuick = (icon, label, fn) => {
      const b = quick.createEl('button', { cls: 'ai-butler-chip' });
      b.type = 'button';
      const ic = b.createSpan({ cls: 'ai-butler-chip-icon' });
      setIcon(ic, icon);
      b.createSpan({ text: label });
      b.onclick = fn;
      this.quickBtns.push(b);
    };
    addQuick('layout-dashboard', this.t('quick.summarize'), () => this.summarizeCanvas());
    addQuick('sparkles', this.t('quick.explain'), () => this.explainSelection());
    addQuick('list', this.t('quick.overview'), () =>
      this.sendText(this.t('quick.overviewPrompt'))
    );

    const composer = root.createDiv({ cls: 'ai-butler-composer' });
    this.attachBar = composer.createDiv({ cls: 'ai-butler-attach-bar is-hidden' });
    const inputWrap = composer.createDiv({ cls: 'ai-butler-input-wrap' });
    this.attachBtn = inputWrap.createEl('button', { cls: 'ai-butler-attachbtn' });
    this.attachBtn.type = 'button';
    this.attachBtn.title = this.t('attach.title');
    this.attachBtn.setAttr('aria-label', this.t('attach.title'));
    setIcon(this.attachBtn, 'paperclip');
    this.attachBtn.onclick = () => this.fileInput.click();
    this.fileInput = composer.createEl('input', { cls: 'ai-butler-file-input', type: 'file' });
    this.fileInput.multiple = true;
    this.fileInput.accept =
      '.md,.markdown,.txt,.json,.jsonl,.csv,.tsv,.srt,.yml,.yaml,.xml,.html,.htm,.log,.js,.mjs,.cjs,.ts,.tsx,.jsx,.py,.css,.ini,.cfg,.conf,.sql,.sh,.pdf,.docx,.docm,text/plain,text/markdown,application/json,image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif,image/heic,image/heif,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    this.fileInput.addEventListener('change', () => {
      const files = Array.from(this.fileInput.files || []);
      this.fileInput.value = '';
      if (files.length) this.addPickedFiles(files);
    });
    this.inputEl = inputWrap.createEl('textarea', { cls: 'ai-butler-input' });
    this.inputEl.placeholder = this.t('input.placeholder');
    this.inputEl.addEventListener('input', () => {
      this.resizeInput();
      this.updateSlashMenu();
    });
    this.inputEl.addEventListener('click', () => this.updateSlashMenu());
    this.inputEl.addEventListener('blur', () => this.hideSlashMenu());
    this.inputEl.addEventListener('keydown', (e) => {
      if (this.isSlashOpen()) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          this.slashIndex = (this.slashIndex + 1) % this.slashItems.length;
          this.renderSlashMenu();
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          this.slashIndex =
            (this.slashIndex - 1 + this.slashItems.length) % this.slashItems.length;
          this.renderSlashMenu();
          return;
        }
        if (e.key === 'Tab' || (e.key === 'Enter' && !e.isComposing)) {
          e.preventDefault();
          const skill = this.slashItems[this.slashIndex];
          if (skill) this.applySlashSkill(skill);
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          this.hideSlashMenu();
          return;
        }
      }
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !Platform.isMobile) {
        e.preventDefault();
        this.onSend();
      }
    });

    this.sendBtn = inputWrap.createEl('button', { cls: 'ai-butler-sendbtn' });
    this.sendBtn.type = 'button';
    this.updateSendButton(false);
    this.renderAttachBar();
    this.slashMenuEl = composer.createDiv({ cls: 'ai-butler-slash-menu is-hidden' });
    this.slashItems = [];
    this.slashIndex = 0;
    this.slashToken = null;

    const statusRow = composer.createDiv({ cls: 'ai-butler-statusbar' });
    this.statusEl = statusRow.createSpan({ cls: 'ai-butler-status' });
    statusRow.createSpan({
      cls: 'ai-butler-hint',
      text: Platform.isMobile ? this.t('hint.mobile') : this.t('hint.desktop'),
    });
    this.sessionBtn.classList.toggle('is-active', this.sessionsOpen);
    this.sessionBtn.setAttr('aria-expanded', this.sessionsOpen ? 'true' : 'false');
    this.refreshSessionsPanel();
    this.resizeInput();
  }

  resizeInput() {
    if (!this.inputEl) return;
    this.inputEl.style.height = 'auto';
    const max = 150;
    const next = Math.min(this.inputEl.scrollHeight || 40, max);
    this.inputEl.style.height = next + 'px';
    this.inputEl.style.overflowY = (this.inputEl.scrollHeight || 0) > max ? 'auto' : 'hidden';
  }

  isSlashOpen() {
    return !!(
      this.slashMenuEl &&
      !this.slashMenuEl.classList.contains('is-hidden') &&
      this.slashItems.length
    );
  }

  hideSlashMenu() {
    if (this.slashMenuEl) {
      this.slashMenuEl.empty();
      this.slashMenuEl.addClass('is-hidden');
    }
    this.slashItems = [];
    this.slashIndex = 0;
    this.slashToken = null;
  }

  updateSlashMenu() {
    if (!this.inputEl || !this.slashMenuEl) return;
    if (this.busy) {
      this.hideSlashMenu();
      return;
    }
    const pos =
      typeof this.inputEl.selectionStart === 'number'
        ? this.inputEl.selectionStart
        : this.inputEl.value.length;
    const before = this.inputEl.value.slice(0, pos);
    const slash = before.lastIndexOf('/');
    if (slash < 0) {
      this.hideSlashMenu();
      return;
    }
    const prefix = before.slice(0, slash);
    const query = before.slice(slash + 1);
    if (prefix.trim() !== '' || /\s/.test(query)) {
      this.hideSlashMenu();
      return;
    }
    const skills = Array.isArray(this.plugin.skills) ? this.plugin.skills : [];
    const q = query.toLowerCase();
    const items = skills
      .filter((s) => {
        if (!q) return true;
        return (
          String(s.name || '').toLowerCase().includes(q) ||
          String(s.id || '').toLowerCase().includes(q) ||
          String(s.description || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const an = String(a.name).toLowerCase().startsWith(q) ? 0 : 1;
        const bn = String(b.name).toLowerCase().startsWith(q) ? 0 : 1;
        return an - bn || String(a.name).localeCompare(String(b.name));
      })
      .slice(0, 20);
    if (!items.length) {
      this.hideSlashMenu();
      return;
    }
    this.slashItems = items;
    this.slashIndex = Math.min(this.slashIndex, items.length - 1);
    this.slashToken = { start: slash, end: pos, query };
    this.renderSlashMenu();
  }

  renderSlashMenu() {
    if (!this.slashMenuEl) return;
    const box = this.slashMenuEl;
    box.empty();
    this.slashItems.forEach((skill, i) => {
      const row = box.createDiv({
        cls: 'ai-butler-slash-item' + (i === this.slashIndex ? ' is-active' : ''),
      });
      row.setAttr('role', 'option');
      row.setAttr('aria-selected', i === this.slashIndex ? 'true' : 'false');
      row.createDiv({ cls: 'ai-butler-slash-name', text: '/' + skill.name });
      if (skill.description) {
        row.createDiv({ cls: 'ai-butler-slash-desc', text: skill.description });
      }
      row.onmousedown = (e) => {
        e.preventDefault();
        this.applySlashSkill(skill);
      };
    });
    box.removeClass('is-hidden');
    const active = box.children[this.slashIndex];
    if (active && active.scrollIntoView) {
      try {
        active.scrollIntoView({ block: 'nearest' });
      } catch (e) {}
    }
  }

  applySlashSkill(skill) {
    if (!skill || !this.inputEl || !this.slashToken) return;
    const v = this.inputEl.value;
    const before = v.slice(0, this.slashToken.start);
    const after = v.slice(this.slashToken.end);
    const insert = '/' + skill.name + ' ';
    this.inputEl.value = before + insert + after;
    const caret = (before + insert).length;
    try {
      this.inputEl.setSelectionRange(caret, caret);
    } catch (e) {}
    this.hideSlashMenu();
    this.resizeInput();
    try {
      this.inputEl.focus();
    } catch (e) {}
  }

  askQuestions(questions, run) {
    if (!Array.isArray(questions) || !questions.length) return Promise.resolve(null);
    if (run && run.aborted) return Promise.resolve(null);
    if (!this.messagesEl) return Promise.resolve(null);
    if (this.pendingQuestion) this.cancelPendingQuestion(null);
    return new Promise((resolve) => {
      const card = this.messagesEl.createDiv({ cls: 'ai-butler-question-card' });
      const head = card.createDiv({ cls: 'ai-butler-question-head' });
      const ic = head.createSpan({ cls: 'ai-butler-question-head-icon' });
      setIcon(ic, 'info');
      head.createSpan({ text: this.t('question.title') });
      card.createDiv({ cls: 'ai-butler-question-intro', text: this.t('question.intro') });
      const state = questions.map(() => ({ selected: new Set(), custom: '' }));
      let submitBtn = null;
      const refreshSubmit = () => {
        if (!submitBtn) return;
        const ready = questions.every(
          (q, qi) => state[qi].selected.size > 0 || state[qi].custom.trim()
        );
        submitBtn.disabled = !ready;
        submitBtn.classList.toggle('is-ready', ready);
      };
      questions.forEach((q, qi) => {
        const block = card.createDiv({ cls: 'ai-butler-q-block' });
        if (q.header) block.createDiv({ cls: 'ai-butler-q-header', text: q.header });
        const qtext = block.createDiv({ cls: 'ai-butler-q-text', text: q.question });
        if (q.multiple) {
          qtext.createSpan({ cls: 'ai-butler-q-multi', text: ' · ' + this.t('question.multiple') });
        }
        const opts = block.createDiv({ cls: 'ai-butler-q-options' });
        q.options.forEach((opt, oi) => {
          const btn = opts.createEl('button', { cls: 'ai-butler-q-option' });
          btn.type = 'button';
          btn.setAttr('aria-pressed', 'false');
          btn.createDiv({ cls: 'ai-butler-q-option-label', text: opt.label });
          if (opt.description) {
            btn.createDiv({ cls: 'ai-butler-q-option-desc', text: opt.description });
          }
          btn.onclick = () => {
            if (q.multiple) {
              if (state[qi].selected.has(oi)) state[qi].selected.delete(oi);
              else state[qi].selected.add(oi);
            } else {
              state[qi].selected = new Set([oi]);
            }
            Array.from(opts.children).forEach((el, idx) => {
              const on = state[qi].selected.has(idx);
              el.classList.toggle('is-selected', on);
              el.setAttr('aria-pressed', on ? 'true' : 'false');
            });
            refreshSubmit();
          };
        });
        const custom = block.createEl('input', {
          cls: 'ai-butler-q-custom',
          type: 'text',
          placeholder: this.t('question.customPlaceholder'),
        });
        custom.addEventListener('input', () => {
          state[qi].custom = custom.value;
          refreshSubmit();
        });
        custom.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && !e.isComposing) {
            e.preventDefault();
            if (submitBtn && !submitBtn.disabled) submitBtn.click();
          }
        });
      });
      const actions = card.createDiv({ cls: 'ai-butler-q-actions' });
      const cancel = actions.createEl('button', {
        cls: 'ai-butler-q-btn is-secondary',
        text: this.t('question.cancel'),
      });
      cancel.type = 'button';
      submitBtn = actions.createEl('button', {
        cls: 'ai-butler-q-btn is-primary',
        text: this.t('question.submit'),
      });
      submitBtn.type = 'button';
      submitBtn.disabled = true;
      const finish = (value) => {
        if (this.pendingQuestion && this.pendingQuestion.card === card) {
          this.pendingQuestion = null;
        }
        try {
          card.remove();
        } catch (e) {}
        this.setStatus(this.t('status.thinking'));
        resolve(value);
      };
      cancel.onclick = () => finish(null);
      submitBtn.onclick = () => {
        if (submitBtn.disabled) return;
        const answers = questions.map((q, qi) => {
          const labels = [...state[qi].selected]
            .sort((a, b) => a - b)
            .map((i) => q.options[i].label);
          const custom = state[qi].custom.trim();
          if (custom) labels.push(custom);
          return { question: q.question, answer: labels.join(' / ') };
        });
        finish(answers);
      };
      this.pendingQuestion = { card, cancel: finish };
      this.setStatus(this.t('status.askingUser'));
      this.scrollToBottom();
    });
  }

  cancelPendingQuestion(value) {
    const p = this.pendingQuestion;
    if (!p) return;
    this.pendingQuestion = null;
    try {
      p.cancel(value);
    } catch (e) {}
  }

  clearPendingAttachments() {
    if (Array.isArray(this.pendingAttachments) && this.pendingAttachments.length) {
      this.pendingAttachments = [];
      this.renderAttachBar();
    }
  }

  renderAttachBar() {
    if (!this.attachBar) return;
    this.attachBar.empty();
    const atts = Array.isArray(this.pendingAttachments) ? this.pendingAttachments : [];
    this.attachBar.classList.toggle('is-hidden', !atts.length);
    for (const att of atts) {
      const chip = this.attachBar.createDiv({
        cls: 'ai-butler-attach-chip' + (att.kind === 'image' ? ' is-image' : ''),
      });
      if (att.kind === 'image') {
        chip.title = this.t('attach.visionNote');
        const img = chip.createEl('img', { cls: 'ai-butler-attach-thumb' });
        img.src = att.dataUrl;
        img.alt = att.name || 'image';
      } else {
        const ic = chip.createSpan({ cls: 'ai-butler-attach-icon' });
        setIcon(ic, 'file-text');
      }
      const meta = chip.createDiv({ cls: 'ai-butler-attach-meta' });
      meta.createSpan({
        cls: 'ai-butler-attach-name',
        text: att.name || (att.kind === 'image' ? 'image' : 'file'),
      });
      const sub =
        att.kind === 'image'
          ? `${att.width || '?'}×${att.height || '?'} · ${sizeLabel(att.size || 0)}`
          : `${sizeLabel(att.size || 0)}${att.truncated ? ' · ' + this.t('attach.truncated') : ''}`;
      meta.createSpan({ cls: 'ai-butler-attach-sub', text: sub });
      const rm = chip.createEl('button', { cls: 'ai-butler-attach-remove' });
      rm.type = 'button';
      rm.title = this.t('attach.remove');
      rm.setAttr('aria-label', this.t('attach.remove'));
      setIcon(rm, 'x');
      rm.onclick = () => {
        this.pendingAttachments = this.pendingAttachments.filter((a) => a.id !== att.id);
        this.renderAttachBar();
      };
    }
  }

  async addPickedFiles(files) {
    const list = Array.from(files || []);
    if (!list.length) return;
    const cfg = this.plugin.settings || {};
    const maxAttachments = nonNegInt(cfg.maxAttachments, 6);
    const maxImageBytes = nonNegInt(cfg.maxImageMB, 25) * 1024 * 1024;
    const maxImageDim = nonNegInt(cfg.maxImageDim, 1280);
    const imageQuality = posInt(cfg.imageJpegQuality, 84);
    const maxTextBytes = nonNegInt(cfg.maxTextAttachmentMB, 8) * 1024 * 1024;
    const maxTextChars = nonNegInt(cfg.maxTextAttachmentChars, 80000);
    for (const file of list) {
      if (maxAttachments > 0 && this.pendingAttachments.length >= maxAttachments) {
        new Notice(this.t('attach.limit', { count: maxAttachments }));
        break;
      }
      const name = file.name || 'file';
      const ext = (name.includes('.') ? name.split('.').pop() : '').toLowerCase();
      const fileType = file.type || '';
      const isImage =
        ATTACH_IMAGE_EXT.has(ext) || (/^image\//i.test(fileType) && !/svg/i.test(fileType));
      const isPdf = ext === 'pdf' || fileType === 'application/pdf';
      const isDocx =
        ext === 'docx' ||
        ext === 'docm' ||
        fileType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
        fileType === 'application/vnd.ms-word.document.macroEnabled.12';
      const isLegacyDoc = ext === 'doc' || fileType === 'application/msword';
      try {
        if (isLegacyDoc) {
          new Notice(this.t('attach.legacyDoc', { name }));
          continue;
        }
        if (isImage) {
          if (maxImageBytes > 0 && file.size > maxImageBytes) {
            new Notice(this.t('attach.tooLarge', { name }));
            continue;
          }
          const prepared = await prepareImageAttachment(file, {
            maxDim: maxImageDim,
            quality: imageQuality,
          });
          this.pendingAttachments.push({
            id: 'att-' + randomHex(4),
            kind: 'image',
            name,
            ...prepared,
          });
        } else if (isPdf || isDocx) {
          const extracted = await extractDocumentBlob(file, isPdf ? 'pdf' : 'docx');
          this.pendingAttachments.push({
            id: 'att-' + randomHex(4),
            kind: 'text',
            name,
            size: file.size || extracted.text.length,
            content: extracted.text,
            truncated: false,
            pagesTruncated: null,
          });
        } else if (
          ATTACH_TEXT_EXT.has(ext) ||
          /^text\//i.test(fileType) ||
          fileType === 'application/json'
        ) {
          if (maxTextBytes > 0 && file.size > maxTextBytes) {
            new Notice(this.t('attach.tooLarge', { name }));
            continue;
          }
          let text = await readBlobAsText(file);
          const truncated = maxTextChars > 0 && text.length > maxTextChars;
          if (truncated) text = text.slice(0, maxTextChars);
          this.pendingAttachments.push({
            id: 'att-' + randomHex(4),
            kind: 'text',
            name,
            size: file.size || text.length,
            content: text,
            truncated,
          });
        } else {
          new Notice(this.t('attach.unsupported', { name }));
          continue;
        }
        this.renderAttachBar();
      } catch (e) {
        if (isImage) {
          new Notice(this.t('attach.imageFailed', { name }));
        } else if (e && e.code === 'TOO_LARGE') {
          new Notice(this.t('attach.tooLarge', { name }));
        } else if (isPdf) {
          new Notice(this.t('attach.pdfNoText', { name }));
        } else if (isDocx) {
          new Notice(this.t('attach.docxInvalid', { name }));
        } else {
          new Notice(this.t('attach.readFailed', { name }));
        }
      }
    }
    this.renderAttachBar();
  }

  buildApiMessage(msg) {
    if (msg.role !== 'user') return { role: msg.role, content: msg.content };
    const atts = Array.isArray(msg.attachments) ? msg.attachments : [];
    if (!atts.length) return { role: 'user', content: msg.content };
    let text = msg.content || '';
    const textFiles = atts.filter((a) => a.kind === 'text');
    const images = atts.filter((a) => a.kind === 'image');
    for (const f of textFiles) {
      text +=
        '\n\n' +
        this.t('prompt.attachmentText', { name: f.name || 'file' }) +
        '\n' +
        (f.content || '');
      if (f.truncated) text += '\n' + this.t('prompt.attachmentTruncated');
      if (f.pagesTruncated) {
        text +=
          '\n' +
          this.t('prompt.attachmentPdfPages', {
            total: f.pagesTruncated.total,
            shown: f.pagesTruncated.shown,
          });
      }
    }
    if (images.length) {
      text +=
        '\n\n' +
        this.t('prompt.attachmentImages', {
          names: images.map((a) => a.name || 'image').join(', '),
        });
    }
    if (!text.trim()) text = this.t('prompt.attachmentOnly');
    if (images.length) {
      return {
        role: 'user',
        content: [
          { type: 'text', text: text.trim() },
          ...images.map((img) => ({ type: 'image_url', image_url: { url: img.dataUrl } })),
        ],
      };
    }
    return { role: 'user', content: text };
  }

  setSessionsOpen(open) {
    this.sessionsOpen = !!open;
    if (!this.sessionsOpen) this.sessionQuery = '';
    if (this.sessionBtn) {
      this.sessionBtn.classList.toggle('is-active', this.sessionsOpen);
      this.sessionBtn.setAttr('aria-expanded', this.sessionsOpen ? 'true' : 'false');
    }
    this.refreshSessionsPanel();
  }

  toggleSessions() {
    this.setSessionsOpen(!this.sessionsOpen);
  }

  refreshSessionsPanel() {
    if (!this.sessionWrap) return;
    this.sessionWrap.classList.toggle('is-hidden', !this.sessionsOpen);
    if (this.sessionsOpen) {
      this.renderSessionsPanel();
    } else {
      this.sessionWrap.empty();
    }
  }

  openSettings() {
    if (document.querySelector('.modal.ai-butler-settings-modal')) return;
    try {
      new ButlerSettingsModal(this.app, this.plugin).open();
    } catch (e) {
      new Notice(
        this.t('notice.openSettingsFailed', { msg: e && e.message ? e.message : String(e) })
      );
    }
  }

  renderSessionsPanel() {
    const box = this.sessionWrap;
    if (!box) return;
    box.empty();
    if (!this.sessionsOpen) return;
    const plugin = this.plugin;
    const head = box.createDiv({ cls: 'ai-butler-sessions-head' });
    head.createSpan({ cls: 'ai-butler-ctx-title', text: this.t('sessions.title') });
    const add = head.createEl('button', { cls: 'ai-butler-ctx-btn', text: this.t('sessions.new') });
    add.type = 'button';
    add.onclick = () => this.newSession();
    const exp = head.createEl('button', {
      cls: 'ai-butler-ctx-btn',
      text: this.t('sessions.export'),
    });
    exp.type = 'button';
    exp.title = this.t('sessions.exportTitle');
    exp.setAttr('aria-label', this.t('sessions.exportTitle'));
    exp.onclick = () => this.plugin.exportCurrentSession();
    const collapse = head.createEl('button', {
      cls: 'ai-butler-ctx-collapse',
      text: this.t('sessions.collapse'),
    });
    collapse.type = 'button';
    collapse.onclick = () => this.toggleSessions();

    const tools = box.createDiv({ cls: 'ai-butler-sessions-tools' });
    const search = tools.createEl('input', {
      cls: 'ai-butler-sessions-search',
      type: 'search',
      placeholder: this.t('sessions.searchPlaceholder'),
    });
    search.value = this.sessionQuery;
    search.setAttr('aria-label', this.t('sessions.searchPlaceholder'));

    const body = box.createDiv({ cls: 'ai-butler-sessions-body' });
    const renderRows = () => {
      body.empty();
      const q = this.sessionQuery.trim().toLowerCase();
      const sessions = plugin.sessions
        .slice()
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
        .filter((s) => {
          if (!q) return true;
          const defaultTitle = this.t('default.title');
          const hay = (
            (s.title || defaultTitle) +
            '\n' +
            (s.messages || []).map((m) => m.content || '').join('\n')
          ).toLowerCase();
          return hay.includes(q);
        });
      if (!sessions.length) {
        body.createDiv({ cls: 'ai-butler-sessions-empty', text: this.t('sessions.noMatches') });
        return;
      }
      for (const s of sessions) {
        const row = body.createDiv({
          cls: 'ai-butler-session' + (s.id === plugin.activeSessionId ? ' is-active' : ''),
        });
        const title = s.title || this.t('default.title');
        const count = Array.isArray(s.messages) ? s.messages.length : 0;
        const main = row.createEl('button', { cls: 'ai-butler-session-main' });
        main.type = 'button';
        main.setAttr('aria-label', this.t('sessions.switchAria', { title }));
        main.createSpan({ cls: 'ai-butler-session-name', text: title });
        main.createSpan({
          cls: 'ai-butler-session-meta',
          text: this.t(count === 1 ? 'session.metaOne' : 'session.meta', {
            count,
            time: this.formatTime(s.updatedAt),
          }),
        });
        main.onclick = () => this.switchSession(s.id);
        const rename = row.createEl('button', {
          cls: 'ai-butler-session-action ai-butler-session-rename',
        });
        rename.type = 'button';
        rename.title = this.t('sessions.rename');
        rename.setAttr('aria-label', this.t('sessions.renameAria', { title }));
        const renameIcon = rename.createSpan({ cls: 'ai-butler-session-action-icon' });
        setIcon(renameIcon, 'pencil');
        rename.createSpan({
          cls: 'ai-butler-session-action-label',
          text: this.t('sessions.renameLabel'),
        });
        rename.onclick = (e) => {
          e.stopPropagation();
          this.renameSession(s.id);
        };
        const del = row.createEl('button', {
          cls: 'ai-butler-session-action ai-butler-session-del',
        });
        del.type = 'button';
        del.title = this.t('sessions.delete');
        del.setAttr('aria-label', this.t('sessions.deleteAria', { title }));
        const delIcon = del.createSpan({ cls: 'ai-butler-session-action-icon' });
        setIcon(delIcon, 'trash-2');
        del.createSpan({
          cls: 'ai-butler-session-action-label',
          text: this.t('sessions.deleteLabel'),
        });
        del.onclick = (e) => {
          e.stopPropagation();
          this.deleteSession(s.id);
        };
      }
    };
    search.addEventListener('input', () => {
      this.sessionQuery = search.value;
      renderRows();
    });
    renderRows();
  }

  async renameSession(id) {
    const target = this.plugin.sessions.find((s) => s.id === id);
    if (!target) return;
    const result = await promptDialog(this.app, {
      lang: this.plugin.lang,
      icon: 'pencil',
      title: this.t('rename.title'),
      message: this.t('rename.desc'),
      placeholder: this.t('rename.placeholder'),
      value: target.title || '',
      confirmLabel: this.t('rename.confirm'),
    });
    if (result === null) return;
    target.title = String(result || '').trim().slice(0, 80);
    await this.plugin.saveAll();
    if (this.sessionsOpen) this.renderSessionsPanel();
  }

  formatTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  newSession() {
    if (this.busy) {
      new Notice(this.t('notice.busy'));
      return;
    }
    this.plugin.createSession('');
    this.plugin.saveAll();
    this.errorState = null;
    this.clearPendingAttachments();
    this.setSessionsOpen(false);
    this.renderMessages();
    this.setStatus('');
  }

  switchSession(id) {
    if (this.busy) {
      new Notice(this.t('notice.busy'));
      return;
    }
    if (id === this.plugin.activeSessionId) {
      this.setSessionsOpen(false);
      return;
    }
    this.plugin.activeSessionId = id;
    this.plugin.saveAll();
    this.errorState = null;
    this.clearPendingAttachments();
    this.setSessionsOpen(false);
    this.renderMessages();
    this.setStatus('');
  }

  async deleteSession(id) {
    if (this.busy) {
      new Notice(this.t('notice.busy'));
      return;
    }
    const target = this.plugin.sessions.find((s) => s.id === id);
    if (!target) return;
    const count = Array.isArray(target.messages) ? target.messages.length : 0;
    const title = target.title || this.t('default.title');
    const ok = await confirmDialog(this.app, {
      lang: this.plugin.lang,
      icon: 'trash-2',
      title: this.t('deleteSession.title'),
      message: this.t(count === 1 ? 'deleteSession.messageOne' : 'deleteSession.message', {
        title,
        count,
      }),
      confirmLabel: this.t('deleteSession.confirm'),
      danger: true,
    });
    if (!ok || this.busy) return;
    if (!this.plugin.sessions.some((s) => s.id === id)) return;
    this.plugin.deleteSession(id);
    await this.plugin.saveAll();
    this.renderSessionsPanel();
    this.renderMessages();
    this.setStatus('');
  }

  onSend() {
    const text = this.inputEl.value.trim();
    const attachments = Array.isArray(this.pendingAttachments)
      ? this.pendingAttachments.slice()
      : [];
    if ((!text && !attachments.length) || this.busy) return;
    this.inputEl.value = '';
    this.resizeInput();
    this.pendingAttachments = [];
    this.renderAttachBar();
    this.sendText(text, attachments);
  }

  updateSendButton(busy) {
    if (!this.sendBtn) return;
    this.sendBtn.empty();
    const icon = this.sendBtn.createSpan({ cls: 'ai-butler-sendbtn-icon' });
    setIcon(icon, busy ? 'square' : 'arrow-up');
    this.sendBtn.createSpan({
      cls: 'ai-butler-sendbtn-label',
      text: busy ? this.t('send.busy') : this.t('send.label'),
    });
    this.sendBtn.classList.toggle('is-busy', busy);
    this.sendBtn.setAttr('aria-label', busy ? this.t('send.stopAria') : this.t('send.aria'));
    this.sendBtn.onclick = busy ? () => this.plugin.stopStream() : () => this.onSend();
  }

  setBusy(busy) {
    this.busy = busy;
    this.inputEl.disabled = busy;
    this.updateSendButton(busy);
    for (const b of this.quickBtns) b.disabled = busy;
  }

  setStatus(text) {
    if (!this.statusEl) return;
    this.statusEl.setText(text || '');
    this.statusEl.classList.toggle('is-active', !!text);
  }

  scrollToBottom() {
    if (this.messagesEl) this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
  }

  updateBadge(meta) {
    if (!this.badgeEl || !meta) return;
    this.badgeEl.setText(
      this.t('badge.meta', {
        text: meta.textItems,
        canvases: meta.canvases,
        other: meta.binaryItems,
      })
    );
    if (this.emptyDescEl) {
      this.emptyDescEl.setText(
        this.t('empty.desc', {
          text: meta.textItems,
          canvases: meta.canvases,
          other: meta.binaryItems,
        })
      );
    }
  }

  renderMessages() {
    if (!this.messagesEl) return;
    this.hideSlashMenu();
    if (this.pendingQuestion) this.cancelPendingQuestion(null);
    this.messagesEl.empty();
    this.emptyDescEl = null;
    const msgs = this.plugin.messages;
    if (!msgs.length) {
      const empty = this.messagesEl.createDiv({ cls: 'ai-butler-empty' });
      const ic = empty.createDiv({ cls: 'ai-butler-empty-icon' });
      setIcon(ic, 'sparkles');
      empty.createDiv({ cls: 'ai-butler-empty-title', text: this.t('empty.title') });
      this.emptyDescEl = empty.createDiv({ cls: 'ai-butler-empty-text' });
      const meta = this.plugin.snapshot && this.plugin.snapshot.meta;
      this.emptyDescEl.setText(
        meta
          ? this.t('empty.desc', {
              text: meta.textItems,
              canvases: meta.canvases,
              other: meta.binaryItems,
            })
          : this.t('empty.descNoMeta')
      );
      const chips = empty.createDiv({ cls: 'ai-butler-empty-chips' });
      const addSuggestion = (label, fn) => {
        const b = chips.createEl('button', { cls: 'ai-butler-suggestion', text: label });
        b.type = 'button';
        b.onclick = fn || (() => this.sendText(label));
      };
      addSuggestion(this.t('suggest.about'), () => this.sendText(this.t('suggest.about')));
      addSuggestion(this.t('suggest.canvas'), () => this.summarizeCanvas());
      addSuggestion(this.t('suggest.recent'), () => this.sendText(this.t('suggest.recent')));
      return;
    }
    for (let i = 0; i < msgs.length; i++) this.renderMessage(msgs[i], i);
    if (this.errorState && this.errorState.sessionId === this.plugin.currentSession().id) {
      this.renderErrorState();
    }
    this.scrollToBottom();
  }

  renderErrorState() {
    const st = this.errorState;
    if (!st) return;
    const box = this.messagesEl.createDiv({ cls: 'ai-butler-error' });
    const ic = box.createDiv({ cls: 'ai-butler-error-icon' });
    setIcon(ic, 'alert-triangle');
    const body = box.createDiv({ cls: 'ai-butler-error-body' });
    body.createDiv({ cls: 'ai-butler-error-title', text: this.t('error.title') });
    body.createDiv({ cls: 'ai-butler-error-message', text: st.message || '' });
    const btn = box.createEl('button', { cls: 'ai-butler-error-retry', text: this.t('error.retry') });
    btn.type = 'button';
    btn.onclick = () => {
      if (this.busy) {
        new Notice(this.t('notice.busy'));
        return;
      }
      const idx = this.errorState ? this.errorState.userIndex : -1;
      this.errorState = null;
      if (idx >= 0 && idx < this.plugin.messages.length) {
        this.regenerateMessage(idx);
      } else {
        this.renderMessages();
      }
    };
  }

  renderMessage(msg, index) {
    const wrap = this.messagesEl.createDiv({ cls: 'ai-butler-msg ' + msg.role });
    if (msg.role === 'assistant') {
      const head = wrap.createDiv({ cls: 'ai-butler-msg-head' });
      const av = head.createDiv({ cls: 'ai-butler-msg-avatar' });
      setIcon(av, 'bot');
      head.createSpan({ text: 'AI Butler' });

      const body = wrap.createDiv({ cls: 'ai-butler-body' });
      MarkdownRenderer.render(this.app, msg.content || '', body, '', this);

      const actions = wrap.createDiv({ cls: 'ai-butler-actions' });
      const addAction = (icon, label, fn) => {
        const b = actions.createEl('button', { cls: 'ai-butler-action' });
        b.type = 'button';
        const ic = b.createSpan({ cls: 'ai-butler-action-icon' });
        setIcon(ic, icon);
        b.createSpan({ text: label });
        b.onclick = fn;
      };
      addAction('copy', this.t('action.copy'), async () => {
        const ok = await copyText(msg.content || '');
        new Notice(ok ? this.t('notice.copied') : this.t('notice.copyFailed'));
      });
      addAction('layout-dashboard', this.t('action.putCanvas'), () =>
        this.plugin.putOnCanvas(msg.content || '')
      );
      addAction('file-plus', this.t('action.saveNote'), () =>
        this.plugin.saveAsNote(msg.content || '')
      );
      addAction('refresh-cw', this.t('action.regenerate'), () => this.regenerateMessage(index));
      addAction('trash-2', this.t('action.delete'), () => this.deleteMessage(index));
    } else {
      if (msg.content) {
        wrap.createDiv({ cls: 'ai-butler-user-text', text: msg.content });
      }
      const invoked = Array.isArray(msg.skills) ? msg.skills : [];
      if (invoked.length) {
        const skillRow = wrap.createDiv({ cls: 'ai-butler-msg-skills' });
        for (const sn of invoked) {
          const chip = skillRow.createSpan({ cls: 'ai-butler-msg-skill' });
          chip.title = this.t('skills.chipTitle');
          const sic = chip.createSpan({ cls: 'ai-butler-msg-skill-icon' });
          setIcon(sic, 'sparkles');
          chip.createSpan({ text: '/' + sn });
        }
      }
      const atts = Array.isArray(msg.attachments) ? msg.attachments : [];
      if (atts.length) {
        const attBox = wrap.createDiv({ cls: 'ai-butler-msg-attachments' });
        for (const att of atts) {
          if (att.kind === 'image') {
            const fig = attBox.createDiv({ cls: 'ai-butler-msg-image' });
            const img = fig.createEl('img');
            img.src = att.dataUrl;
            img.alt = att.name || 'image';
            fig.createSpan({ cls: 'ai-butler-msg-image-name', text: att.name || '' });
          } else {
            const chip = attBox.createDiv({ cls: 'ai-butler-msg-file' });
            const ic = chip.createSpan({ cls: 'ai-butler-msg-file-icon' });
            setIcon(ic, 'file-text');
            chip.createSpan({
              text:
                (att.name || 'file') +
                (att.truncated ? ' · ' + this.t('attach.truncated') : ''),
            });
          }
        }
      }
      const actions = wrap.createDiv({ cls: 'ai-butler-actions ai-butler-user-actions' });
      const addAction = (icon, label, fn) => {
        const b = actions.createEl('button', { cls: 'ai-butler-action' });
        b.type = 'button';
        const ic = b.createSpan({ cls: 'ai-butler-action-icon' });
        setIcon(ic, icon);
        b.createSpan({ text: label });
        b.onclick = fn;
      };
      addAction('refresh-cw', this.t('action.regenerate'), () => this.regenerateMessage(index));
      addAction('trash-2', this.t('action.delete'), () => this.deleteMessage(index));
    }
  }

  regenerateMessage(index) {
    if (this.busy) {
      new Notice(this.t('notice.busy'));
      return;
    }
    this.errorState = null;
    const msgs = this.plugin.messages;
    const msg = msgs[index];
    if (!msg) return;
    let ui = index;
    if (msg.role !== 'user') {
      ui = -1;
      for (let i = index - 1; i >= 0; i--) {
        if (msgs[i].role === 'user') {
          ui = i;
          break;
        }
      }
    }
    if (ui < 0) {
      new Notice(this.t('notice.noUserMessage'));
      return;
    }
    const source = msgs[ui];
    const text = source.content;
    const attachments = Array.isArray(source.attachments)
      ? JSON.parse(JSON.stringify(source.attachments))
      : [];
    this.plugin.messages = msgs.slice(0, ui);
    this.plugin.saveAll();
    this.renderMessages();
    this.sendText(text, attachments);
  }

  async deleteMessage(index) {
    if (this.busy) {
      new Notice(this.t('notice.busy'));
      return;
    }
    const msgs = this.plugin.messages;
    const msg = msgs[index];
    if (!msg) return;
    const ok = await confirmDialog(this.app, {
      lang: this.plugin.lang,
      icon: 'trash-2',
      title: this.t('deleteMessage.title'),
      message:
        msg.role === 'user'
          ? this.t('deleteMessage.userMessage')
          : this.t('deleteMessage.assistantMessage'),
      confirmLabel: this.t('deleteMessage.confirm'),
      danger: true,
    });
    if (!ok || this.busy) return;
    const liveMsgs = this.plugin.messages;
    if (!liveMsgs[index]) return;
    let end = index + 1;
    if (liveMsgs[index].role === 'user') {
      while (end < liveMsgs.length && liveMsgs[end].role !== 'user') end++;
    }
    liveMsgs.splice(index, end - index);
    this.errorState = null;
    await this.plugin.saveAll();
    this.renderMessages();
    new Notice(this.t('notice.deleted'));
  }

  async sendText(text, attachmentsArg) {
    const plugin = this.plugin;
    if (plugin.streaming) return;
    const attachments = Array.isArray(attachmentsArg)
      ? JSON.parse(JSON.stringify(attachmentsArg))
      : [];
    const run = plugin.createRun();
    plugin.streaming = true;
    this.errorState = null;
    this.setBusy(true);
    this.setStatus('');
    try {
      await plugin.loadSkills();
    } catch (e) {}
    const invokedSkills = plugin.matchInvokedSkills(text);

    const session = plugin.currentSession();
    const assistant = { role: 'assistant', content: '' };
    let finished = false;
    const finish = async (aborted, errorMessage, statusMessage) => {
      if (finished) return;
      finished = true;
      run.onAbort = null;
      this.cancelPendingQuestion(null);
      if (plugin.activeRun === run) {
        plugin.activeRun = null;
        plugin.streaming = false;
        plugin.currentReq = null;
      }
      this.removeStreamPlaceholder();
      this.setBusy(false);
      if (errorMessage) {
        this.errorState = {
          sessionId: session.id,
          message: errorMessage,
          userIndex: plugin.messages.length - 1,
        };
        this.setStatus(statusMessage || errorMessage);
        this.renderMessages();
        return;
      }
      if (!assistant.content) {
        this.setStatus(aborted ? '' : this.t('status.noContent'));
        return;
      }
      if (aborted) assistant.content += this.t('status.stoppedSuffix');
      plugin.messages.push(assistant);
      plugin.touchSession(plugin.currentSession());
      await plugin.saveAll();
      if (this.sessionsOpen) this.renderSessionsPanel();
      this.setStatus('');
      this.renderMessages();
    };
    run.onAbort = () => {
      finish(true);
    };

    const titleSeed = text || (attachments[0] && attachments[0].name) || this.t('default.title');
    if (!session.title) {
      session.title =
        titleSeed.replace(/\s+/g, ' ').slice(0, 24) || this.t('default.title');
    }
    plugin.touchSession(session);
    const userMsg = { role: 'user', content: text };
    if (invokedSkills.length) userMsg.skills = invokedSkills;
    if (attachments.length) userMsg.attachments = attachments;
    plugin.messages.push(userMsg);
    await plugin.saveAll();
    if (this.sessionsOpen) this.renderSessionsPanel();
    this.renderMessages();

    if (run.aborted) {
      await finish(true);
      return;
    }

    let indexData;
    try {
      indexData = await plugin.buildIndex();
      plugin.snapshot = indexData;
      this.updateBadge(indexData.meta);
    } catch (e) {
      await finish(false, this.t('status.indexError', { msg: e.message }));
      return;
    }
    if (run.aborted) {
      await finish(true);
      return;
    }

    const active = this.app.workspace.getActiveFile();
    const activeLine = active ? this.t('prompt.activeFile', { path: active.path }) : '';
    const invokedDefs = invokedSkills
      .map((n) => plugin.findSkill(n))
      .filter(Boolean);
    const system = plugin.buildSystemPrompt(indexData.text, activeLine, invokedDefs);
    const histLimit = nonNegInt(plugin.settings.maxHistory, 40);
    const history = histLimit > 0 ? plugin.messages.slice(-histLimit) : plugin.messages;
    const payload = [
      { role: 'system', content: system },
      ...history.map((m) => this.buildApiMessage(m)),
    ];

    this.showStreamPlaceholder();

    plugin.runAgent(
      payload,
      {
        onDelta: (d) => {
          if (finished || run.aborted) return;
          assistant.content += d;
          if (this.streamBody) this.streamBody.setText(assistant.content);
          this.setStatus(this.t('status.generating'));
          this.scrollToBottom();
        },
        onReasoning: () => {
          if (finished || run.aborted) return;
          if (!assistant.content) this.setStatus(this.t('status.thinking'));
        },
        onTool: (name, args, round, maxRounds) => {
          if (finished || run.aborted) return;
          const shortArgs = String(args || '').slice(0, 120);
          this.setStatus(
            round
              ? this.t('status.toolRound', { round, max: maxRounds, name, args: shortArgs })
              : this.t('status.tool', { name, args: shortArgs })
          );
        },
        onDone: (aborted) => {
          finish(aborted);
        },
        onError: (err) => {
          const msg = err && err.message ? err.message : String(err);
          finish(false, msg, this.t('status.requestFailed', { msg }));
        },
      },
      run
    );
  }

  showStreamPlaceholder() {
    this.removeStreamPlaceholder();
    const wrap = this.messagesEl.createDiv({ cls: 'ai-butler-msg assistant' });
    const head = wrap.createDiv({ cls: 'ai-butler-msg-head' });
    const av = head.createDiv({ cls: 'ai-butler-msg-avatar' });
    setIcon(av, 'bot');
    head.createSpan({ text: 'AI Butler' });
    const body = wrap.createDiv({ cls: 'ai-butler-body is-streaming' });
    const dots = body.createDiv({ cls: 'ai-butler-dots' });
    dots.createSpan();
    dots.createSpan();
    dots.createSpan();
    this.streamBody = body;
    this.streamWrap = wrap;
    this.scrollToBottom();
  }

  removeStreamPlaceholder() {
    if (this.streamWrap) {
      this.streamWrap.remove();
      this.streamWrap = null;
      this.streamBody = null;
    }
  }

  explainSelection() {
    if (this.busy) {
      new Notice(this.t('notice.busy'));
      return;
    }
    const plugin = this.plugin;
    const view = plugin.getCanvasViewForContext('');
    const path = (view && view.file && view.file.path) || plugin.lastCanvasPath || '';
    const live = plugin.snapshotCanvasSelection(view);
    const cached = plugin.lastCanvasSelection;
    const canUseCached =
      cached &&
      (!live || !live.items.length) &&
      (!path || !cached.path || cached.path === path);
    const source = live && live.items.length ? live : canUseCached ? cached : null;
    const items = source ? source.items : [];
    if (!items.length) {
      new Notice(this.t('notice.selectCanvasCard'));
      return;
    }
    if (items.length !== 1) {
      new Notice(this.t('notice.selectOneCard'));
      return;
    }
    const item = items[0];
    const content = nodeDataText(item.data, plugin.lang);
    const cardPath = (source && source.path) || path;
    const label = cardPath
      ? this.t('prompt.cardInCanvas', { path: cardPath })
      : this.t('prompt.thisCard');
    this.sendText(
      this.t('prompt.explain', {
        label,
        id: item.id || '?',
        content: content || this.t('prompt.blankCard'),
      })
    );
  }

  summarizeCanvas() {
    if (this.busy) {
      new Notice(this.t('notice.busy'));
      return;
    }
    const path = this.plugin.resolveCanvasPath('');
    if (!path) {
      new Notice(this.t('notice.openCanvasFirst'));
      return;
    }
    this.sendText(this.t('prompt.summarize', { path }));
  }

  async clearChat() {
    if (this.busy) {
      new Notice(this.t('notice.busy'));
      return;
    }
    const session = this.plugin.currentSession();
    const count = Array.isArray(session.messages) ? session.messages.length : 0;
    if (!count && !session.title) {
      new Notice(this.t('clear.empty'));
      return;
    }
    const title = session.title || this.t('default.title');
    const ok = await confirmDialog(this.app, {
      lang: this.plugin.lang,
      icon: 'eraser',
      title: this.t('clear.title'),
      message: count
        ? this.t(count === 1 ? 'clear.messageOne' : 'clear.message', { title, count })
        : this.t('clear.messageNoCount'),
      confirmLabel: this.t('clear.confirm'),
      danger: true,
    });
    if (!ok || this.busy) return;
    session.messages = [];
    session.title = '';
    session.updatedAt = Date.now();
    this.errorState = null;
    this.clearPendingAttachments();
    this.plugin.sessionId = uuid();
    await this.plugin.saveAll();
    this.renderMessages();
    this.setStatus('');
    if (this.sessionsOpen) this.renderSessionsPanel();
  }
}

class ButlerConfirmModal extends Modal {
  constructor(app, opts, resolve) {
    super(app);
    this.opts = opts || {};
    this.resolve = resolve;
  }

  finish(value) {
    const resolve = this.resolve;
    this.resolve = null;
    this.close();
    if (resolve) resolve(value);
  }

  onOpen() {
    const opts = this.opts;
    const lang = opts.lang || 'en';
    this.modalEl.addClass('ai-butler-confirm-modal');
    if (this.titleEl) this.titleEl.setText(translate(lang, 'confirm.modalTitle'));
    const body = this.contentEl.createDiv({ cls: 'ai-butler-confirm-body' });
    const icon = body.createDiv({
      cls: 'ai-butler-confirm-icon' + (opts.danger ? ' is-danger' : ''),
    });
    setIcon(icon, opts.icon || 'info');
    const text = body.createDiv({ cls: 'ai-butler-confirm-text' });
    text.createDiv({
      cls: 'ai-butler-confirm-title',
      text: opts.title || translate(lang, 'confirm.defaultTitle'),
    });
    if (opts.message) {
      text.createDiv({
        cls: 'ai-butler-confirm-message' + (opts.details ? ' is-details' : ''),
        text: opts.message,
      });
    }
    const actions = this.contentEl.createDiv({ cls: 'ai-butler-confirm-actions' });
    const cancel = actions.createEl('button', {
      cls: 'ai-butler-confirm-btn is-secondary',
      text: opts.cancelLabel || translate(lang, 'confirm.cancel'),
    });
    cancel.type = 'button';
    cancel.onclick = () => this.finish(false);
    const confirm = actions.createEl('button', {
      cls: 'ai-butler-confirm-btn ' + (opts.danger ? 'is-danger' : 'is-primary'),
      text: opts.confirmLabel || translate(lang, 'confirm.ok'),
    });
    confirm.type = 'button';
    confirm.onclick = () => this.finish(true);
    setTimeout(() => {
      try {
        cancel.focus({ preventScroll: true });
      } catch (e) {}
    }, 0);
  }

  onClose() {
    this.contentEl.empty();
    if (this.resolve) {
      const resolve = this.resolve;
      this.resolve = null;
      resolve(false);
    }
  }
}

function confirmDialog(app, opts) {
  return new Promise((resolve) => {
    if (document.querySelector('.modal.ai-butler-confirm-modal')) {
      resolve(false);
      return;
    }
    new ButlerConfirmModal(app, opts, resolve).open();
  });
}

class ButlerPromptModal extends Modal {
  constructor(app, opts, resolve) {
    super(app);
    this.opts = opts || {};
    this.resolve = resolve;
  }

  finish(value) {
    const resolve = this.resolve;
    this.resolve = null;
    this.close();
    if (resolve) resolve(value);
  }

  onOpen() {
    const opts = this.opts;
    const lang = opts.lang || 'en';
    this.modalEl.addClass('ai-butler-confirm-modal');
    this.modalEl.addClass('ai-butler-prompt-modal');
    if (this.titleEl) this.titleEl.setText(opts.title || translate(lang, 'rename.title'));
    const body = this.contentEl.createDiv({ cls: 'ai-butler-confirm-body' });
    const icon = body.createDiv({ cls: 'ai-butler-confirm-icon' });
    setIcon(icon, opts.icon || 'pencil');
    const text = body.createDiv({ cls: 'ai-butler-confirm-text' });
    if (opts.message) {
      text.createDiv({ cls: 'ai-butler-confirm-message', text: opts.message });
    }
    const input = this.contentEl.createEl('input', {
      cls: 'ai-butler-prompt-input',
      type: 'text',
      placeholder: opts.placeholder || '',
    });
    input.value = opts.value || '';
    input.maxLength = 80;
    const actions = this.contentEl.createDiv({ cls: 'ai-butler-confirm-actions' });
    const cancel = actions.createEl('button', {
      cls: 'ai-butler-confirm-btn is-secondary',
      text: opts.cancelLabel || translate(lang, 'confirm.cancel'),
    });
    cancel.type = 'button';
    cancel.onclick = () => this.finish(null);
    const ok = actions.createEl('button', {
      cls: 'ai-butler-confirm-btn is-primary',
      text: opts.confirmLabel || translate(lang, 'rename.confirm'),
    });
    ok.type = 'button';
    ok.onclick = () => this.finish(input.value);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        this.finish(input.value);
      }
    });
    setTimeout(() => {
      try {
        if (!Platform.isMobile) {
          input.focus({ preventScroll: true });
          input.select();
        } else {
          cancel.focus({ preventScroll: true });
        }
      } catch (e) {}
    }, 0);
  }

  onClose() {
    this.contentEl.empty();
    if (this.resolve) {
      const resolve = this.resolve;
      this.resolve = null;
      resolve(null);
    }
  }
}

function promptDialog(app, opts) {
  return new Promise((resolve) => {
    if (document.querySelector('.modal.ai-butler-confirm-modal')) {
      resolve(null);
      return;
    }
    new ButlerPromptModal(app, opts, resolve).open();
  });
}

class ButlerChoiceModal extends Modal {
  constructor(app, opts, resolve) {
    super(app);
    this.opts = opts || {};
    this.resolve = resolve;
  }

  finish(value) {
    const resolve = this.resolve;
    this.resolve = null;
    this.close();
    if (resolve) resolve(value);
  }

  onOpen() {
    const opts = this.opts;
    const lang = opts.lang || 'en';
    this.modalEl.addClass('ai-butler-confirm-modal');
    this.modalEl.addClass('ai-butler-choice-modal');
    if (this.titleEl) this.titleEl.setText(opts.title || translate(lang, 'canvasPicker.title'));
    const body = this.contentEl.createDiv({ cls: 'ai-butler-confirm-body' });
    const icon = body.createDiv({ cls: 'ai-butler-confirm-icon' });
    setIcon(icon, opts.icon || 'layout-dashboard');
    const text = body.createDiv({ cls: 'ai-butler-confirm-text' });
    if (opts.message) {
      text.createDiv({ cls: 'ai-butler-confirm-message', text: opts.message });
    }
    const list = this.contentEl.createDiv({ cls: 'ai-butler-choice-list' });
    for (const choice of opts.choices || []) {
      const btn = list.createEl('button', { cls: 'ai-butler-choice-btn' });
      btn.type = 'button';
      const ic = btn.createSpan({ cls: 'ai-butler-choice-icon' });
      setIcon(ic, 'layout-dashboard');
      btn.createSpan({ text: choice.label });
      btn.onclick = () => this.finish(choice.value);
    }
    const actions = this.contentEl.createDiv({ cls: 'ai-butler-confirm-actions' });
    const cancel = actions.createEl('button', {
      cls: 'ai-butler-confirm-btn is-secondary',
      text: opts.cancelLabel || translate(lang, 'confirm.cancel'),
    });
    cancel.type = 'button';
    cancel.onclick = () => this.finish(null);
    setTimeout(() => {
      try {
        cancel.focus({ preventScroll: true });
      } catch (e) {}
    }, 0);
  }

  onClose() {
    this.contentEl.empty();
    if (this.resolve) {
      const resolve = this.resolve;
      this.resolve = null;
      resolve(null);
    }
  }
}

function choiceDialog(app, opts) {
  return new Promise((resolve) => {
    if (document.querySelector('.modal.ai-butler-confirm-modal')) {
      resolve(null);
      return;
    }
    new ButlerChoiceModal(app, opts, resolve).open();
  });
}

class ButlerSettingsModal extends Modal {
  constructor(app, plugin) {
    super(app);
    this.plugin = plugin;
  }

  onOpen() {
    const redraw = () => {
      const top = this.contentEl.scrollTop;
      this.modalEl.addClass('ai-butler-settings-modal');
      if (this.titleEl) this.titleEl.setText(this.plugin.t('settings.title'));
      renderButlerSettings(this.contentEl, this.plugin, redraw);
      this.contentEl.scrollTop = top;
    };
    redraw();
  }

  onClose() {
    this.contentEl.empty();
  }
}

function renderButlerSettings(containerEl, plugin, redraw) {
  const t = (key, vars) => plugin.t(key, vars);
  containerEl.empty();

  new Setting(containerEl).setName(t('settings.general')).setHeading();

  new Setting(containerEl)
    .setName(t('settings.language'))
    .setDesc(t('settings.languageDesc'))
    .addDropdown((d) => {
      d.addOption('auto', t('settings.languageAuto'));
      d.addOption('zh', t('settings.languageZh'));
      d.addOption('en', t('settings.languageEn'));
      d.setValue(plugin.settings.language || 'auto');
      d.onChange(async (v) => {
        plugin.settings.language = v === 'zh' || v === 'en' ? v : 'auto';
        plugin.applyLanguage();
        await plugin.saveAll();
        plugin.refreshLanguageUI();
        if (redraw) redraw();
      });
    });

  new Setting(containerEl).setName(t('settings.connection')).setHeading();

  new Setting(containerEl)
    .setName('Base URL')
    .setDesc(t('settings.baseUrlDesc'))
    .addText((ta) =>
      ta.setValue(plugin.settings.baseUrl).onChange(async (v) => {
        plugin.settings.baseUrl = v.trim();
        await plugin.saveAll();
      })
    );

  new Setting(containerEl).setName('API Key').addText((ta) => {
    ta.inputEl.type = 'password';
    ta.setValue(plugin.settings.apiKey).onChange(async (v) => {
      plugin.settings.apiKey = v.trim();
      await plugin.saveAll();
    });
  });

  new Setting(containerEl).setName(t('settings.model')).addText((ta) =>
    ta.setValue(plugin.settings.model).onChange(async (v) => {
      plugin.settings.model = v.trim();
      await plugin.saveAll();
    })
  );

  new Setting(containerEl)
    .setName(t('settings.reasoningEffort'))
    .setDesc(t('settings.reasoningEffortDesc'))
    .addDropdown((d) => {
      d.addOption('', t('settings.reasoningEffortDefault'));
      d.addOption('none', t('settings.reasoningEffortNone'));
      d.addOption('low', t('settings.reasoningEffortLow'));
      d.addOption('high', t('settings.reasoningEffortHigh'));
      d.addOption('max', t('settings.reasoningEffortMax'));
      d.setValue(
        ['none', 'low', 'high', 'max'].includes(plugin.settings.reasoningEffort || '')
          ? plugin.settings.reasoningEffort
          : ''
      );
      d.onChange(async (v) => {
        plugin.settings.reasoningEffort = ['none', 'low', 'high', 'max'].includes(v) ? v : '';
        await plugin.saveAll();
      });
    });

  new Setting(containerEl)
    .setName(t('settings.testConnection'))
    .setDesc(t('settings.testConnectionDesc'))
    .addButton((b) =>
      b.setButtonText(t('settings.testConnection')).onClick(async () => {
        b.setDisabled(true);
        new Notice(t('settings.testing'));
        try {
          await plugin.testConnection();
        } finally {
          b.setDisabled(false);
        }
      })
    );

  new Setting(containerEl).setName(t('settings.embeddings')).setHeading();

  new Setting(containerEl)
    .setName('Embedding Base URL')
    .setDesc(t('settings.embeddingBaseUrlDesc'))
    .addText((ta) =>
      ta.setValue(plugin.settings.embeddingBaseUrl).onChange(async (v) => {
        plugin.settings.embeddingBaseUrl = v.trim();
        await plugin.saveAll();
      })
    );

  new Setting(containerEl)
    .setName(t('settings.embeddingModel'))
    .setDesc(t('settings.embeddingModelDesc'))
    .addText((ta) =>
      ta.setValue(plugin.settings.embeddingModel).onChange(async (v) => {
        plugin.settings.embeddingModel = v.trim();
        await plugin.saveAll();
      })
    );

  new Setting(containerEl)
    .setName(t('settings.embeddingDims'))
    .setDesc(t('settings.embeddingDimsDesc'))
    .addText((ta) =>
      ta.setValue(String(plugin.settings.embeddingDimensions)).onChange(async (v) => {
        const n = parseInt(v, 10);
        if (!Number.isNaN(n) && n > 0) {
          plugin.settings.embeddingDimensions = n;
          await plugin.saveAll();
        }
      })
    );

  new Setting(containerEl)
    .setName('Embedding API Key')
    .setDesc(t('settings.embeddingKeyDesc'))
    .addText((ta) => {
      ta.inputEl.type = 'password';
      ta.setValue(plugin.settings.embeddingApiKey).onChange(async (v) => {
        plugin.settings.embeddingApiKey = v.trim();
        await plugin.saveAll();
      });
    });

  new Setting(containerEl)
    .setName(t('settings.clearEmbeddings'))
    .setDesc(t('settings.clearEmbeddingsDesc'))
    .addButton((b) => b.setButtonText(t('settings.clear')).onClick(() => plugin.clearEmbeddingCache()));

  new Setting(containerEl).setName(t('settings.behavior')).setHeading();

  new Setting(containerEl)
    .setName(t('settings.systemPrompt'))
    .setDesc(t('settings.systemPromptDesc'))
    .addTextArea((ta) => {
      ta.setValue(plugin.getSystemPrompt());
      ta.onChange(async (v) => {
        plugin.settings.systemPrompt = isBuiltinSystemPrompt(v) ? '' : v;
        await plugin.saveAll();
      });
      ta.inputEl.rows = 10;
      ta.inputEl.addClass('ai-butler-settings-textarea');
    });

  new Setting(containerEl)
    .setName(t('settings.allowWrites'))
    .setDesc(t('settings.allowWritesDesc'))
    .addToggle((ta) =>
      ta.setValue(plugin.settings.allowWrites !== false).onChange(async (v) => {
        plugin.settings.allowWrites = v;
        await plugin.saveAll();
      })
    );

  new Setting(containerEl)
    .setName(t('settings.confirmWrites'))
    .setDesc(t('settings.confirmWritesDesc'))
    .addToggle((ta) =>
      ta.setValue(plugin.settings.confirmWrites !== false).onChange(async (v) => {
        plugin.settings.confirmWrites = v;
        await plugin.saveAll();
      })
    );

  new Setting(containerEl)
    .setName(t('settings.backupWrites'))
    .setDesc(t('settings.backupWritesDesc'))
    .addToggle((ta) =>
      ta.setValue(plugin.settings.backupWrites !== false).onChange(async (v) => {
        plugin.settings.backupWrites = v;
        await plugin.saveAll();
      })
    );

  new Setting(containerEl)
    .setName(t('settings.noteFolder'))
    .setDesc(t('settings.noteFolderDesc'))
    .addText((ta) =>
      ta.setValue(plugin.settings.noteFolder || 'AI Butler').onChange(async (v) => {
        plugin.settings.noteFolder = v.trim();
        await plugin.saveAll();
      })
    );

  new Setting(containerEl)
    .setName(t('settings.skillsFolder'))
    .setDesc(t('settings.skillsFolderDesc'))
    .addText((ta) =>
      ta.setValue(plugin.settings.skillsFolder || 'AI Butler/skills').onChange(async (v) => {
        plugin.settings.skillsFolder = v.trim();
        await plugin.saveAll();
        try {
          await plugin.loadSkills();
        } catch (e) {}
      })
    );

  new Setting(containerEl)
    .setName(t('settings.openOnStartup'))
    .addToggle((ta) =>
      ta.setValue(!!plugin.settings.openOnStartup).onChange(async (v) => {
        plugin.settings.openOnStartup = v;
        await plugin.saveAll();
      })
    );

  new Setting(containerEl)
    .setName(t('settings.refreshIndex'))
    .addButton((b) =>
      b.setButtonText(t('settings.refresh')).onClick(() => plugin.refreshIndex(false))
    );

  new Setting(containerEl).setName(t('settings.limits')).setHeading();

  const presetLabelKey = (name) =>
    'settings.limitPreset' + name.charAt(0).toUpperCase() + name.slice(1);
  const currentPreset = currentLimitPreset(plugin.settings);
  const presetSetting = new Setting(containerEl)
    .setName(t('settings.limitPreset'))
    .setDesc(
      t('settings.limitPresetDesc', {
        current: t(presetLabelKey(currentPreset)),
      })
    );
  for (const name of ['low', 'medium', 'high', 'unlimited']) {
    presetSetting.addButton((b) => {
      b.setButtonText(t(presetLabelKey(name)));
      if (currentPreset === name && typeof b.setCta === 'function') b.setCta();
      b.onClick(async () => {
        applyLimitPreset(plugin.settings, name);
        await plugin.saveAll();
        if (redraw) redraw();
      });
    });
  }

  const addLimitField = (key, nameKey, descKey, min, max) => {
    new Setting(containerEl)
      .setName(t(nameKey))
      .setDesc(t(descKey))
      .addText((ta) => {
        ta.inputEl.type = 'number';
        ta.setValue(String(plugin.settings[key]));
        ta.onChange(async (v) => {
          const n = parseInt(v, 10);
          if (!Number.isNaN(n) && n >= min && (max === undefined || n <= max)) {
            plugin.settings[key] = n;
            await plugin.saveAll();
          }
        });
      });
  };

  addLimitField('maxAttachments', 'settings.maxAttachments', 'settings.maxAttachmentsDesc', 0);
  addLimitField(
    'maxTextAttachmentMB',
    'settings.maxTextAttachmentMB',
    'settings.maxTextAttachmentMBDesc',
    0
  );
  addLimitField(
    'maxTextAttachmentChars',
    'settings.maxTextAttachmentChars',
    'settings.maxTextAttachmentCharsDesc',
    0
  );
  addLimitField('maxImageMB', 'settings.maxImageMB', 'settings.maxImageMBDesc', 0);
  addLimitField('maxImageDim', 'settings.maxImageDim', 'settings.maxImageDimDesc', 0);
  addLimitField(
    'imageJpegQuality',
    'settings.imageJpegQuality',
    'settings.imageJpegQualityDesc',
    1,
    100
  );
  addLimitField('maxToolImages', 'settings.maxToolImages', 'settings.maxToolImagesDesc', 0);
  addLimitField(
    'maxToolResultChars',
    'settings.maxToolResult',
    'settings.maxToolResultDesc',
    0
  );
  addLimitField('maxHistory', 'settings.maxHistory', 'settings.maxHistoryDesc', 0);
  addLimitField('maxToolRounds', 'settings.maxToolRounds', 'settings.maxToolRoundsDesc', 0);
  addLimitField('requestTimeout', 'settings.requestTimeout', 'settings.requestTimeoutDesc', 0);
  addLimitField(
    'maxStoredMessages',
    'settings.maxStoredMessages',
    'settings.maxStoredMessagesDesc',
    0
  );
  addLimitField(
    'searchMaxResults',
    'settings.searchMaxResults',
    'settings.searchMaxResultsDesc',
    0
  );
  addLimitField(
    'listFilesMaxLimit',
    'settings.listFilesMaxLimit',
    'settings.listFilesMaxLimitDesc',
    0
  );
}

class ButlerSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    renderButlerSettings(this.containerEl, this.plugin, () => this.display());
  }
}

class AiButlerPlugin extends Plugin {
  async onload() {
    const data = (await this.loadData()) || {};
    this.settings = Object.assign({}, DEFAULT_SETTINGS, data.settings || {});
    if (isBuiltinSystemPrompt(this.settings.systemPrompt)) {
      this.settings.systemPrompt = '';
    }
    if (!['auto', 'zh', 'en'].includes(this.settings.language)) {
      this.settings.language = 'auto';
    }
    this.lang = resolvePluginLanguage(this.settings.language);
    this.sessions = Array.isArray(data.sessions) ? data.sessions : [];
    if (!this.sessions.length && Array.isArray(data.messages) && data.messages.length) {
      this.sessions = [
        {
          id: 'ses-' + randomHex(6),
          title: '',
          createdAt: Date.now(),
          updatedAt: Date.now(),
          messages: data.messages,
        },
      ];
    }
    for (const s of this.sessions) {
      if (!s.title || s.title === '新会话' || s.title === 'New chat' || s.title === '默认会话') {
        s.title = '';
      }
    }
    if (!this.sessions.length) this.sessions = [this.makeSession('')];
    this.activeSessionId =
      data.activeSessionId && this.sessions.some((s) => s.id === data.activeSessionId)
        ? data.activeSessionId
        : this.sessions[this.sessions.length - 1].id;
    this.saveTimer = null;
    this.sessionId = uuid();
    this.streaming = false;
    this.currentReq = null;
    this.aborted = false;
    this.runSeq = 0;
    this.activeRun = null;
    this.snapshot = null;
    this.refreshTimer = null;
    this.embeddings = null;
    this.embeddingBuild = null;
    this.embeddingNoticeShown = false;
    this.lastCanvasLeaf = null;
    this.lastCanvasPath = '';
    this.lastCanvasSelection = null;
    this.skills = [];

    this.registerView(VIEW_TYPE, (leaf) => new ButlerView(leaf, this));
    this.addSettingTab(new ButlerSettingTab(this.app, this));

    this.addRibbonIcon('bot', 'AI Butler', () => this.activateView());
    this.openCommand = this.addCommand({
      id: 'open-butler',
      name: this.t('cmd.open'),
      callback: () => this.activateView(),
    });
    this.refreshIndexCommand = this.addCommand({
      id: 'refresh-index',
      name: this.t('cmd.refreshIndex'),
      callback: () => this.refreshIndex(false),
    });

    const schedule = (file) => {
      if (file && file.path && (file.path.startsWith('.') || file.path.includes('/.'))) return;
      if (this.refreshTimer) clearTimeout(this.refreshTimer);
      this.refreshTimer = setTimeout(() => {
        this.refreshTimer = null;
        this.refreshIndex(true);
      }, 2000);
    };
    this.registerEvent(this.app.vault.on('modify', schedule));
    this.registerEvent(this.app.vault.on('create', schedule));
    this.registerEvent(this.app.vault.on('delete', schedule));
    this.registerEvent(this.app.vault.on('rename', schedule));

    this.registerEvent(
      this.app.workspace.on('active-leaf-change', (leaf) => {
        const view = this.getCanvasViewFromLeaf(leaf);
        if (view) {
          this.lastCanvasLeaf = leaf;
          this.rememberCanvasView(view);
        } else {
          this.syncCanvasSelection();
        }
      })
    );

    this.registerEvent(
      this.app.workspace.on('file-open', (file) => {
        if (file && file.extension && file.extension.toLowerCase() === 'canvas') {
          this.lastCanvasPath = file.path;
        }
      })
    );

    const syncSelection = () => this.syncCanvasSelection();
    this.registerDomEvent(document, 'pointerup', syncSelection, true);
    this.registerDomEvent(document, 'keyup', syncSelection, true);
    this.registerDomEvent(document, 'click', syncSelection, true);

    this.app.workspace.onLayoutReady(() => {
      const canvasLeaves = this.getCanvasLeaves().filter((l) => this.getCanvasViewFromLeaf(l));
      if (canvasLeaves.length) {
        const preferred =
          (this.lastCanvasPath && this.getCanvasLeafForPath(this.lastCanvasPath)) || canvasLeaves[0];
        this.lastCanvasLeaf = preferred;
        this.rememberCanvasView(preferred.view);
      }
      this.refreshIndex(true);
      if (this.settings.openOnStartup) this.activateView();
    });
  }

  onunload() {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.stopStream();
  }

  t(key, vars) {
    return translate(this.lang, key, vars);
  }

  getDefaultSystemPrompt() {
    return this.lang === 'zh' ? DEFAULT_SYSTEM_ZH : DEFAULT_SYSTEM_EN;
  }

  getSystemPrompt() {
    const custom = (this.settings.systemPrompt || '').trim();
    return custom || this.getDefaultSystemPrompt();
  }

  applyLanguage() {
    this.lang = resolvePluginLanguage(this.settings.language);
    this.updateCommandNames();
  }

  updateCommandNames() {
    try {
      if (this.openCommand) this.openCommand.name = this.t('cmd.open');
      if (this.refreshIndexCommand) this.refreshIndexCommand.name = this.t('cmd.refreshIndex');
    } catch (e) {}
  }

  refreshLanguageUI() {
    const view = this.getView();
    if (!view || this.streaming) return;
    const draft = view.inputEl ? view.inputEl.value : '';
    view.renderShell();
    if (draft && view.inputEl) {
      view.inputEl.value = draft;
      view.resizeInput();
    }
    view.renderMessages();
    view.updateBadge(this.snapshot ? this.snapshot.meta : null);
    view.setStatus('');
  }

  async saveAll() {
    const keep = nonNegInt(this.settings.maxStoredMessages, 100);
    await this.saveData({
      settings: this.settings,
      sessions: this.sessions.map((s) => ({
        ...s,
        messages: Array.isArray(s.messages)
          ? keep > 0
            ? s.messages.slice(-keep)
            : s.messages.slice()
          : [],
      })),
      activeSessionId: this.activeSessionId,
    });
  }

  scheduleSave() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveAll();
    }, 400);
  }

  makeSession(title) {
    const now = Date.now();
    return {
      id: 'ses-' + randomHex(6),
      title: title || '',
      createdAt: now,
      updatedAt: now,
      messages: [],
    };
  }

  currentSession() {
    if (!Array.isArray(this.sessions) || !this.sessions.length) {
      this.sessions = [this.makeSession('')];
      this.activeSessionId = this.sessions[0].id;
    }
    let s = this.sessions.find((x) => x.id === this.activeSessionId);
    if (!s) {
      s = this.sessions[this.sessions.length - 1];
      this.activeSessionId = s.id;
    }
    if (!Array.isArray(s.messages)) s.messages = [];
    return s;
  }

  get messages() {
    return this.currentSession().messages;
  }

  set messages(v) {
    this.currentSession().messages = Array.isArray(v) ? v : [];
  }

  createSession(title) {
    const s = this.makeSession(title || '');
    this.sessions.push(s);
    this.activeSessionId = s.id;
    return s;
  }

  deleteSession(id) {
    this.sessions = this.sessions.filter((s) => s.id !== id);
    if (!this.sessions.length) {
      const s = this.makeSession('');
      this.sessions.push(s);
      this.activeSessionId = s.id;
    } else if (this.activeSessionId === id) {
      this.activeSessionId = this.sessions[this.sessions.length - 1].id;
    }
  }

  touchSession(session) {
    if (session) session.updatedAt = Date.now();
  }

  buildSystemPrompt(indexText, activeLine, invokedSkills) {
    const parts = [this.getSystemPrompt(), this.t('ask.promptIntro')];
    const skillsPart = this.buildSkillsPrompt(invokedSkills);
    if (skillsPart) parts.push(skillsPart);
    if (indexText) parts.push(indexText);
    if (activeLine) parts.push(activeLine);
    return parts.join('\n\n');
  }

  async activateView() {
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = this.app.workspace.getRightLeaf(false);
      if (!leaf) leaf = this.app.workspace.getLeaf(true);
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    this.app.workspace.revealLeaf(leaf);
    try {
      if (this.app.workspace.rightSplit && this.app.workspace.rightSplit.expand) {
        this.app.workspace.rightSplit.expand();
      }
    } catch (e) {}
  }

  isHidden(path) {
    return path.startsWith('.') || path.includes('/.');
  }

  getView() {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      const v = leaf.view;
      if (v && v.getViewType && v.getViewType() === VIEW_TYPE) return v;
    }
    return null;
  }

  buildTextSection(textItems) {
    const fullLimit = this.indexFullLimit || 400;
    const groupLimit = this.indexGroupLimit || 80;
    if (textItems.length <= fullLimit) {
      return {
        compact: false,
        heading: this.t('index.textHeading'),
        lines: textItems.map((f) => `- ${f.path} (${sizeLabel(f.stat.size)})`),
      };
    }
    const root = [];
    const nested = [];
    for (const f of textItems) {
      const parts = f.path.split('/');
      if (parts.length === 1) root.push(f);
      else nested.push(f);
    }
    const countGroups = (depth) => {
      const seen = new Set();
      for (const f of nested) {
        const parts = f.path.split('/');
        seen.add(parts.slice(0, Math.min(depth, parts.length - 1)).join('/'));
      }
      return seen.size;
    };
    let depth = 1;
    for (let d = 1; d <= 8; d++) {
      const count = countGroups(d);
      if (count <= groupLimit) depth = d;
      else break;
    }
    const extsText = (extMap) =>
      [...extMap.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([ext, count]) => this.t('index.extCount', { ext, count }))
        .join(this.t('index.extSep'));
    const groups = new Map();
    for (const f of nested) {
      const parts = f.path.split('/');
      const folder = parts.slice(0, Math.min(depth, parts.length - 1)).join('/');
      let g = groups.get(folder);
      if (!g) {
        g = { count: 0, exts: new Map() };
        groups.set(folder, g);
      }
      g.count++;
      const ext = (f.extension || 'file').toLowerCase();
      g.exts.set(ext, (g.exts.get(ext) || 0) + 1);
    }
    const lines = [this.t('index.compactNote')];
    if (root.length > 40) {
      const rootExts = new Map();
      for (const f of root) {
        const ext = (f.extension || 'file').toLowerCase();
        rootExts.set(ext, (rootExts.get(ext) || 0) + 1);
      }
      lines.push(this.t('index.rootGroup', { count: root.length, exts: extsText(rootExts) }));
    } else {
      for (const f of root.sort((a, b) => a.path.localeCompare(b.path))) {
        lines.push(`- ${f.path} (${sizeLabel(f.stat.size)})`);
      }
    }
    for (const folder of [...groups.keys()].sort((a, b) => a.localeCompare(b))) {
      const g = groups.get(folder);
      lines.push(
        this.t('index.folderGroup', {
          folder,
          count: g.count,
          exts: extsText(g.exts),
        })
      );
    }
    return { compact: true, heading: this.t('index.textHeadingCompact'), lines };
  }

  async buildIndex() {
    const files = this.app.vault
      .getFiles()
      .filter((f) => !this.isHidden(f.path))
      .sort((a, b) => a.path.localeCompare(b.path));

    const textItems = [];
    const binaryItems = [];
    let canvasCount = 0;

    for (const f of files) {
      const ext = f.extension.toLowerCase();
      if (ext === 'canvas') {
        canvasCount++;
        textItems.push(f);
      } else if (TEXT_EXT.has(ext) || DOC_EXT.has(ext)) {
        textItems.push(f);
      } else {
        binaryItems.push(f);
      }
    }

    const lines = [];
    lines.push(this.t('index.title'));
    lines.push(
      this.t('index.summary', {
        files: files.length,
        text: textItems.length,
        other: binaryItems.length,
      })
    );
    lines.push(this.t('index.guide'));
    lines.push('');
    const textSection = this.buildTextSection(textItems);
    lines.push(textSection.heading);
    for (const line of textSection.lines) lines.push(line);
    lines.push('');
    lines.push(this.t('index.otherHeading'));
    const groups = new Map();
    for (const f of binaryItems) {
      const parts = f.path.split('/');
      const folder = parts.length > 1 ? parts.slice(0, -1).join('/') : '.';
      const ext = f.extension.toLowerCase() || 'file';
      const key = `${folder} · ${ext}`;
      groups.set(key, (groups.get(key) || 0) + 1);
    }
    const groupRows = [...groups.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20);
    for (const [k, v] of groupRows) lines.push(this.t('index.groupCount', { key: k, count: v }));
    lines.push('');

    const text = lines.join('\n');
    const meta = {
      builtAt: new Date().toISOString(),
      files: files.length,
      textItems: textItems.length,
      canvases: canvasCount,
      binaryItems: binaryItems.length,
      indexTokens: estTokens(text),
      chars: text.length,
      compact: !!textSection.compact,
    };
    return { text, meta };
  }

  async refreshIndex(silent) {
    try {
      await this.loadSkills();
    } catch (e) {}
    let snap;
    try {
      snap = await this.buildIndex();
    } catch (e) {
      if (!silent) new Notice(this.t('notice.indexRefreshFailed', { msg: e.message }));
      return;
    }
    this.snapshot = snap;
    const view = this.getView();
    if (view) view.updateBadge(snap.meta);
    try {
      await this.app.vault.adapter.write(
        `${this.app.vault.configDir}/plugins/ai-butler/last-context.json`,
        JSON.stringify(snap.meta, null, 2)
      );
    } catch (e) {}
    if (!silent) {
      new Notice(
        this.t('notice.indexRefreshed', {
          text: snap.meta.textItems,
          canvases: snap.meta.canvases,
          other: snap.meta.binaryItems,
        })
      );
    }
  }

  createRun() {
    const seconds = nonNegInt(this.settings.requestTimeout, 120);
    const timeoutMs = seconds === 0 ? 0 : Math.max(5, seconds) * 1000;
    const run = {
      id: ++this.runSeq,
      aborted: false,
      cancel: null,
      onAbort: null,
      timeoutMs,
      images: [],
      imageCount: 0,
    };
    this.activeRun = run;
    return run;
  }

  stopStream() {
    const run = this.activeRun;
    this.aborted = true;
    if (!run) {
      if (this.currentReq) {
        try {
          this.currentReq.destroy();
        } catch (e) {}
      }
      return;
    }
    run.aborted = true;
    if (run.cancel) {
      try {
        run.cancel();
      } catch (e) {}
      run.cancel = null;
    }
    if (run.onAbort) {
      const cb = run.onAbort;
      run.onAbort = null;
      try {
        cb();
      } catch (e) {}
    }
    if (this.activeRun === run) this.activeRun = null;
  }

  async requestWithTimeout(req, run, timeoutMs) {
    const rawMs =
      timeoutMs !== undefined
        ? timeoutMs
        : run && run.timeoutMs !== undefined
          ? run.timeoutMs
          : 120000;
    const ms = rawMs > 0 ? rawMs : 0;
    const seconds = Math.round(ms / 1000);
    let timer = null;
    let cancel = null;
    const guard = new Promise((_, reject) => {
      if (ms > 0) {
        timer = setTimeout(() => {
          reject(new Error(this.t('tool.err.timeout', { seconds })));
        }, ms);
      }
      cancel = () => reject(new Error('__aborted__'));
      if (run) run.cancel = cancel;
    });
    try {
      return await Promise.race([requestUrl(req), guard]);
    } finally {
      if (timer) clearTimeout(timer);
      if (run && run.cancel === cancel) run.cancel = null;
    }
  }

  getNoteFolder() {
    const raw = String(this.settings.noteFolder || 'AI Butler')
      .replace(/\\/g, '/')
      .trim();
    const path = normalizePath(raw).replace(/^\/+|\/+$/g, '');
    return path || 'AI Butler';
  }

  getSkillsFolder() {
    const raw = String(this.settings.skillsFolder || 'AI Butler/skills')
      .replace(/\\/g, '/')
      .trim();
    const path = normalizePath(raw).replace(/^\/+|\/+$/g, '');
    return path || 'AI Butler/skills';
  }

  async loadSkills() {
    const root = this.getSkillsFolder();
    const prefix = root + '/';
    const files = this.app.vault.getFiles().filter((f) => {
      if (this.isHidden(f.path)) return false;
      return f.path.startsWith(prefix) && /\/skill\.md$/i.test(f.path);
    });
    const skills = [];
    const seen = new Set();
    for (const f of files) {
      try {
        const raw = await this.app.vault.cachedRead(f);
        const rel = f.path.slice(prefix.length).replace(/\/?skill\.md$/i, '');
        const parsed = parseSkillMarkdown(raw, rel);
        let id = rel || parsed.name;
        if (seen.has(id.toLowerCase())) id = f.path;
        seen.add(id.toLowerCase());
        const slash = f.path.lastIndexOf('/');
        skills.push({
          id,
          name: parsed.name,
          description: parsed.description,
          body: parsed.body,
          path: f.path,
          dir: slash > 0 ? f.path.slice(0, slash) : root,
        });
      } catch (e) {}
    }
    skills.sort((a, b) => a.name.localeCompare(b.name));
    this.skills = skills;
    return skills;
  }

  findSkill(query) {
    const q = String(query || '')
      .trim()
      .replace(/^\/+/, '')
      .toLowerCase();
    if (!q) return null;
    const list = Array.isArray(this.skills) ? this.skills : [];
    return (
      list.find((s) => s.name.toLowerCase() === q) ||
      list.find((s) => s.id.toLowerCase() === q) ||
      list.find((s) => s.path.toLowerCase() === q) ||
      null
    );
  }

  matchInvokedSkills(text) {
    const out = [];
    const tokens = String(text || '').trimStart().split(/\s+/);
    for (const token of tokens) {
      if (!token.startsWith('/') || token.length < 2) break;
      const skill = this.findSkill(token.slice(1));
      if (!skill) break;
      if (!out.includes(skill.name)) out.push(skill.name);
    }
    return out;
  }

  buildSkillsPrompt(invokedSkills) {
    const parts = [];
    const list = Array.isArray(this.skills) ? this.skills : [];
    if (list.length) {
      const lines = list.map((s) => {
        const desc = s.description ? ' — ' + s.description : '';
        return `- ${s.name}${desc} (${s.path})`;
      });
      parts.push(this.t('skills.promptIntro', { list: lines.join('\n') }));
    }
    const invoked = Array.isArray(invokedSkills) ? invokedSkills : [];
    for (const s of invoked) {
      if (!s) continue;
      parts.push(
        this.t('skills.active', {
          name: s.name,
          dir: s.dir,
          body: s.body || '',
        })
      );
    }
    return parts.join('\n\n');
  }

  async backupContent(kind, path, content) {
    if (this.settings.backupWrites === false) return '';
    try {
      const dir = `${this.app.vault.configDir}/plugins/ai-butler/backups`;
      try {
        await this.app.vault.adapter.mkdir(dir);
      } catch (e) {}
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const safe = String(path || 'unknown')
        .replace(/[\\/:*?"<>|]/g, '_')
        .slice(-80);
      const file = `${dir}/${stamp}-${kind}-${randomHex(3)}-${safe}.json`;
      await this.app.vault.adapter.write(
        file,
        JSON.stringify(
          { at: new Date().toISOString(), kind, path, content: String(content ?? '') },
          null,
          2
        )
      );
      return file;
    } catch (e) {
      new Notice(this.t('notice.backupFailed', { msg: e && e.message ? e.message : String(e) }));
      return '';
    }
  }

  buildWritePreview(name, args) {
    const clip = (s, n) => {
      const text = String(s ?? '');
      return text.length > n ? text.slice(0, n) + '…' : text;
    };
    const opKey = {
      create_card: 'writeConfirm.op.createCard',
      update_card: 'writeConfirm.op.updateCard',
      connect_nodes: 'writeConfirm.op.connectNodes',
      write_note: 'writeConfirm.op.writeNote',
    }[name];
    if (!opKey) return '';
    let op = this.t(opKey);
    if ((name === 'write_note' || name === 'update_card') && args.mode === 'append') {
      op += this.t('writeConfirm.append');
    } else if (name === 'write_note' && args.mode === 'overwrite') {
      op += this.t('writeConfirm.overwrite');
    }
    const lines = [this.t('writeConfirm.operation', { op })];
    if (name === 'write_note') {
      let p = normalizePath(String(args.path || '')) || '(?)';
      if (!/\.[a-z0-9]+$/i.test(p)) p += '.md';
      lines.push(this.t('writeConfirm.targetNote', { path: p }));
      lines.push(this.t('writeConfirm.content', { content: clip(args.content, 700) || ' ' }));
      return lines.join('\n');
    }
    const canvas = this.resolveCanvasPath(args.canvas) || '?';
    lines.push(this.t('writeConfirm.targetCanvas', { path: canvas }));
    if (name === 'create_card') {
      if (args.parent_node_id) {
        lines.push(this.t('writeConfirm.parent', { id: args.parent_node_id }));
      }
      if (args.color) lines.push(this.t('writeConfirm.color', { color: args.color }));
      lines.push(this.t('writeConfirm.content', { content: clip(args.text, 700) || ' ' }));
    } else if (name === 'update_card') {
      lines.push(this.t('writeConfirm.node', { id: args.node_id || '?' }));
      lines.push(this.t('writeConfirm.content', { content: clip(args.text, 700) || ' ' }));
    } else if (name === 'connect_nodes') {
      const label = args.label ? this.t('writeConfirm.label', { label: args.label }) : '';
      lines.push(
        this.t('writeConfirm.connection', {
          from: args.from_node_id || '?',
          to: args.to_node_id || '?',
          label,
        })
      );
    }
    return lines.join('\n');
  }

  async testConnection() {
    const base = (this.settings.baseUrl || '').replace(/\/+$/, '');
    if (!base) {
      new Notice(this.t('settings.testFailed', { msg: this.t('settings.baseUrlEmpty') }));
      return;
    }
    let chatError = '';
    try {
      const res = await this.requestWithTimeout(
        {
          url: base + '/chat/completions',
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + this.settings.apiKey,
            'User-Agent': 'obsidian-ai-butler/1.0',
            'x-opencode-session': this.sessionId,
          },
          body: JSON.stringify({
            model: this.settings.model,
            messages: [{ role: 'user', content: 'ping' }],
            stream: false,
            temperature: 0,
            max_tokens: 8,
          }),
          throw: false,
        },
        null
      );
      if (res.status >= 400) {
        let msg = res.text || '';
        try {
          const j = JSON.parse(res.text || '{}');
          msg = (j.error && (j.error.message || j.error.type)) || j.message || msg;
        } catch (e) {}
        throw new Error('HTTP ' + res.status + ': ' + String(msg).slice(0, 300));
      }
    } catch (e) {
      chatError = e && e.message ? e.message : String(e);
    }
    if (chatError) {
      new Notice(this.t('settings.testFailed', { msg: chatError }));
      return;
    }
    let embError = '';
    if (this.settings.embeddingBaseUrl && this.settings.embeddingModel) {
      try {
        const vectors = await this.embedTexts(['connection test']);
        const dims = vectors && vectors[0] ? vectors[0].length : 0;
        if (!dims) throw new Error(this.t('embedding.empty'));
        new Notice(this.t('settings.testOk', { dims }));
        return;
      } catch (e) {
        embError = e && e.message ? e.message : String(e);
      }
    } else {
      embError = this.t('settings.embeddingsMissing');
    }
    new Notice(this.t('settings.testOkChatOnly', { msg: embError }));
  }

  embeddingDims() {
    const n = parseInt(this.settings.embeddingDimensions, 10);
    return Number.isNaN(n) || n <= 0 ? 1024 : n;
  }

  async loadEmbeddingCache() {
    try {
      const raw = await this.app.vault.adapter.read(
        `${this.app.vault.configDir}/plugins/ai-butler/embeddings.json`
      );
      return JSON.parse(raw);
    } catch (e) {
      return null;
    }
  }

  async saveEmbeddingCache(obj) {
    try {
      await this.app.vault.adapter.write(
        `${this.app.vault.configDir}/plugins/ai-butler/embeddings.json`,
        JSON.stringify(obj)
      );
    } catch (e) {}
  }

  async clearEmbeddingCache() {
    try {
      await this.app.vault.adapter.remove(`${this.app.vault.configDir}/plugins/ai-butler/embeddings.json`);
    } catch (e) {}
    this.embeddings = null;
    this.embeddingNoticeShown = false;
    new Notice(this.t('notice.embeddingsCleared'));
  }

  async buildChunks() {
    const files = this.app.vault.getFiles().filter((f) => !this.isHidden(f.path));
    const chunks = [];
    const size = 900;
    const overlap = 100;

    for (const f of files) {
      const ext = f.extension.toLowerCase();
      if (ext === 'canvas') {
        let raw = '';
        try {
          raw = await this.app.vault.cachedRead(f);
        } catch (e) {
          continue;
        }
        let data;
        try {
          data = JSON.parse(raw);
        } catch (e) {
          continue;
        }
        for (const n of data.nodes || []) {
          const text = n.text ? stripImages(String(n.text), this.lang) : '';
          if (!text.trim()) continue;
          for (const piece of chunkText(text, size, overlap)) {
            const t = piece.trim();
            if (!t) continue;
            chunks.push({
              hash: hashString(f.path + '|' + n.id + '|' + t),
              path: f.path,
              nodeId: n.id,
              text: t,
            });
          }
        }
      } else if (TEXT_EXT.has(ext)) {
        let raw = '';
        try {
          raw = await this.app.vault.cachedRead(f);
        } catch (e) {
          continue;
        }
        const text = stripImages(raw, this.lang);
        for (const piece of chunkText(text, size, overlap)) {
          const t = piece.trim();
          if (!t) continue;
          chunks.push({
            hash: hashString(f.path + '|' + t),
            path: f.path,
            nodeId: '',
            text: t,
          });
        }
      }
    }
    return chunks;
  }

  async embedTexts(texts) {
    const base = (
      this.settings.embeddingBaseUrl || 'https://opencode.ai/inference/go/openai/v1'
    ).replace(/\/+$/, '');
    const key = this.settings.embeddingApiKey || this.settings.apiKey;
    let res;
    try {
      res = await requestUrl({
        url: base + '/embeddings',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + key,
          'User-Agent': 'obsidian-ai-butler/1.0',
          'x-opencode-session': this.sessionId,
        },
        body: JSON.stringify({
          model: this.settings.embeddingModel,
          input: texts,
          dimensions: this.embeddingDims(),
        }),
        throw: false,
      });
    } catch (e) {
      throw new Error(
        this.t('embedding.requestFailed', { msg: e && e.message ? e.message : String(e) })
      );
    }
    if (res.status >= 400) {
      let msg = res.text || '';
      try {
        const j = JSON.parse(res.text || '{}');
        msg = (j.error && (j.error.message || j.error.type)) || j.message || msg;
      } catch (e) {}
      throw new Error('Embedding HTTP ' + res.status + ': ' + String(msg).slice(0, 300));
    }
    let j;
    try {
      j = res.json || JSON.parse(res.text || '{}');
    } catch (e) {
      throw new Error(this.t('embedding.notJson'));
    }
    const data = j.data || [];
    if (!data.length) throw new Error(this.t('embedding.empty'));
    data.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    return data.map((d) => d.embedding);
  }

  async buildEmbeddings(onProgress) {
    const chunks = await this.buildChunks();
    const model = this.settings.embeddingModel;
    const dims = this.embeddingDims();
    const cache = await this.loadEmbeddingCache();
    const byHash = new Map();
    if (cache && cache.model === model && cache.dims === dims && Array.isArray(cache.chunks)) {
      for (const c of cache.chunks) byHash.set(c.hash, c);
    }

    const missing = chunks.filter((c) => !byHash.has(c.hash));
    if (missing.length) {
      if (!this.embeddingNoticeShown) {
        this.embeddingNoticeShown = true;
        new Notice(this.t('notice.embeddingFirst', { count: missing.length }));
      }
      const batchSize = 48;
      for (let i = 0; i < missing.length; i += batchSize) {
        const batch = missing.slice(i, i + batchSize);
        const vectors = await this.embedTexts(batch.map((c) => c.text));
        batch.forEach((c, j) => {
          byHash.set(c.hash, {
            hash: c.hash,
            path: c.path,
            nodeId: c.nodeId,
            text: c.text,
            vec: encodeVec(vectors[j]),
          });
        });
        if (onProgress) onProgress(Math.min(i + batch.length, missing.length), missing.length);
      }
    }

    const finalChunks = chunks.map((c) => byHash.get(c.hash)).filter(Boolean);
    const changed = missing.length > 0 || !cache || finalChunks.length !== (cache.chunks || []).length;
    if (changed) {
      await this.saveEmbeddingCache({ model, dims, chunks: finalChunks });
    }

    const decoded = finalChunks.map((c) => ({
      hash: c.hash,
      path: c.path,
      nodeId: c.nodeId,
      text: c.text,
      vec: decodeVec(c.vec),
    }));
    this.embeddings = { model, dims, chunks: decoded };
    return this.embeddings;
  }

  async ensureEmbeddings(onProgress) {
    if (this.embeddingBuild) return this.embeddingBuild;
    this.embeddingBuild = this.buildEmbeddings(onProgress);
    try {
      return await this.embeddingBuild;
    } finally {
      this.embeddingBuild = null;
    }
  }

  async semanticSearch(query, limit, onProgress) {
    const emb = await this.ensureEmbeddings(onProgress);
    const qv = (await this.embedTexts([query]))[0];
    const scored = emb.chunks.map((c) => ({
      path: c.path,
      nodeId: c.nodeId,
      text: c.text,
      score: cosine(qv, c.vec),
    }));
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit);
  }

  buildTools() {
    const tools = [
      {
        type: 'function',
        function: {
          name: 'list_files',
          description: this.t('tool.listFiles.desc'),
          parameters: {
            type: 'object',
            properties: {
              folder: { type: 'string', description: this.t('tool.listFiles.folder') },
              ext: { type: 'string', description: this.t('tool.listFiles.ext') },
              limit: { type: 'integer', description: this.t('tool.listFiles.limit') },
            },
            required: [],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'search_vault',
          description: this.t('tool.search.desc'),
          parameters: {
            type: 'object',
            properties: {
              query: { type: 'string', description: this.t('tool.search.query') },
              mode: {
                type: 'string',
                enum: ['hybrid', 'keyword', 'semantic'],
                description: this.t('tool.search.mode'),
              },
              limit: { type: 'integer', description: this.t('tool.search.limit') },
            },
            required: ['query'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'read_file',
          description: this.t('tool.readFile.desc'),
          parameters: {
            type: 'object',
            properties: {
              path: { type: 'string' },
              offset: { type: 'integer', description: this.t('tool.readFile.offset') },
              max_chars: { type: 'integer', description: this.t('tool.readFile.maxChars') },
            },
            required: ['path'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'read_canvas',
          description: this.t('tool.readCanvas.desc'),
          parameters: {
            type: 'object',
            properties: {
              path: { type: 'string', description: this.t('tool.readCanvas.path') },
              node_id: { type: 'string', description: this.t('tool.readCanvas.nodeId') },
            },
            required: ['path'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'get_active_context',
          description: this.t('tool.getActive.desc'),
          parameters: { type: 'object', properties: {}, required: [] },
        },
      },
      {
        type: 'function',
        function: {
          name: 'read_image',
          description: this.t('tool.readImage.desc'),
          parameters: {
            type: 'object',
            properties: {
              path: { type: 'string', description: this.t('tool.readImage.path') },
            },
            required: ['path'],
          },
        },
      },
    ];

    if (this.settings.allowWrites !== false) {
      tools.push(
        {
          type: 'function',
          function: {
            name: 'create_card',
            description: this.t('tool.createCard.desc'),
            parameters: {
              type: 'object',
              properties: {
                canvas: { type: 'string', description: this.t('tool.createCard.canvas') },
                text: { type: 'string', description: this.t('tool.createCard.text') },
                parent_node_id: { type: 'string', description: this.t('tool.createCard.parent') },
                color: { type: 'string', description: this.t('tool.createCard.color') },
              },
              required: ['text'],
            },
          },
        },
        {
          type: 'function',
          function: {
            name: 'update_card',
            description: this.t('tool.updateCard.desc'),
            parameters: {
              type: 'object',
              properties: {
                canvas: { type: 'string', description: this.t('tool.updateCard.canvas') },
                node_id: { type: 'string', description: this.t('tool.updateCard.nodeId') },
                text: { type: 'string', description: this.t('tool.updateCard.text') },
                mode: {
                  type: 'string',
                  enum: ['replace', 'append'],
                  description: this.t('tool.updateCard.mode'),
                },
              },
              required: ['node_id', 'text'],
            },
          },
        },
        {
          type: 'function',
          function: {
            name: 'connect_nodes',
            description: this.t('tool.connect.desc'),
            parameters: {
              type: 'object',
              properties: {
                canvas: { type: 'string', description: this.t('tool.connect.canvas') },
                from_node_id: { type: 'string' },
                to_node_id: { type: 'string' },
                label: { type: 'string', description: this.t('tool.connect.label') },
              },
              required: ['from_node_id', 'to_node_id'],
            },
          },
        },
        {
          type: 'function',
          function: {
            name: 'write_note',
            description: this.t('tool.writeNote.desc'),
            parameters: {
              type: 'object',
              properties: {
                path: { type: 'string', description: this.t('tool.writeNote.path') },
                content: { type: 'string' },
                mode: {
                  type: 'string',
                  enum: ['create', 'append', 'overwrite'],
                  description: this.t('tool.writeNote.mode'),
                },
              },
              required: ['path', 'content'],
            },
          },
        }
      );
    }
    tools.push({
      type: 'function',
      function: {
        name: 'read_skill',
        description: this.t('tool.readSkill.desc'),
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string', description: this.t('tool.readSkill.name') },
          },
          required: ['name'],
        },
      },
    });
    tools.push({
      type: 'function',
      function: {
        name: 'ask_user',
        description: this.t('tool.ask.desc'),
        parameters: {
          type: 'object',
          properties: {
            questions: {
              type: 'array',
              description: this.t('tool.ask.questions'),
              items: {
                type: 'object',
                properties: {
                  header: { type: 'string', description: this.t('tool.ask.header') },
                  question: { type: 'string', description: this.t('tool.ask.question') },
                  options: {
                    type: 'array',
                    description: this.t('tool.ask.options'),
                    items: {
                      type: 'object',
                      properties: {
                        label: { type: 'string', description: this.t('tool.ask.optionLabel') },
                        description: {
                          type: 'string',
                          description: this.t('tool.ask.optionDesc'),
                        },
                      },
                      required: ['label'],
                    },
                  },
                  multiple: { type: 'boolean', description: this.t('tool.ask.multiple') },
                },
                required: ['question', 'options'],
              },
            },
          },
          required: ['questions'],
        },
      },
    });
    return tools;
  }

  async executeTool(name, argsJson, run) {
    let args = {};
    try {
      args = argsJson ? JSON.parse(argsJson) : {};
    } catch (e) {
      return this.t('tool.err.badJson', { raw: String(argsJson).slice(0, 200) });
    }
    if (
      this.settings.confirmWrites !== false &&
      ['create_card', 'update_card', 'connect_nodes', 'write_note'].includes(name)
    ) {
      const ok = await confirmDialog(this.app, {
        lang: this.lang,
        icon: 'pencil',
        title: this.t('writeConfirm.title'),
        message: this.buildWritePreview(name, args),
        confirmLabel: this.t('writeConfirm.confirm'),
        details: true,
      });
      if (!ok) return this.t('writeConfirm.cancelled');
    }
    let out;
    try {
      switch (name) {
        case 'list_files':
          out = await this.toolListFiles(args);
          break;
        case 'search_vault':
          out = await this.toolSearchVault(args);
          break;
        case 'read_file':
          out = await this.toolReadFile(args);
          break;
        case 'read_canvas':
          out = await this.toolReadCanvas(args);
          break;
        case 'get_active_context':
          out = await this.toolGetActiveContext(args);
          break;
        case 'read_image':
          out = await this.toolReadImage(args, run);
          break;
        case 'create_card':
          out = await this.toolCreateCard(args);
          break;
        case 'update_card':
          out = await this.toolUpdateCard(args);
          break;
        case 'connect_nodes':
          out = await this.toolConnectNodes(args);
          break;
        case 'write_note':
          out = await this.toolWriteNote(args);
          break;
        case 'read_skill':
          out = await this.toolReadSkill(args);
          break;
        case 'ask_user':
          out = await this.toolAskUser(args, run);
          break;
        default:
          out = this.t('tool.err.unknown', { name });
      }
    } catch (e) {
      out = 'ERROR: ' + (e && e.message ? e.message : String(e));
    }
    const maxOut = nonNegInt(this.settings.maxToolResultChars, 8000);
    const outText = String(out || '');
    return maxOut > 0 ? outText.slice(0, maxOut) : outText;
  }

  async toolReadSkill(args) {
    const query = String((args && (args.name || args.skill)) || '').trim();
    let skill = this.findSkill(query);
    if (!skill) {
      await this.loadSkills();
      skill = this.findSkill(query);
    }
    if (!skill) {
      const names = (this.skills || []).map((s) => s.name).join(', ') || '(none)';
      return this.t('tool.readSkill.notFound', { name: query || '(?)', list: names });
    }
    return this.t('tool.readSkill.header', {
      name: skill.name,
      dir: skill.dir,
      description: skill.description || '',
      body: skill.body || '',
    });
  }

  async toolAskUser(args, run) {
    const questions = normalizeQuestionArgs(args);
    if (!questions.length) return this.t('tool.err.askNoQuestions');
    if (run && run.aborted) return this.t('tool.ask.cancelled');
    const view = this.getView();
    if (!view || typeof view.askQuestions !== 'function') {
      return this.t('tool.ask.dismissed');
    }
    const answers = await view.askQuestions(questions, run);
    if (run && run.aborted) return this.t('tool.ask.cancelled');
    if (!Array.isArray(answers)) return this.t('tool.ask.dismissed');
    const pairs = answers
      .map((a) => `"${a.question}"="${a.answer}"`)
      .join(this.lang === 'zh' ? '；' : '; ');
    return this.t('tool.ask.result', { pairs });
  }

  findFile(path) {
    const f = this.app.vault.getAbstractFileByPath(normalizePath(path));
    return f instanceof TFile ? f : null;
  }

  async toolListFiles(args) {
    const folder = normalizePath(args.folder || '').replace(/\/+$/, '');
    const extRaw = String(args.ext || '').replace(/^\./, '').toLowerCase();
    const ext =
      extRaw === 'images' || extRaw === 'img'
        ? 'image'
        : extRaw === 'documents' || extRaw === 'docs'
          ? 'document'
          : extRaw;
    const imageFilter = ext === 'image';
    const docFilter = ext === 'document';
    const maxLimit = nonNegInt(this.settings.listFilesMaxLimit, 500);
    let limit = Math.max(1, parseInt(args.limit, 10) || 120);
    if (maxLimit > 0) limit = Math.min(maxLimit, limit);
    const files = this.app.vault.getFiles().filter((f) => !this.isHidden(f.path));
    const filtered = files.filter((f) => {
      if (folder && !(f.path === folder || f.path.startsWith(folder + '/'))) return false;
      if (ext) {
        const fext = f.extension.toLowerCase();
        if (imageFilter) {
          if (!ATTACH_IMAGE_EXT.has(fext)) return false;
        } else if (docFilter) {
          if (!DOC_EXT.has(fext)) return false;
        } else if (fext !== ext) {
          return false;
        }
      }
      return true;
    });
    const lines = filtered.slice(0, limit).map((f) => `${f.path} (${sizeLabel(f.stat.size)})`);
    if (filtered.length > limit) {
      lines.push(this.t('tool.list.more', { count: filtered.length - limit }));
    }
    const header = folder
      ? this.t('tool.list.headerFolder', {
          count: filtered.length,
          folder,
          lines: lines.join('\n'),
        })
      : this.t('tool.list.header', { count: filtered.length, lines: lines.join('\n') });
    return header;
  }

  queryTerms(query) {
    const q = query.toLowerCase();
    const terms = new Set([q]);
    for (const w of q.match(/[a-z0-9_]+/g) || []) terms.add(w);
    const cjk = q.replace(/[^\u4e00-\u9fff]+/g, '');
    for (let i = 0; i < cjk.length - 1; i++) terms.add(cjk.slice(i, i + 2));
    if (cjk.length === 1) terms.add(cjk);
    return [...terms].filter((t) => t && t.length >= 1).slice(0, 14);
  }

  scoreText(text, terms) {
    const hay = text.toLowerCase();
    let score = 0;
    let firstPos = -1;
    let firstLen = 0;
    for (const t of terms) {
      let pos = 0;
      let hits = 0;
      while (hits < 20) {
        const idx = hay.indexOf(t, pos);
        if (idx < 0) break;
        hits++;
        pos = idx + t.length;
        if (firstPos === -1 || idx < firstPos) {
          firstPos = idx;
          firstLen = t.length;
        }
      }
      score += hits;
    }
    return { score, pos: firstPos, len: firstLen };
  }

  snippet(text, pos, len) {
    if (pos < 0) return text.replace(/\s+/g, ' ').slice(0, 240);
    const start = Math.max(0, pos - Math.floor(len / 2));
    const end = Math.min(text.length, start + len);
    let s = text.slice(start, end).replace(/\s+/g, ' ');
    if (start > 0) s = '…' + s;
    if (end < text.length) s = s + '…';
    return s;
  }

  async keywordSearch(query, limit) {
    const terms = this.queryTerms(query);
    const files = this.app.vault.getFiles().filter((f) => !this.isHidden(f.path));
    const results = [];

    for (const f of files) {
      const ext = f.extension.toLowerCase();
      if (ext === 'canvas') {
        let raw = '';
        try {
          raw = await this.app.vault.cachedRead(f);
        } catch (e) {
          continue;
        }
        let data;
        try {
          data = JSON.parse(raw);
        } catch (e) {
          continue;
        }
        for (const n of data.nodes || []) {
          const text = n.text ? String(n.text) : '';
          if (!text) continue;
          const r = this.scoreText(text, terms);
          if (r.score > 0) {
            results.push({
              path: f.path,
              nodeId: n.id,
              score: r.score,
              snippet: this.snippet(text, r.pos, 260),
            });
          }
        }
      } else if (TEXT_EXT.has(ext)) {
        let raw = '';
        try {
          raw = await this.app.vault.cachedRead(f);
        } catch (e) {
          continue;
        }
        const text = stripImages(raw, this.lang);
        const r = this.scoreText(text, terms);
        const nameHit = terms.some((t) => f.path.toLowerCase().includes(t));
        const score = r.score + (nameHit ? 3 : 0);
        if (score > 0) {
          results.push({
            path: f.path,
            nodeId: '',
            score,
            snippet: r.pos >= 0 ? this.snippet(text, r.pos, 260) : text.replace(/\s+/g, ' ').slice(0, 200),
          });
        }
      }
    }

    results.sort((a, b) => b.score - a.score);
    return results.slice(0, limit);
  }

  async toolSearchVault(args) {
    const query = String(args.query || '').trim();
    if (!query) return this.t('tool.err.queryRequired');
    const maxResults = nonNegInt(this.settings.searchMaxResults, 20);
    let limit = Math.max(1, parseInt(args.limit, 10) || 5);
    if (maxResults > 0) limit = Math.min(maxResults, limit);
    const mode = ['hybrid', 'keyword', 'semantic'].includes(args.mode) ? args.mode : 'hybrid';

    let kw = [];
    if (mode !== 'semantic') {
      kw = await this.keywordSearch(query, Math.max(limit * 2, 10));
    }

    let sem = [];
    let semError = '';
    if (mode !== 'keyword') {
      try {
        sem = await this.semanticSearch(query, Math.max(limit * 2, 10), (done, total) => {
          const view = this.getView();
          if (view) view.setStatus(this.t('status.indexing', { done, total }));
        });
      } catch (e) {
        semError = e.message;
      }
    }

    const merged = new Map();
    const keyOf = (r) => r.path + (r.nodeId ? '#' + r.nodeId : '');
    const maxKw = Math.max(1, ...kw.map((r) => r.score));

    for (const r of kw) {
      const k = keyOf(r);
      const e = merged.get(k) || {
        path: r.path,
        nodeId: r.nodeId,
        kw: 0,
        sem: 0,
        snippet: r.snippet,
      };
      e.kw = Math.max(e.kw, r.score / maxKw);
      if (r.snippet) e.snippet = r.snippet;
      merged.set(k, e);
    }
    for (const r of sem) {
      const k = keyOf(r);
      const e = merged.get(k) || {
        path: r.path,
        nodeId: r.nodeId,
        kw: 0,
        sem: 0,
        snippet: this.snippet(r.text, 0, 260),
      };
      e.sem = Math.max(e.sem, Math.max(0, r.score));
      merged.set(k, e);
    }

    const scored = [...merged.values()].map((e) => ({
      ...e,
      combined:
        mode === 'keyword'
          ? e.kw
          : mode === 'semantic'
            ? e.sem
            : 0.5 * e.kw + 0.5 * e.sem,
    }));
    scored.sort((a, b) => b.combined - a.combined);
    const top = scored.slice(0, limit);

    if (!top.length) {
      if (semError) return this.t('tool.search.noMatchSem', { err: semError });
      return this.t('tool.search.noMatch');
    }

    const lines = top.map(
      (r, i) =>
        `${i + 1}. ${r.path}${r.nodeId ? ` [node ${r.nodeId}]` : ''} (kw ${r.kw.toFixed(2)} / sem ${r.sem.toFixed(2)})\n   ${r.snippet}`
    );
    if (semError) {
      lines.push(this.t('tool.search.semUnavailable', { err: semError }));
    }
    return lines.join('\n');
  }

  async toolReadFile(args) {
    const file = this.findFile(args.path || '');
    if (!file) return this.t('tool.err.fileNotFound', { path: args.path || '' });
    const ext = file.extension.toLowerCase();
    if (ext === 'canvas') return this.t('tool.err.useReadCanvas');
    const isDoc = DOC_EXT.has(ext);
    if (!TEXT_EXT.has(ext) && !isDoc) return this.t('tool.err.notText', { path: file.path });
    let text = '';
    let info = '';
    try {
      if (isDoc) {
        const bytes = new Uint8Array(await this.app.vault.readBinary(file));
        if (ext === 'pdf') {
          const res = await extractPdfBytes(bytes);
          if (!res.text) return this.t('tool.err.docNoText', { path: file.path });
          text = res.text;
          info = this.t('tool.readFile.infoPdf', { pages: res.totalPages });
          if (res.pagesTruncated) {
            text += this.t('tool.pdfPagesTruncated', {
              total: res.totalPages,
              shown: res.extractedPages,
            });
          }
        } else {
          const res = extractDocxBytes(bytes);
          if (!res.text) return this.t('tool.err.docNoText', { path: file.path });
          text = res.text;
          info = this.t('tool.readFile.infoWord');
        }
      } else {
        text = await this.app.vault.cachedRead(file);
        text = stripImages(text, this.lang);
      }
    } catch (e) {
      if (isDoc) {
        return this.t('tool.err.docParseFailed', {
          path: file.path,
          msg: e && e.message ? e.message : String(e),
        });
      }
      return this.t('tool.err.readFailed', { msg: e && e.message ? e.message : String(e) });
    }
    const configured = nonNegInt(this.settings.maxToolResultChars, 8000);
    const limit = configured === 0 ? Infinity : Math.max(200, configured);
    const offset = Math.max(0, parseInt(args.offset, 10) || 0);
    const requested = posInt(args.max_chars, limit);
    let cap = Math.max(1, Math.min(limit, requested));
    const build = (n) => {
      const chunk = text.slice(offset, offset + n);
      const more =
        offset + chunk.length < text.length
          ? this.t('tool.readFile.more', { offset: offset + chunk.length, total: text.length })
          : '';
      const out = isDoc
        ? this.t('tool.readFile.docHeader', {
            path: file.path,
            info,
            start: offset,
            end: offset + chunk.length,
            total: text.length,
            chunk,
            more,
          })
        : this.t('tool.readFile.header', {
            path: file.path,
            start: offset,
            end: offset + chunk.length,
            total: text.length,
            chunk,
            more,
          });
      return { chunk, out };
    };
    let built = build(cap);
    for (let i = 0; i < 4 && built.out.length > limit && built.chunk.length > 1; i++) {
      const overhead = built.out.length - built.chunk.length;
      const next = Math.max(1, Math.min(built.chunk.length - 1, limit - overhead));
      if (next >= built.chunk.length) break;
      cap = next;
      built = build(cap);
    }
    return built.out;
  }

  async toolReadCanvas(args) {
    const file = this.findFile(args.path || '');
    if (!file) return this.t('tool.err.canvasNotFound', { path: args.path || '' });
    if (file.extension.toLowerCase() !== 'canvas') {
      return this.t('tool.err.notCanvas', { path: file.path });
    }
    let data;
    try {
      data = JSON.parse(await this.app.vault.cachedRead(file));
    } catch (e) {
      return this.t('tool.err.canvasJson');
    }
    const nodes = data.nodes || [];
    const edges = data.edges || [];
    const nodeId = args.node_id ? String(args.node_id) : '';
    if (nodeId) {
      const n = nodes.find((x) => x.id === nodeId);
      if (!n) return this.t('tool.err.nodeNotFound', { id: nodeId });
      let out = this.t('tool.canvas.nodeHeader', {
        id: n.id,
        type: n.type || 'text',
        x: Math.round(n.x ?? 0),
        y: Math.round(n.y ?? 0),
      });
      if (n.color) out += ` color=${n.color}`;
      if (n.chat_role) out += ` chat_role=${n.chat_role}`;
      out += '\n';
      let body = '';
      if (n.text) body = stripImages(String(n.text), this.lang);
      else if (n.file) body = `file: ${n.file}${n.subpath ? '#' + n.subpath : ''}`;
      else if (n.url) body = `url: ${n.url}`;
      else if (n.label) body = `label: ${stripImages(String(n.label), this.lang)}`;
      const maxOut = nonNegInt(this.settings.maxToolResultChars, 8000);
      const full = out + body;
      return maxOut > 0 ? full.slice(0, maxOut) : full;
    }
    return serializeCanvasOutline(
      JSON.stringify({ nodes, edges }),
      nonNegInt(this.settings.maxToolResultChars, 8000),
      this.lang
    );
  }

  async toolReadImage(args, run) {
    const rawPath = String(args.path || '').trim();
    const file = this.findFile(rawPath);
    if (!file || this.isHidden(file.path)) {
      return this.t('tool.err.imageNotFound', { path: rawPath || '?' });
    }
    const ext = file.extension.toLowerCase();
    if (!ATTACH_IMAGE_EXT.has(ext)) {
      return this.t('tool.err.notImage', { path: file.path });
    }
    if (!run) return this.t('tool.err.imageReadFailed', { msg: 'no active run' });
    const maxImages = nonNegInt(this.settings.maxToolImages, 4);
    if (maxImages > 0 && (run.imageCount || 0) >= maxImages) {
      return this.t('tool.err.imageLimit', { count: maxImages });
    }
    const maxImageBytes = nonNegInt(this.settings.maxImageMB, 25) * 1024 * 1024;
    if (maxImageBytes > 0 && file.stat && file.stat.size > maxImageBytes) {
      return this.t('tool.err.imageTooLarge', { path: file.path });
    }
    const mimeMap = {
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      webp: 'image/webp',
      gif: 'image/gif',
      bmp: 'image/bmp',
      avif: 'image/avif',
      heic: 'image/heic',
      heif: 'image/heif',
    };
    const mime = mimeMap[ext] || 'image/png';
    try {
      const buffer = await this.app.vault.readBinary(file);
      const blob = new Blob([buffer], { type: mime });
      const prepared = await prepareImageAttachment(blob, {
        maxDim: nonNegInt(this.settings.maxImageDim, 1280),
        quality: posInt(this.settings.imageJpegQuality, 84),
      });
      if (!Array.isArray(run.images)) run.images = [];
      run.images.push({ name: file.path, ...prepared });
      run.imageCount = (run.imageCount || 0) + 1;
      return this.t('tool.image.loaded', {
        path: file.path,
        w: prepared.width,
        h: prepared.height,
      });
    } catch (e) {
      return this.t('tool.err.imageReadFailed', {
        msg: e && e.message ? e.message : String(e),
      });
    }
  }

  async toolGetActiveContext() {
    const lines = [];
    const file = this.app.workspace.getActiveFile();
    lines.push(this.t('tool.ctx.activeFile', { path: file ? file.path : this.t('tool.ctx.noFile') }));
    const activeCanvas = this.getActiveCanvasView();
    const view = activeCanvas || this.getCanvasViewForContext('');
    const path = (view && view.file && view.file.path) || this.lastCanvasPath || '';
    if (view) {
      if (!activeCanvas && path) {
        lines.push(this.t('tool.ctx.recentCanvasNotFocused', { path }));
      } else if (path) {
        lines.push(this.t('tool.ctx.currentCanvas', { path }));
      }
      const live = this.snapshotCanvasSelection(view);
      const cached = this.lastCanvasSelection;
      const source =
        live && live.items.length
          ? live
          : cached && (!path || !cached.path || cached.path === path)
            ? cached
            : null;
      if (source && source.items.length) {
        lines.push(this.t('tool.ctx.selectedNodes', { count: source.items.length }));
        for (const item of source.items) {
          const content = nodeDataText(item.data, this.lang);
          lines.push(
            `- [${item.id || ''}] ${(content || this.t('prompt.blankCard')).slice(0, 600)}`
          );
        }
      } else {
        lines.push(this.t('tool.ctx.noSelection'));
      }
    } else if (this.lastCanvasPath) {
      lines.push(this.t('tool.ctx.recentCanvasClosed', { path: this.lastCanvasPath }));
    }
    return lines.join('\n');
  }

  getCanvasViewFromLeaf(leaf) {
    if (!leaf || !leaf.view) return null;
    try {
      if (leaf.view.getViewType && leaf.view.getViewType() === 'canvas') return leaf.view;
    } catch (e) {}
    return null;
  }

  getActiveCanvasView() {
    try {
      const view = this.app.workspace.getActiveViewOfType(ItemView);
      if (view && view.getViewType && view.getViewType() === 'canvas') return view;
    } catch (e) {}
    return null;
  }

  selectionSignature(view) {
    if (!view || !view.canvas) return '';
    const sel = view.canvas.selection;
    if (!sel || typeof sel[Symbol.iterator] !== 'function') return '';
    const ids = [];
    for (const node of sel) {
      if (node) ids.push(String(node.id || ''));
    }
    if (!ids.length) return '';
    ids.sort();
    const path = (view.file && view.file.path) || '';
    return path + '|' + ids.join(',');
  }

  snapshotCanvasSelection(view) {
    if (!view || !view.canvas) return null;
    const sel = view.canvas.selection;
    if (!sel || typeof sel[Symbol.iterator] !== 'function') return null;
    const items = [];
    for (const node of sel) {
      if (!node) continue;
      let data = {};
      try {
        data = node.getData ? node.getData() : {};
      } catch (e) {}
      items.push({ id: node.id || '', data });
    }
    if (!items.length) return null;
    return {
      path: (view.file && view.file.path) || this.lastCanvasPath || '',
      sig: this.selectionSignature(view),
      items,
      at: Date.now(),
    };
  }

  rememberCanvasView(view) {
    if (!view || !view.file) return;
    const path = view.file.path || '';
    if (path) this.lastCanvasPath = path;
    const sig = this.selectionSignature(view);
    if (!sig) {
      if (this.lastCanvasSelection && this.lastCanvasSelection.path === path) {
        this.lastCanvasSelection = null;
      }
      return;
    }
    const snap = this.snapshotCanvasSelection(view);
    if (snap) this.lastCanvasSelection = snap;
  }

  syncCanvasSelection() {
    const active = this.getActiveCanvasView();
    const last = this.getValidLastCanvasLeaf();
    const view = active || (last && last.view) || null;
    if (!view) return;
    const path = (view.file && view.file.path) || '';
    const sig = this.selectionSignature(view);
    const cached = this.lastCanvasSelection;
    if (active) {
      if (!sig) {
        if (cached && cached.path === path) this.lastCanvasSelection = null;
        return;
      }
      const snap = this.snapshotCanvasSelection(view);
      if (snap) {
        this.lastCanvasSelection = snap;
        if (path) this.lastCanvasPath = path;
      }
      return;
    }
    if (!sig) return;
    if (cached && cached.sig === sig && cached.path === path) return;
    const snap = this.snapshotCanvasSelection(view);
    if (snap) {
      this.lastCanvasSelection = snap;
      if (path) this.lastCanvasPath = path;
    }
  }

  getValidLastCanvasLeaf() {
    if (!this.lastCanvasLeaf) return null;
    try {
      const leaves = this.getCanvasLeaves();
      if (leaves.includes(this.lastCanvasLeaf) && this.getCanvasViewFromLeaf(this.lastCanvasLeaf)) {
        return this.lastCanvasLeaf;
      }
    } catch (e) {}
    return null;
  }

  getCanvasViewForContext(preferredPath) {
    if (preferredPath) {
      const view = this.getCanvasView(preferredPath);
      if (view) return view;
    }
    const active = this.getActiveCanvasView();
    if (active) return active;
    const last = this.getValidLastCanvasLeaf();
    if (last && last.view) return last.view;
    if (this.lastCanvasPath) {
      const view = this.getCanvasView(this.lastCanvasPath);
      if (view) return view;
    }
    const leaves = this.getCanvasLeaves();
    for (const leaf of leaves) {
      const view = this.getCanvasViewFromLeaf(leaf);
      if (view) return view;
    }
    return null;
  }

  getCanvasLeaves() {
    return this.app.workspace.getLeavesOfType('canvas');
  }

  getCanvasLeafForPath(path) {
    const p = normalizePath(path);
    return (
      this.getCanvasLeaves().find((leaf) => {
        const view = this.getCanvasViewFromLeaf(leaf);
        return !!(view && view.file && view.file.path === p);
      }) || null
    );
  }

  getTargetCanvasLeaf(preferredPath) {
    if (preferredPath) {
      const leaf = this.getCanvasLeafForPath(preferredPath);
      if (leaf) return leaf;
    }
    const activeView = this.getActiveCanvasView();
    if (activeView && activeView.leaf) return activeView.leaf;
    const lastLeaf = this.getValidLastCanvasLeaf();
    if (lastLeaf) return lastLeaf;
    if (this.lastCanvasPath) {
      const leaf = this.getCanvasLeafForPath(this.lastCanvasPath);
      if (leaf) return leaf;
    }
    for (const leaf of this.getCanvasLeaves()) {
      if (this.getCanvasViewFromLeaf(leaf)) return leaf;
    }
    return null;
  }

  resolveCanvasPath(path) {
    if (path) return normalizePath(path);
    const leaf = this.getTargetCanvasLeaf('');
    if (leaf && leaf.view && leaf.view.file) return leaf.view.file.path;
    const f = this.app.workspace.getActiveFile();
    if (f && f.extension && f.extension.toLowerCase() === 'canvas') return f.path;
    if (this.lastCanvasPath) {
      const lf = this.app.vault.getAbstractFileByPath(this.lastCanvasPath);
      if (lf && lf.extension && lf.extension.toLowerCase() === 'canvas') return this.lastCanvasPath;
    }
    return '';
  }

  getCanvasView(path) {
    const leaf = this.getCanvasLeafForPath(path);
    return leaf && leaf.view ? leaf.view : null;
  }

  async mutateCanvas(path, mutator) {
    const view = this.getCanvasView(path);
    if (view && view.canvas) {
      const data = view.canvas.getData();
      await this.backupContent('canvas', path, JSON.stringify(data, null, '\t'));
      const res = await mutator(data);
      view.canvas.importData(data);
      if (view.canvas.requestFrame) await view.canvas.requestFrame();
      if (view.canvas.requestSave) await view.canvas.requestSave();
      return res;
    }
    const file = this.findFile(path);
    if (!file || file.extension.toLowerCase() !== 'canvas') {
      throw new Error(this.t('tool.err.canvasNotFoundSimple', { path }));
    }
    let raw = '';
    try {
      raw = await this.app.vault.read(file);
    } catch (e) {
      throw new Error(this.t('tool.err.canvasParseFailed'));
    }
    await this.backupContent('canvas', path, raw);
    let data;
    try {
      data = JSON.parse(raw);
    } catch (e) {
      throw new Error(this.t('tool.err.canvasParseFailed'));
    }
    const res = await mutator(data);
    await this.app.vault.modify(file, JSON.stringify(data, null, '\t'));
    return res;
  }

  async toolCreateCard(args) {
    const text = String(args.text || '').trim();
    if (!text) return this.t('tool.err.textRequired');
    const canvasPath = this.resolveCanvasPath(args.canvas);
    if (!canvasPath) return this.t('tool.err.noActiveCanvas');
    if (!canvasPath.toLowerCase().endsWith('.canvas')) {
      return this.t('tool.err.notCanvas', { path: canvasPath });
    }
    const parentId = args.parent_node_id ? String(args.parent_node_id) : '';
    const color = args.color ? String(args.color) : '6';
    const width = 380;
    const height = Math.max(
      120,
      Math.min(680, 90 + text.split('\n').length * 24 + Math.ceil(text.length / 42) * 24)
    );

    const res = await this.mutateCanvas(canvasPath, (data) => {
      data.nodes = data.nodes || [];
      data.edges = data.edges || [];
      let parent = null;
      if (parentId) {
        parent = data.nodes.find((n) => n.id === parentId);
        if (!parent) throw new Error(this.t('tool.err.parentNotFound', { id: parentId }));
      }
      let x;
      let top;
      if (parent) {
        x = (parent.x ?? 0) + (parent.width ?? 250) + 70;
        top = parent.y ?? 0;
      } else {
        const nodes = data.nodes;
        x = nodes.length ? Math.max(...nodes.map((n) => (n.x ?? 0) + (n.width ?? 0))) + 70 : 0;
        top = nodes.length ? Math.min(...nodes.map((n) => n.y ?? 0)) : 0;
      }
      const id = randomHex(8);
      data.nodes.push({
        id,
        type: 'text',
        text,
        x,
        y: top,
        width,
        height,
        color,
      });
      let edgeId = '';
      if (parent && args.connect !== false) {
        edgeId = randomHex(8);
        data.edges.push({
          id: edgeId,
          fromNode: parent.id,
          fromSide: 'right',
          toNode: id,
          toSide: 'left',
          toEnd: 'arrow',
        });
      }
      return { id, edgeId };
    });
    const edgeText = res.edgeId ? this.t('tool.create.edge', { parent: parentId }) : '';
    return this.t('tool.create.created', { canvas: canvasPath, id: res.id, edge: edgeText });
  }

  async toolUpdateCard(args) {
    const nodeId = String(args.node_id || '');
    if (!nodeId) return this.t('tool.err.nodeIdRequired');
    const canvasPath = this.resolveCanvasPath(args.canvas);
    if (!canvasPath) return this.t('tool.err.noActiveCanvas');
    const mode = args.mode === 'append' ? 'append' : 'replace';
    const text = String(args.text ?? '');
    const res = await this.mutateCanvas(canvasPath, (data) => {
      const node = (data.nodes || []).find((n) => n.id === nodeId);
      if (!node) throw new Error(this.t('tool.err.nodeNotFoundSimple', { id: nodeId }));
      if (mode === 'append') node.text = (node.text || '') + (node.text ? '\n' : '') + text;
      else node.text = text;
      return node.id;
    });
    return this.t('tool.update.updated', { canvas: canvasPath, node: res, mode });
  }

  async toolConnectNodes(args) {
    const from = String(args.from_node_id || '');
    const to = String(args.to_node_id || '');
    if (!from || !to) return this.t('tool.err.fromToRequired');
    const canvasPath = this.resolveCanvasPath(args.canvas);
    if (!canvasPath) return this.t('tool.err.noActiveCanvas');
    const res = await this.mutateCanvas(canvasPath, (data) => {
      data.nodes = data.nodes || [];
      data.edges = data.edges || [];
      const hasFrom = data.nodes.some((n) => n.id === from);
      const hasTo = data.nodes.some((n) => n.id === to);
      if (!hasFrom) throw new Error(this.t('tool.err.nodeNotFoundSimple', { id: from }));
      if (!hasTo) throw new Error(this.t('tool.err.nodeNotFoundSimple', { id: to }));
      const dup = data.edges.find((e) => e.fromNode === from && e.toNode === to);
      if (dup) return { id: dup.id, dup: true };
      const id = randomHex(8);
      data.edges.push({
        id,
        fromNode: from,
        fromSide: 'right',
        toNode: to,
        toSide: 'left',
        toEnd: 'arrow',
        ...(args.label ? { label: String(args.label) } : {}),
      });
      return { id, dup: false };
    });
    return res.dup
      ? this.t('tool.connect.exists', { id: res.id })
      : this.t('tool.connect.added', {
          canvas: canvasPath,
          from,
          to,
          id: res.id,
        });
  }

  async ensureFolder(path) {
    const parts = path.split('/').filter(Boolean);
    let cur = '';
    for (const part of parts) {
      cur = cur ? `${cur}/${part}` : part;
      if (!this.app.vault.getAbstractFileByPath(cur)) {
        await this.app.vault.createFolder(cur);
      }
    }
  }

  async toolWriteNote(args) {
    let p = normalizePath(args.path || '');
    if (!p) return this.t('tool.err.pathRequired');
    if (p.includes('..')) return this.t('tool.err.pathDotDot');
    if (!/\.[a-z0-9]+$/i.test(p)) p += '.md';
    const content = String(args.content ?? '');
    const mode = ['create', 'append', 'overwrite'].includes(args.mode) ? args.mode : 'create';
    const existing = this.app.vault.getAbstractFileByPath(p);

    if (existing) {
      if (existing.extension === undefined) {
        return this.t('tool.err.folderNotNote', { path: p });
      }
      if (mode === 'append') {
        if (this.settings.backupWrites !== false) {
          try {
            const old = await this.app.vault.read(existing);
            await this.backupContent('note', existing.path, old);
          } catch (e) {}
        }
        await this.app.vault.process(existing, (data) => data + content);
        return this.t('tool.note.appended', { path: p });
      }
      if (mode === 'overwrite') {
        if (this.settings.backupWrites !== false) {
          try {
            const old = await this.app.vault.read(existing);
            await this.backupContent('note', existing.path, old);
          } catch (e) {}
        }
        await this.app.vault.modify(existing, content);
        return this.t('tool.note.overwrote', { path: p });
      }
      return this.t('tool.err.exists', { path: p });
    }

    const parts = p.split('/');
    parts.pop();
    if (parts.length) await this.ensureFolder(parts.join('/'));
    await this.app.vault.create(p, content);
    return this.t('tool.note.created', { path: p });
  }

  async runAgent(payload, handlers, run) {
    const activeRun = run || this.activeRun || this.createRun();
    const messages = payload.slice();
    const maxRounds = nonNegInt(this.settings.maxToolRounds, 50);

    for (let round = 0; maxRounds === 0 || round < maxRounds; round++) {
      if (activeRun.aborted) {
        handlers.onDone(true);
        return;
      }
      let res;
      try {
        res = await this.requestOnce(messages, handlers, true, activeRun);
      } catch (e) {
        if (activeRun.aborted) {
          handlers.onDone(true);
        } else {
          handlers.onError(e);
        }
        return;
      }
      if (activeRun.aborted || res.aborted) {
        handlers.onDone(true);
        return;
      }
      if (res.toolCalls && res.toolCalls.length) {
        messages.push({
          role: 'assistant',
          content: res.content || null,
          tool_calls: res.toolCalls.map((tc) => ({
            id: tc.id,
            type: 'function',
            function: { name: tc.name, arguments: tc.args || '{}' },
          })),
        });
        for (const tc of res.toolCalls) {
          if (activeRun.aborted) {
            handlers.onDone(true);
            return;
          }
          if (handlers.onTool) {
            handlers.onTool(tc.name, tc.args || '{}', round + 1, maxRounds);
          }
          const out = await this.executeTool(tc.name, tc.args || '{}', activeRun);
          if (activeRun.aborted) {
            handlers.onDone(true);
            return;
          }
          messages.push({ role: 'tool', tool_call_id: tc.id, content: out });
        }
        if (activeRun.images && activeRun.images.length) {
          const imgs = activeRun.images.splice(0);
          const names = imgs.map((img) => img.name).join(', ');
          messages.push({
            role: 'user',
            content: [
              { type: 'text', text: this.t('tool.image.followup', { names }) },
              ...imgs.map((img) => ({ type: 'image_url', image_url: { url: img.dataUrl } })),
            ],
          });
        }
        if (res.content && res.content.trim()) handlers.onDelta('\n\n');
        continue;
      }
      handlers.onDone(false);
      return;
    }

    // Tool-call round limit reached: disable tools and force a final answer.
    if (activeRun.aborted) {
      handlers.onDone(true);
      return;
    }
    messages.push({
      role: 'user',
      content: this.t('tool.roundLimit'),
    });
    try {
      const finalRes = await this.requestOnce(messages, handlers, false, activeRun);
      if (activeRun.aborted || finalRes.aborted) {
        handlers.onDone(true);
        return;
      }
      handlers.onDone(false);
    } catch (e) {
      if (activeRun.aborted) {
        handlers.onDone(true);
      } else {
        handlers.onError(e);
      }
    }
  }

  async requestOnce(messages, handlers, allowTools = true, run = null) {
    const activeRun = run || this.activeRun;
    const base = (this.settings.baseUrl || '').replace(/\/+$/, '');
    const tools = allowTools ? this.buildTools() : [];
    const bodyObj = {
      model: this.settings.model,
      messages,
      stream: false,
      ...(tools.length ? { tools, tool_choice: 'auto' } : {}),
    };
    if (this.settings.temperature !== null && this.settings.temperature !== undefined) {
      bodyObj.temperature = this.settings.temperature;
    }
    const effort = String(this.settings.reasoningEffort || '').trim().toLowerCase();
    if (['none', 'low', 'high', 'max'].includes(effort)) {
      bodyObj.reasoning_effort = effort;
    }
    let res;
    try {
      res = await this.requestWithTimeout(
        {
          url: base + '/chat/completions',
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + this.settings.apiKey,
            'User-Agent': 'obsidian-ai-butler/1.0',
            'x-opencode-session': this.sessionId,
          },
          body: JSON.stringify(bodyObj),
          throw: false,
        },
        activeRun
      );
    } catch (e) {
      if (activeRun && activeRun.aborted) {
        return { content: '', toolCalls: [], aborted: true };
      }
      throw e instanceof Error ? e : new Error(e && e.message ? e.message : String(e));
    }
    if (activeRun && activeRun.aborted) return { content: '', toolCalls: [], aborted: true };
    if (res.status >= 400) {
      let msg = res.text || '';
      try {
        const j = JSON.parse(res.text || '{}');
        msg = (j.error && (j.error.message || j.error.type)) || j.message || msg;
      } catch (e) {}
      throw new Error('HTTP ' + res.status + ': ' + String(msg).slice(0, 400));
    }
    let j;
    try {
      j = res.json || JSON.parse(res.text || '{}');
    } catch (e) {
      throw new Error(this.t('tool.err.modelNotJson'));
    }
    if (activeRun && activeRun.aborted) return { content: '', toolCalls: [], aborted: true };
    const choice = j.choices && j.choices[0];
    const msg = (choice && choice.message) || {};
    const content = msg.content || '';
    if (content && handlers.onDelta) handlers.onDelta(content);
    const toolCalls = (msg.tool_calls || [])
      .map((tc) => ({
        id: tc.id || '',
        name: (tc.function && tc.function.name) || '',
        args: (tc.function && tc.function.arguments) || '',
      }))
      .filter((tc) => tc.name);
    return { content, toolCalls, aborted: false };
  }

  async putOnCanvas(text) {
    if (!text) return;
    const leaves = this.getCanvasLeaves().filter((l) => this.getCanvasViewFromLeaf(l));
    if (!leaves.length) {
      new Notice(this.t('notice.openCanvasForPut'));
      return;
    }
    let leaf = null;
    if (leaves.length === 1) {
      leaf = leaves[0];
    } else {
      const current = this.getTargetCanvasLeaf('');
      const ordered = current ? [current, ...leaves.filter((l) => l !== current)] : leaves;
      const choice = await choiceDialog(this.app, {
        lang: this.lang,
        title: this.t('canvasPicker.title'),
        message: this.t('canvasPicker.desc'),
        choices: ordered
          .filter((l) => l && l.view && l.view.file)
          .map((l) => ({ label: l.view.file.path, value: l })),
      });
      if (!choice) return;
      leaf = choice;
    }
    await this.putOnCanvasToLeaf(leaf, text);
  }

  async putOnCanvasToLeaf(leaf, text) {
    const view = leaf && leaf.view;
    if (!view || !view.file || view.getViewType() !== 'canvas') {
      new Notice(this.t('notice.openCanvasForPut'));
      return;
    }
    let parentId = '';
    try {
      const live = this.snapshotCanvasSelection(view);
      const cached = this.lastCanvasSelection;
      const source =
        live && live.items.length
          ? live
          : cached && cached.path === view.file.path
            ? cached
            : null;
      if (source && source.items.length === 1) parentId = source.items[0].id || '';
    } catch (e) {}
    try {
      const out = await this.toolCreateCard({
        canvas: view.file.path,
        text,
        parent_node_id: parentId || undefined,
      });
      this.lastCanvasPath = view.file.path;
      this.rememberCanvasView(view);
      new Notice(out);
      this.app.workspace.revealLeaf(leaf);
    } catch (e) {
      new Notice(this.t('notice.putCanvasFailed', { msg: e.message }));
    }
  }

  async saveAsNote(text) {
    if (!text) return;
    const folder = this.getNoteFolder();
    try {
      await this.ensureFolder(folder);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const path = `${folder}/${this.t('note.filenamePrefix')}-${stamp}.md`;
      await this.app.vault.create(path, text);
      new Notice(this.t('notice.savedNote', { path }));
    } catch (e) {
      new Notice(this.t('notice.saveNoteFailed', { msg: e.message }));
    }
  }

  async exportCurrentSession() {
    const session = this.currentSession();
    const msgs = Array.isArray(session.messages) ? session.messages : [];
    if (!msgs.length) {
      new Notice(this.t('sessions.exportEmpty'));
      return;
    }
    const title = session.title || this.t('default.title');
    const lines = [`# ${title}`, '', `_${new Date().toLocaleString()}_`, ''];
    for (const m of msgs) {
      lines.push(`## ${m.role === 'user' ? this.t('sessions.exportUser') : 'AI Butler'}`);
      lines.push('');
      lines.push(m.content || '');
      lines.push('');
    }
    const folder = this.getNoteFolder();
    try {
      await this.ensureFolder(folder);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const safeTitle = title.replace(/[\\/:*?"<>|]/g, ' ').trim().slice(0, 40) || 'chat';
      const path = `${folder}/${this.t('sessions.exportPrefix')}-${safeTitle}-${stamp}.md`;
      await this.app.vault.create(path, lines.join('\n'));
      new Notice(this.t('notice.savedNote', { path }));
    } catch (e) {
      new Notice(this.t('notice.saveNoteFailed', { msg: e.message }));
    }
  }
}

export default AiButlerPlugin;
