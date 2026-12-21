# AI Butler

An AI chat assistant for Obsidian that can read and write your vault and canvases through tool calls. It keeps multiple conversation sessions and uses a compact vault index instead of sending the whole vault with every request.

## Features

- **Conversation sessions** — separate histories, switch/delete sessions, auto-titled from the first message.
- **Knowledge base tools** — the model looks things up on demand instead of receiving the entire vault:
  - `list_files`, `search_vault`, `read_file`, `read_canvas`, `get_active_context`
  - `create_card`, `update_card`, `connect_nodes`, `write_note` (can be disabled in settings)
- **Hybrid search** — keyword search plus semantic search over notes and canvas nodes, with embeddings from any OpenAI-compatible endpoint.
- **Canvas aware** — reads canvas nodes and edges, places answers on the active canvas, and can create or connect cards.
- **English & Chinese UI** — follows Obsidian's language automatically by default, with a manual override in settings. The interface, built-in system prompt, tool descriptions, and dialogs are localized.
- **Mobile friendly** — works on desktop and Obsidian mobile/tablet using Obsidian's `requestUrl`; no Node.js APIs. On mobile the header becomes a labeled touch toolbar and all actions use large touch targets.
- **Polished in-app dialogs** — settings open in a plugin dialog, and clearing a session or deleting sessions/messages uses a styled confirmation dialog instead of the browser prompt.
- **Bring your own provider** — defaults to an OpenAI-compatible endpoint (OpenCode Go) and can be pointed at any compatible API.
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
| Embedding Base URL | `https://opencode.ai/inference/go/openai/v1` |
| Embedding model | `qwen3-embedding-8b` |
| Embedding dimensions | `1024` |
| Embedding API Key | leave empty to reuse the API key |

Any OpenAI-compatible chat and embeddings provider can be used. If semantic search is unavailable, keyword search still works.

By default the plugin follows Obsidian's interface language (Chinese or English; other languages fall back to English). You can override it at **Settings → AI Butler → Language**.

## Usage

- Open the **AI Butler** view from the ribbon icon, or run **AI Butler: 打开 AI Butler** from the command palette.
- Type a question and press `Enter` (desktop) or the send button. `Shift+Enter` inserts a new line.
- Quick actions: **Summary of current canvas**, **Explain selected card**, **Vault overview**.
- The header has **session list**, **new session**, **clear current session**, and **settings**. On mobile/tablet these are shown as a labeled four-button touch toolbar. On mobile/tablet, canvas quick actions remember the last canvas and its selected card even when the sidebar has focus.
- Reply actions: **Copy**, **Put on canvas**, **Save as note**, **Regenerate**, **Delete**.
- On mobile, `Enter` inserts a new line; use the labeled **Send** button.
- Clearing a session and deleting a session or message ask for confirmation in a styled dialog.

## Network and privacy

- The plugin sends requests only to the Base URLs configured in its settings (chat and embeddings).
- Depending on your question, context sent to the chat provider can include the active file path, the compact vault directory index, tool results (file text, canvas nodes/edges, selected card text), and your conversation history.
- Embedding requests send chunked vault text to the configured embedding endpoint to build the semantic index.
- No telemetry, analytics, or third-party servers are used. API keys and settings are stored locally in the plugin's `data.json`; the embeddings cache is stored in the plugin folder. If you sync your vault, exclude or protect these files as appropriate.

## Development

The plugin is plain JavaScript in `main.js` (no build step). Files:

- `main.js` — plugin source
- `manifest.json` — plugin manifest
- `styles.css` — styles
- `versions.json` — minimum app version mapping

## License

MIT
