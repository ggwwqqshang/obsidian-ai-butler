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

const DEFAULT_SYSTEM = `你是这个 Obsidian 仓库的 AI Butler。
你能看到一份仓库目录索引，并且可以调用工具访问仓库：list_files、search_vault、read_file、read_canvas、get_active_context。
search_vault 支持 hybrid（关键词+语义）、keyword、semantic 三种模式；找概念时优先用 hybrid 或 semantic。
回答前先用工具查证，不要凭记忆猜仓库内容；引用时写明文件路径或卡片文字。
用户问画布时，用 read_canvas 看节点与连线；需要某个节点的全文时，用 read_canvas 并传 node_id。
如果用户明确要求你修改仓库，你可以调用写工具：create_card、update_card、connect_nodes、write_note；写入前确认用户意图，写入后在回答里说明改了哪个文件或哪张卡。
先直接回答当前问题，再给最多 3 条值得注意的补充，不要长篇跑题。
用中文回答，除非用户用其他语言。`;

const DEFAULT_SETTINGS = {
  baseUrl: 'https://opencode.ai/zen/go/v1',
  apiKey: '',
  model: 'deepseek-v4.1-flash',
  systemPrompt: DEFAULT_SYSTEM,
  maxToolRounds: 50,
  maxToolResultChars: 8000,
  maxHistory: 40,
  temperature: null,
  openOnStartup: true,
  embeddingBaseUrl: 'https://opencode.ai/inference/go/openai/v1',
  embeddingModel: 'qwen3-embedding-8b',
  embeddingApiKey: '',
  embeddingDimensions: 1024,
  allowWrites: true,
};

function estTokens(s) {
  let cjk = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0x4e00 && c <= 0x9fff) cjk++;
  }
  return cjk + Math.ceil((s.length - cjk) / 4);
}

