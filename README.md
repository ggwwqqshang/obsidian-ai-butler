# AI Butler

[English](README.md) | [简体中文](README_ZH.md)

An AI chat assistant for Obsidian that can read and write your vault and canvases through tool calls. It keeps multiple conversation sessions and uses a compact vault index instead of sending the whole vault with every request.

## Features

- **Conversation sessions** — separate histories, rename/search/export chats, switch or delete sessions, auto-titled from the first message.
- **Skills (SKILL.md folders)** — put a skill in `AI Butler/skills/<name>/SKILL.md` with `name` and `description` in YAML frontmatter. The skill list is always shown to the model, which can load a matching skill with the `read_skill` tool and follow its instructions; supporting files in the skill folder are read with `read_file`. You can also type `/` in the composer to pick a skill for that message (the chosen skill's full instructions are injected into that request). The skills folder is configurable in settings.
- **Questions for you (`ask_user`)** — when a request is ambiguous and the answer would change the approach, the model can ask 1–3 short questions in a card inside the chat: each question has clickable options (single- or multi-select) plus a box for typing your own answer. Submitting sends the answers back to the model so it can continue; skipping tells it to proceed without them.
- **Knowledge base tools** — the model looks things up on demand instead of receiving the entire vault:
  - `list_files`, `search_vault`, `read_file`, `read_canvas`, `read_image`, `get_active_context`, `read_skill`, `ask_user`
  - `read_file` reads plain text, text-based PDF, and Word (`.docx`/`.docm`) documents; canvas and image files use `read_canvas` / `read_image`
  - `create_card`, `update_card`, `connect_nodes`, `write_note` (can be disabled in settings)
- **PDF & Word documents** — attach a PDF (text-based) or Word `.docx`/`.docm` from the device, or let the model read one in the vault with `read_file`; text is extracted locally with bundled PDF.js (`unpdf`) and `fflate`. Legacy `.doc` is not supported (save as `.docx` or PDF); scanned/image-only PDFs have no extractable text and are reported as such instead of being OCR'd.
- **Attachments & vault images** — use the paperclip button in the composer to pick text files (MD, TXT, JSON, CSV, SRT, code, etc.), PDF/Word documents, or images (PNG, JPEG, WebP, GIF, BMP, AVIF, and HEIC/HEIF when the device can decode them) from your device, including files outside the vault. Text/PDF/Word content is added to the prompt (up to 80,000 characters per attachment, 6 attachments per message); images are compressed/resized and sent as OpenAI-compatible `image_url` content, so the configured model must support vision. The model can also read images already in the vault by itself: it calls `list_files(ext="image")` and `read_image(path)`, and the plugin attaches the image to the next model turn (up to 4 images per answer).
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
