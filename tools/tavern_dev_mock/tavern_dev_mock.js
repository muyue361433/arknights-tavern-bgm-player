/**
 * SillyTavern 通用流式与变量调试器（全局脚本版 / 零外部依赖）
 * - 一键开关接管主窗口 fetch 的模型生成请求（不动用户原有 API / Key / 预设配置），关闭或热重载即无损回退。
 * - 支持多 API Source（OpenAI/Custom/DeepSeek/Claude/Gemini/Cohere/TextCompletion）与 stream true/false，支持 AbortSignal 中断。
 * - 支持流式速率调节、队列剧本、确定性吐字断点（pauseAfterChars / pauseMatch + resume()）、提示词透视与变量/楼层调试。
 * - 暴露 window.__TAVERN_DEV_MOCK__ 编程接口，便于人工点测与 Agent / tavern-testkit 端到端自动化联动。
 */
(() => {
  'use strict';

  const SCRIPT_NS = 'tavern_dev_mock_v1';
  const API_GLOBAL_KEY = '__TAVERN_DEV_MOCK__';
  const ORIG_FETCH_KEY = '__tavern_dev_mock_orig_fetch__';
  const ROOT_DOM_ID = 'st-dev-mock-floating-root';
  const STORAGE_KEY = `${SCRIPT_NS}_ui_config`;

  const pWin = window.parent || window;
  const pDoc = pWin.document;

  if (pWin[`__${SCRIPT_NS}_cleanup`]) {
    try {
      pWin[`__${SCRIPT_NS}_cleanup`]();
    } catch (err) {
      console.warn('[ST-DevMock] cleanup previous instance failed:', err);
    }
  }

  // 保存最原始 fetch 引用，防止热重载套娃与引用漂移
  if (!pWin[ORIG_FETCH_KEY] && typeof pWin.fetch === 'function') {
    pWin[ORIG_FETCH_KEY] = pWin.fetch;
  }
  const origFetch = pWin[ORIG_FETCH_KEY];
  const callOrigFetch = (input, init) => origFetch.call(pWin, input, init);

  const GENERATE_PATH_SUFFIXES = [
    '/api/backends/chat-completions/generate',
    '/api/backends/text-completions/generate',
  ];

  // ======================== 1. 运行时状态与配置 ========================
  const defaultUiConfig = {
    collapsed: true,
    activeTab: 'stream', // 'stream' | 'vars'
    posX: null,
    posY: null,
    chunkSize: 3,
    chunkDelayMs: 35,
    breakpointInput: '',
    promptFullView: false,
    varScope: 'chat',
  };

  const CUSTOM_PRESETS_KEY = `${SCRIPT_NS}_custom_presets`;
  let customPresets = [];
  try {
    const rawCustom = pWin.localStorage.getItem(CUSTOM_PRESETS_KEY);
    if (rawCustom) {
      const parsed = JSON.parse(rawCustom);
      if (Array.isArray(parsed)) customPresets = parsed;
    }
  } catch (_) {}

  function saveCustomPresets() {
    try {
      pWin.localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(customPresets));
    } catch (_) {}
  }

  let uiConfig = { ...defaultUiConfig };
  try {
    const raw = pWin.localStorage.getItem(STORAGE_KEY);
    if (raw) uiConfig = { ...defaultUiConfig, ...JSON.parse(raw) };
  } catch (_) {}

  function saveUiConfig() {
    try {
      pWin.localStorage.setItem(STORAGE_KEY, JSON.stringify(uiConfig));
    } catch (_) {}
  }

  const state = {
    enabled: false,
    defaultReply: '（调试器默认回复：请在“流式与透视”面板中输入测试文本或排入剧本队列。）',
    draftReply: '',
    replyQueue: [], // [{ id, text, chunkSize, chunkDelayMs, pauseAfterChars, pauseMatch }]
    presets: [
      { label: '纯正文示例', text: '测试回复：当前处于本地流式调试模式，未消耗任何模型额度。' },
      { label: '标签+正文示例', text: '<status>状态：正常 | 阶段：测试中</status>\n测试标签预隐藏、正则替换与正文紧随流式输出。' },
      { label: '长文本分段示例', text: '第一段：用于观察慢速流式滚屏与渲染性能。\n\n第二段：可在流式过程中测试中断停止或重 roll 切换。' },
    ],
    capturedRequests: [], // [{ id, timestamp, path, source, stream, messages, rawBody }]
    isStreaming: false,
    pausedAtBreakpoint: false,
    breakpointBufferPreview: '',
    lastError: '',
    infoMsg: '',
    varsStatusMsg: '',
    varsJsonText: '',
  };

  let nextId = 1;
  let activeBreakpointResolver = null;
  let activeBreakpointRejecter = null;
  const listeners = new Set();

  function notify() {
    renderUI();
    for (const fn of listeners) {
      try {
        fn(getPublicSnapshot());
      } catch (_) {}
    }
  }

  function getPublicSnapshot() {
    return {
      enabled: state.enabled,
      queueLength: state.replyQueue.length,
      isStreaming: state.isStreaming,
      pausedAtBreakpoint: state.pausedAtBreakpoint,
      capturedCount: state.capturedRequests.length,
    };
  }

  // ======================== 2. 多源协议适配与 SSE 构造 ========================
  const SOURCE_STREAM_FORMATTERS = {
    claude: (delta) => ({
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'text_delta', text: delta },
    }),
    makersuite: (delta) => ({
      candidates: [{ content: { parts: [{ text: delta }], role: 'model' }, index: 0 }],
    }),
    vertexai: (delta) => ({
      candidates: [{ content: { parts: [{ text: delta }], role: 'model' }, index: 0 }],
    }),
    cohere: (delta) => ({
      delta: { message: { content: { text: delta } } },
    }),
  };

  const SOURCE_NON_STREAM_FORMATTERS = {
    claude: (full) => ({
      id: `mock_msg_${Date.now()}`,
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: full }],
    }),
    makersuite: (full) => ({
      candidates: [{ content: { parts: [{ text: full }], role: 'model' }, index: 0 }],
    }),
    vertexai: (full) => ({
      candidates: [{ content: { parts: [{ text: full }], role: 'model' }, index: 0 }],
    }),
    cohere: (full) => ({
      message: { content: [{ type: 'text', text: full }] },
    }),
  };

  function formatStreamChunk(source, delta, isTextCompletion) {
    if (isTextCompletion) {
      return { choices: [{ text: delta, index: 0 }] };
    }
    const fn = SOURCE_STREAM_FORMATTERS[source];
    if (fn) return fn(delta);
    return {
      id: `mock_chatcmpl_${Date.now()}`,
      object: 'chat.completion.chunk',
      choices: [{ index: 0, delta: { role: 'assistant', content: delta } }],
    };
  }

  function formatNonStreamPayload(source, fullText, isTextCompletion) {
    if (isTextCompletion) {
      return { choices: [{ text: fullText, index: 0 }], results: [{ text: fullText }] };
    }
    const fn = SOURCE_NON_STREAM_FORMATTERS[source];
    if (fn) return fn(fullText);
    return {
      id: `mock_chatcmpl_${Date.now()}`,
      object: 'chat.completion',
      choices: [{ index: 0, message: { role: 'assistant', content: fullText }, finish_reason: 'stop' }],
    };
  }

  function sleepWithAbort(ms, signal) {
    if (ms <= 0) return Promise.resolve();
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      const timer = setTimeout(() => {
        cleanup();
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(timer);
        cleanup();
        reject(new DOMException('Aborted', 'AbortError'));
      };
      const cleanup = () => {
        if (signal) signal.removeEventListener('abort', onAbort);
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  function resolveBreakpointIndex(item) {
    const text = item.text || '';
    if (typeof item.pauseAfterChars === 'number' && item.pauseAfterChars > 0 && item.pauseAfterChars < text.length) {
      return item.pauseAfterChars;
    }
    if (typeof item.pauseMatch === 'string' && item.pauseMatch.length > 0) {
      const idx = text.indexOf(item.pauseMatch);
      if (idx >= 0) {
        const endIdx = idx + item.pauseMatch.length;
        if (endIdx < text.length) return endIdx;
      }
    }
    return -1;
  }

  function waitBreakpointResume(signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      const onAbort = () => {
        activeBreakpointResolver = null;
        activeBreakpointRejecter = null;
        state.pausedAtBreakpoint = false;
        notify();
        reject(new DOMException('Aborted', 'AbortError'));
      };
      activeBreakpointResolver = () => {
        if (signal) signal.removeEventListener('abort', onAbort);
        activeBreakpointResolver = null;
        activeBreakpointRejecter = null;
        state.pausedAtBreakpoint = false;
        notify();
        resolve();
      };
      activeBreakpointRejecter = (err) => {
        if (signal) signal.removeEventListener('abort', onAbort);
        activeBreakpointResolver = null;
        activeBreakpointRejecter = null;
        state.pausedAtBreakpoint = false;
        notify();
        reject(err);
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  function createMockSseResponse(item, source, isTextCompletion, signal) {
    const encoder = new TextEncoder();
    const fullText = String(item.text ?? '');
    const chunkSize = Math.max(1, Number(item.chunkSize ?? uiConfig.chunkSize) || 3);
    const chunkDelayMs = Math.max(0, Number(item.chunkDelayMs ?? uiConfig.chunkDelayMs) || 0);
    const breakAt = resolveBreakpointIndex(item);

    const stream = new ReadableStream({
      async start(controller) {
        state.isStreaming = true;
        state.pausedAtBreakpoint = false;
        state.breakpointBufferPreview = '';
        notify();

        let cursor = 0;
        let breakpointFired = false;

        try {
          while (cursor < fullText.length) {
            if (signal?.aborted) {
              throw new DOMException('Aborted', 'AbortError');
            }
            let nextCursor = Math.min(fullText.length, cursor + chunkSize);
            if (!breakpointFired && breakAt > cursor && nextCursor >= breakAt) {
              nextCursor = breakAt;
            }
            const slice = fullText.slice(cursor, nextCursor);
            cursor = nextCursor;

            const chunkPayload = formatStreamChunk(source, slice, isTextCompletion);
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunkPayload)}\n\n`));

            if (!breakpointFired && breakAt > 0 && cursor === breakAt) {
              breakpointFired = true;
              state.pausedAtBreakpoint = true;
              state.breakpointBufferPreview = fullText.slice(0, cursor);
              notify();
              await waitBreakpointResume(signal);
            } else if (cursor < fullText.length) {
              await sleepWithAbort(chunkDelayMs, signal);
            }
          }

          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        } catch (err) {
          if (err && err.name === 'AbortError') {
            try {
              controller.error(err);
            } catch (_) {}
          } else {
            state.lastError = err?.message || '流式模拟异常';
            try {
              controller.error(err);
            } catch (_) {}
          }
        } finally {
          state.isStreaming = false;
          state.pausedAtBreakpoint = false;
          notify();
        }
      },
      cancel() {
        if (activeBreakpointRejecter) {
          activeBreakpointRejecter(new DOMException('Cancelled', 'AbortError'));
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
      },
    });
  }

  // ======================== 3. fetch 拦截安装与卸载 ========================
  async function readRequestPayload(input, init) {
    let rawText = '';
    if (init && typeof init.body === 'string') {
      rawText = init.body;
    } else if (typeof pWin.Request !== 'undefined' && input instanceof pWin.Request) {
      try {
        rawText = await input.clone().text();
      } catch (_) {}
    }
    if (!rawText) return {};
    try {
      return JSON.parse(rawText);
    } catch (_) {
      return { _rawText: rawText };
    }
  }

  function extractPathname(input) {
    const urlStr =
      typeof input === 'string'
        ? input
        : input instanceof URL
        ? input.href
        : input && typeof input.url === 'string'
        ? input.url
        : '';
    if (!urlStr) return '';
    try {
      return new URL(urlStr, pWin.location?.origin || 'http://127.0.0.1').pathname;
    } catch (_) {
      return urlStr.split('?')[0];
    }
  }

  function isGenerateEndpoint(pathname) {
    return GENERATE_PATH_SUFFIXES.some((s) => pathname.endsWith(s));
  }

  function parseUiBreakpointOpts() {
    const raw = String(uiConfig.breakpointInput || '').trim();
    if (!raw) return {};
    if (/^\d+$/.test(raw)) {
      const n = Number(raw);
      return n > 0 ? { pauseAfterChars: n } : {};
    }
    return { pauseMatch: raw };
  }

  function nextQueuedReplyItem() {
    if (state.replyQueue.length > 0) {
      return state.replyQueue.shift();
    }
    const fallbackText = state.draftReply.trim() ? state.draftReply : state.defaultReply;
    return {
      id: nextId++,
      text: fallbackText,
      chunkSize: uiConfig.chunkSize,
      chunkDelayMs: uiConfig.chunkDelayMs,
      ...parseUiBreakpointOpts(),
    };
  }

  async function interceptedFetch(input, init = {}) {
    if (!state.enabled) {
      return callOrigFetch(input, init);
    }

    const pathname = extractPathname(input);
    if (!isGenerateEndpoint(pathname)) {
      return callOrigFetch(input, init);
    }

    const isTextCompletion = pathname.endsWith('/api/backends/text-completions/generate');
    const body = await readRequestPayload(input, init);
    const source = body.chat_completion_source || (isTextCompletion ? 'text_completion' : 'openai');
    const stream = body.stream !== false;
    const messages = Array.isArray(body.messages)
      ? body.messages
      : typeof body.prompt === 'string'
      ? [{ role: 'user', content: body.prompt }]
      : [];

    state.capturedRequests.unshift({
      id: nextId++,
      timestamp: new Date().toISOString(),
      path: pathname,
      source,
      stream,
      model: body.model || '',
      messages,
      rawBody: body,
    });
    if (state.capturedRequests.length > 15) {
      state.capturedRequests.length = 15;
    }

    const item = nextQueuedReplyItem();
    state.lastError = '';
    notify();

    const signal = init?.signal || (typeof pWin.Request !== 'undefined' && input instanceof pWin.Request ? input.signal : undefined);

    if (stream) {
      return createMockSseResponse(item, source, isTextCompletion, signal);
    }

    const payload = formatNonStreamPayload(source, String(item.text ?? ''), isTextCompletion);
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  function installFetchHook() {
    if (!origFetch) return;
    pWin.fetch = interceptedFetch;
  }

  function uninstallFetchHook() {
    if (origFetch) {
      pWin.fetch = origFetch;
    }
  }

  // ======================== 4. 公开编程 API（供人工/Agent/tavern-testkit 调用） ========================
  function enable() {
    state.enabled = true;
    installFetchHook();
    notify();
    return true;
  }

  function disable() {
    state.enabled = false;
    if (activeBreakpointRejecter) {
      activeBreakpointRejecter(new DOMException('Mock disabled', 'AbortError'));
    }
    uninstallFetchHook();
    notify();
    return true;
  }

  function queueReply(textOrOpts, extraOpts = {}) {
    const item =
      typeof textOrOpts === 'string'
        ? { text: textOrOpts, ...extraOpts }
        : { ...(textOrOpts || {}), ...extraOpts };
    item.id = nextId++;
    item.text = String(item.text ?? '');
    state.replyQueue.push(item);
    notify();
    return item.id;
  }

  function clearQueue() {
    state.replyQueue = [];
    notify();
  }

  function setDefaultReply(text) {
    state.defaultReply = String(text ?? '');
    notify();
  }

  function resume() {
    if (activeBreakpointResolver) {
      activeBreakpointResolver();
      return true;
    }
    return false;
  }

  function getCapturedRequests() {
    return state.capturedRequests.map((r) => ({ ...r }));
  }

  function getLastPrompt() {
    return state.capturedRequests[0] ? { ...state.capturedRequests[0] } : null;
  }

  function clearCaptured() {
    state.capturedRequests = [];
    notify();
  }

  function setPresetReplies(list) {
    if (!Array.isArray(list)) return;
    state.presets = list.map((x) => ({
      label: String(x.label || '预设'),
      text: String(x.text || ''),
    }));
    notify();
  }

  function thFn(name, globalCandidate) {
    if (typeof globalCandidate === 'function') return globalCandidate;
    const fn = pWin.TavernHelper?.[name];
    return typeof fn === 'function' ? fn.bind(pWin.TavernHelper) : null;
  }

  function getVars(scope = 'chat') {
    const fn = thFn('getVariables', typeof getVariables === 'function' ? getVariables : null);
    if (!fn) return {};
    try {
      return fn({ type: scope }) || {};
    } catch (err) {
      state.lastError = err?.message || '读取变量失败';
      return {};
    }
  }

  async function setVars(data, scope = 'chat') {
    const fn = thFn('replaceVariables', typeof replaceVariables === 'function' ? replaceVariables : null);
    if (!fn) {
      throw new Error('当前环境缺少 TavernHelper.replaceVariables');
    }
    await fn(data, { type: scope });
    state.varsStatusMsg = `已写入 ${scope} 变量 (${new Date().toLocaleTimeString()})`;
    refreshVarsEditor();
    notify();
    return true;
  }

  async function newChat() {
    const fn = thFn('triggerSlash', typeof triggerSlash === 'function' ? triggerSlash : null);
    if (fn) {
      await fn('/newchat');
      return true;
    }
    throw new Error('当前环境缺少 triggerSlash');
  }

  async function addMessages(msgs, opts = { refresh: 'affected' }) {
    const fn = thFn('createChatMessages', typeof createChatMessages === 'function' ? createChatMessages : null);
    if (!fn) {
      throw new Error('当前环境缺少 createChatMessages');
    }
    await fn(msgs, opts);
    return true;
  }

  async function deleteLastMessage() {
    const getLast = thFn('getLastMessageId', typeof getLastMessageId === 'function' ? getLastMessageId : null);
    const delMsgs = thFn('deleteChatMessages', typeof deleteChatMessages === 'function' ? deleteChatMessages : null);
    if (!getLast || !delMsgs) {
      throw new Error('当前环境缺少 getLastMessageId / deleteChatMessages');
    }
    const lastId = getLast();
    if (typeof lastId === 'number' && lastId >= 0) {
      await delMsgs([lastId], { refresh: 'affected' });
      // TavernHelper.deleteChatMessages 内部不会发射 SillyTavern 原生 MESSAGE_DELETED 事件，这里补发以对齐原生删楼行为
      const ctx = pWin.SillyTavern?.getContext?.();
      const delEv = ctx?.event_types?.MESSAGE_DELETED || (typeof tavern_events !== 'undefined' && tavern_events.MESSAGE_DELETED) || 'message_deleted';
      if (ctx?.eventSource?.emit) {
        await ctx.eventSource.emit(delEv, lastId);
      } else if (typeof eventEmit === 'function') {
        await eventEmit(delEv, lastId);
      }
      return lastId;
    }
    return -1;
  }

  function getListenerCounts(names) {
    const ctx = pWin.SillyTavern?.getContext?.();
    const eventsMap = ctx?.eventSource?.events || {};
    const list = Array.isArray(names) ? names : Object.keys(eventsMap);
    const out = {};
    for (const n of list) {
      out[n] = Array.isArray(eventsMap[n]) ? eventsMap[n].length : 0;
    }
    return out;
  }

  const publicApi = {
    enable,
    disable,
    isEnabled: () => state.enabled,
    queueReply,
    clearQueue,
    setDefaultReply,
    setPresetReplies,
    resume,
    isPausedAtBreakpoint: () => state.pausedAtBreakpoint,
    getCapturedRequests,
    getLastPrompt,
    clearCaptured,
    getVars,
    setVars,
    newChat,
    addMessages,
    deleteLastMessage,
    getListenerCounts,
    getState: getPublicSnapshot,
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };

  pWin[API_GLOBAL_KEY] = publicApi;

  // ======================== 5. 悬浮控制台 UI ========================
  let rootEl = null;

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function refreshVarsEditor(scope = uiConfig.varScope || 'chat') {
    try {
      state.varsJsonText = JSON.stringify(getVars(scope), null, 2);
    } catch (_) {
      state.varsJsonText = '{}';
    }
  }

  function buildUI() {
    const old = pDoc.getElementById(ROOT_DOM_ID);
    if (old) old.remove();

    const styleId = `${ROOT_DOM_ID}-style`;
    if (!pDoc.getElementById(styleId)) {
      const style = pDoc.createElement('style');
      style.id = styleId;
      style.textContent = `
        #${ROOT_DOM_ID} {
          position: fixed;
          z-index: 9997;
          left: 16px;
          bottom: 84px;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
          color: #e6edf3;
          user-select: none;
          font-size: 12px;
        }
        #${ROOT_DOM_ID} .dm-pill {
          display: flex;
          align-items: center;
          gap: 8px;
          background: rgba(18, 22, 29, 0.92);
          backdrop-filter: blur(8px);
          border: 1px solid rgba(240, 168, 76, 0.45);
          border-radius: 999px;
          padding: 6px 11px;
          box-shadow: 0 4px 16px rgba(0, 0, 0, 0.42);
          cursor: grab;
        }
        #${ROOT_DOM_ID} .dm-card {
          background: rgba(16, 20, 27, 0.95);
          backdrop-filter: blur(10px);
          border: 1px solid rgba(240, 168, 76, 0.4);
          border-radius: 10px;
          box-shadow: 0 8px 28px rgba(0, 0, 0, 0.5);
          width: 340px;
          max-height: 78vh;
          display: flex;
          flex-direction: column;
          overflow: hidden;
        }
        #${ROOT_DOM_ID} .dm-head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 8px 10px;
          background: rgba(30, 36, 46, 0.9);
          border-bottom: 1px solid rgba(255, 255, 255, 0.08);
          cursor: grab;
        }
        #${ROOT_DOM_ID} .dm-tabs {
          display: flex;
          border-bottom: 1px solid rgba(255, 255, 255, 0.08);
          background: rgba(22, 27, 35, 0.9);
        }
        #${ROOT_DOM_ID} .dm-tab {
          flex: 1;
          text-align: center;
          padding: 6px;
          cursor: pointer;
          color: #9ba7b4;
          border: 0;
          background: transparent;
          font-size: 11px;
        }
        #${ROOT_DOM_ID} .dm-tab.active {
          color: #f0a84c;
          border-bottom: 2px solid #f0a84c;
          font-weight: 600;
        }
        #${ROOT_DOM_ID} .dm-body {
          padding: 10px;
          display: flex;
          flex-direction: column;
          gap: 8px;
          overflow-y: auto;
        }
        #${ROOT_DOM_ID} button.dm-btn {
          background: rgba(255, 255, 255, 0.07);
          color: #e6edf3;
          border: 1px solid rgba(255, 255, 255, 0.14);
          border-radius: 6px;
          padding: 4px 8px;
          cursor: pointer;
          font-size: 11px;
        }
        #${ROOT_DOM_ID} button.dm-btn:hover {
          background: rgba(240, 168, 76, 0.2);
          border-color: rgba(240, 168, 76, 0.5);
        }
        #${ROOT_DOM_ID} button.dm-btn-on {
          background: #1f7a44;
          border-color: #2ea043;
          color: #fff;
        }
        #${ROOT_DOM_ID} button.dm-btn-warn {
          background: #9e6a03;
          border-color: #d29922;
          color: #fff;
        }
        #${ROOT_DOM_ID} textarea.dm-ta, #${ROOT_DOM_ID} input.dm-inp {
          width: 100%;
          box-sizing: border-box;
          background: #0d1117;
          color: #e6edf3;
          border: 1px solid #30363d;
          border-radius: 6px;
          padding: 6px;
          font-size: 11px;
          font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
          user-select: text;
        }
        #${ROOT_DOM_ID} .dm-row {
          display: flex;
          align-items: center;
          gap: 6px;
          flex-wrap: wrap;
        }
        #${ROOT_DOM_ID} .dm-pre {
          background: #0d1117;
          border: 1px solid #30363d;
          border-radius: 6px;
          padding: 6px;
          max-height: 140px;
          overflow-y: auto;
          font-size: 11px;
          white-space: pre-wrap;
          word-break: break-word;
          user-select: text;
          color: #b7c4d1;
        }
        #${ROOT_DOM_ID} .dm-dot {
          width: 8px;
          height: 8px;
          border-radius: 50%;
          display: inline-block;
        }
      `;
      pDoc.head.appendChild(style);
    }

    rootEl = pDoc.createElement('div');
    rootEl.id = ROOT_DOM_ID;
    if (uiConfig.posX !== null && uiConfig.posY !== null) {
      rootEl.style.left = `${uiConfig.posX}px`;
      rootEl.style.top = `${uiConfig.posY}px`;
      rootEl.style.right = 'auto';
      rootEl.style.bottom = 'auto';
    }
    pDoc.body.appendChild(rootEl);
    renderUI();
  }

  function attachDrag(handleEl) {
    if (!handleEl || !rootEl) return;
    handleEl.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button, input, textarea')) return;
      const rect = rootEl.getBoundingClientRect();
      const offsetX = e.clientX - rect.left;
      const offsetY = e.clientY - rect.top;

      const onMove = (ev) => {
        const x = Math.max(6, Math.min(pWin.innerWidth - rect.width - 6, ev.clientX - offsetX));
        const y = Math.max(6, Math.min(pWin.innerHeight - rect.height - 6, ev.clientY - offsetY));
        rootEl.style.left = `${x}px`;
        rootEl.style.top = `${y}px`;
        rootEl.style.right = 'auto';
        rootEl.style.bottom = 'auto';
        uiConfig.posX = Math.round(x);
        uiConfig.posY = Math.round(y);
      };
      const onUp = () => {
        pDoc.removeEventListener('pointermove', onMove);
        pDoc.removeEventListener('pointerup', onUp);
        saveUiConfig();
      };
      pDoc.addEventListener('pointermove', onMove);
      pDoc.addEventListener('pointerup', onUp);
    });
  }

  function renderUI() {
    if (!rootEl) return;
    const dotColor = state.enabled ? '#3fb950' : '#6e7681';
    const switchLabel = state.enabled ? '接管中 · 一键回退' : '已旁路 · 开启接管';

    if (uiConfig.collapsed) {
      rootEl.innerHTML = `
        <div class="dm-pill">
          <span class="dm-dot" style="background:${dotColor};"></span>
          <span style="font-weight:600;color:#f0a84c;">MOCK</span>
          <button class="dm-btn ${state.enabled ? 'dm-btn-on' : ''}" data-act="toggle-enable">${state.enabled ? '接管中' : '已关闭'}</button>
          ${state.pausedAtBreakpoint ? '<button class="dm-btn dm-btn-warn" data-act="resume-bp">继续吐字</button>' : ''}
          <button class="dm-btn" data-act="toggle-collapse">展开</button>
        </div>
      `;
      attachDrag(rootEl.querySelector('.dm-pill'));
      bindUIEvents();
      return;
    }

    const lastReq = state.capturedRequests[0];
    const formatMsgContent = (content) => {
      const str = typeof content === 'string' ? content : JSON.stringify(content ?? '');
      return uiConfig.promptFullView ? str : str.slice(0, 260);
    };
    const promptPreview = lastReq
      ? `[${lastReq.source} | stream=${lastReq.stream}]\n` +
        lastReq.messages.map((m, i) => `#${i} (${m.role}): ${formatMsgContent(m.content)}`).join('\n---\n')
      : '开启接管后在酒馆发送或重 roll，这里会展示截获的完整提示词（含世界书与上下文注入）。';

    const allPresets = [
      ...state.presets.map((p, idx) => ({ ...p, source: 'builtin', idx })),
      ...customPresets.map((p, idx) => ({ ...p, source: 'custom', idx })),
    ];
    const presetButtons = allPresets
      .map(
        (p) =>
          `<button class="dm-btn" data-act="pick-preset" data-source="${p.source}" data-idx="${p.idx}">${escapeHtml(p.label)}</button>`
      )
      .join('');

    const varScope = uiConfig.varScope || 'chat';
    const bodyHtml =
      uiConfig.activeTab === 'stream'
        ? `
          <div class="dm-row">
            ${presetButtons}
            <button class="dm-btn" data-act="save-custom-preset" title="把当前输入框文本存为自定义预设">+存预设</button>
            ${customPresets.length > 0 ? '<button class="dm-btn" data-act="clear-custom-presets">清自定义</button>' : ''}
          </div>
          <textarea class="dm-ta" rows="4" data-act="draft-input" placeholder="输入准备当作 AI 正文流式吐出的测试文本...">${escapeHtml(state.draftReply)}</textarea>
          <div class="dm-row">
            <button class="dm-btn" data-act="enqueue-draft">排入队列 (${state.replyQueue.length})</button>
            <button class="dm-btn" data-act="clear-queue">清空队列</button>
            ${state.pausedAtBreakpoint ? '<button class="dm-btn dm-btn-warn" data-act="resume-bp">继续断点吐字</button>' : ''}
          </div>
          <div class="dm-row" style="font-size:11px;color:#9ba7b4;">
            <span>每次字数</span>
            <input class="dm-inp" style="width:46px;" type="number" min="1" max="50" value="${uiConfig.chunkSize}" data-act="chunk-size" />
            <span>间隔(ms)</span>
            <input class="dm-inp" style="width:54px;" type="number" min="0" max="2000" step="10" value="${uiConfig.chunkDelayMs}" data-act="chunk-delay" />
          </div>
          <div class="dm-row" style="font-size:11px;color:#9ba7b4;">
            <span>流式断点</span>
            <input class="dm-inp" style="flex:1;" type="text" placeholder="可选：数字=字数，或匹配词如 </status>" value="${escapeHtml(uiConfig.breakpointInput || '')}" data-act="breakpoint-input" />
          </div>
          <div class="dm-row" style="justify-content:space-between;">
            <span style="color:#9ba7b4;font-size:11px;">提示词透视（最近捕获 ${state.capturedRequests.length}）</span>
            <div class="dm-row">
              <button class="dm-btn" data-act="toggle-prompt-full">${uiConfig.promptFullView ? '摘要' : '全文'}</button>
              <button class="dm-btn" data-act="copy-prompt">复制JSON</button>
              <button class="dm-btn" data-act="clear-captured">清空</button>
            </div>
          </div>
          <div class="dm-pre">${escapeHtml(promptPreview)}</div>
        `
        : `
          <div class="dm-row">
            <select class="dm-inp" style="width:92px;" data-act="var-scope">
              <option value="chat" ${varScope === 'chat' ? 'selected' : ''}>chat</option>
              <option value="global" ${varScope === 'global' ? 'selected' : ''}>global</option>
              <option value="character" ${varScope === 'character' ? 'selected' : ''}>character</option>
              <option value="preset" ${varScope === 'preset' ? 'selected' : ''}>preset</option>
            </select>
            <button class="dm-btn" data-act="refresh-vars">读取</button>
            <button class="dm-btn" data-act="apply-vars">覆写写入</button>
            <button class="dm-btn" data-act="new-chat">新建空白房</button>
          </div>
          <textarea class="dm-ta" rows="7" data-act="vars-editor" placeholder="当前作用域变量 JSON...">${escapeHtml(state.varsJsonText)}</textarea>
          <div class="dm-row">
            <button class="dm-btn" data-act="push-draft-msg">插伪造AI楼</button>
            <button class="dm-btn" data-act="del-last-msg">删最后一楼</button>
            <button class="dm-btn" data-act="inspect-listeners">查全部监听</button>
          </div>
          ${state.varsStatusMsg ? `<div class="dm-pre" style="max-height:70px;">${escapeHtml(state.varsStatusMsg)}</div>` : ''}
        `;

    rootEl.innerHTML = `
      <div class="dm-card">
        <div class="dm-head">
          <span style="display:flex;align-items:center;gap:6px;font-weight:600;color:#f0a84c;">
            <span class="dm-dot" style="background:${dotColor};"></span>
            ST DEV MOCK
          </span>
          <div class="dm-row">
            <button class="dm-btn ${state.enabled ? 'dm-btn-on' : ''}" data-act="toggle-enable">${switchLabel}</button>
            <button class="dm-btn" data-act="toggle-collapse">收起</button>
          </div>
        </div>
        <div class="dm-tabs">
          <button class="dm-tab ${uiConfig.activeTab === 'stream' ? 'active' : ''}" data-act="tab-stream">流式与透视</button>
          <button class="dm-tab ${uiConfig.activeTab === 'vars' ? 'active' : ''}" data-act="tab-vars">变量与楼层</button>
        </div>
        <div class="dm-body">
          ${bodyHtml}
          ${state.infoMsg ? `<div style="color:#7ee787;font-size:11px;">${escapeHtml(state.infoMsg)}</div>` : ''}
          ${state.lastError ? `<div style="color:#ff7b72;font-size:11px;">${escapeHtml(state.lastError)}</div>` : ''}
        </div>
      </div>
    `;

    attachDrag(rootEl.querySelector('.dm-head'));
    bindUIEvents();
  }

  function bindUIEvents() {
    if (!rootEl) return;
    rootEl.querySelectorAll('[data-act]').forEach((el) => {
      const act = el.getAttribute('data-act');
      if (act === 'toggle-enable') {
        el.onclick = () => (state.enabled ? disable() : enable());
      } else if (act === 'toggle-collapse') {
        el.onclick = () => {
          uiConfig.collapsed = !uiConfig.collapsed;
          if (!uiConfig.collapsed && uiConfig.activeTab === 'vars' && !state.varsJsonText) {
            refreshVarsEditor();
          }
          saveUiConfig();
          renderUI();
        };
      } else if (act === 'tab-stream') {
        el.onclick = () => {
          uiConfig.activeTab = 'stream';
          saveUiConfig();
          renderUI();
        };
      } else if (act === 'tab-vars') {
        el.onclick = () => {
          uiConfig.activeTab = 'vars';
          refreshVarsEditor();
          saveUiConfig();
          renderUI();
        };
      } else if (act === 'pick-preset') {
        el.onclick = () => {
          const src = el.getAttribute('data-source');
          const idx = Number(el.getAttribute('data-idx'));
          const p = src === 'custom' ? customPresets[idx] : state.presets[idx];
          if (p) {
            state.draftReply = p.text;
            renderUI();
          }
        };
      } else if (act === 'save-custom-preset') {
        el.onclick = () => {
          const text = state.draftReply.trim();
          if (!text) return;
          const label = `自定义#${customPresets.length + 1}`;
          customPresets.push({ label, text });
          saveCustomPresets();
          renderUI();
        };
      } else if (act === 'clear-custom-presets') {
        el.onclick = () => {
          customPresets = [];
          saveCustomPresets();
          renderUI();
        };
      } else if (act === 'draft-input') {
        el.oninput = (ev) => {
          state.draftReply = ev.target.value;
        };
      } else if (act === 'enqueue-draft') {
        el.onclick = () => {
          if (state.draftReply.trim()) queueReply(state.draftReply, parseUiBreakpointOpts());
        };
      } else if (act === 'clear-queue') {
        el.onclick = () => clearQueue();
      } else if (act === 'resume-bp') {
        el.onclick = () => resume();
      } else if (act === 'chunk-size') {
        el.onchange = (ev) => {
          uiConfig.chunkSize = Math.max(1, Number(ev.target.value) || 3);
          saveUiConfig();
        };
      } else if (act === 'chunk-delay') {
        el.onchange = (ev) => {
          uiConfig.chunkDelayMs = Math.max(0, Number(ev.target.value) || 0);
          saveUiConfig();
        };
      } else if (act === 'breakpoint-input') {
        el.oninput = (ev) => {
          uiConfig.breakpointInput = ev.target.value;
          saveUiConfig();
        };
      } else if (act === 'toggle-prompt-full') {
        el.onclick = () => {
          uiConfig.promptFullView = !uiConfig.promptFullView;
          saveUiConfig();
          renderUI();
        };
      } else if (act === 'copy-prompt') {
        el.onclick = async () => {
          const lastReq = state.capturedRequests[0];
          if (!lastReq) return;
          const payload = JSON.stringify(lastReq, null, 2);
          try {
            if (pWin.navigator?.clipboard?.writeText) {
              await pWin.navigator.clipboard.writeText(payload);
              state.lastError = '';
              state.infoMsg = '已复制最近捕获请求 JSON 到剪贴板';
            } else {
              state.infoMsg = '';
              state.lastError = '当前环境不支持剪贴板 API，请点“全文”直接选中复制';
            }
          } catch (_) {
            state.infoMsg = '';
            state.lastError = '剪贴板写入被拦截，请点“全文”直接选中复制';
          }
          renderUI();
        };
      } else if (act === 'clear-captured') {
        el.onclick = () => clearCaptured();
      } else if (act === 'var-scope') {
        el.onchange = (ev) => {
          uiConfig.varScope = ev.target.value || 'chat';
          saveUiConfig();
          refreshVarsEditor(uiConfig.varScope);
          state.varsStatusMsg = `已切换至 ${uiConfig.varScope} 作用域`;
          renderUI();
        };
      } else if (act === 'refresh-vars') {
        el.onclick = () => {
          const scope = uiConfig.varScope || 'chat';
          refreshVarsEditor(scope);
          state.varsStatusMsg = `已刷新当前 ${scope} 变量`;
          renderUI();
        };
      } else if (act === 'vars-editor') {
        el.oninput = (ev) => {
          state.varsJsonText = ev.target.value;
        };
      } else if (act === 'apply-vars') {
        el.onclick = async () => {
          const scope = uiConfig.varScope || 'chat';
          try {
            const parsed = JSON.parse(state.varsJsonText || '{}');
            await setVars(parsed, scope);
          } catch (err) {
            state.lastError = `JSON 解析或写入失败: ${err?.message}`;
            renderUI();
          }
        };
      } else if (act === 'new-chat') {
        el.onclick = async () => {
          try {
            await newChat();
            state.varsStatusMsg = '已新建空白测试会话';
            renderUI();
          } catch (err) {
            state.lastError = err?.message;
            renderUI();
          }
        };
      } else if (act === 'push-draft-msg') {
        el.onclick = async () => {
          const text = state.draftReply.trim() || state.defaultReply;
          try {
            await addMessages([{ role: 'assistant', message: text }]);
            state.varsStatusMsg = '已直接插入一条 AI 测试楼层';
            renderUI();
          } catch (err) {
            state.lastError = err?.message;
            renderUI();
          }
        };
      } else if (act === 'del-last-msg') {
        el.onclick = async () => {
          try {
            const deletedId = await deleteLastMessage();
            state.varsStatusMsg = deletedId >= 0 ? `已删除第 ${deletedId} 楼` : '没有可删除的楼层';
            renderUI();
          } catch (err) {
            state.lastError = err?.message;
            renderUI();
          }
        };
      } else if (act === 'inspect-listeners') {
        el.onclick = () => {
          const counts = getListenerCounts();
          state.varsStatusMsg = JSON.stringify(counts);
          renderUI();
        };
      }
    });
  }

  // ======================== 6. 生命周期清理 ========================
  function destroy() {
    disable();
    const el = pDoc.getElementById(ROOT_DOM_ID);
    if (el) el.remove();
    if (pWin[API_GLOBAL_KEY] === publicApi) {
      delete pWin[API_GLOBAL_KEY];
    }
  }

  pWin[`__${SCRIPT_NS}_cleanup`] = destroy;
  buildUI();
})();