function stripImages(s) {
  return s.replace(/data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/g, '[图片数据]');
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

function nodeDataText(data) {
  const d = data || {};
  let content = d.text ? stripImages(String(d.text)) : '';
  if (!content && d.file) content = `file: ${d.file}${d.subpath ? '#' + d.subpath : ''}`;
  if (!content && d.url) content = `url: ${d.url}`;
  if (!content && d.label) content = `label: ${stripImages(String(d.label))}`;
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

function serializeCanvasOutline(raw, maxChars) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    return stripImages(raw).slice(0, maxChars);
  }
  const nodes = data.nodes || [];
  const edges = data.edges || [];
  const lines = [`${nodes.length} 个节点，${edges.length} 条连线`];
  for (const n of nodes) {
    let text = '';
    if (n.text) text = stripImages(String(n.text)).replace(/\s+/g, ' ').slice(0, 180);
    else if (n.file) text = `file=${n.file}`;
    else if (n.url) text = `url=${n.url}`;
    else if (n.label) text = `label=${stripImages(String(n.label))}`;
    lines.push(
      `- [${n.id}] ${n.type || 'text'} @(${Math.round(n.x ?? 0)},${Math.round(n.y ?? 0)})` +
        (n.color ? ` color=${n.color}` : '') +
        (n.chat_role ? ` chat_role=${n.chat_role}` : '') +
        `: ${text}`
    );
  }
  if (edges.length) {
    lines.push('连线：');
    for (const e of edges) {
      lines.push(
        `- ${e.fromNode} → ${e.toNode}` + (e.label ? ` (${stripImages(String(e.label))})` : '')
      );
    }
  }
  let out = lines.join('\n');
  if (out.length > maxChars) out = out.slice(0, maxChars) + '\n…[概览已截断，可对具体节点用 node_id 读取]';
  return out;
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
  }

  getViewType() {
    return VIEW_TYPE;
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
    this.badgeEl = titles.createDiv({ cls: 'ai-butler-badge', text: '正在读取目录…' });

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
    this.sessionBtn = addHeaderButton('messages-square', '会话', '会话列表', () =>
      this.toggleSessions()
    );
    this.sessionBtn.setAttr('aria-expanded', 'false');
    addHeaderButton('plus', '新会话', '新会话', () => this.newSession());
    addHeaderButton('eraser', '清空', '清空当前会话', () => this.clearChat());
    addHeaderButton('settings', '设置', '设置', () => this.openSettings());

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
    addQuick('layout-dashboard', '总结当前画布', () => this.summarizeCanvas());
    addQuick('sparkles', '解释选中卡片', () => this.explainSelection());
    addQuick('list', '全局盘点', () =>
      this.sendText('请通读整个仓库：列出主要主题、它们之间的关系、重复或矛盾的地方，以及最应该补上的缺口。')
    );

    const composer = root.createDiv({ cls: 'ai-butler-composer' });
    const inputWrap = composer.createDiv({ cls: 'ai-butler-input-wrap' });
    this.inputEl = inputWrap.createEl('textarea', { cls: 'ai-butler-input' });
    this.inputEl.placeholder = '问点什么…';
    this.inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !Platform.isMobile) {
        e.preventDefault();
        this.onSend();
      }
    });

    this.sendBtn = inputWrap.createEl('button', { cls: 'ai-butler-sendbtn' });
    this.sendBtn.type = 'button';
    this.updateSendButton(false);

    const statusRow = composer.createDiv({ cls: 'ai-butler-statusbar' });
    this.statusEl = statusRow.createSpan({ cls: 'ai-butler-status' });
    statusRow.createSpan({
      cls: 'ai-butler-hint',
      text: Platform.isMobile ? '点右下角发送' : 'Enter 发送 · Shift+Enter 换行',
    });
    this.refreshSessionsPanel();
  }

  setSessionsOpen(open) {
    this.sessionsOpen = !!open;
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
      new Notice('打开设置失败：' + (e && e.message ? e.message : String(e)));
    }
  }

  renderSessionsPanel() {
    const box = this.sessionWrap;
    if (!box) return;
    box.empty();
    if (!this.sessionsOpen) return;
    const plugin = this.plugin;
    const head = box.createDiv({ cls: 'ai-butler-sessions-head' });
    head.createSpan({ cls: 'ai-butler-ctx-title', text: '会话' });
    const add = head.createEl('button', { cls: 'ai-butler-ctx-btn', text: '+ 新会话' });
    add.type = 'button';
    add.onclick = () => this.newSession();
    const collapse = head.createEl('button', { cls: 'ai-butler-ctx-collapse', text: '收起' });
    collapse.type = 'button';
    collapse.onclick = () => this.toggleSessions();

    const body = box.createDiv({ cls: 'ai-butler-sessions-body' });
    const sessions = plugin.sessions
      .slice()
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    for (const s of sessions) {
      const row = body.createDiv({
        cls: 'ai-butler-session' + (s.id === plugin.activeSessionId ? ' is-active' : ''),
      });
      const main = row.createEl('button', { cls: 'ai-butler-session-main' });
      main.type = 'button';
      main.setAttr('aria-label', `切换到会话：${s.title || '新会话'}`);
      main.createSpan({ cls: 'ai-butler-session-name', text: s.title || '新会话' });
      main.createSpan({
        cls: 'ai-butler-session-meta',
        text: `${(s.messages || []).length} 条 · ${this.formatTime(s.updatedAt)}`,
      });
      main.onclick = () => this.switchSession(s.id);
      const del = row.createEl('button', { cls: 'ai-butler-session-del' });
      del.type = 'button';
      del.title = '删除会话';
      del.setAttr('aria-label', `删除会话：${s.title || '新会话'}`);
      const delIcon = del.createSpan({ cls: 'ai-butler-session-del-icon' });
      setIcon(delIcon, 'trash-2');
      del.createSpan({ cls: 'ai-butler-session-del-label', text: '删除' });
      del.onclick = (e) => {
        e.stopPropagation();
        this.deleteSession(s.id);
      };
    }
  }

  formatTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  newSession() {
    if (this.busy) {
      new Notice('正在生成中，先停止再试。');
      return;
    }
    this.plugin.createSession('新会话');
    this.plugin.saveAll();
    this.setSessionsOpen(false);
    this.renderMessages();
    this.setStatus('');
  }

  switchSession(id) {
    if (this.busy) {
      new Notice('正在生成中，先停止再试。');
      return;
    }
    if (id === this.plugin.activeSessionId) {
      this.setSessionsOpen(false);
      return;
    }
    this.plugin.activeSessionId = id;
    this.plugin.saveAll();
    this.setSessionsOpen(false);
    this.renderMessages();
    this.setStatus('');
  }

  async deleteSession(id) {
    if (this.busy) {
      new Notice('正在生成中，先停止再试。');
      return;
    }
    const target = this.plugin.sessions.find((s) => s.id === id);
    if (!target) return;
    const count = Array.isArray(target.messages) ? target.messages.length : 0;
    const ok = await confirmDialog(this.app, {
      icon: 'trash-2',
      title: '删除这个会话？',
      message: `「${target.title || '新会话'}」里的 ${count} 条消息会一起删除，且无法恢复。`,
      confirmLabel: '删除会话',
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
    if (!text || this.busy) return;
    this.inputEl.value = '';
    this.sendText(text);
  }

  updateSendButton(busy) {
    if (!this.sendBtn) return;
    this.sendBtn.empty();
    const icon = this.sendBtn.createSpan({ cls: 'ai-butler-sendbtn-icon' });
    setIcon(icon, busy ? 'square' : 'arrow-up');
    this.sendBtn.createSpan({
      cls: 'ai-butler-sendbtn-label',
      text: busy ? '停止' : '发送',
    });
    this.sendBtn.classList.toggle('is-busy', busy);
    this.sendBtn.setAttr('aria-label', busy ? '停止生成' : '发送');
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
    this.badgeEl.setText(`${meta.textItems} 文本 · ${meta.canvases} 画布 · ${meta.binaryItems} 其他`);
    if (this.emptyDescEl) {
      this.emptyDescEl.setText(
        `我能看到整个仓库：${meta.textItems} 个文本、${meta.canvases} 张画布、${meta.binaryItems} 个其他文件。需要内容时我会自己查。`
      );
    }
  }

  renderMessages() {
    if (!this.messagesEl) return;
    this.messagesEl.empty();
    this.emptyDescEl = null;
    const msgs = this.plugin.messages;
    if (!msgs.length) {
      const empty = this.messagesEl.createDiv({ cls: 'ai-butler-empty' });
      const ic = empty.createDiv({ cls: 'ai-butler-empty-icon' });
      setIcon(ic, 'sparkles');
      empty.createDiv({ cls: 'ai-butler-empty-title', text: '今天想弄懂什么？' });
      this.emptyDescEl = empty.createDiv({ cls: 'ai-butler-empty-text' });
      const meta = this.plugin.snapshot && this.plugin.snapshot.meta;
      this.emptyDescEl.setText(
        meta
          ? `我能看到整个仓库：${meta.textItems} 个文本、${meta.canvases} 张画布、${meta.binaryItems} 个其他文件。需要内容时我会自己查。`
          : '我能看到整个仓库：笔记、画布和文件索引。需要内容时我会自己查。'
      );
      const chips = empty.createDiv({ cls: 'ai-butler-empty-chips' });
      const addSuggestion = (label) => {
        const b = chips.createEl('button', { cls: 'ai-butler-suggestion', text: label });
        b.type = 'button';
        b.onclick = () => this.sendText(label);
      };
      addSuggestion('这个仓库讲了什么？');
      addSuggestion('总结当前画布');
      addSuggestion('我最近在学什么？');
      return;
    }
    for (let i = 0; i < msgs.length; i++) this.renderMessage(msgs[i], i);
    this.scrollToBottom();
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
      addAction('copy', '复制', async () => {
        const ok = await copyText(msg.content || '');
        new Notice(ok ? '已复制' : '复制失败，请长按回答手动复制。');
      });
      addAction('layout-dashboard', '放到画布', () => this.plugin.putOnCanvas(msg.content || ''));
      addAction('file-plus', '存为笔记', () => this.plugin.saveAsNote(msg.content || ''));
      addAction('refresh-cw', '重新生成', () => this.regenerateMessage(index));
      addAction('trash-2', '删除', () => this.deleteMessage(index));
    } else {
      wrap.setText(msg.content);
      const actions = wrap.createDiv({ cls: 'ai-butler-actions ai-butler-user-actions' });
      const addAction = (icon, label, fn) => {
        const b = actions.createEl('button', { cls: 'ai-butler-action' });
        b.type = 'button';
        const ic = b.createSpan({ cls: 'ai-butler-action-icon' });
        setIcon(ic, icon);
        b.createSpan({ text: label });
        b.onclick = fn;
      };
      addAction('refresh-cw', '重新生成', () => this.regenerateMessage(index));
      addAction('trash-2', '删除', () => this.deleteMessage(index));
    }
  }

  regenerateMessage(index) {
    if (this.busy) {
      new Notice('正在生成中，先停止再试。');
      return;
    }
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
      new Notice('找不到对应的用户问题。');
      return;
    }
    const text = msgs[ui].content;
    this.plugin.messages = msgs.slice(0, ui);
    this.plugin.saveAll();
    this.renderMessages();
    this.sendText(text);
  }

  async deleteMessage(index) {
    if (this.busy) {
      new Notice('正在生成中，先停止再试。');
      return;
    }
    const msgs = this.plugin.messages;
    const msg = msgs[index];
    if (!msg) return;
    const ok = await confirmDialog(this.app, {
      icon: 'trash-2',
      title: '删除这条消息？',
      message:
        msg.role === 'user'
          ? '这条提问和它后面的回答会一起删除，且无法恢复。'
          : '这条回答会被删除，且无法恢复。',
      confirmLabel: '删除消息',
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
    await this.plugin.saveAll();
    this.renderMessages();
    new Notice('已删除');
  }

  async sendText(text) {
    const plugin = this.plugin;
    if (plugin.streaming) return;
    plugin.streaming = true;
    this.setBusy(true);
    this.setStatus('');

    const session = plugin.currentSession();
    if (!session.title || session.title === '新会话') {
      session.title = text.replace(/\s+/g, ' ').slice(0, 24) || '新会话';
    }
    plugin.touchSession(session);
    plugin.messages.push({ role: 'user', content: text });
    await plugin.saveAll();
    if (this.sessionsOpen) this.renderSessionsPanel();
    this.renderMessages();

    let indexData;
    try {
      indexData = await plugin.buildIndex();
      plugin.snapshot = indexData;
      this.updateBadge(indexData.meta);
    } catch (e) {
      plugin.streaming = false;
      this.setBusy(false);
      this.setStatus('目录索引生成失败：' + e.message);
      return;
    }

    const active = this.app.workspace.getActiveFile();
    const activeLine = active ? `\n\n当前活动文件：${active.path}` : '';
    const system = plugin.buildSystemPrompt(indexData.text, activeLine);
    const payload = [
      { role: 'system', content: system },
      ...plugin.messages.slice(-plugin.settings.maxHistory),
    ];

    const assistant = { role: 'assistant', content: '' };
    this.showStreamPlaceholder();

    plugin.runAgent(payload, {
      onDelta: (d) => {
        assistant.content += d;
        if (this.streamBody) this.streamBody.setText(assistant.content);
        this.setStatus('生成中…');
        this.scrollToBottom();
      },
      onReasoning: () => {
        if (!assistant.content) this.setStatus('思考中…');
      },
      onTool: (name, args) => {
        const shortArgs = String(args || '').slice(0, 120);
        this.setStatus(`调用工具：${name} ${shortArgs}`);
      },
      onDone: async (aborted) => {
        plugin.streaming = false;
        plugin.currentReq = null;
        this.setBusy(false);
        if (!assistant.content) {
          this.removeStreamPlaceholder();
          if (!aborted) this.setStatus('模型没有返回内容');
          return;
        }
        if (aborted) assistant.content += '\n\n（已停止）';
        plugin.messages.push(assistant);
        plugin.touchSession(plugin.currentSession());
        await plugin.saveAll();
        if (this.sessionsOpen) this.renderSessionsPanel();
        this.setStatus('');
        this.renderMessages();
      },
      onError: (err) => {
        plugin.streaming = false;
        plugin.currentReq = null;
        this.setBusy(false);
        this.removeStreamPlaceholder();
        const msg = err && err.message ? err.message : String(err);
        this.setStatus('请求失败：' + msg);
        new Notice('AI Butler请求失败：' + msg);
      },
    });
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
      new Notice('正在生成中，先停止再试。');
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
      new Notice('请先切到一个画布标签页，选中一张卡后再回来点。');
      return;
    }
    if (items.length !== 1) {
      new Notice('请在画布上只选中一张卡。');
      return;
    }
    const item = items[0];
    const content = nodeDataText(item.data);
    const cardPath = (source && source.path) || path;
    const label = cardPath ? `画布「${cardPath}」里的卡片` : '这张卡片';
    this.sendText(
      `请解释${label}（节点 ${item.id || '?'}），并说明它在整张画布里的位置和作用：\n\n` +
        (content || '[空白卡片]')
    );
  }

  summarizeCanvas() {
    if (this.busy) {
      new Notice('正在生成中，先停止再试。');
      return;
    }
    const path = this.plugin.resolveCanvasPath('');
    if (!path) {
      new Notice('请先打开一个画布标签页。');
      return;
    }
    this.sendText(
      `请总结当前画布「${path}」的全部节点与连线：主线是什么、有哪些支线、哪里还没展开？`
    );
  }

  async clearChat() {
    if (this.busy) {
      new Notice('正在生成中，先停止再试。');
      return;
    }
    const session = this.plugin.currentSession();
    const count = Array.isArray(session.messages) ? session.messages.length : 0;
    if (!count && (!session.title || session.title === '新会话')) {
      new Notice('当前会话已经是空的。');
      return;
    }
    const ok = await confirmDialog(this.app, {
      icon: 'eraser',
      title: '清空当前会话？',
      message: count
        ? `「${session.title || '新会话'}」里的 ${count} 条消息会被清空，标题会重置为“新会话”。此操作无法撤销。`
        : '当前会话的标题会重置为“新会话”。此操作无法撤销。',
      confirmLabel: '清空会话',
      danger: true,
    });
    if (!ok || this.busy) return;
    session.messages = [];
    session.title = '新会话';
    session.updatedAt = Date.now();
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
    this.modalEl.addClass('ai-butler-confirm-modal');
    if (this.titleEl) this.titleEl.setText('请确认');
    const body = this.contentEl.createDiv({ cls: 'ai-butler-confirm-body' });
    const icon = body.createDiv({
      cls: 'ai-butler-confirm-icon' + (opts.danger ? ' is-danger' : ''),
    });
    setIcon(icon, opts.icon || 'info');
    const text = body.createDiv({ cls: 'ai-butler-confirm-text' });
    text.createDiv({ cls: 'ai-butler-confirm-title', text: opts.title || '确认操作？' });
    if (opts.message) {
      text.createDiv({ cls: 'ai-butler-confirm-message', text: opts.message });
    }
    const actions = this.contentEl.createDiv({ cls: 'ai-butler-confirm-actions' });
    const cancel = actions.createEl('button', {
      cls: 'ai-butler-confirm-btn is-secondary',
      text: opts.cancelLabel || '取消',
    });
    cancel.type = 'button';
    cancel.onclick = () => this.finish(false);
    const confirm = actions.createEl('button', {
      cls: 'ai-butler-confirm-btn ' + (opts.danger ? 'is-danger' : 'is-primary'),
      text: opts.confirmLabel || '确定',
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

class ButlerSettingsModal extends Modal {
  constructor(app, plugin) {
    super(app);
    this.plugin = plugin;
  }

  onOpen() {
    this.modalEl.addClass('ai-butler-settings-modal');
    if (this.titleEl) this.titleEl.setText('AI Butler 设置');
    renderButlerSettings(this.contentEl, this.plugin);
  }

  onClose() {
    this.contentEl.empty();
  }
}

function renderButlerSettings(containerEl, plugin) {
  containerEl.empty();

  new Setting(containerEl).setName('连接').setHeading();

  new Setting(containerEl)
    .setName('Base URL')
    .setDesc('OpenAI 兼容的地址，例如 OpenCode Go：https://opencode.ai/zen/go/v1')
    .addText((t) =>
      t.setValue(plugin.settings.baseUrl).onChange(async (v) => {
        plugin.settings.baseUrl = v.trim();
        await plugin.saveAll();
      })
    );

  new Setting(containerEl).setName('API Key').addText((t) => {
    t.inputEl.type = 'password';
    t.setValue(plugin.settings.apiKey).onChange(async (v) => {
      plugin.settings.apiKey = v.trim();
      await plugin.saveAll();
    });
  });

  new Setting(containerEl).setName('模型').addText((t) =>
    t.setValue(plugin.settings.model).onChange(async (v) => {
      plugin.settings.model = v.trim();
      await plugin.saveAll();
    })
  );

  new Setting(containerEl).setName('语义检索（Embeddings）').setHeading();

  new Setting(containerEl)
    .setName('Embedding Base URL')
    .setDesc('例如 OpenCode Go：https://opencode.ai/inference/go/openai/v1')
    .addText((t) =>
      t.setValue(plugin.settings.embeddingBaseUrl).onChange(async (v) => {
        plugin.settings.embeddingBaseUrl = v.trim();
        await plugin.saveAll();
      })
    );

  new Setting(containerEl)
    .setName('Embedding 模型')
    .setDesc('当前可用：qwen3-embedding-8b；text-embedding-3-small 在部分区域不可用')
    .addText((t) =>
      t.setValue(plugin.settings.embeddingModel).onChange(async (v) => {
        plugin.settings.embeddingModel = v.trim();
        await plugin.saveAll();
      })
    );

  new Setting(containerEl)
    .setName('Embedding 维度')
    .setDesc('默认 1024；改成 512 可以省一半缓存空间')
    .addText((t) =>
      t.setValue(String(plugin.settings.embeddingDimensions)).onChange(async (v) => {
        const n = parseInt(v, 10);
        if (!Number.isNaN(n) && n > 0) {
          plugin.settings.embeddingDimensions = n;
          await plugin.saveAll();
        }
      })
    );

  new Setting(containerEl)
    .setName('Embedding API Key')
    .setDesc('留空则使用上面的 API Key')
    .addText((t) => {
      t.inputEl.type = 'password';
      t.setValue(plugin.settings.embeddingApiKey).onChange(async (v) => {
        plugin.settings.embeddingApiKey = v.trim();
        await plugin.saveAll();
      });
    });

  new Setting(containerEl)
    .setName('清空语义索引')
    .setDesc('下次检索时会重新计算全部向量')
    .addButton((b) => b.setButtonText('清空').onClick(() => plugin.clearEmbeddingCache()));

  new Setting(containerEl).setName('行为').setHeading();

  new Setting(containerEl)
    .setName('角色提示词')
    .setDesc('每次请求都会把仓库目录索引附在这段话后面。')
    .addTextArea((t) => {
      t.setValue(plugin.settings.systemPrompt).onChange(async (v) => {
        plugin.settings.systemPrompt = v;
        await plugin.saveAll();
      });
      t.inputEl.rows = 6;
      t.inputEl.addClass('ai-butler-settings-textarea');
    });

  new Setting(containerEl)
    .setName('允许写操作')
    .setDesc('允许模型调用 create_card / update_card / connect_nodes / write_note')
    .addToggle((t) =>
      t.setValue(plugin.settings.allowWrites !== false).onChange(async (v) => {
        plugin.settings.allowWrites = v;
        await plugin.saveAll();
      })
    );

  new Setting(containerEl)
    .setName('工具调用轮数上限')
    .setDesc('一轮提问里模型最多连续调用多少次工具，默认 50；用完会自动强制它直接回答。')
    .addText((t) =>
      t.setValue(String(plugin.settings.maxToolRounds)).onChange(async (v) => {
        const n = parseInt(v, 10);
        if (!Number.isNaN(n) && n > 0) {
          plugin.settings.maxToolRounds = n;
          await plugin.saveAll();
        }
      })
    );

  new Setting(containerEl)
    .setName('单次工具结果字符上限')
    .setDesc('一次工具调用返回给模型的最大字符数，默认 8000。')
    .addText((t) =>
      t.setValue(String(plugin.settings.maxToolResultChars)).onChange(async (v) => {
        const n = parseInt(v, 10);
        if (!Number.isNaN(n) && n > 200) {
          plugin.settings.maxToolResultChars = n;
          await plugin.saveAll();
        }
      })
    );

  new Setting(containerEl)
    .setName('历史消息条数')
    .setDesc('每次请求带上最近多少条对话。')
    .addText((t) =>
      t.setValue(String(plugin.settings.maxHistory)).onChange(async (v) => {
        const n = parseInt(v, 10);
        if (!Number.isNaN(n) && n > 0) {
          plugin.settings.maxHistory = n;
          await plugin.saveAll();
        }
      })
    );

  new Setting(containerEl)
    .setName('启动时打开侧边栏')
    .addToggle((t) =>
      t.setValue(!!plugin.settings.openOnStartup).onChange(async (v) => {
        plugin.settings.openOnStartup = v;
        await plugin.saveAll();
      })
    );

  new Setting(containerEl)
    .setName('立即刷新目录索引')
    .addButton((b) => b.setButtonText('刷新').onClick(() => plugin.refreshIndex(false)));
}

class ButlerSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    renderButlerSettings(this.containerEl, this.plugin);
  }
}

class AiButlerPlugin extends Plugin {
  async onload() {
    const data = (await this.loadData()) || {};
    this.settings = Object.assign({}, DEFAULT_SETTINGS, data.settings || {});
    this.sessions = Array.isArray(data.sessions) ? data.sessions : [];
    if (!this.sessions.length && Array.isArray(data.messages) && data.messages.length) {
      this.sessions = [
        {
          id: 'ses-' + randomHex(6),
          title: '默认会话',
          createdAt: Date.now(),
          updatedAt: Date.now(),
          messages: data.messages,
        },
      ];
    }
    if (!this.sessions.length) this.sessions = [this.makeSession('新会话')];
    this.activeSessionId =
      data.activeSessionId && this.sessions.some((s) => s.id === data.activeSessionId)
        ? data.activeSessionId
        : this.sessions[this.sessions.length - 1].id;
    this.saveTimer = null;
    this.sessionId = uuid();
    this.streaming = false;
    this.currentReq = null;
    this.aborted = false;
    this.snapshot = null;
    this.refreshTimer = null;
    this.embeddings = null;
    this.embeddingBuild = null;
    this.embeddingNoticeShown = false;
    this.lastCanvasLeaf = null;
    this.lastCanvasPath = '';
    this.lastCanvasSelection = null;

    this.registerView(VIEW_TYPE, (leaf) => new ButlerView(leaf, this));
    this.addSettingTab(new ButlerSettingTab(this.app, this));

    this.addRibbonIcon('bot', 'AI Butler', () => this.activateView());
    this.addCommand({
      id: 'open-butler',
      name: '打开 AI Butler',
      callback: () => this.activateView(),
    });
    this.addCommand({
      id: 'refresh-index',
      name: '刷新 AI Butler目录索引',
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

  async saveAll() {
    await this.saveData({
      settings: this.settings,
      sessions: this.sessions.map((s) => ({
        ...s,
        messages: Array.isArray(s.messages) ? s.messages.slice(-100) : [],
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
      title: title || '新会话',
      createdAt: now,
      updatedAt: now,
      messages: [],
    };
  }

  currentSession() {
    if (!Array.isArray(this.sessions) || !this.sessions.length) {
      this.sessions = [this.makeSession('新会话')];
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
    const s = this.makeSession(title || '新会话');
    this.sessions.push(s);
    this.activeSessionId = s.id;
    return s;
  }

  deleteSession(id) {
    this.sessions = this.sessions.filter((s) => s.id !== id);
    if (!this.sessions.length) {
      const s = this.makeSession('新会话');
      this.sessions.push(s);
      this.activeSessionId = s.id;
    } else if (this.activeSessionId === id) {
      this.activeSessionId = this.sessions[this.sessions.length - 1].id;
    }
  }

  touchSession(session) {
    if (session) session.updatedAt = Date.now();
  }

  buildSystemPrompt(indexText, activeLine) {
    const parts = [this.settings.systemPrompt || ''];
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
      } else if (TEXT_EXT.has(ext)) {
        textItems.push(f);
      } else {
        binaryItems.push(f);
      }
    }

    const lines = [];
    lines.push('# 仓库目录索引');
    lines.push(
      `共有 ${files.length} 个文件：文本/画布 ${textItems.length} 个，非文本 ${binaryItems.length} 个。`
    );
    lines.push(
      '这里只有目录；需要内容时调用工具：search_vault（关键词+语义搜索）、read_file（读文本）、read_canvas（读画布）、list_files（列文件）、get_active_context（当前选中的画布卡片）。'
    );
    lines.push('');
    lines.push('## 文本与画布');
    for (const f of textItems) lines.push(`- ${f.path} (${sizeLabel(f.stat.size)})`);
    lines.push('');
    lines.push('## 非文本（按目录和类型汇总）');
    const groups = new Map();
    for (const f of binaryItems) {
      const parts = f.path.split('/');
      const folder = parts.length > 1 ? parts.slice(0, -1).join('/') : '.';
      const ext = f.extension.toLowerCase() || 'file';
      const key = `${folder} · ${ext}`;
      groups.set(key, (groups.get(key) || 0) + 1);
    }
    const groupRows = [...groups.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20);
    for (const [k, v] of groupRows) lines.push(`- ${k}: ${v} 个`);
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
    };
    return { text, meta };
  }

  async refreshIndex(silent) {
    let snap;
    try {
      snap = await this.buildIndex();
    } catch (e) {
      if (!silent) new Notice('刷新目录索引失败：' + e.message);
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
        `AI Butler目录：${snap.meta.textItems} 文本 · ${snap.meta.canvases} 画布 · ${snap.meta.binaryItems} 其他`
      );
    }
  }

  stopStream() {
    this.aborted = true;
    if (this.currentReq) {
      try {
        this.currentReq.destroy();
      } catch (e) {}
    }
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
    new Notice('语义索引已清空，下次检索会重建。');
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
          const text = n.text ? stripImages(String(n.text)) : '';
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
        const text = stripImages(raw);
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
      throw new Error('Embedding 请求失败：' + (e && e.message ? e.message : String(e)));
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
      throw new Error('Embedding 返回非 JSON');
    }
    const data = j.data || [];
    if (!data.length) throw new Error('Embedding 返回为空');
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
        new Notice(`首次语义检索：正在建立索引（${missing.length} 块）…`);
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
          description: '列出仓库文件，可按目录前缀和扩展名过滤。',
          parameters: {
            type: 'object',
            properties: {
              folder: { type: 'string', description: '目录前缀，例如 笔记/STM32' },
              ext: { type: 'string', description: '扩展名，例如 md 或 canvas' },
              limit: { type: 'integer', description: '最多返回多少个，默认 120' },
            },
            required: [],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'search_vault',
          description:
            '搜索仓库文本和画布节点文字。mode 可选 hybrid（默认，关键词+语义）、keyword、semantic；画布结果会标出 [node id]。',
          parameters: {
            type: 'object',
            properties: {
              query: { type: 'string', description: '搜索词或问题' },
              mode: { type: 'string', enum: ['hybrid', 'keyword', 'semantic'] },
              limit: { type: 'integer', description: '返回条数，默认 5' },
            },
            required: ['query'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'read_file',
          description: '读取文本文件内容，可用 offset / max_chars 分块。画布请用 read_canvas。',
          parameters: {
            type: 'object',
            properties: {
              path: { type: 'string' },
              offset: { type: 'integer', description: '起始字符位置，默认 0' },
              max_chars: { type: 'integer', description: '最多读取字符数，默认 8000' },
            },
            required: ['path'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'read_canvas',
          description: '读取画布结构与内容：默认返回全部节点概览和连线；传 node_id 返回该节点的完整文字。',
          parameters: {
            type: 'object',
            properties: {
              path: { type: 'string', description: '画布文件路径' },
              node_id: { type: 'string', description: '可选，只看这个节点' },
            },
            required: ['path'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'get_active_context',
          description: '返回当前打开的文件路径，以及画布上选中的节点文字。',
          parameters: { type: 'object', properties: {}, required: [] },
        },
      },
    ];

    if (this.settings.allowWrites !== false) {
      tools.push(
        {
          type: 'function',
          function: {
            name: 'create_card',
            description: '在画布上新建一张文本卡片。仅在用户明确要求写入时使用。不传 canvas 则用当前画布。',
            parameters: {
              type: 'object',
              properties: {
                canvas: { type: 'string', description: '画布路径，可选' },
                text: { type: 'string', description: '卡片文字' },
                parent_node_id: { type: 'string', description: '可选，把新卡放在这个节点右边并连箭头' },
                color: { type: 'string', description: '可选颜色编号 1-6，默认 6' },
              },
              required: ['text'],
            },
          },
        },
        {
          type: 'function',
          function: {
            name: 'update_card',
            description: '修改画布上某张文字卡片的内容。仅在用户明确要求写入时使用。',
            parameters: {
              type: 'object',
              properties: {
                canvas: { type: 'string', description: '画布路径，可选（默认当前画布）' },
                node_id: { type: 'string', description: '节点 id' },
                text: { type: 'string', description: '新文字' },
                mode: { type: 'string', enum: ['replace', 'append'], description: '默认 replace' },
              },
              required: ['node_id', 'text'],
            },
          },
        },
        {
          type: 'function',
          function: {
            name: 'connect_nodes',
            description: '在画布上给两个节点连一条箭头。仅在用户明确要求写入时使用。',
            parameters: {
              type: 'object',
              properties: {
                canvas: { type: 'string', description: '画布路径，可选（默认当前画布）' },
                from_node_id: { type: 'string' },
                to_node_id: { type: 'string' },
                label: { type: 'string', description: '可选连线标签' },
              },
              required: ['from_node_id', 'to_node_id'],
            },
          },
        },
        {
          type: 'function',
          function: {
            name: 'write_note',
            description: '创建或写入 Markdown 笔记。仅在用户明确要求写入时使用。',
            parameters: {
              type: 'object',
              properties: {
                path: { type: 'string', description: '相对仓库的路径，例如 笔记/新笔记.md' },
                content: { type: 'string' },
                mode: { type: 'string', enum: ['create', 'append', 'overwrite'], description: '默认 create' },
              },
              required: ['path', 'content'],
            },
          },
        }
      );
    }
    return tools;
  }

  async executeTool(name, argsJson) {
    let args = {};
    try {
      args = argsJson ? JSON.parse(argsJson) : {};
    } catch (e) {
      return `ERROR: 参数不是合法 JSON: ${String(argsJson).slice(0, 200)}`;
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
        default:
          out = `ERROR: 未知工具 ${name}`;
      }
    } catch (e) {
      out = 'ERROR: ' + (e && e.message ? e.message : String(e));
    }
    return String(out || '').slice(0, this.settings.maxToolResultChars);
  }

  findFile(path) {
    const f = this.app.vault.getAbstractFileByPath(normalizePath(path));
    return f instanceof TFile ? f : null;
  }

  async toolListFiles(args) {
    const folder = normalizePath(args.folder || '').replace(/\/+$/, '');
    const ext = String(args.ext || '').replace(/^\./, '').toLowerCase();
    const limit = Math.max(1, Math.min(500, parseInt(args.limit, 10) || 120));
    const files = this.app.vault.getFiles().filter((f) => !this.isHidden(f.path));
    const filtered = files.filter((f) => {
      if (folder && !(f.path === folder || f.path.startsWith(folder + '/'))) return false;
      if (ext && f.extension.toLowerCase() !== ext) return false;
      return true;
    });
    const lines = filtered.slice(0, limit).map((f) => `${f.path} (${sizeLabel(f.stat.size)})`);
    if (filtered.length > limit) lines.push(`…还有 ${filtered.length - limit} 个未列出`);
    return `共 ${filtered.length} 个文件${folder ? `（目录 ${folder}）` : ''}：\n` + lines.join('\n');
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
        const text = stripImages(raw);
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
    if (!query) return 'ERROR: query 不能为空';
    const limit = Math.max(1, Math.min(20, parseInt(args.limit, 10) || 5));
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
          if (view) view.setStatus(`建立语义索引 ${done}/${total}`);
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
      if (semError) return `没有找到匹配（语义检索不可用：${semError}）`;
      return '没有找到匹配。试试换关键词，或用 mode=semantic。';
    }

    const lines = top.map(
      (r, i) =>
        `${i + 1}. ${r.path}${r.nodeId ? ` [node ${r.nodeId}]` : ''} (kw ${r.kw.toFixed(2)} / sem ${r.sem.toFixed(2)})\n   ${r.snippet}`
    );
    if (semError) {
      lines.push(`注意：语义检索不可用（${semError}），以上只用了关键词。`);
    }
    return lines.join('\n');
  }

  async toolReadFile(args) {
    const file = this.findFile(args.path || '');
    if (!file) return `ERROR: 找不到文件 ${args.path || ''}`;
    const ext = file.extension.toLowerCase();
    if (ext === 'canvas') return '这是画布文件，请用 read_canvas 读取结构与节点。';
    if (!TEXT_EXT.has(ext)) return `ERROR: ${file.path} 不是文本文件，无法读取内容。`;
    let text = '';
    try {
      text = await this.app.vault.cachedRead(file);
    } catch (e) {
      return `ERROR: 读取失败 ${e.message}`;
    }
    text = stripImages(text);
    const offset = Math.max(0, parseInt(args.offset, 10) || 0);
    const cap = Math.max(
      200,
      Math.min(
        this.settings.maxToolResultChars,
        parseInt(args.max_chars, 10) || this.settings.maxToolResultChars
      )
    );
    const chunk = text.slice(offset, offset + cap);
    const more =
      offset + chunk.length < text.length
        ? `\n\n[还有内容，offset=${offset + chunk.length}，总长 ${text.length}]`
        : '';
    return `文件 ${file.path}（字符 ${offset}-${offset + chunk.length} / ${text.length}）\n---\n${chunk}${more}`;
  }

  async toolReadCanvas(args) {
    const file = this.findFile(args.path || '');
    if (!file) return `ERROR: 找不到画布 ${args.path || ''}`;
    if (file.extension.toLowerCase() !== 'canvas') return `ERROR: ${file.path} 不是画布。`;
    let data;
    try {
      data = JSON.parse(await this.app.vault.cachedRead(file));
    } catch (e) {
      return 'ERROR: 画布 JSON 解析失败。';
    }
    const nodes = data.nodes || [];
    const edges = data.edges || [];
    const nodeId = args.node_id ? String(args.node_id) : '';
    if (nodeId) {
      const n = nodes.find((x) => x.id === nodeId);
      if (!n) return `ERROR: 没有节点 ${nodeId}`;
      let out = `节点 ${n.id} (${n.type || 'text'}) 位于 (${Math.round(n.x ?? 0)},${Math.round(n.y ?? 0)})`;
      if (n.color) out += ` color=${n.color}`;
      if (n.chat_role) out += ` chat_role=${n.chat_role}`;
      out += '\n';
      let body = '';
      if (n.text) body = stripImages(String(n.text));
      else if (n.file) body = `file: ${n.file}${n.subpath ? '#' + n.subpath : ''}`;
      else if (n.url) body = `url: ${n.url}`;
      else if (n.label) body = `label: ${stripImages(String(n.label))}`;
      return (out + body).slice(0, this.settings.maxToolResultChars);
    }
    return serializeCanvasOutline(JSON.stringify({ nodes, edges }), this.settings.maxToolResultChars);
  }

  async toolGetActiveContext() {
    const lines = [];
    const file = this.app.workspace.getActiveFile();
    lines.push(`当前活动文件：${file ? file.path : '（无）'}`);
    const activeCanvas = this.getActiveCanvasView();
    const view = activeCanvas || this.getCanvasViewForContext('');
    const path = (view && view.file && view.file.path) || this.lastCanvasPath || '';
    if (view) {
      if (!activeCanvas && path) {
        lines.push(`最近使用的画布：${path}（当前焦点不在画布上）`);
      } else if (path) {
        lines.push(`当前画布：${path}`);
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
        lines.push(`画布选中 ${source.items.length} 个节点：`);
        for (const item of source.items) {
          const content = nodeDataText(item.data);
          lines.push(`- [${item.id || ''}] ${(content || '[空白卡片]').slice(0, 600)}`);
        }
      } else {
        lines.push('（没有选中节点）');
      }
    } else if (this.lastCanvasPath) {
      lines.push(`最近使用的画布：${this.lastCanvasPath}（当前未打开）`);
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
      const res = await mutator(data);
      view.canvas.importData(data);
      if (view.canvas.requestFrame) await view.canvas.requestFrame();
      if (view.canvas.requestSave) await view.canvas.requestSave();
      return res;
    }
    const file = this.findFile(path);
    if (!file || file.extension.toLowerCase() !== 'canvas') {
      throw new Error('找不到画布 ' + path);
    }
    let data;
    try {
      data = JSON.parse(await this.app.vault.read(file));
    } catch (e) {
      throw new Error('画布 JSON 解析失败');
    }
    const res = await mutator(data);
    await this.app.vault.modify(file, JSON.stringify(data, null, '\t'));
    return res;
  }

  async toolCreateCard(args) {
    const text = String(args.text || '').trim();
    if (!text) return 'ERROR: text 不能为空';
    const canvasPath = this.resolveCanvasPath(args.canvas);
    if (!canvasPath) return 'ERROR: 没有活动画布，请先打开一个画布或传 canvas 路径。';
    if (!canvasPath.toLowerCase().endsWith('.canvas')) return `ERROR: ${canvasPath} 不是画布。`;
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
        if (!parent) throw new Error('找不到父节点 ' + parentId);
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
    return `已在 ${canvasPath} 创建卡片 ${res.id}${res.edgeId ? '，并从 ' + parentId + ' 连了箭头' : ''}`;
  }

  async toolUpdateCard(args) {
    const nodeId = String(args.node_id || '');
    if (!nodeId) return 'ERROR: node_id 必填';
    const canvasPath = this.resolveCanvasPath(args.canvas);
    if (!canvasPath) return 'ERROR: 没有活动画布，请先打开一个画布或传 canvas 路径。';
    const mode = args.mode === 'append' ? 'append' : 'replace';
    const text = String(args.text ?? '');
    const res = await this.mutateCanvas(canvasPath, (data) => {
      const node = (data.nodes || []).find((n) => n.id === nodeId);
      if (!node) throw new Error('找不到节点 ' + nodeId);
      if (mode === 'append') node.text = (node.text || '') + (node.text ? '\n' : '') + text;
      else node.text = text;
      return node.id;
    });
    return `已更新 ${canvasPath} 的节点 ${res}（${mode}）`;
  }

  async toolConnectNodes(args) {
    const from = String(args.from_node_id || '');
    const to = String(args.to_node_id || '');
    if (!from || !to) return 'ERROR: from_node_id 和 to_node_id 必填';
    const canvasPath = this.resolveCanvasPath(args.canvas);
    if (!canvasPath) return 'ERROR: 没有活动画布，请先打开一个画布或传 canvas 路径。';
    const res = await this.mutateCanvas(canvasPath, (data) => {
      data.nodes = data.nodes || [];
      data.edges = data.edges || [];
      const hasFrom = data.nodes.some((n) => n.id === from);
      const hasTo = data.nodes.some((n) => n.id === to);
      if (!hasFrom) throw new Error('找不到节点 ' + from);
      if (!hasTo) throw new Error('找不到节点 ' + to);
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
      ? `连线已存在：${res.id}`
      : `已在 ${canvasPath} 添加连线 ${from} → ${to}（${res.id}）`;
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
    if (!p) return 'ERROR: path 必填';
    if (p.includes('..')) return 'ERROR: 路径不能包含 ..';
    if (!/\.[a-z0-9]+$/i.test(p)) p += '.md';
    const content = String(args.content ?? '');
    const mode = ['create', 'append', 'overwrite'].includes(args.mode) ? args.mode : 'create';
    const existing = this.app.vault.getAbstractFileByPath(p);

    if (existing) {
      if (existing.extension === undefined) return `ERROR: ${p} 是一个文件夹，不是笔记。`;
      if (mode === 'append') {
        await this.app.vault.process(existing, (data) => data + content);
        return `已追加到 ${p}`;
      }
      if (mode === 'overwrite') {
        await this.app.vault.modify(existing, content);
        return `已覆盖 ${p}`;
      }
      return `ERROR: ${p} 已存在。用 mode=append 追加，或 mode=overwrite 覆盖。`;
    }

    const parts = p.split('/');
    parts.pop();
    if (parts.length) await this.ensureFolder(parts.join('/'));
    await this.app.vault.create(p, content);
    return `已创建 ${p}`;
  }

  async runAgent(payload, handlers) {
    this.aborted = false;
    const messages = payload.slice();
    const maxRounds = Math.max(1, parseInt(this.settings.maxToolRounds, 10) || 50);

    for (let round = 0; round < maxRounds; round++) {
      let res;
      try {
        res = await this.requestOnce(messages, handlers, true);
      } catch (e) {
        if (this.aborted) {
          handlers.onDone(true);
        } else {
          handlers.onError(e);
        }
        return;
      }
      if (res.aborted) {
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
          if (handlers.onTool) handlers.onTool(tc.name, tc.args || '{}');
          const out = await this.executeTool(tc.name, tc.args || '{}');
          messages.push({ role: 'tool', tool_call_id: tc.id, content: out });
        }
        if (this.aborted) {
          handlers.onDone(true);
          return;
        }
        if (res.content && res.content.trim()) handlers.onDelta('\n\n');
        continue;
      }
      handlers.onDone(false);
      return;
    }

    // 工具轮数用尽：关闭工具，强制模型直接给出最终回答
    messages.push({
      role: 'user',
      content:
        '（系统提示：工具调用轮数已达上限，请停止调用工具，直接根据已获得的信息给出最终回答。）',
    });
    try {
      const finalRes = await this.requestOnce(messages, handlers, false);
      if (finalRes.aborted) {
        handlers.onDone(true);
        return;
      }
      handlers.onDone(false);
    } catch (e) {
      if (this.aborted) {
        handlers.onDone(true);
      } else {
        handlers.onError(e);
      }
    }
  }

  async requestOnce(messages, handlers, allowTools = true) {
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
    let res;
    try {
      res = await requestUrl({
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
      });
    } catch (e) {
      throw new Error('请求失败：' + (e && e.message ? e.message : String(e)));
    }
    if (this.aborted) return { content: '', toolCalls: [], aborted: true };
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
      throw new Error('模型返回不是合法 JSON');
    }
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
    const leaf = this.getTargetCanvasLeaf('');
    const view = leaf && leaf.view;
    if (!view || !view.file || view.getViewType() !== 'canvas') {
      new Notice('请先打开一个画布标签页，再点“放到画布”。');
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
      new Notice('放到画布失败：' + e.message);
    }
  }

  async saveAsNote(text) {
    if (!text) return;
    const folder = 'AI Butler';
    try {
      if (!this.app.vault.getAbstractFileByPath(folder)) {
        await this.app.vault.createFolder(folder);
      }
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const path = `${folder}/回答-${stamp}.md`;
      await this.app.vault.create(path, text);
      new Notice('已存为 ' + path);
    } catch (e) {
      new Notice('存为笔记失败：' + e.message);
    }
  }
}

module.exports = AiButlerPlugin;
