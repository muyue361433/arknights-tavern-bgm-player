/**
 * 端到端自动化验证脚本（零 npm 依赖，需 Node >= 22）：
 * - 默认（--offline）：在 Node Web Streams + VM 沙盒中用真实 SillyTavern SSE 解析、真实正则引擎、
 *   真实 ChatMessageSwiped 契约同时运行 tavern_dev_mock.js 与 tavern/player_script.js 完成全链路断言。
 * - 真机模式（--live）：通过 CDP 启动带 --autoplay-policy=no-user-gesture-required 的 Chrome 分身，
 *   连接本地运行中的 SillyTavern（默认 http://127.0.0.1:8000/）实测通用调试器与角色卡。
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEV_MOCK_JS = path.join(ROOT_DIR, 'tools', 'tavern_dev_mock', 'tavern_dev_mock.js');
const PLAYER_JS = path.join(ROOT_DIR, 'tavern', 'player_script.js');
const REGEX_JSON = path.join(ROOT_DIR, 'tavern', 'regex_bgm_hide.json');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function createSuite(name) {
  const results = [];
  return {
    async check(label, fn) {
      try {
        const res = await fn();
        const ok = typeof res === 'boolean' ? res : Boolean(res?.ok);
        const detail = typeof res === 'object' && res?.detail ? ` | ${res.detail}` : '';
        results.push({ label, ok });
        console.log(`${ok ? 'PASS' : 'FAIL'} - ${label}${detail}`);
        if (!ok) process.exitCode = 1;
      } catch (err) {
        results.push({ label, ok: false });
        console.log(`FAIL - ${label} | ${err?.stack || err}`);
        process.exitCode = 1;
      }
    },
    done() {
      const passed = results.filter((r) => r.ok).length;
      console.log(`\n[${name}] ${passed}/${results.length} passed.`);
      return passed === results.length ? 0 : 1;
    },
  };
}

// 复刻 SillyTavern openai.js 的 SSE 行解码与 getStreamingReply
function extractStreamingDelta(data, source) {
  if (source === 'claude') return data?.delta?.text || '';
  if (source === 'makersuite' || source === 'vertexai') {
    return data?.candidates?.[0]?.content?.parts?.filter((x) => !x.thought)?.map((x) => x.text)?.[0] || '';
  }
  if (source === 'cohere') return data?.delta?.message?.content?.text || '';
  if (source === 'text_completion') return data?.choices?.[0]?.text || '';
  return data?.choices?.[0]?.delta?.content ?? data?.choices?.[0]?.message?.content ?? data?.choices?.[0]?.text ?? '';
}

function extractNonStreamText(data, source) {
  if (source === 'claude') return data?.content?.[0]?.text || '';
  if (source === 'makersuite' || source === 'vertexai') return data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  if (source === 'cohere') return data?.message?.content?.[0]?.text || '';
  if (source === 'text_completion') return data?.choices?.[0]?.text ?? data?.results?.[0]?.text ?? '';
  return data?.choices?.[0]?.message?.content || '';
}

function compileTavernRegex(regexEntry) {
  const raw = regexEntry.findRegex;
  const lastSlash = raw.lastIndexOf('/');
  const pattern = raw.slice(1, lastSlash);
  const flags = raw.slice(lastSlash + 1);
  return new RegExp(pattern, flags);
}

function runRegexChain(text, entries) {
  let out = String(text ?? '');
  for (const entry of entries) {
    if (entry.disabled) continue;
    const re = compileTavernRegex(entry);
    out = out.replace(re, entry.replaceString ?? '');
  }
  return out;
}

function buildOfflineHarness() {
  const rawRegex = JSON.parse(fs.readFileSync(REGEX_JSON, 'utf8'));
  const regexList = Array.isArray(rawRegex) ? rawRegex : [rawRegex];
  const markdownRegexes = regexList.filter((r) => r.markdownOnly);
  const promptRegexes = regexList.filter((r) => r.promptOnly);

  const storage = new Map();
  const localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  };

  class MockElement {
    constructor(tag = 'div', ownerDoc = null) {
      this.tagName = tag.toUpperCase();
      this.ownerDocument = ownerDoc;
      this.id = '';
      this.style = {};
      this.children = [];
      this._attrs = new Map();
      this._innerHTML = '';
      this.value = '';
      this.title = '';
    }
    setAttribute(k, v) { this._attrs.set(k, String(v)); }
    getAttribute(k) { return this._attrs.get(k) ?? null; }
    appendChild(child) {
      this.children.push(child);
      if (child.id && this.ownerDocument) this.ownerDocument._byId.set(child.id, child);
      return child;
    }
    remove() {
      if (this.id && this.ownerDocument) this.ownerDocument._byId.delete(this.id);
    }
    set innerHTML(v) { this._innerHTML = String(v); }
    get innerHTML() { return this._innerHTML; }
    querySelector() { return null; }
    querySelectorAll() { return []; }
    addEventListener() {}
    removeEventListener() {}
    getBoundingClientRect() { return { left: 0, top: 0, width: 300, height: 80 }; }
    closest() { return null; }
  }

  const pDoc = {
    _byId: new Map(),
    _listeners: new Map(),
    head: null,
    body: null,
    createElement(tag) { return new MockElement(tag, this); },
    getElementById(id) { return this._byId.get(id) || null; },
    addEventListener(ev, fn) {
      if (!this._listeners.has(ev)) this._listeners.set(ev, new Set());
      this._listeners.get(ev).add(fn);
    },
    removeEventListener(ev, fn) {
      this._listeners.get(ev)?.delete(fn);
    },
    dispatchEvent(evObj) {
      const list = [...(this._listeners.get(evObj.type) || [])];
      for (const fn of list) fn(evObj);
      return true;
    },
  };
  pDoc.head = new MockElement('head', pDoc);
  pDoc.body = new MockElement('body', pDoc);

  const audioInstances = [];
  class MockAudio {
    constructor() {
      this.src = '';
      this.volume = 1;
      this.paused = true;
      this.loop = false;
      this.currentTime = 0;
      this.duration = 180;
      this.preload = 'auto';
      this._listeners = new Map();
      audioInstances.push(this);
    }
    addEventListener(ev, fn, opts = {}) {
      if (!this._listeners.has(ev)) this._listeners.set(ev, new Set());
      const entry = { fn, once: Boolean(opts && opts.once) };
      this._listeners.get(ev).add(entry);
    }
    removeEventListener(ev, fn) {
      const set = this._listeners.get(ev);
      if (!set) return;
      for (const entry of [...set]) {
        if (entry.fn === fn) set.delete(entry);
      }
    }
    async dispatchEvent(ev) {
      const set = this._listeners.get(ev);
      if (!set) return;
      for (const entry of [...set]) {
        if (entry.once) set.delete(entry);
        await entry.fn();
      }
    }
    removeAttribute(attr) { if (attr === 'src') this.src = ''; }
    load() {
      if (!this.src) return;
      queueMicrotask(() => {
        this.dispatchEvent('canplay');
      });
    }
    async play() {
      this.paused = false;
    }
    pause() {
      this.paused = true;
    }
  }

  const eventsMap = {};
  async function eventEmit(name, ...args) {
    const list = eventsMap[name] || [];
    for (const fn of [...list]) {
      await fn(...args);
    }
  }
  function eventOn(name, fn) {
    if (!eventsMap[name]) eventsMap[name] = [];
    eventsMap[name].push(fn);
    return {
      stop: () => {
        eventsMap[name] = (eventsMap[name] || []).filter((x) => x !== fn);
      },
    };
  }

  const chatMessages = [];
  let chatVars = {};
  const injectedPrompts = new Map();

  let origFetchCalls = 0;
  const origFetch = async (input, init = {}) => {
    origFetchCalls += 1;
    const url = typeof input === 'string' ? input : input?.url || '';
    if (url.endsWith('.mp3')) {
      return new Response(new Uint8Array(2048), { status: 200, headers: { 'Content-Type': 'audio/mp3' } });
    }
    return new Response(JSON.stringify({ ok: true, passthrough: true, url }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const tavern_events = {
    STREAM_TOKEN_RECEIVED: 'stream_token_received',
    GENERATION_AFTER_COMMANDS: 'generation_after_commands',
    MESSAGE_RECEIVED: 'message_received',
    MESSAGE_SWIPED: 'message_swiped',
    MESSAGE_DELETED: 'message_deleted',
    CHAT_CHANGED: 'chat_changed',
  };

  const pWin = {
    document: pDoc,
    localStorage,
    innerWidth: 1280,
    innerHeight: 800,
    location: { origin: 'http://127.0.0.1:8000' },
    fetch: origFetch,
    Request,
    Response,
    ReadableStream,
    TextEncoder,
    TextDecoder,
    DOMException,
    AbortController,
    URL,
    SillyTavern: {
      getContext: () => ({
        eventSource: { events: eventsMap, emit: eventEmit },
      }),
    },
    addEventListener() {},
    removeEventListener() {},
  };
  pWin.parent = pWin;

  const sharedGlobals = {
    window: pWin,
    parent: pWin,
    document: pDoc,
    localStorage,
    fetch: (...args) => pWin.fetch(...args),
    Request,
    Response,
    ReadableStream,
    TextEncoder,
    TextDecoder,
    DOMException,
    AbortController,
    URL,
    Audio: MockAudio,
    performance,
    requestAnimationFrame: (fn) => setTimeout(() => fn(performance.now()), 0),
    cancelAnimationFrame: (id) => clearTimeout(id),
    setTimeout,
    clearTimeout,
    console,
    tavern_events,
    eventOn,
    eventEmit,
    getVariables: ({ type } = {}) => (type === 'chat' ? structuredClone(chatVars) : {}),
    replaceVariables: async (data, { type } = {}) => {
      if (type === 'chat') chatVars = structuredClone(data);
    },
    injectPrompts: (list) => {
      for (const item of list) injectedPrompts.set(item.id, item);
    },
    uninjectPrompts: (ids) => {
      for (const id of ids) injectedPrompts.delete(id);
    },
    getLastMessageId: () => chatMessages.length - 1,
    getChatMessages: (range, opts = {}) => {
      const includeSwipes = Boolean(opts?.include_swipes);
      const mapMsg = (m) => {
        if (includeSwipes) {
          return {
            message_id: m.message_id,
            name: m.name || 'Char',
            role: m.role,
            is_hidden: false,
            swipe_id: m.swipe_id,
            swipes: [...m.swipes],
            swipes_data: m.swipes.map(() => ({})),
            swipes_info: m.swipes.map(() => ({})),
          };
        }
        return {
          message_id: m.message_id,
          name: m.name || 'Char',
          role: m.role,
          is_hidden: false,
          message: m.swipes[m.swipe_id],
          data: {},
          extra: {},
        };
      };
      if (range === '0-{{lastMessageId}}') return chatMessages.map(mapMsg);
      const id = Number(range);
      const found = chatMessages.find((m) => m.message_id === id);
      return found ? [mapMsg(found)] : [];
    },
    setChatMessages: async (updates) => {
      for (const u of updates) {
        const msg = chatMessages.find((m) => m.message_id === u.message_id);
        if (msg && typeof u.message === 'string') {
          msg.swipes[msg.swipe_id] = u.message;
        }
      }
    },
    createChatMessages: async (list) => {
      for (const item of list) {
        chatMessages.push({
          message_id: chatMessages.length,
          role: item.role,
          swipe_id: 0,
          swipes: [item.message],
        });
      }
    },
    deleteChatMessages: async (ids) => {
      for (const id of ids) {
        const idx = chatMessages.findIndex((m) => m.message_id === id);
        if (idx >= 0) chatMessages.splice(idx, 1);
      }
    },
    triggerSlash: async (cmd) => {
      if (cmd === '/newchat') {
        chatMessages.length = 0;
        chatVars = {};
      }
    },
  };

  // 运行真实调试器脚本与真实播放器脚本
  vm.runInNewContext(fs.readFileSync(DEV_MOCK_JS, 'utf8'), sharedGlobals, { filename: 'tavern_dev_mock.js' });
  vm.runInNewContext(fs.readFileSync(PLAYER_JS, 'utf8'), sharedGlobals, { filename: 'player_script.js' });

  // 模拟真实 SillyTavern 发送一次生成请求并驱动完整事件链
  async function simulateTavernGenerate({
    userText = '继续推进剧情',
    source = 'openai',
    stream = true,
    isSwipe = false,
    signal,
    onStreamChunk,
  } = {}) {
    if (!isSwipe && userText !== null) {
      chatMessages.push({
        message_id: chatMessages.length,
        role: 'user',
        swipe_id: 0,
        swipes: [userText],
      });
    }

    await eventEmit(tavern_events.GENERATION_AFTER_COMMANDS, isSwipe ? 'swipe' : 'normal');

    const messagesToSend = [];
    for (const p of injectedPrompts.values()) {
      messagesToSend.push({ role: p.role || 'system', content: p.content });
    }
    for (const m of chatMessages) {
      const rawContent = m.swipes[m.swipe_id];
      const promptContent = m.role === 'assistant' ? runRegexChain(rawContent, promptRegexes) : rawContent;
      messagesToSend.push({ role: m.role, content: promptContent });
    }

    const resp = await pWin.fetch('/api/backends/chat-completions/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        chat_completion_source: source,
        stream,
        model: 'mock-model',
        messages: messagesToSend,
      }),
    });

    let fullText = '';
    if (stream) {
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const parts = buf.split('\n\n');
        buf = parts.pop() || '';
        for (const frame of parts) {
          const line = frame.trim();
          if (!line.startsWith('data:')) continue;
          const payloadStr = line.slice(5).trim();
          if (payloadStr === '[DONE]') continue;
          const parsed = JSON.parse(payloadStr);
          const delta = extractStreamingDelta(parsed, source);
          fullText += delta;
          if (onStreamChunk) await onStreamChunk(fullText);
          await eventEmit(tavern_events.STREAM_TOKEN_RECEIVED, fullText);
        }
      }
    } else {
      const data = await resp.json();
      fullText = extractNonStreamText(data, source);
    }

    let targetMsgId;
    if (isSwipe && chatMessages.length > 0 && chatMessages[chatMessages.length - 1].role === 'assistant') {
      const last = chatMessages[chatMessages.length - 1];
      last.swipes.push(fullText);
      last.swipe_id = last.swipes.length - 1;
      targetMsgId = last.message_id;
    } else {
      targetMsgId = chatMessages.length;
      chatMessages.push({
        message_id: targetMsgId,
        role: 'assistant',
        swipe_id: 0,
        swipes: [fullText],
      });
    }

    await eventEmit(tavern_events.MESSAGE_RECEIVED, targetMsgId);
    return { targetMsgId, fullText };
  }

  return {
    pWin,
    pDoc,
    sharedGlobalsForReload: sharedGlobals,
    origFetch,
    getOrigFetchCalls: () => origFetchCalls,
    chatMessages,
    getChatVars: () => chatVars,
    injectedPrompts,
    markdownRegexes,
    promptRegexes,
    renderMarkdownRegex: (text) => runRegexChain(text, markdownRegexes),
    renderPromptRegex: (text) => runRegexChain(text, promptRegexes),
    simulateTavernGenerate,
    eventEmit,
    tavern_events,
    audioInstances,
  };
}

async function runOfflineTests() {
  const h = buildOfflineHarness();
  const mock = h.pWin.__TAVERN_DEV_MOCK__;
  const s = createSuite('Offline E2E (tavern_dev_mock + player_script)');

  await s.check('1. 开关未开启时请求全部透传 origFetch，开启后仅截获生成端点', async () => {
    assert.equal(mock.isEnabled(), false);
    const beforeCalls = h.getOrigFetchCalls();
    await h.pWin.fetch('/api/backends/chat-completions/generate', { method: 'POST', body: '{}' });
    assert.equal(h.getOrigFetchCalls(), beforeCalls + 1);

    mock.enable();
    await h.pWin.fetch('/api/chats/save', { method: 'POST', body: '{}' });
    assert.equal(h.getOrigFetchCalls(), beforeCalls + 2);
    return { ok: h.pWin.fetch !== h.origFetch, detail: '普通请求透传、生成端点已挂载接管' };
  });

  await s.check('2. 多 API Source 协议兼容（openai/claude/makersuite 流式 + 非流式）', async () => {
    for (const src of ['openai', 'claude', 'makersuite']) {
      mock.queueReply({ text: `协议-${src}`, chunkSize: 3, chunkDelayMs: 0 });
      const res = await h.simulateTavernGenerate({ userText: null, source: src, stream: true });
      assert.equal(res.fullText, `协议-${src}`);
    }
    mock.queueReply({ text: '非流式整包响应', chunkDelayMs: 0 });
    const nonStream = await h.simulateTavernGenerate({ userText: null, source: 'openai', stream: false });
    assert.equal(nonStream.fullText, '非流式整包响应');
    return { ok: true, detail: 'openai/claude/makersuite 与 stream:false 全通过' };
  });

  await s.check('3. 确定性流式断点处正则零闪烁 + 放行后抢跑切歌 + 落地阅后即焚', async () => {
    await mock.newChat();
    mock.clearCaptured();
    mock.queueReply({
      text: '<bgm>《Operation Blade》</bgm>\n警报声响彻罗德岛甲板！',
      chunkSize: 4,
      chunkDelayMs: 5,
      pauseMatch: '<bgm>《Oper',
    });

    let renderedDuringPause = null;
    const genPromise = h.simulateTavernGenerate({
      userText: '敌人攻进来了',
      source: 'openai',
      stream: true,
    });

    // 等流式走到断点处暂停
    for (let i = 0; i < 60 && !mock.isPausedAtBreakpoint(); i++) {
      await sleep(10);
    }
    assert.equal(mock.isPausedAtBreakpoint(), true, '未能到达流式断点');
    const bpState = mock.getState();
    assert.ok(bpState.pausedAtBreakpoint);

    // 模拟酒馆正则对半截流式标签与落地折叠条的处理
    const partialStream = '<bgm>《Oper';
    renderedDuringPause = h.renderMarkdownRegex(partialStream);
    assert.equal(renderedDuringPause, '', `半截标签泄露到界面: ${renderedDuringPause}`);

    mock.resume();
    const { targetMsgId } = await genPromise;
    await sleep(30);

    const landedText = h.chatMessages.find((m) => m.message_id === targetMsgId).swipes[0];
    const renderedFold = h.renderMarkdownRegex(landedText);
    const promptStripped = h.renderPromptRegex(landedText);
    const vars = h.getChatVars();
    const snap = vars.ak_bgm_player_v1?.snapshots?.[`${targetMsgId}:0`];

    assert.equal(landedText, '警报声响彻罗德岛甲板！', `落地原文应彻底擦除 <bgm> 标签: ${landedText}`);
    assert.equal(renderedFold, '警报声响彻罗德岛甲板！');
    assert.equal(promptStripped, '警报声响彻罗德岛甲板！', '仅格式提示词正则应剥干净历史 <bgm> 标签');
    assert.ok(snap?.currentTrackId, '落地快照未记录 currentTrackId');

    // 验证前置 <thinking> 思维链之后出现 <bgm> 独立行时，正则与阅后即焚也能精确剥离且不伤正文
    const withThinking = '<thinking>内部推演：准备切入战斗。</thinking>\n<bgm>《Operation Blade》</bgm>\n甲板警报骤响。';
    assert.equal(
      h.renderMarkdownRegex(withThinking),
      '<thinking>内部推演：准备切入战斗。</thinking>\n甲板警报骤响。',
      '前置 thinking 后的 <bgm> 应被展示正则彻底置空'
    );
    assert.equal(
      h.renderMarkdownRegex('<thinking>推理中</thinking>\n<bgm>《Oper'),
      '<thinking>推理中</thinking>\n',
      '前置 thinking 后的半截流式 <bgm> 也应被流式预隐藏'
    );
    mock.queueReply({ text: withThinking, chunkDelayMs: 0 });
    const thinkingRes = await h.simulateTavernGenerate({ userText: '测试前置思维链兼容', stream: true });
    await sleep(20);
    const thinkingLanded = h.chatMessages.find((m) => m.message_id === thinkingRes.targetMsgId).swipes[0];
    assert.equal(
      thinkingLanded,
      '<thinking>内部推演：准备切入战斗。</thinking>\n甲板警报骤响。',
      `前置 thinking 落地后应仅擦净 <bgm> 标签: ${thinkingLanded}`
    );

    return { ok: true, detail: `断点渲染=${JSON.stringify(renderedDuringPause)} | 阅后即焚+前置thinking无痕隐藏通过 | 曲目=${snap.currentTrackId}` };
  });

  await s.check('4. 提示词透视捕获到播放器反哺的当前播放曲目上下文', async () => {
    mock.queueReply({ text: '众人各自就位。', chunkDelayMs: 0 });
    await h.simulateTavernGenerate({ userText: '稳住阵线', stream: true });
    const captured = mock.getLastPrompt();
    const joined = captured.messages.map((m) => m.content).join('\n');
    assert.ok(joined.includes('Operation Blade'), '捕获到的提示词中缺少当前曲目反哺');
    return { ok: true, detail: '提示词透视验证通过' };
  });

  await s.check('5. 多 Swipe 重 Roll 快照隔离与切换恢复', async () => {
    // 对当前楼层（第 1 轮 AI 回复或上一轮无标签回复）做一次带歌名的 swipe 0 与 swipe 1
    mock.queueReply({ text: '<bgm>《Operation Blade》</bgm>\n分支零：刀光破空。', chunkDelayMs: 0 });
    const { targetMsgId } = await h.simulateTavernGenerate({ userText: '开打', stream: true });
    await sleep(20);

    mock.queueReply({ text: '<bgm>《37℃》</bgm>\n分支一：风雪弥漫。', chunkDelayMs: 0 });
    await h.simulateTavernGenerate({ isSwipe: true, stream: true });
    await sleep(20);

    const varsAfterSwipe1 = h.getChatVars();
    const snap0 = varsAfterSwipe1.ak_bgm_player_v1?.snapshots?.[`${targetMsgId}:0`];
    const snap1 = varsAfterSwipe1.ak_bgm_player_v1?.snapshots?.[`${targetMsgId}:1`];
    assert.ok(snap0 && snap1, '两个 swipe 快照应独立保存');
    assert.notEqual(snap0.currentTrackId, snap1.currentTrackId, '两个 swipe 快照不应相互覆盖');

    // 切回 swipe 0 并触发 MESSAGE_SWIPED
    const targetMsg = h.chatMessages.find((m) => m.message_id === targetMsgId);
    targetMsg.swipe_id = 0;
    await h.eventEmit(h.tavern_events.MESSAGE_SWIPED, targetMsgId);
    await sleep(20);

    const injectedText = h.injectedPrompts.get('ak_bgm_now_playing_context')?.content || '';
    assert.ok(injectedText.includes('Operation Blade'), `切回 swipe 0 后上下文应退回 Operation Blade，实际=${injectedText}`);
    return { ok: true, detail: `swipe0=${snap0.currentTrackId} vs swipe1=${snap1.currentTrackId}` };
  });

  await s.check('6. 静音留白硬切与删楼回退', async () => {
    mock.queueReply({ text: '<bgm>静音留白</bgm>\n空气彻底凝固。', chunkDelayMs: 0 });
    const { targetMsgId } = await h.simulateTavernGenerate({ userText: '停下', stream: true });
    await sleep(20);
    assert.ok(h.injectedPrompts.get('ak_bgm_now_playing_context')?.content.includes('静音留白'));

    // 删掉这楼，触发 MESSAGE_DELETED
    h.chatMessages.pop();
    await h.eventEmit(h.tavern_events.MESSAGE_DELETED, targetMsgId);
    await sleep(20);
    const afterDelete = h.injectedPrompts.get('ak_bgm_now_playing_context')?.content || '';
    assert.ok(!afterDelete.includes('静音留白'), `删楼后不应停留在静音留白，实际=${afterDelete}`);
    return { ok: true, detail: `删楼后回退=${afterDelete}` };
  });

  await s.check('7. AbortSignal 中断挂起中的断点流式', async () => {
    const ac = new AbortController();
    mock.queueReply({ text: '<bgm>紧张对峙</bgm>\n中途取消测试', pauseAfterChars: 5, chunkDelayMs: 5 });
    const p = h.simulateTavernGenerate({ userText: '测试停止', signal: ac.signal });
    for (let i = 0; i < 60 && !mock.isPausedAtBreakpoint(); i++) await sleep(10);
    assert.equal(mock.isPausedAtBreakpoint(), true);
    ac.abort();
    await assert.rejects(p, (err) => err?.name === 'AbortError');
    return { ok: true, detail: '停止生成成功打断挂起流' };
  });

  await s.check('8. 非流式「静音留白 | 歌曲」：防 scroll 误触发 + 等 User 滑屏后再渐入', async () => {
    mock.queueReply({ text: '<bgm>静音留白 | 《37℃》</bgm>\n漫长沉默之后，雪声忽然清晰起来。', chunkDelayMs: 0 });
    const { targetMsgId } = await h.simulateTavernGenerate({ userText: '雪原静默', stream: false });
    await sleep(30);

    // 音频虽已加载就绪，但未监测到真实 User 动作前必须保持静默待命（不能发声）
    assert.equal(h.audioInstances.every((a) => a.paused), true, '未监测到 User 行为前不应抢跑播放');
    const pillBefore = h.pDoc.getElementById('ak-bgm-floating-root')?.innerHTML || '';
    assert.ok(pillBefore.includes('留白待命：37℃'), `待命浮窗应提示留白待命: ${pillBefore}`);

    // 程序性 scroll 不能误触发渐入
    h.pDoc.dispatchEvent({ type: 'scroll' });
    await sleep(20);
    assert.equal(h.audioInstances.every((a) => a.paused), true, '程序性 scroll 不应误触发渐入');

    // 快照和提示词反哺已先锁定目标曲目 37℃，防止上下文断裂
    assert.ok(h.injectedPrompts.get('ak_bgm_now_playing_context')?.content.includes('37℃'));
    assert.equal(h.getChatVars().ak_bgm_player_v1?.snapshots?.[`${targetMsgId}:0`]?.currentTrackId, 'msr:125016');

    // 模拟真实人手滚轮滑屏后，双条件凑齐立即启动渐入
    h.pDoc.dispatchEvent({ type: 'wheel' });
    await sleep(40);
    assert.equal(h.audioInstances.some((a) => !a.paused), true, '监测到真实 wheel 后应开始播放渐入');
    return { ok: true, detail: 'scroll 免疫 + wheel 触发渐入 + 快照反哺连续' };
  });

  await s.check('9. 「已关停」模式下终止出声但持续同步阅后即焚、快照与上下文', async () => {
    h.pWin.__ak_bgm_player_v1_cleanup();
    h.pWin.localStorage.setItem('ak_bgm_player_v1_config', JSON.stringify({ playMode: 'off' }));
    vm.runInNewContext(fs.readFileSync(PLAYER_JS, 'utf8'), {
      ...h.sharedGlobalsForReload,
    });
    const fetchCallsBefore = h.getOrigFetchCalls();
    mock.queueReply({ text: '<bgm>《Operation Blade》</bgm>\n关停测试回合。', chunkDelayMs: 0 });
    const { targetMsgId } = await h.simulateTavernGenerate({ userText: '测试关停状态不断裂', stream: false });
    await sleep(30);

    // 确认未请求音频且无音轨播放
    assert.equal(h.getOrigFetchCalls(), fetchCallsBefore, '关停模式下不应发起任何音频 fetch');
    assert.equal(h.audioInstances.every((a) => a.paused), true, '关停模式下不应有音频处于播放状态');
    // 确认依然做了阅后即焚擦除、写快照与反哺提示词
    const landed = h.chatMessages.find((m) => m.message_id === targetMsgId).swipes[0];
    assert.equal(landed, '关停测试回合。', `已关停模式下也应擦净 <bgm> 标签: ${landed}`);
    assert.equal(h.renderPromptRegex(landed), '关停测试回合。');
    assert.equal(h.getChatVars().ak_bgm_player_v1?.snapshots?.[`${targetMsgId}:0`]?.currentTrackId, 'msr:880378');
    assert.ok(h.injectedPrompts.get('ak_bgm_now_playing_context')?.content.includes('Operation Blade'));
    return { ok: true, detail: '已关停下零音频请求且状态/快照/反哺完整不断裂' };
  });

  await s.check('10. 延续轮播尾声预加载 + 曲终零网络请求无缝续播', async () => {
    h.pWin.__ak_bgm_player_v1_cleanup();
    h.pWin.localStorage.setItem('ak_bgm_player_v1_config', JSON.stringify({ playMode: 'pool_next' }));
    await mock.newChat();
    mock.clearCaptured();
    vm.runInNewContext(fs.readFileSync(PLAYER_JS, 'utf8'), {
      ...h.sharedGlobalsForReload,
    });

    mock.queueReply({ text: '<bgm>日常休整</bgm>\n回到熟悉的罗德岛走廊。', chunkDelayMs: 0 });
    await h.simulateTavernGenerate({ userText: '回舰休息', stream: false });
    await sleep(40);

    const activeAudio1 = h.audioInstances.find((a) => !a.paused);
    assert.ok(activeAudio1, '切入日常休整后应有音轨正在播放');
    const track1Prompt = h.injectedPrompts.get('ak_bgm_now_playing_context')?.content || '';
    const fetchCallsBeforePreload = h.getOrigFetchCalls();

    // 模拟播放到距离结尾还剩 15 秒（<= 18 秒预加载窗口），触发 timeupdate
    activeAudio1.duration = 180;
    activeAudio1.currentTime = 165;
    await activeAudio1.dispatchEvent('timeupdate');
    await sleep(40);

    assert.equal(h.getOrigFetchCalls(), fetchCallsBeforePreload + 1, '尾声应提前在后台拉取下一首进缓存');
    assert.equal(
      h.injectedPrompts.get('ak_bgm_now_playing_context')?.content,
      track1Prompt,
      '预加载期间不得抢跑修改当前逻辑曲目或反哺'
    );

    const fetchCallsBeforeEnded = h.getOrigFetchCalls();
    await activeAudio1.dispatchEvent('ended');
    await sleep(40);

    const track2Prompt = h.injectedPrompts.get('ak_bgm_now_playing_context')?.content || '';
    assert.notEqual(track2Prompt, track1Prompt, 'ended 后应顺延切到同池下一首歌');
    assert.equal(h.getOrigFetchCalls(), fetchCallsBeforeEnded, '预加载就绪后曲终续播不应再发任何新网络请求');
    assert.equal(h.audioInstances.some((a) => !a.paused && a !== activeAudio1), true, '备用槽位应接管播放');
    return { ok: true, detail: `零停顿切歌: ${track1Prompt} -> ${track2Prompt}` };
  });

  await s.check('11. 同池延续轮播期间重 roll 不断开当前曲目', async () => {
    // 此时刚顺延到日常休整的另一首歌；先落一楼无标签回复再重 roll 下一楼，回溯第 1 楼旧曲快照不应打断当前轮播
    mock.queueReply({ text: '茶水间飘来淡淡茶香。', chunkDelayMs: 0 });
    await h.simulateTavernGenerate({ userText: '泡杯茶', stream: false });
    await sleep(20);

    const beforeRollAudio = h.audioInstances.find((a) => !a.paused);
    const beforeRollPrompt = h.injectedPrompts.get('ak_bgm_now_playing_context')?.content || '';

    // 发出第 3 楼并在第 3 楼触发重 roll（此时回退到第 2 楼 / 第 1 楼快照仍同属「日常休整」池）
    mock.queueReply({ text: '初稿回复。', chunkDelayMs: 0 });
    await h.simulateTavernGenerate({ userText: '再聊聊', stream: false });
    await sleep(20);

    mock.queueReply({ text: '重 roll 后的回复。', chunkDelayMs: 0 });
    await h.simulateTavernGenerate({ isSwipe: true, stream: false });
    await sleep(30);

    const afterRollPrompt = h.injectedPrompts.get('ak_bgm_now_playing_context')?.content || '';
    assert.equal(afterRollPrompt, beforeRollPrompt, '同背景池延续轮播重 roll 不应倒回旧曲');
    assert.equal(beforeRollAudio.paused, false, '同背景池重 roll 不应中断当前正在播放的音轨');
    return { ok: true, detail: `重 roll 保持当前轮播不断开: ${afterRollPrompt}` };
  });

  await s.check('12. 爆发曲回落及删楼回退仅落回背景底色，绝不复活爆发情绪曲', async () => {
    // 触发一首爆发曲，播完一遍自动回落到日常休整池
    mock.queueReply({ text: '<bgm>《Operation Blade》</bgm>\n突发演习警报响起！', chunkDelayMs: 0 });
    await h.simulateTavernGenerate({ userText: '演习开始', stream: false });
    await sleep(40);
    assert.ok((h.injectedPrompts.get('ak_bgm_now_playing_context')?.content || '').includes('Operation Blade'));

    const burstAudio = h.audioInstances.find((a) => !a.paused);
    await burstAudio.dispatchEvent('ended');
    await sleep(40);

    const fallbackPrompt = h.injectedPrompts.get('ak_bgm_now_playing_context')?.content || '';
    assert.ok(!fallbackPrompt.includes('Operation Blade'), `爆发曲结束后应回落背景池: ${fallbackPrompt}`);

    // 下一楼发一篇再重 roll（回退目标那楼的快照记的还是当时的 Operation Blade）
    mock.queueReply({ text: '演习结束后的总结。', chunkDelayMs: 0 });
    await h.simulateTavernGenerate({ userText: '写总结', stream: false });
    await sleep(20);

    mock.queueReply({ text: '重 roll 后的总结。', chunkDelayMs: 0 });
    await h.simulateTavernGenerate({ isSwipe: true, stream: false });
    await sleep(30);

    const afterSwipeFallback = h.injectedPrompts.get('ak_bgm_now_playing_context')?.content || '';
    assert.ok(!afterSwipeFallback.includes('Operation Blade'), `爆发曲回落后重 roll 不应复活 Operation Blade: ${afterSwipeFallback}`);
    assert.equal(afterSwipeFallback, fallbackPrompt, '应继续保持当前背景底色轮播');

    // 再发一楼新爆发曲《37℃》并立刻删楼，回退到上一楼（当年曾记录 Operation Blade）也必须落回背景底色而非复活 Operation Blade
    mock.queueReply({ text: '<bgm>《37℃》</bgm>\n突然插播悲情回忆。', chunkDelayMs: 0 });
    const { targetMsgId } = await h.simulateTavernGenerate({ userText: '回忆', stream: false });
    await sleep(40);
    assert.ok((h.injectedPrompts.get('ak_bgm_now_playing_context')?.content || '').includes('37℃'));

    h.chatMessages.pop();
    await h.eventEmit(h.tavern_events.MESSAGE_DELETED, targetMsgId);
    await sleep(40);
    const afterDeletePrompt = h.injectedPrompts.get('ak_bgm_now_playing_context')?.content || '';
    assert.ok(!afterDeletePrompt.includes('37℃') && !afterDeletePrompt.includes('Operation Blade'), `删楼回退应落回背景底色而非复活爆发曲: ${afterDeletePrompt}`);
    return { ok: true, detail: `爆发曲不复活，回退落回背景=${afterDeletePrompt}` };
  });

  await s.check('13. 通用壳子：单曲 audio_url 直链（无 audio_base_url）与自定义标题', async () => {
    h.pWin.__ak_bgm_player_v1_cleanup();
    h.pWin.localStorage.setItem('ak_bgm_player_v1_config', JSON.stringify({ playMode: 'pool_next', collapsed: false }));
    await mock.newChat();

    // 注入一份清空 audio_base_url、使用自定义 ui.terminal_title 与单曲 audio_url 直链的壳子实例
    let customPlayerSrc = fs.readFileSync(PLAYER_JS, 'utf8');
    const m = customPlayerSrc.match(/const\s+PLAYLIST_DATA\s*=\s*(\{.*?\});\s*\n/s);
    assert.ok(m, '应能提取内嵌 PLAYLIST_DATA');
    const customPayload = JSON.parse(m[1]);
    customPayload.audio_hosting.audio_base_url = '';
    customPayload.ui = { terminal_title: 'CUSTOM SHELL TEST' };
    const firstId = Object.keys(customPayload.tracks)[0];
    const firstName = customPayload.tracks[firstId].name;
    customPayload.tracks[firstId].audio_url = 'https://direct.example.org/bgm/custom_direct.mp3';
    customPlayerSrc = customPlayerSrc.replace(m[1], JSON.stringify(customPayload));

    vm.runInNewContext(customPlayerSrc, {
      ...h.sharedGlobalsForReload,
    });

    const cardHtml = h.pDoc.getElementById('ak-bgm-floating-root')?.innerHTML || '';
    assert.ok(cardHtml.includes('CUSTOM SHELL TEST'), '展开面板应显示自定义 terminal_title');

    mock.queueReply({ text: `<bgm>《${firstName}》</bgm>\n测试单曲直链播放。`, chunkDelayMs: 0 });
    await h.simulateTavernGenerate({ userText: '测试直链', stream: false });
    await sleep(40);

    const activeAudio = h.audioInstances.find((a) => !a.paused);
    assert.ok(activeAudio && activeAudio.src.startsWith('blob:'), '空 audio_base_url 下单曲 audio_url 应可正常拉取并播放');
    return { ok: true, detail: `直链播放成功 (${firstName}), title=CUSTOM SHELL TEST` };
  });

  await s.check('14. 通用调试器去 BGM 耦合、界面断点与全量监听检验', async () => {
    h.pWin.__tavern_dev_mock_v1_cleanup();
    h.pWin.localStorage.setItem(
      'tavern_dev_mock_v1_ui_config',
      JSON.stringify({
        collapsed: false,
        activeTab: 'stream',
        breakpointInput: '</status>',
        promptFullView: true,
        varScope: 'chat',
        chunkSize: 4,
        chunkDelayMs: 5,
      })
    );
    vm.runInNewContext(fs.readFileSync(DEV_MOCK_JS, 'utf8'), {
      ...h.sharedGlobalsForReload,
    });
    const mock2 = h.pWin.__TAVERN_DEV_MOCK__;
    mock2.enable();

    const mockHtml = h.pDoc.getElementById('st-dev-mock-floating-root')?.innerHTML || '';
    assert.ok(!mockHtml.includes('BGM·'), '通用调试器默认预设不应残留 BGM 专属字样');
    assert.ok(mockHtml.includes('标签+正文示例'), '应渲染通用预设按钮');
    assert.ok(mockHtml.includes('复制JSON') && mockHtml.includes('流式断点'), '应渲染复制JSON与界面断点控件');

    const listenerMap = mock2.getListenerCounts();
    assert.ok(Object.keys(listenerMap).length > 0 && listenerMap.message_received >= 1, 'getListenerCounts() 应返回全量事件计数');

    // 不传 queueReply 断点参数，直接依赖界面配置 breakpointInput="</status>" 与 defaultReply 触发暂停
    mock2.setDefaultReply('<status>OK</status>\n界面断点放行后的正文。');
    const genPromise = h.simulateTavernGenerate({ userText: '测界面断点', stream: true });
    for (let i = 0; i < 40; i++) {
      if (mock2.isPausedAtBreakpoint()) break;
      await sleep(10);
    }
    assert.equal(mock2.isPausedAtBreakpoint(), true, '界面 breakpointInput 应在 </status> 处挂起流式吐字');
    mock2.resume();
    await genPromise;
    return { ok: true, detail: `listeners=${Object.keys(listenerMap).length} 界面断点与通用预设验证通过` };
  });

  await s.check('15. 一键回退与彻底清理恢复原始 fetch', async () => {
    const activeMock = h.pWin.__TAVERN_DEV_MOCK__;
    activeMock.disable();
    assert.equal(activeMock.isEnabled(), false);
    assert.equal(h.pWin.fetch, h.origFetch, 'disable 后 fetch 未无损还原');
    h.pWin.__tavern_dev_mock_v1_cleanup();
    h.pWin.__ak_bgm_player_v1_cleanup();
    assert.equal(h.pWin.__TAVERN_DEV_MOCK__, undefined);
    assert.equal(h.pDoc.getElementById('st-dev-mock-floating-root'), null);
    assert.equal(h.pDoc.getElementById('ak-bgm-floating-root'), null);
    return { ok: true, detail: 'fetch 原封不动恢复，DOM 与全局句柄全清理' };
  });

  return s.done();
}

function findChromeExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || null;
}

async function runLiveCheck(baseUrl) {
  try {
    const resp = await fetch(baseUrl, { signal: AbortSignal.timeout(2500) });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  } catch (err) {
    console.error(`[Live] 无法连接到本机酒馆 ${baseUrl} (${err?.message || err})，请先启动 SillyTavern 再跑 --live。`);
    return 1;
  }

  const chromePath = findChromeExecutable();
  if (!chromePath) {
    console.error('[Live] 未找到本机 Chrome / Edge，请设置 CHROME_PATH。');
    return 1;
  }

  const profileDir = path.join(ROOT_DIR, '.tmp-chrome-live');
  fs.mkdirSync(profileDir, { recursive: true });
  const cdpPort = 9223;
  const proc = spawn(chromePath, [
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${profileDir}`,
    '--headless=new',
    '--autoplay-policy=no-user-gesture-required',
    '--no-first-run',
    baseUrl,
  ], { stdio: 'ignore' });

  const s = createSuite('Live SillyTavern E2E');
  try {
    let wsUrl = null;
    for (let i = 0; i < 40; i++) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json();
        const page = list.find((t) => t.type === 'page');
        if (page?.webSocketDebuggerUrl) {
          wsUrl = page.webSocketDebuggerUrl;
          break;
        }
      } catch (_) {}
      await sleep(300);
    }
    if (!wsUrl) throw new Error('等待 Chrome CDP 页面超时');

    const ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => {
      ws.addEventListener('open', res, { once: true });
      ws.addEventListener('error', rej, { once: true });
    });

    let msgId = 1;
    const evalPageOnce = (expression) => new Promise((resolve, reject) => {
      const id = msgId++;
      const onMsg = (ev) => {
        const d = JSON.parse(ev.data);
        if (d.id !== id) return;
        ws.removeEventListener('message', onMsg);
        if (d.error) reject(new Error(d.error.message));
        else if (d.result?.exceptionDetails) reject(new Error(d.result.exceptionDetails.exception?.description || d.result.exceptionDetails.text));
        else resolve(d.result?.result?.value);
      };
      ws.addEventListener('message', onMsg);
      ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
    });
    const evalPage = async (expression) => {
      for (let attempt = 0; attempt < 15; attempt++) {
        try {
          return await evalPageOnce(expression);
        } catch (err) {
          if (/Cannot find (default )?execution context|Execution context was destroyed/i.test(err?.message || '')) {
            await sleep(400);
            continue;
          }
          throw err;
        }
      }
      return evalPageOnce(expression);
    };

    for (let i = 0; i < 60; i++) {
      const ready = await evalPage(`typeof SillyTavern !== 'undefined' && typeof TavernHelper !== 'undefined' && Array.isArray(SillyTavern.getContext().characters) && SillyTavern.getContext().characters.length > 0`);
      if (ready) break;
      await sleep(500);
    }
    await sleep(2000);

    // 1. 检查全局调试器是否已导入或自动注入，并定位测试卡
    const preEnv = await evalPage(`(() => {
      const ctx = SillyTavern.getContext();
      const idx = ctx.characters.findIndex((c) => c.name.includes('明日方舟动态音乐播放器') || c.name.includes('罗德岛BGM播放器测试卡') || (c.avatar || '').includes('罗德岛BGM'));
      const ch = idx >= 0 ? ctx.characters[idx] : null;
      const allowedRegex = ctx.extensionSettings?.character_allowed_regex || [];
      return {
        hasDevMock: typeof window.__TAVERN_DEV_MOCK__?.enable === 'function',
        globalScripts: TavernHelper.getScriptTrees({ type: 'global' }).map((s) => ({ name: s.name, enabled: s.enabled })),
        charNames: ctx.characters.map((c) => c.name),
        mainApi: ctx.mainApi,
        oaiSource: ctx.chatCompletionSettings?.chat_completion_source || null,
        charIdx: idx,
        charName: ch?.name || null,
        charAvatar: ch?.avatar || null,
        regexAllowed: ch ? allowedRegex.includes(ch.avatar) : false,
      };
    })()`);

    // 记录酒馆自身是否已挂载全局脚本，并热加载最新本地脚本以验证当前改动
    await evalPage(fs.readFileSync(DEV_MOCK_JS, 'utf8'));

    let savedOriginalPlayerContent = null;
    try {
      await s.check('1. 环境与角色卡探测（全局调试器 + 测试卡 + 局部正则授权）', async () => {
        assert.ok(preEnv.charIdx >= 0, `酒馆中未找到「罗德岛BGM播放器测试卡」，已有角色卡=${JSON.stringify(preEnv.charNames)}`);
        await evalPage(`SillyTavern.getContext().selectCharacterById(${preEnv.charIdx})`);
        await sleep(2500);
        await evalPage(`TavernHelper.triggerSlash('/newchat')`);
        await sleep(1800);

        // 若本次测试卡尚未在酒馆弹窗点过“允许角色卡局部正则”，仅在测试前做检测并临时开启以测真实正则
        if (!preEnv.regexAllowed) {
          await evalPage(`(() => {
            const ctx = SillyTavern.getContext();
            const avatar = ctx.characters[${preEnv.charIdx}]?.avatar;
            ctx.extensionSettings.character_allowed_regex = ctx.extensionSettings.character_allowed_regex || [];
            if (avatar && !ctx.extensionSettings.character_allowed_regex.includes(avatar)) {
              ctx.extensionSettings.character_allowed_regex.push(avatar);
            }
          })()`);
        }

        // 通过 TavernHelper.updateScriptTreesWith 在角色脚本沙盒内热更新为仓库最新 player_script.js（确保拿到真实 eventOn / iframe_events）
        const latestPlayerCode = fs.readFileSync(PLAYER_JS, 'utf8');
        savedOriginalPlayerContent = await evalPage(`(async () => {
          const trees = TavernHelper.getScriptTrees({ type: 'character' }) || [];
          const hit = trees.find((x) => x.id === 'arknights-dynamic-bgm-player-v1');
          const oldContent = hit ? hit.content : null;
          if (hit && hit.content !== ${JSON.stringify(latestPlayerCode)}) {
            await TavernHelper.updateScriptTreesWith(
              (list) => list.map((x) => x.id === 'arknights-dynamic-bgm-player-v1' ? { ...x, enabled: true, content: ${JSON.stringify(latestPlayerCode)} } : x),
              { type: 'character' }
            );
          }
          return oldContent;
        })()`);
        await sleep(1500);

        const playerMounted = await evalPage(`Boolean(document.getElementById('ak-bgm-floating-root'))`);
        assert.ok(playerMounted, '角色卡内嵌播放器浮窗 #ak-bgm-floating-root 未挂载，请检查酒馆助手角色脚本是否启用');
        return {
          ok: true,
          detail: `已导全局调试器=${preEnv.hasDevMock} | mainApi=${preEnv.mainApi}(${preEnv.oaiSource}) | 初始正则授权=${preEnv.regexAllowed}`,
        };
      });

    // 辅助：等待至少 expectedCaptured 次截获请求真正发出并彻底完成生成（防点击后尚未发起请求即提前退出）
    const waitGenerationAfter = async (prevCapturedCount, timeoutMs = 20000) => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const st = await evalPage(`(() => {
          const mock = window.__TAVERN_DEV_MOCK__;
          return {
            captured: mock ? mock.getCapturedRequests().length : 0,
            streaming: mock ? Boolean(mock.getState().isStreaming) : false,
            stopVisible: Boolean(document.querySelector('#mes_stop')?.offsetParent !== null),
          };
        })()`);
        if (st.captured > prevCapturedCount && !st.streaming && !st.stopVisible) {
          return true;
        }
        await sleep(150);
      }
      return false;
    };

    await s.check('2. 真机流式断点测试（首行未闭合标签零闪烁 + 世界书绿灯激活 + 阅后即焚 + 切歌）', async () => {
      await evalPage(`(() => {
        window.__TAVERN_DEV_MOCK__.enable();
        window.__TAVERN_DEV_MOCK__.clearCaptured();
        window.__TAVERN_DEV_MOCK__.queueReply({
          text: '<bgm>《Operation Blade》</bgm>\\n罗德岛甲板防空警报突然拉响！',
          chunkSize: 3,
          chunkDelayMs: 25,
          pauseMatch: '<bgm>《Oper'
        });
        const ta = document.getElementById('send_textarea');
        ta.value = '去罗德岛甲板巡逻，凯尔希也在那边。';
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        document.getElementById('send_but').click();
      })()`);

      let paused = false;
      for (let i = 0; i < 80; i++) {
        paused = await evalPage(`Boolean(window.__TAVERN_DEV_MOCK__.isPausedAtBreakpoint())`);
        if (paused) break;
        await sleep(100);
      }
      if (!paused) {
        const toasts = await evalPage(`Array.from(document.querySelectorAll('.toast-message')).map(e => e.innerText)`).catch(() => []);
        assert.fail(`流式未能在预设断点处挂起 | mainApi=${preEnv.mainApi}(${preEnv.oaiSource}) | toasts=${JSON.stringify(toasts)}`);
      }

      // 在半截标签 <bgm>《Oper 悬停期间，检查真机聊天楼层 DOM 是否泄露了 <bgm
      const domDuringPause = await evalPage(`(() => {
        const list = document.querySelectorAll('#chat .mes');
        const last = list[list.length - 1];
        return last ? last.querySelector('.mes_text')?.innerText || '' : '';
      })()`);
      assert.ok(!domDuringPause.includes('<bgm'), `流式断点期间屏幕泄露了半截标签: ${JSON.stringify(domDuringPause)}`);

      await evalPage(`window.__TAVERN_DEV_MOCK__.resume()`);
      await waitGenerationAfter(0);
      await sleep(800);

      const postCheck = await evalPage(`(() => {
        const msgs = TavernHelper.getChatMessages(-1, { include_swipes: true });
        const last = msgs[0];
        const text = last?.swipes?.[last.swipe_id] ?? '';
        const list = document.querySelectorAll('#chat .mes');
        const lastMesEl = list[list.length - 1];
        const foldEl = lastMesEl?.querySelector('details.custom-ak-bgm-fold, details.ak-bgm-fold') || null;
        const mesText = lastMesEl?.querySelector('.mes_text')?.innerText || '';
        const pillText = document.getElementById('ak-bgm-floating-root')?.innerText || '';
        const vars = TavernHelper.getVariables({ type: 'chat' }) || {};
        const promptReq = window.__TAVERN_DEV_MOCK__.getLastPrompt();
        const promptJoined = (promptReq?.messages || []).map((m) => m.content).join('\\n');
        return {
          landedText: text,
          hasFoldDom: Boolean(foldEl),
          mesText,
          pillText,
          snap: vars.ak_bgm_player_v1?.snapshots?.[\`\${last?.message_id}:\${last?.swipe_id}\`] || null,
          hasWorldbookGreen: promptJoined.includes('地区扩展曲库：罗德岛与巴别塔'),
          hasSystemRule: promptJoined.includes('[音乐播控指引]'),
        };
      })()`);

      assert.equal(postCheck.landedText, '罗德岛甲板防空警报突然拉响！', `落地原文应彻底擦除 <bgm> 标签: ${postCheck.landedText}`);
      assert.equal(postCheck.hasFoldDom, false, `不应再向楼层 DOM 注入折叠条: ${postCheck.mesText}`);
      assert.ok(!postCheck.mesText.includes('<bgm') && !postCheck.mesText.includes('PRTS'), `页面显示中不应漏出任何 <bgm> 或情绪提示: ${postCheck.mesText}`);
      assert.ok(postCheck.pillText.includes('Operation Blade'), `浮窗未显示 Operation Blade: ${postCheck.pillText}`);
      assert.equal(postCheck.snap?.currentTrackId, 'msr:880378');
      assert.equal(postCheck.hasSystemRule, true, '未在真实请求中检测到常驻总纲');
      assert.equal(postCheck.hasWorldbookGreen, true, '提及罗德岛甲板/凯尔希后未检测到绿灯地区条目激活');

      return { ok: true, detail: `断点DOM=${JSON.stringify(domDuringPause)} | 阅后即焚干净 | 切歌=Operation Blade` };
    });

    await s.check('3. 下一轮提示词反哺 + 真机 Swipe 重 Roll 与切回恢复', async () => {
      const prevCap2 = await evalPage(`window.__TAVERN_DEV_MOCK__.getCapturedRequests().length`);
      await evalPage(`(() => {
        window.__TAVERN_DEV_MOCK__.queueReply({
          text: '众人迅速进入各自作战岗位。',
          chunkSize: 6,
          chunkDelayMs: 10
        });
        const ta = document.getElementById('send_textarea');
        ta.value = '稳住甲板防线。';
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        document.getElementById('send_but').click();
      })()`);
      await waitGenerationAfter(prevCap2);
      await sleep(700);

      const round2 = await evalPage(`(() => {
        const promptReq = window.__TAVERN_DEV_MOCK__.getLastPrompt();
        const joined = (promptReq?.messages || []).map((m) => m.content).join('\\n');
        return {
          hasNowPlayingFeedback: joined.includes('Operation Blade'),
          leakedBgmTagToPrompt: /<bgm\b/i.test(joined),
        };
      })()`);
      assert.equal(round2.hasNowPlayingFeedback, true, '第二轮请求未包含播放器反哺的当前播放曲目');
      assert.equal(round2.leakedBgmTagToPrompt, false, 'promptOnly 正则未剥净历史消息里的 <bgm> 标签');

      // 触发最后一条消息向右重 roll
      const prevCap3 = await evalPage(`window.__TAVERN_DEV_MOCK__.getCapturedRequests().length`);
      await evalPage(`(() => {
        window.__TAVERN_DEV_MOCK__.queueReply({
          text: '<bgm>《37℃》</bgm>\\n风雪忽然压过甲板。',
          chunkSize: 6,
          chunkDelayMs: 10
        });
        const list = document.querySelectorAll('#chat .mes');
        const last = list[list.length - 1];
        last.querySelector('.swipe_right')?.click();
      })()`);
      await waitGenerationAfter(prevCap3);
      await sleep(800);

      const swipe1State = await evalPage(`(() => {
        const msgs = TavernHelper.getChatMessages(-1, { include_swipes: true });
        const last = msgs[0];
        const vars = TavernHelper.getVariables({ type: 'chat' }) || {};
        return {
          swipeId: last?.swipe_id,
          pillText: document.getElementById('ak-bgm-floating-root')?.innerText || '',
          snap0: vars.ak_bgm_player_v1?.snapshots?.[\`\${last?.message_id}:0\`] || null,
          snap1: vars.ak_bgm_player_v1?.snapshots?.[\`\${last?.message_id}:1\`] || null,
        };
      })()`);
      assert.equal(swipe1State.swipeId, 1);
      assert.ok(swipe1State.pillText.includes('37℃'), `重roll后浮窗应切到 37℃: ${swipe1State.pillText}`);
      assert.equal(swipe1State.snap0?.currentTrackId, 'msr:880378');
      assert.equal(swipe1State.snap1?.currentTrackId, 'msr:125016');

      // 点左箭头切回 swipe 0
      await evalPage(`(() => {
        const list = document.querySelectorAll('#chat .mes');
        list[list.length - 1].querySelector('.swipe_left')?.click();
      })()`);
      await sleep(700);

      const backTo0 = await evalPage(`document.getElementById('ak-bgm-floating-root')?.innerText || ''`);
      assert.ok(backTo0.includes('Operation Blade'), `切回 swipe 0 应退回 Operation Blade: ${backTo0}`);
      return { ok: true, detail: `反哺确认=true | swipe0=${swipe1State.snap0.currentTrackId} vs swipe1=${swipe1State.snap1.currentTrackId}` };
    });

    await s.check('4. 静音留白硬切、留白+歌曲滑屏渐入、四档关停保状态与无损回退', async () => {
      const prevCap4 = await evalPage(`window.__TAVERN_DEV_MOCK__.getCapturedRequests().length`);
      await evalPage(`(() => {
        window.__TAVERN_DEV_MOCK__.queueReply({
          text: '<bgm>静音留白</bgm>\\n通讯频道骤然归零。',
          chunkSize: 6,
          chunkDelayMs: 10
        });
        const ta = document.getElementById('send_textarea');
        ta.value = '切断所有频道。';
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        document.getElementById('send_but').click();
      })()`);
      await waitGenerationAfter(prevCap4);
      await sleep(700);

      const silencedPill = await evalPage(`document.querySelector('#ak-bgm-floating-root .ak-title, #ak-bgm-floating-root .ak-pill')?.innerText || ''`);
      assert.ok(silencedPill.includes('静音留白'), `应进入静音留白: ${silencedPill}`);

      await evalPage(`window.__TAVERN_DEV_MOCK__.deleteLastMessage()`);
      await sleep(700);
      const afterDelPill = await evalPage(`document.querySelector('#ak-bgm-floating-root .ak-title, #ak-bgm-floating-root .ak-pill')?.innerText || ''`);
      assert.ok(
        !afterDelPill.includes('静音留白') && !afterDelPill.includes('Operation Blade') && !afterDelPill.includes('待机未播放'),
        `删楼后应落回背景底色池而非停在静音或复活爆发曲: ${afterDelPill}`
      );

      // 真机测试：静音留白 | 《37℃》 在无滑屏前等待、scroll 不误触发、wheel 触发后渐入
      const prevCap5 = await evalPage(`window.__TAVERN_DEV_MOCK__.getCapturedRequests().length`);
      await evalPage(`(() => {
        window.__TAVERN_DEV_MOCK__.queueReply({
          text: '<bgm>静音留白 | 《37℃》</bgm>\\n雪声重新落回耳畔。',
          chunkSize: 6,
          chunkDelayMs: 10
        });
        const ta = document.getElementById('send_textarea');
        ta.value = '屏息听风雪。';
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        document.getElementById('send_but').click();
      })()`);
      await waitGenerationAfter(prevCap5);
      await sleep(900);

      const pendingPill = await evalPage(`(() => {
        document.dispatchEvent(new Event('scroll'));
        return document.querySelector('#ak-bgm-floating-root .ak-title, #ak-bgm-floating-root .ak-pill')?.innerText || '';
      })()`);
      assert.ok(pendingPill.includes('留白待命'), `未有真实滑屏前应处于留白待命: ${pendingPill}`);

      await evalPage(`document.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true }))`);
      await sleep(900);
      const revealedPill = await evalPage(`document.querySelector('#ak-bgm-floating-root .ak-title, #ak-bgm-floating-root .ak-pill')?.innerText || ''`);
      assert.ok(revealedPill.includes('37℃') && !revealedPill.includes('留白待命'), `wheel 后应解除待命开始渐入 37℃: ${revealedPill}`);

      // 真机测试：切入「已关停」模式后仍记录快照与反哺
      await evalPage(`(() => {
        const root = document.getElementById('ak-bgm-floating-root');
        if (!root.querySelector('.ak-card')) {
          root.querySelector('[data-act="toggle-collapse"]')?.click();
        }
      })()`);
      await sleep(100);
      await evalPage(`(() => {
        const root = document.getElementById('ak-bgm-floating-root');
        for (let i = 0; i < 4; i++) {
          const btn = root.querySelector('[data-act="cycle-mode"]');
          if (btn && btn.innerText.includes('已关停')) break;
          btn?.click();
        }
      })()`);
      await sleep(200);

      const prevCap6 = await evalPage(`window.__TAVERN_DEV_MOCK__.getCapturedRequests().length`);
      await evalPage(`(() => {
        window.__TAVERN_DEV_MOCK__.queueReply({
          text: '<bgm>《Operation Blade》</bgm>\\n关停模式测试消息。',
          chunkSize: 6,
          chunkDelayMs: 10
        });
        const ta = document.getElementById('send_textarea');
        ta.value = '继续剧情测试关停。';
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        document.getElementById('send_but').click();
      })()`);
      await waitGenerationAfter(prevCap6);
      await sleep(700);

      const offCheck = await evalPage(`(() => {
        const pill = document.getElementById('ak-bgm-floating-root')?.innerText || '';
        const msgs = TavernHelper.getChatMessages(-1, { include_swipes: true });
        const last = msgs[0];
        const vars = TavernHelper.getVariables({ type: 'chat' }) || {};
        return {
          pill,
          landedText: last?.swipes?.[last.swipe_id] || '',
          snap: vars.ak_bgm_player_v1?.snapshots?.[\`\${last?.message_id}:\${last?.swipe_id}\`] || null,
        };
      })()`);
      assert.ok(offCheck.pill.includes('已关停'), `应保持已关停状态: ${offCheck.pill}`);
      assert.ok(offCheck.landedText.includes('<bgm mode="burst"') && offCheck.landedText.includes('关停模式测试消息。'));
      assert.equal(offCheck.snap?.currentTrackId, 'msr:880378');

      // 还原为自动连播，避免把 localStorage 留在已关停影响后续手工体验
      await evalPage(`(() => {
        const root = document.getElementById('ak-bgm-floating-root');
        const btn = root?.querySelector('[data-act="cycle-mode"]');
        if (btn && btn.innerText.includes('已关停')) btn.click();
      })()`);
      await evalPage(`window.__TAVERN_DEV_MOCK__.disable()`);
      const disabled = await evalPage(`window.__TAVERN_DEV_MOCK__.isEnabled()`);
      assert.equal(disabled, false);

      return { ok: true, detail: '留白滑屏渐入 + 四档关停不断裂 + 无损关闭全通过' };
    });
    } finally {
      if (savedOriginalPlayerContent) {
        await evalPage(`(async () => {
          await TavernHelper.updateScriptTreesWith(
            (list) => list.map((x) => x.id === 'arknights-dynamic-bgm-player-v1' ? { ...x, content: ${JSON.stringify(savedOriginalPlayerContent)} } : x),
            { type: 'character' }
          );
        })()`).catch(() => {});
      }
      ws.close();
    }

    return s.done();
  } finally {
    proc.kill();
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (_) {}
  }
}

const args = process.argv.slice(2);
if (args.includes('--live')) {
  const urlArg = args.find((a) => a.startsWith('--url='))?.slice(6) || 'http://127.0.0.1:8000/';
  process.exitCode = await runLiveCheck(urlArg);
} else {
  process.exitCode = await runOfflineTests();
}
