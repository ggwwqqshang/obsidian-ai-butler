# AI Butler

[English](#ai-butler) | [简体中文](#中文说明)

An AI chat assistant for Obsidian that can read and write your vault and canvases through tool calls. It keeps multiple conversation sessions and uses a compact vault index instead of sending the whole vault with every request.

## Features

- **Conversation sessions** — separate histories, rename/search/export chats, switch or delete sessions, auto-titled from the first message.
- **Skills (SKILL.md folders)** — put a skill in `AI Butler/skills/<name>/SKILL.md` with `name` and `description` in YAML frontmatter. The skill list is always shown to the model, which can load a matching skill with the `read_skill` tool and follow its instructions; supporting files in the skill folder are read with `read_file`. You can also type `/` in the composer to pick a skill for that message (the chosen skill's full instructions are injected into that request). The skills folder is configurable in settings.
- **Questions for you (`ask_user`)** — when a request is ambiguous and the answer would change the approach, the model can ask 1–3 short questions in a card inside the chat: each question has clickable options (single- or multi-select) plus a box for typing your own answer. Submitting sends the answers back to the model so it can continue; skipping tells it to proceed without them.
- **Knowledge base tools** — the model looks things up on demand instead of receiving the entire vault:
  - `list_files`, `search_vault`, `read_file`, `read_canvas`, `read_image`, `get_active_context`, `read_skill`, `ask_user`
  - `read_file` reads plain text, text-based PDF, and Word (`.docx`/`.docm`) documents; canvas and image files use `read_canvas` / `read_image`
  - `create_card`, `update_card`, `connect_nodes`, `write_note` (can be disabled in settings)
- **PDF & Word documents** — attach a PDF (text-based) or Word `.docx`/`.docm` from the device, or let the model read one in the vault with `read_file`; text is extracted locally with bundled PDF.js (`unpdf`) and `fflate`. All pages of a PDF are extracted; there is no page-count, character, or document-size cap. Legacy `.doc` is not supported (save as `.docx` or PDF); scanned/image-only PDFs have no extractable text and are reported as such instead of being OCR'd.
- **Attachments & vault images** — use the paperclip button in the composer to pick text files (MD, TXT, JSON, CSV, SRT, code, etc.), PDF/Word documents, or images (PNG, JPEG, WebP, GIF, BMP, AVIF, and HEIC/HEIF when the device can decode them) from your device, including files outside the vault. Plain-text attachments are added up to 80,000 characters each, and PDF/Word documents are added in full (6 attachments per message); images are compressed/resized and sent as OpenAI-compatible `image_url` content, so the configured model must support vision. The model can also read images already in the vault by itself: it calls `list_files(ext="image")` and `read_image(path)`, and the plugin attaches the image to the next model turn (up to 4 images per answer).
- **Optional write safety** — confirm AI-initiated writes with a preview dialog, and automatically back up existing notes/canvases to the plugin's `backups` folder before modifying them. Both options can be toggled in settings.
- **Hybrid search** — keyword search plus semantic search over notes and canvas nodes, with embeddings from any OpenAI-compatible endpoint.
- **Canvas aware** — reads canvas nodes and edges, places answers on the active canvas (with a picker when multiple canvases are open), and can create or connect cards.
- **Large vault friendly** — when the text/canvas list gets large, the vault index groups paths by folder with counts instead of listing every file, without omitting any folder; the model can drill down with `list_files` or `search_vault`.
- **English & Chinese UI** — follows Obsidian's language automatically by default, with a manual override in settings. The interface, built-in system prompt, tool descriptions, and dialogs are localized.
- **Mobile friendly** — works on desktop and Obsidian mobile/tablet using Obsidian's `requestUrl`; no Node.js APIs. On mobile the header becomes a labeled touch toolbar, all actions use large touch targets, and Stop recovers immediately even when a request is still pending.
- **Timeouts & retry** — API requests time out after a configurable duration; failed requests show an inline error bubble with a Retry button.
- **Polished in-app dialogs** — settings open in a plugin dialog, and clearing a session or deleting sessions/messages uses a styled confirmation dialog instead of the browser prompt.
- **Bring your own provider** — defaults to an OpenAI-compatible endpoint (OpenCode Go) and can be pointed at any compatible API. A **Test connection** button checks chat and embeddings.
- **Actions on replies** — copy, put on canvas, save as note, regenerate, delete.

## Installation

Install **AI Butler** from **Settings → Community plugins → Browse**, then enable it.

## Setup

Open **Settings → AI Butler** and fill in:

| Setting | Example |
| --- | --- |
| Language | Auto (follow Obsidian), 中文, or English |
| Base URL | `https://opencode.ai/zen/go/v1` |
| API Key | your provider key |
| Model | `deepseek-v4.1-flash` |
| Thinking effort | Default (not sent), Off (`none`), Low (`low`), High (`high`), Max (`max`); sent as `reasoning_effort` |
| Confirm before writing | on by default; shows a preview dialog before AI-initiated writes |
| Back up before modifying | on by default; backs up existing notes/canvases to the plugin `backups` folder |
| Save-as-note folder | `AI Butler` (configurable) |
| Skills folder | `AI Butler/skills` (configurable; one subfolder per skill with `SKILL.md`) |
| Request timeout (seconds) | `120` |
| Embedding Base URL | `https://opencode.ai/inference/go/openai/v1` |
| Embedding model | `qwen3-embedding-8b` |
| Embedding dimensions | `1024` |
| Embedding API Key | leave empty to reuse the API key |

Any OpenAI-compatible chat and embeddings provider can be used. If semantic search is unavailable, keyword search still works. Use **Test connection** in settings to verify both endpoints.

By default the plugin follows Obsidian's interface language (Chinese or English; other languages fall back to English). You can override it at **Settings → AI Butler → Language**.

### Limits and presets

**Settings → AI Butler → Limits & presets** offers four one-click presets: **Low / Medium / High / Unlimited** (editing any field switches the label to Custom). Every limit is a plain non-negative number you can also set individually; **0 means unlimited** for that item. Two exceptions stay positive: image JPEG quality is 1–100, and request timeout is always set (at least 1 second; the Unlimited preset uses 600 seconds):

- Max attachments per message, plain-text attachment size (MB) and character limit, image size (MB), image max dimension (px), JPEG quality (1–100), max images read per answer
- Max tool-result characters, history messages, tool-call rounds, request timeout (seconds)
- Messages saved per chat, `search_vault` max results, `list_files` max files

PDF and Word documents are always read in full — no page, character or size limit. PDFs must contain extractable text (no OCR for scanned pages).

## Usage

- Open the **AI Butler** view from the ribbon icon, or run **AI Butler: 打开 AI Butler** from the command palette.
- Type a question and press `Enter` (desktop) or the send button. `Shift+Enter` inserts a new line.
- Type `/` at the start of the message to open the skill picker (type to filter, `↑`/`↓` to move, `Enter`/`Tab` or click to insert). The model can also pick a matching skill on its own via `read_skill`.
- When the model uses `ask_user`, a question card appears in the chat: pick options or type your own answers, then submit (or skip).
- Click the **paperclip** button to attach text files, PDF/Word documents, or images from the device (including files outside the vault). Attached text/PDF/Word content is included as context; attached images require a vision-capable model. You can send an image with a question, ask a follow-up, regenerate with the same attachments, or send an image-only message.
- To ask about a PDF or Word document already in the vault, mention its file name or ask what is in a folder; the model can list documents with `list_files(ext="document")` and read them with `read_file`. For images it can call `list_files(ext="image")` and `read_image(path)` to view them, provided the configured model supports vision.
- Quick actions: **Summary of current canvas**, **Explain selected card**, **Vault overview**.
- The header has **session list**, **new session**, **clear current session**, and **settings**. On mobile/tablet these are shown as a labeled four-button touch toolbar. On mobile/tablet, canvas quick actions remember the last canvas and its selected card even when the sidebar has focus.
- Session list supports live search, renaming a chat, and exporting the current chat to Markdown.
- Reply actions: **Copy**, **Put on canvas**, **Save as note**, **Regenerate**, **Delete**. If multiple canvases are open, **Put on canvas** asks which one to use.
- On mobile, `Enter` inserts a new line; use the labeled **Send** button. While generating, **Stop** restores the UI immediately.
- Clearing a session and deleting a session or message ask for confirmation in a styled dialog. Failed requests show an inline error bubble with **Retry**.

## Network and privacy

- The plugin sends requests only to the Base URLs configured in its settings (chat and embeddings).
- Depending on your question, context sent to the chat provider can include the active file path, the compact vault directory index, tool results (file text, canvas nodes/edges, selected card text), attached files/images you explicitly pick, and your conversation history.
- Embedding requests send chunked vault text to the configured embedding endpoint to build the semantic index.
- No telemetry, analytics, or third-party servers are used. API keys and settings are stored locally in the plugin's `data.json`; embeddings cache and optional write backups are stored in the plugin folder. If you sync your vault, exclude or protect these files as appropriate.

## Development

Source lives in `src/main.js`; the repository root `main.js` is the release artifact produced by the build script (bundled with esbuild; dependencies are pinned in `package-lock.json`):

```bash
npm ci
npm run build   # regenerate main.js from src/main.js
npm test        # check i18n key and placeholder parity
```

Files:

- `src/main.js` — plugin source
- `main.js` — built release artifact loaded by Obsidian
- `styles.css` — styles
- `manifest.json` — plugin manifest
- `versions.json` — minimum app version mapping
- `package.json`, `package-lock.json` — build/test scripts and pinned dependencies
- `scripts/build.mjs`, `scripts/check-i18n.mjs` — local build and checks
- `.github/workflows/release.yml` — tag-triggered release workflow with build provenance attestations

Third-party libraries bundled into `main.js` (see their licenses in the respective packages): `unpdf` (MIT, includes a serverless build of Mozilla PDF.js, Apache-2.0), `fflate` (MIT).

## License

MIT

---

<a id="中文说明"></a>

# 中文说明

## 功能

- **对话会话** — 各自独立的历史记录；重命名/搜索/导出对话，切换或删除会话，首条消息自动命名。
- **Skills（SKILL.md 文件夹）** — 把技能放在 `AI Butler/skills/<name>/SKILL.md`，在 YAML frontmatter 中写 `name` 和 `description`。技能清单会一直展示给模型，模型可以用 `read_skill` 工具加载匹配的技能并按其指令执行；技能文件夹里的参考文件用 `read_file` 读取。也可以在输入框开头输入 `/` 为这条消息选择技能（所选技能的完整指令会注入该次请求）。技能目录可在设置中修改。
- **向你提问（`ask_user`）** — 当需求含糊且答案会影响做法时，模型可以在聊天里弹出卡片提出 1–3 个简短问题：每题有可点击选项（单选或多选），也有输入框可填写自己的回答。提交后答案回传给模型继续；跳过则让模型不带答案继续。
- **知识库工具** — 模型按需查询，而不是每次接收整个仓库：
  - `list_files`、`search_vault`、`read_file`、`read_canvas`、`read_image`、`get_active_context`、`read_skill`、`ask_user`
  - `read_file` 可读纯文本、文本型 PDF 和 Word（`.docx`/`.docm`）文档；画布与图片分别用 `read_canvas` / `read_image`
  - `create_card`、`update_card`、`connect_nodes`、`write_note`（可在设置中关闭）
- **PDF 与 Word 文档** — 可用附件按钮从设备添加文本型 PDF 或 Word `.docx`/`.docm`，也可让模型用 `read_file` 读取仓库里的文档；文本在本地用内置的 PDF.js（`unpdf`）与 `fflate` 提取。PDF 会提取全部页面，不限制页数、字符数或文件大小。不支持旧版 `.doc`（请另存为 `.docx` 或 PDF）；扫描件/纯图片 PDF 没有可提取文本，会直接说明而不做 OCR。
- **附件与仓库图片** — 用输入框的回形针按钮选择设备上的文本文件（MD、TXT、JSON、CSV、SRT、代码等）、PDF/Word 文档或图片（PNG、JPEG、WebP、GIF、BMP、AVIF，以及设备能解码的 HEIC/HEIF），包括仓库外的文件。纯文本附件每个最多 80,000 字符，PDF/Word 文档全文加入（每条消息最多 6 个附件）；图片会压缩/缩放后以 OpenAI 兼容的 `image_url` 内容发送，因此所选模型需支持视觉。模型也可以自己读取仓库里的图片：调用 `list_files(ext="image")` 和 `read_image(path)`，插件会把图片附到下一条模型消息（每次回答最多 4 张）。
- **可选的写入保护** — AI 发起写入前弹出预览确认框，修改现有笔记/画布前自动备份到插件的 `backups` 文件夹。两项均可在设置中开关。
- **混合检索** — 对笔记和画布节点做关键词 + 语义检索，embedding 可接任意 OpenAI 兼容接口。
- **感知画布** — 读取画布节点与连线，把回答放到当前画布（多个画布时弹出选择），也能创建或连接卡片。
- **大仓库友好** — 文本/画布列表很大时，仓库索引会按文件夹分组并显示数量而不是逐文件列出，不遗漏任何目录；模型可用 `list_files` 或 `search_vault` 进一步定位。
- **中英文界面** — 默认跟随 Obsidian 语言，也可在设置中手动切换。界面、内置系统提示词、工具描述与对话框均已本地化。
- **移动端友好** — 桌面端与 Obsidian 手机/平板都能用，基于 Obsidian 的 `requestUrl`，不使用 Node.js API。移动端顶栏变为带文字的触控工具栏，所有操作使用大触控目标；请求进行中点停止可立即恢复。
- **超时与重试** — API 请求可按配置的超时时间中断；失败时在对话中显示错误气泡和「重试」按钮。
- **应用内对话框** — 设置以插件对话框打开，清空会话、删除会话/消息使用统一的确认对话框而不是浏览器弹窗。
- **自带模型服务** — 默认使用 OpenAI 兼容接口（OpenCode Go），可指向任意兼容 API。设置里的「测试连接」按钮同时检查聊天与 Embedding。
- **回答操作** — 复制、放到画布、存为笔记、重新生成、删除。

## 安装

在 **设置 → 第三方插件（社区插件） → 浏览** 中搜索 **AI Butler** 并安装，然后启用。

## 配置

打开 **设置 → AI Butler** 填写：

| 设置 | 示例 |
| --- | --- |
| 语言 | 自动（跟随 Obsidian）、中文或 English |
| Base URL | `https://opencode.ai/zen/go/v1` |
| API Key | 你的服务商 key |
| 模型 | `deepseek-v4.1-flash` |
| 思考强度 | 默认（不发送）、关闭（`none`）、低（`low`）、高（`high`）、最大（`max`）；通过 `reasoning_effort` 发送 |
| 写入前确认 | 默认开启；AI 发起写入前弹出预览确认框 |
| 修改前自动备份 | 默认开启；修改前把现有笔记/画布备份到插件 `backups` 文件夹 |
| 存为笔记目录 | `AI Butler`（可改） |
| Skills 目录 | `AI Butler/skills`（可改；每个技能一个子文件夹，内含 `SKILL.md`） |
| 请求超时（秒） | `120` |
| Embedding Base URL | `https://opencode.ai/inference/go/openai/v1` |
| Embedding 模型 | `qwen3-embedding-8b` |
| Embedding 维度 | `1024` |
| Embedding API Key | 留空则复用上面的 API Key |

任意 OpenAI 兼容的聊天与 Embedding 服务都可用。语义检索不可用时关键词检索仍可工作。可用设置里的「测试连接」验证两个接口。

默认跟随 Obsidian 界面语言（中文或英文，其他语言回退为英文），可在 **设置 → AI Butler → 语言** 中覆盖。

### 限制与预设

**设置 → AI Butler → 限制与预设** 提供四个一键预设：**低 / 中 / 高 / 无限制**（单独修改任意一项后自动变为「自定义」）。每一项限制同时也是可直接填写的数字，**填 0 表示该项无限制**；两项例外：JPEG 质量为 1–100，请求超时始终要设（至少 1 秒，「无限制」预设里为 600 秒）：

- 每条消息最多附件数、纯文本附件大小（MB）与字符上限、图片大小（MB）、图片最长边（px）、JPEG 质量（1–100）、单次回答最多读图张数
- 单次工具结果字符上限、历史消息条数、工具调用轮数、请求超时（秒）
- 每个会话保存消息数、`search_vault` 最多返回条数、`list_files` 最多返回文件数

PDF 与 Word 文档始终完整读取——不限页数、字符数或文件大小。PDF 需含可提取文本（扫描件不做 OCR）。

## 使用

- 从左侧功能区图标打开 **AI Butler** 视图，或在命令面板运行 **AI Butler: 打开 AI Butler**。
- 输入问题后按 `Enter`（桌面端）或点发送按钮；`Shift+Enter` 换行。
- 在消息开头输入 `/` 打开技能选择器（继续输入过滤，`↑`/`↓` 移动，`Enter`/`Tab` 或点击插入）。模型也可以自行通过 `read_skill` 选择匹配的技能。
- 模型调用 `ask_user` 时，聊天区会出现提问卡片：选择选项或填写自己的回答，然后提交（或跳过）。
- 点 **回形针** 按钮从设备添加文本文件、PDF/Word 文档或图片（包括仓库外的文件）。文本/PDF/Word 内容会作为上下文；图片需要模型支持视觉。可以图文一起发、继续追问、带相同附件重新生成，也可以只发图片。
- 想询问仓库里已有的 PDF/Word 文档，直接提文件名或问某个文件夹里有什么；模型可用 `list_files(ext="document")` 列出并用 `read_file` 读取。图片则可用 `list_files(ext="image")` 和 `read_image(path)` 查看，前提是模型支持视觉。
- 快捷操作：**总结当前画布**、**解释选中卡片**、**全局盘点**。
- 顶栏有 **会话**、**新会话**、**清空**、**设置**；移动端显示为带文字的四个触控按钮。移动端上，画布快捷操作即使侧栏获得焦点也会记住上一个画布及其选中卡片。
- 会话列表支持实时搜索、重命名会话、把当前会话导出为 Markdown。
- 回答操作：**复制**、**放到画布**、**存为笔记**、**重新生成**、**删除**。打开了多个画布时，「放到画布」会询问目标。
- 移动端 `Enter` 换行，用带文字的 **发送** 按钮；生成中点 **停止** 会立即恢复界面。
- 清空会话、删除会话或消息前有确认对话框；失败的请求显示错误气泡和 **重试**。

## 网络与隐私

- 插件只向设置里的 Base URL（聊天与 Embedding）发送请求。
- 视问题而定，发给聊天服务商的上下文可能包含：当前活动文件路径、精简的仓库目录索引、工具结果（文件文本、画布节点/连线、选中卡片文字）、你主动选择的附件/图片，以及对话历史。
- Embedding 请求会把分块的仓库文本发给配置的 Embedding 接口以建立语义索引。
- 不使用遥测、分析或第三方服务器。API Key 与设置保存在插件本地 `data.json`；Embedding 缓存和可选的写入备份保存在插件文件夹。若同步仓库，请适当排除或保护这些文件。

## 开发

源码位于 `src/main.js`；仓库根目录的 `main.js` 是构建脚本生成的发布产物（用 esbuild 打包，依赖锁定在 `package-lock.json`）：

```bash
npm ci
npm run build   # 从 src/main.js 重新生成 main.js
npm test        # 检查 i18n 键与占位符一致性
```

文件：

- `src/main.js` — 插件源码
- `main.js` — Obsidian 加载的构建产物
- `styles.css` — 样式
- `manifest.json` — 插件清单
- `versions.json` — 最低应用版本映射
- `package.json`、`package-lock.json` — 构建/测试脚本与锁定依赖
- `scripts/build.mjs`、`scripts/check-i18n.mjs` — 本地构建与检查
- `.github/workflows/release.yml` — tag 触发的发布工作流，含构建来源证明

打包进 `main.js` 的第三方库（许可证见各自包）：`unpdf`（MIT，内含 Mozilla PDF.js 的 serverless 构建，Apache-2.0）、`fflate`（MIT）。

## 许可证

MIT
