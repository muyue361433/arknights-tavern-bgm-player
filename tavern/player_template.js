/**
 * 明日方舟酒馆动态音乐播放器（Tavern Helper / JS-Slash-Runner 角色卡内嵌脚本）
 * 由 scripts/build_tavern_bundle.py 自动注入 PLAYLIST_DATA 后生成 tavern_helper_script.json。
 */
(() => {
  'use strict';

  const PLAYLIST_DATA = __PLAYLIST_DATA__;
  const SCRIPT_NS = 'ak_bgm_player_v1';
  const ROOT_DOM_ID = 'ak-bgm-floating-root';
  const PROMPT_INJECT_ID = 'ak_bgm_now_playing_context';
  const DEFAULT_AMBIENT_POOL = '日常休整';
  const CROSSFADE_MS = PLAYLIST_DATA.playback_defaults?.crossfade_ms ?? 1500;
  const HISTORY_DECAY = PLAYLIST_DATA.playback_defaults?.history_decay_factor ?? 0.25;
  const PRELOAD_LEAD_SEC = 18;
  const MAX_BLOB_TRACKS = PLAYLIST_DATA.audio_hosting?.max_cached_tracks ?? 20;
  const MAX_BLOB_BYTES = 180 * 1024 * 1024;

  const pWin = window.parent || window;
  const pDoc = pWin.document;

  // 若热重载脚本，先清理上一代实例的 DOM、Audio 与事件监听
  if (pWin[`__${SCRIPT_NS}_cleanup`]) {
    try {
      pWin[`__${SCRIPT_NS}_cleanup`]();
    } catch (err) {
      console.warn('[AK-BGM] cleanup previous instance failed:', err);
    }
  }

  // ======================== 1. 运行时状态与存储 ========================
  const defaultConfig = {
    audioBaseUrl: PLAYLIST_DATA.audio_hosting?.audio_base_url || '',
    volume: 0.55,
    playMode: PLAYLIST_DATA.playback_defaults?.default_pool_play_mode || 'pool_next',
    collapsed: true,
    posX: null,
    posY: null,
  };

  let config = { ...defaultConfig };
  try {
    const saved = pWin.localStorage.getItem(`${SCRIPT_NS}_config`);
    if (saved) config = { ...defaultConfig, ...JSON.parse(saved) };
  } catch (_) {}

  function saveConfig() {
    try {
      pWin.localStorage.setItem(`${SCRIPT_NS}_config`, JSON.stringify(config));
    } catch (_) {}
  }

  // 当前播放运行时状态
  const state = {
    currentTrackId: null,
    currentPoolName: null,
    lastAmbientPool: DEFAULT_AMBIENT_POOL,
    lastAmbientTrackId: null,
    lastCommandKind: 'none',
    isSilenced: false,
    isPaused: false,
    isLoading: false,
    loadingTrackName: '',
    pendingFadeTrackId: null,
    errorMsg: '',
    playCounts: {},
    snapshots: {}, // key: `${message_id}:${swipe_id}` -> snapshot
    streamTriggeredRaw: null,
    streamBuffer: '',
  };

  // 双音轨交叉淡入淡出控制（不设 crossOrigin，保证无 CORS 的静态兜底直链也能直接由 <audio> 播响）
  let activeSlot = 0; // 0 | 1
  const audioSlots = [new Audio(), new Audio()];
  audioSlots.forEach((a) => {
    a.preload = 'auto';
  });

  let requestSeq = 0;
  let activeAbortController = null;
  let fadeRafId = null;
  let unbindFns = [];
  let pendingCue = null; // { seq, trackId, audioReady, userActive, nextSlot }
  let removeActivityListeners = null;
  let preloadedNext = null; // { forSeq, forTrackId, trackId, poolName, slotIdx, ready, abortController }

  // 内存 Blob URL LRU 缓存（关闭酒馆页面即自动销毁释放）
  const blobCache = new Map(); // trackId -> { url, bytes, lastUsed }
  let totalBlobBytes = 0;

  function touchOrStoreBlob(trackId, blob) {
    if (blobCache.has(trackId)) {
      const entry = blobCache.get(trackId);
      entry.lastUsed = Date.now();
      return entry.url;
    }
    const url = URL.createObjectURL(blob);
    const bytes = blob.size || 0;
    blobCache.set(trackId, { url, bytes, lastUsed: Date.now() });
    totalBlobBytes += bytes;

    while (blobCache.size > MAX_BLOB_TRACKS || (totalBlobBytes > MAX_BLOB_BYTES && blobCache.size > 2)) {
      let oldestKey = null;
      let oldestTime = Infinity;
      for (const [k, v] of blobCache.entries()) {
        if (k !== state.currentTrackId && v.lastUsed < oldestTime) {
          oldestTime = v.lastUsed;
          oldestKey = k;
        }
      }
      if (!oldestKey) break;
      const evicted = blobCache.get(oldestKey);
      blobCache.delete(oldestKey);
      totalBlobBytes -= evicted.bytes;
      try {
        URL.revokeObjectURL(evicted.url);
      } catch (_) {}
    }
    return url;
  }

  function clearAllBlobs() {
    for (const v of blobCache.values()) {
      try {
        URL.revokeObjectURL(v.url);
      } catch (_) {}
    }
    blobCache.clear();
    totalBlobBytes = 0;
  }

  // ======================== 2. 确定性标签解析与选歌 ========================
  const BGM_TAG_RE = /^\s*<bgm(?:\s+[^>]*)?>([\s\S]*?)<\/bgm>\s*/i;

  function extractBgmCommand(text) {
    if (!text || typeof text !== 'string') return null;
    const m = text.match(BGM_TAG_RE);
    if (!m) return null;
    return {
      fullMatch: m[0],
      rawCommand: m[1],
      cleanedText: text.slice(m[0].length),
    };
  }

  function normalizeCommandToken(raw) {
    if (!raw) return '';
    return raw.replace(/[《》<>「」『』]/g, '').replace(/\s+/g, ' ').trim();
  }

  function buildCommandDedupKey(rawCommand) {
    if (!rawCommand) return '';
    return rawCommand
      .split('|')
      .map(normalizeCommandToken)
      .filter(Boolean)
      .join('|')
      .toLowerCase();
  }

  function isSilenceToken(token) {
    return token === '静音留白' || token === '静音' || token.toLowerCase() === 'silence';
  }

  function resolveSingleTarget(token) {
    if (!token) return null;
    const tid = PLAYLIST_DATA.name_index[token.toLowerCase()];
    if (tid && PLAYLIST_DATA.tracks[tid]) {
      return { kind: 'track', trackId: tid, poolName: PLAYLIST_DATA.tracks[tid].scene_pools?.[0] || null };
    }
    const pool = PLAYLIST_DATA.pools[token];
    if (pool && pool.track_ids && pool.track_ids.length > 0) {
      return { kind: 'pool', poolName: token };
    }
    return null;
  }

  function resolveCommand(rawCommand) {
    if (!rawCommand) return null;
    const parts = rawCommand
      .split('|')
      .map(normalizeCommandToken)
      .filter(Boolean);
    if (parts.length === 0) return null;

    if (isSilenceToken(parts[0])) {
      if (parts.length >= 2) {
        const target = resolveSingleTarget(parts[1]);
        if (target) {
          return { kind: 'silence_then_fade', target };
        }
      }
      return { kind: 'silence', poolName: '静音留白' };
    }

    for (const part of parts) {
      const resolved = resolveSingleTarget(part);
      if (resolved) return resolved;
    }
    return null;
  }

  function pickTrackFromPool(poolName, excludeTrackId = null) {
    const pool = PLAYLIST_DATA.pools[poolName];
    if (!pool || !pool.track_ids || pool.track_ids.length === 0) return null;

    let candidates = pool.track_ids.filter((id) => id !== excludeTrackId);
    if (candidates.length === 0) candidates = [...pool.track_ids];

    const weights = candidates.map((id) => {
      const count = state.playCounts[id] || 0;
      return Math.pow(HISTORY_DECAY, count);
    });
    const sum = weights.reduce((acc, w) => acc + w, 0);
    let r = Math.random() * sum;
    for (let i = 0; i < candidates.length; i++) {
      r -= weights[i];
      if (r <= 0) return candidates[i];
    }
    return candidates[candidates.length - 1];
  }

  function buildAudioUrl(track) {
    const directUrl = (track?.audio_url || '').trim();
    if (directUrl) return directUrl;
    const base = (config.audioBaseUrl || '').trim().replace(/\/+$/, '');
    if (!base || !track?.static_filename) return '';
    return `${base}/${track.static_filename}`;
  }

  // ======================== 3. 音频异步拉取、留白监视与交叉淡入淡出 ========================
  const USER_ACTIVITY_EVENTS = ['wheel', 'touchstart', 'touchmove', 'pointerdown', 'keydown'];

  function detachActivityListeners() {
    if (removeActivityListeners) {
      try {
        removeActivityListeners();
      } catch (_) {}
      removeActivityListeners = null;
    }
  }

  function clearPendingCue() {
    detachActivityListeners();
    pendingCue = null;
    state.pendingFadeTrackId = null;
  }

  function cancelFade() {
    if (fadeRafId !== null) {
      cancelAnimationFrame(fadeRafId);
      fadeRafId = null;
    }
  }

  function clearPreloadedNext() {
    if (preloadedNext?.abortController) {
      try {
        preloadedNext.abortController.abort();
      } catch (_) {}
    }
    preloadedNext = null;
  }

  function stopHardwareAudioOnly() {
    requestSeq++;
    clearPendingCue();
    clearPreloadedNext();
    if (activeAbortController) {
      try {
        activeAbortController.abort();
      } catch (_) {}
      activeAbortController = null;
    }
    cancelFade();
    audioSlots.forEach((a) => {
      try {
        a.pause();
        a.currentTime = 0;
        a.volume = 0;
        a.removeAttribute('src');
        a.load();
      } catch (_) {}
    });
    state.isLoading = false;
    state.loadingTrackName = '';
  }

  function hardStopAllAudio() {
    stopHardwareAudioOnly();
  }

  function crossfadeToSlot(nextSlot, targetVol, durationMs = CROSSFADE_MS) {
    cancelFade();
    const prevSlot = 1 - nextSlot;
    const prevAudio = audioSlots[prevSlot];
    const nextAudio = audioSlots[nextSlot];
    const startPrevVol = prevAudio.paused ? 0 : prevAudio.volume;
    const startTime = performance.now();

    function step(now) {
      const progress = durationMs <= 0 ? 1 : Math.min(1, (now - startTime) / durationMs);
      nextAudio.volume = Math.max(0, Math.min(1, targetVol * progress));
      if (!prevAudio.paused) {
        prevAudio.volume = Math.max(0, Math.min(1, startPrevVol * (1 - progress)));
      }
      if (progress < 1) {
        fadeRafId = requestAnimationFrame(step);
      } else {
        fadeRafId = null;
        if (!prevAudio.paused) {
          prevAudio.pause();
          prevAudio.currentTime = 0;
        }
      }
    }
    fadeRafId = requestAnimationFrame(step);
  }

  async function loadAudioPlayableSrc(track, signal) {
    if (blobCache.has(track.id)) {
      const cached = blobCache.get(track.id);
      cached.lastUsed = Date.now();
      return cached.url;
    }
    const url = buildAudioUrl(track);
    if (!url) {
      throw new Error('尚未配置音频地址（audio_url 或 audio_base_url）');
    }

    // 优先走 fetch 拉入内存 Blob 缓存；若托管端未配 CORS 则退回直接让 <audio> 拉流
    try {
      const resp = await fetch(url, { mode: 'cors', signal });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const blob = await resp.blob();
      return touchOrStoreBlob(track.id, blob);
    } catch (err) {
      if (err && err.name === 'AbortError') throw err;
      console.warn(`[AK-BGM] Blob fetch fallback to direct <audio> src for ${track.id}:`, err);
      return url;
    }
  }

  function isTrackBurstOrFallback(track, poolName) {
    if (track?.auto_fallback_ambient || track?.is_ep) return true;
    const pool = poolName ? PLAYLIST_DATA.pools[poolName] : null;
    return Boolean(pool && pool.layer === 'burst');
  }

  function shouldAutoFallbackAfterEnded(track, poolName) {
    if (config.playMode !== 'pool_next') return false;
    return isTrackBurstOrFallback(track, poolName);
  }

  function pickNextContinuation(track, poolName) {
    if (!track) return null;
    if (shouldAutoFallbackAfterEnded(track, poolName)) {
      const targetPool = state.lastAmbientPool || DEFAULT_AMBIENT_POOL;
      const nextId = pickTrackFromPool(targetPool, track.id);
      return nextId ? { trackId: nextId, poolName: targetPool } : null;
    }
    const poolToContinue = poolName || state.lastAmbientPool || DEFAULT_AMBIENT_POOL;
    const nextId = pickTrackFromPool(poolToContinue, track.id);
    return nextId ? { trackId: nextId, poolName: poolToContinue } : null;
  }

  async function preparePreloadedNext(forSeq, forTrackId) {
    const curTrack = forTrackId ? PLAYLIST_DATA.tracks[forTrackId] : null;
    const next = pickNextContinuation(curTrack, state.currentPoolName);
    if (!next) return;
    const nextTrack = PLAYLIST_DATA.tracks[next.trackId];
    if (!nextTrack) return;

    clearPreloadedNext();
    const ac = new AbortController();
    const entry = {
      forSeq,
      forTrackId,
      trackId: next.trackId,
      poolName: next.poolName,
      slotIdx: 1 - activeSlot,
      ready: false,
      abortController: ac,
    };
    preloadedNext = entry;

    try {
      const loadedSlot = await loadTrackIntoNextSlot(nextTrack, forSeq, ac.signal);
      if (loadedSlot === null) return;
      if (preloadedNext === entry && forSeq === requestSeq && state.currentTrackId === forTrackId) {
        entry.slotIdx = loadedSlot;
        entry.ready = true;
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      console.warn('[AK-BGM] preload next track failed (will retry on track end):', err);
      if (preloadedNext === entry) {
        preloadedNext = null;
      }
    }
  }

  function bindSlotEvents(slotIdx) {
    const audio = audioSlots[slotIdx];

    audio.addEventListener('timeupdate', () => {
      if (slotIdx !== activeSlot || state.isSilenced || state.isPaused || config.playMode !== 'pool_next') return;
      if (state.isLoading || pendingCue || audio.paused) return;
      if (!state.currentTrackId || !Number.isFinite(audio.duration) || audio.duration <= 5) return;

      const remaining = audio.duration - audio.currentTime;
      const leadSec = Math.min(PRELOAD_LEAD_SEC, Math.max(4, audio.duration * 0.35));
      if (remaining > leadSec) return;

      if (preloadedNext && preloadedNext.forSeq === requestSeq && preloadedNext.forTrackId === state.currentTrackId) {
        return;
      }
      preparePreloadedNext(requestSeq, state.currentTrackId);
    });

    audio.addEventListener('ended', async () => {
      if (slotIdx !== activeSlot || state.isSilenced || state.isPaused || config.playMode === 'off') return;
      const track = state.currentTrackId ? PLAYLIST_DATA.tracks[state.currentTrackId] : null;
      if (!track) return;

      if (config.playMode === 'single_loop') {
        audio.currentTime = 0;
        audio.play().catch(() => {});
        return;
      }
      if (config.playMode === 'play_once_stop') {
        state.isPaused = true;
        renderUI();
        return;
      }

      const pre = preloadedNext;
      preloadedNext = null;
      if (pre && pre.forSeq === requestSeq && pre.forTrackId === track.id) {
        if (pre.abortController && !pre.ready) {
          try {
            pre.abortController.abort();
          } catch (_) {}
        }
        if (pre.ready && pre.slotIdx === 1 - activeSlot && audioSlots[pre.slotIdx]?.src) {
          const nextTrack = PLAYLIST_DATA.tracks[pre.trackId];
          if (nextTrack) {
            const mySeq = requestSeq;
            state.isSilenced = false;
            state.isPaused = false;
            state.errorMsg = '';
            state.currentTrackId = pre.trackId;
            state.currentPoolName = pre.poolName;
            state.lastCommandKind = 'pool';
            state.playCounts[pre.trackId] = (state.playCounts[pre.trackId] || 0) + 1;
            updateAmbientMemory(nextTrack, pre.poolName);
            syncNowPlayingPrompt();
            try {
              await revealSlotWithCrossfade(pre.slotIdx, mySeq);
            } catch (err) {
              handlePlaybackError(err, mySeq);
            }
            return;
          }
        }
        // 未缓冲完时沿着已选定的同一首继续补完加载，避免二次抽歌造成缓存浪费
        playTrackById(pre.trackId, pre.poolName, { skipIfSame: false, commandKind: 'pool' });
        return;
      }

      const next = pickNextContinuation(track, state.currentPoolName);
      if (next) {
        playTrackById(next.trackId, next.poolName, { skipIfSame: false, commandKind: 'pool' });
      }
    });
  }
  bindSlotEvents(0);
  bindSlotEvents(1);

  async function loadTrackIntoNextSlot(track, mySeq, mySignal) {
    const srcUrl = await loadAudioPlayableSrc(track, mySignal);
    if (mySeq !== requestSeq) return null;

    const nextSlot = 1 - activeSlot;
    const nextAudio = audioSlots[nextSlot];
    nextAudio.src = srcUrl;
    nextAudio.loop = config.playMode === 'single_loop';
    nextAudio.volume = 0;

    await new Promise((resolve, reject) => {
      const onCanPlay = () => {
        cleanup();
        resolve();
      };
      const onErr = () => {
        cleanup();
        reject(new Error('音频解码或加载失败'));
      };
      const onAbort = () => {
        cleanup();
        reject(new DOMException('Aborted', 'AbortError'));
      };
      const cleanup = () => {
        nextAudio.removeEventListener('canplaythrough', onCanPlay);
        nextAudio.removeEventListener('canplay', onCanPlay);
        nextAudio.removeEventListener('error', onErr);
        mySignal.removeEventListener('abort', onAbort);
      };
      nextAudio.addEventListener('canplaythrough', onCanPlay, { once: true });
      nextAudio.addEventListener('canplay', onCanPlay, { once: true });
      nextAudio.addEventListener('error', onErr, { once: true });
      mySignal.addEventListener('abort', onAbort, { once: true });
      nextAudio.load();
    });

    if (mySeq !== requestSeq) return null;
    return nextSlot;
  }

  async function revealSlotWithCrossfade(nextSlot, mySeq) {
    if (mySeq !== requestSeq) return;
    const nextAudio = audioSlots[nextSlot];
    activeSlot = nextSlot;
    await nextAudio.play();
    crossfadeToSlot(nextSlot, config.volume, CROSSFADE_MS);
    renderUI();
  }

  function handlePlaybackError(err, mySeq) {
    if (err && err.name === 'AbortError') return;
    if (mySeq !== requestSeq) return;
    state.isLoading = false;
    state.loadingTrackName = '';
    if (err && err.name === 'NotAllowedError') {
      state.isPaused = true;
      state.errorMsg = '浏览器阻止自动播放，请点击页面或播放键';
    } else {
      state.errorMsg = err?.message || '播放失败';
    }
    console.warn('[AK-BGM] playback error:', err);
    renderUI();
  }

  async function playTrackById(trackId, poolName = null, opts = {}) {
    const track = PLAYLIST_DATA.tracks[trackId];
    if (!track) return;

    const { skipIfSame = true, commandKind = null } = opts;
    const alreadyPlayingOrLoadingSame =
      !state.isSilenced &&
      state.currentTrackId === trackId &&
      (!audioSlots[activeSlot].paused || state.isLoading || state.pendingFadeTrackId === trackId);
    if (config.playMode !== 'off' && skipIfSame && alreadyPlayingOrLoadingSame) {
      if (commandKind) state.lastCommandKind = commandKind;
      updateAmbientMemory(track, poolName);
      renderUI();
      return;
    }

    stopHardwareAudioOnly();
    const mySeq = requestSeq;

    // 同步锁定逻辑目标状态，保证关停模式、异步缓冲与重 roll 时快照及上下文反哺不滞后
    state.isSilenced = false;
    state.isPaused = false;
    state.errorMsg = '';
    state.currentTrackId = trackId;
    state.currentPoolName = poolName;
    if (commandKind) {
      state.lastCommandKind = commandKind;
    } else if (!state.lastCommandKind || state.lastCommandKind === 'none' || state.lastCommandKind === 'silence') {
      state.lastCommandKind = 'track';
    }
    state.playCounts[trackId] = (state.playCounts[trackId] || 0) + 1;
    updateAmbientMemory(track, poolName);
    syncNowPlayingPrompt();

    if (config.playMode === 'off') {
      renderUI();
      return;
    }

    activeAbortController = new AbortController();
    const mySignal = activeAbortController.signal;
    state.isLoading = true;
    state.loadingTrackName = track.name;
    renderUI();

    try {
      const nextSlot = await loadTrackIntoNextSlot(track, mySeq, mySignal);
      if (nextSlot === null) return;
      state.isLoading = false;
      state.loadingTrackName = '';
      await revealSlotWithCrossfade(nextSlot, mySeq);
    } catch (err) {
      handlePlaybackError(err, mySeq);
    }
  }

  function updateAmbientMemory(track, poolName) {
    const resolvedPool = poolName || track.scene_pools?.[0] || null;
    const poolMeta = resolvedPool ? PLAYLIST_DATA.pools[resolvedPool] : null;
    if (poolMeta && poolMeta.layer === 'ambient') {
      state.lastAmbientPool = resolvedPool;
      state.lastAmbientTrackId = track.id;
    }
  }

  function attachUserActivityWatcher(mySeq) {
    detachActivityListeners();
    const onActivity = () => {
      if (!pendingCue || pendingCue.seq !== mySeq) {
        detachActivityListeners();
        return;
      }
      detachActivityListeners();
      pendingCue.userActive = true;
      tryRevealPendingAudio();
    };
    const opts = { capture: true, passive: true };
    USER_ACTIVITY_EVENTS.forEach((ev) => pDoc.addEventListener(ev, onActivity, opts));
    removeActivityListeners = () => {
      USER_ACTIVITY_EVENTS.forEach((ev) => pDoc.removeEventListener(ev, onActivity, opts));
    };
  }

  async function tryRevealPendingAudio() {
    if (!pendingCue || pendingCue.seq !== requestSeq) return;
    if (!pendingCue.audioReady || !pendingCue.userActive) return;
    if (config.playMode === 'off' || state.isPaused) return;

    const mySeq = pendingCue.seq;
    const slot = pendingCue.nextSlot;
    clearPendingCue();
    try {
      await revealSlotWithCrossfade(slot, mySeq);
    } catch (err) {
      handlePlaybackError(err, mySeq);
    }
  }

  async function triggerSilenceThenFadeIn(trackId, poolName = null, commandKind = null) {
    const track = PLAYLIST_DATA.tracks[trackId];
    if (!track) {
      triggerSilence();
      return;
    }

    // 标签命中立即取消渐出硬切死寂，并同步登记目标曲目防止上下文与快照断层
    stopHardwareAudioOnly();
    const mySeq = requestSeq;

    state.isSilenced = false;
    state.isPaused = false;
    state.errorMsg = '';
    state.currentTrackId = trackId;
    state.currentPoolName = poolName;
    if (commandKind) state.lastCommandKind = commandKind;
    state.playCounts[trackId] = (state.playCounts[trackId] || 0) + 1;
    updateAmbientMemory(track, poolName);
    syncNowPlayingPrompt();

    if (config.playMode === 'off') {
      renderUI();
      return;
    }

    activeAbortController = new AbortController();
    const mySignal = activeAbortController.signal;
    state.isLoading = true;
    state.loadingTrackName = track.name;
    state.pendingFadeTrackId = trackId;
    pendingCue = {
      seq: mySeq,
      trackId,
      audioReady: false,
      userActive: false,
      nextSlot: null,
    };
    attachUserActivityWatcher(mySeq);
    renderUI();

    try {
      const nextSlot = await loadTrackIntoNextSlot(track, mySeq, mySignal);
      if (nextSlot === null) return;
      state.isLoading = false;
      state.loadingTrackName = '';
      if (pendingCue && pendingCue.seq === mySeq) {
        pendingCue.audioReady = true;
        pendingCue.nextSlot = nextSlot;
        renderUI();
        await tryRevealPendingAudio();
      }
    } catch (err) {
      if (pendingCue && pendingCue.seq === mySeq) {
        clearPendingCue();
      }
      handlePlaybackError(err, mySeq);
    }
  }

  function triggerSilence() {
    stopHardwareAudioOnly();
    state.isSilenced = true;
    state.isPaused = false;
    state.currentTrackId = null;
    state.currentPoolName = '静音留白';
    state.lastCommandKind = 'silence';
    state.errorMsg = '';
    syncNowPlayingPrompt();
    renderUI();
  }

  function resolveActionTrack(target) {
    if (!target) return null;
    if (target.kind === 'track') {
      return { trackId: target.trackId, poolName: target.poolName };
    }
    if (target.kind === 'pool') {
      const tid = pickTrackFromPool(target.poolName, state.currentTrackId);
      if (tid) return { trackId: tid, poolName: target.poolName };
    }
    return null;
  }

  function applyResolvedAction(resolved) {
    if (!resolved) return false;
    if (resolved.kind === 'silence') {
      triggerSilence();
      return true;
    }
    if (resolved.kind === 'silence_then_fade') {
      const picked = resolveActionTrack(resolved.target);
      if (picked) {
        triggerSilenceThenFadeIn(picked.trackId, picked.poolName, resolved.target?.kind || 'track');
        return true;
      }
      triggerSilence();
      return true;
    }
    const picked = resolveActionTrack(resolved);
    if (picked) {
      playTrackById(picked.trackId, picked.poolName, { skipIfSame: true, commandKind: resolved.kind });
      return true;
    }
    return false;
  }

  // ======================== 4. 酒馆交互：变量、快照与提示词反哺 ========================
  function thFn(name, directCandidate) {
    if (typeof directCandidate === 'function') return directCandidate;
    const fn = pWin.TavernHelper?.[name];
    return typeof fn === 'function' ? fn.bind(pWin.TavernHelper) : null;
  }

  function getTavernEvents() {
    if (typeof tavern_events !== 'undefined') return tavern_events;
    return pWin.tavern_events || pWin.SillyTavern?.getContext?.()?.event_types || null;
  }

  function fetchChatMessages(range, opts = { include_swipes: true }) {
    const fn = thFn('getChatMessages', typeof getChatMessages === 'function' ? getChatMessages : null);
    if (!fn) return [];
    try {
      const res = fn(range, opts);
      return Array.isArray(res) ? res : res ? [res] : [];
    } catch (_) {
      try {
        const fallback = fn(range);
        return Array.isArray(fallback) ? fallback : fallback ? [fallback] : [];
      } catch (__) {
        return [];
      }
    }
  }

  function extractMessageText(msg) {
    if (!msg) return '';
    if (Array.isArray(msg.swipes) && typeof msg.swipe_id === 'number') {
      const sw = msg.swipes[msg.swipe_id];
      if (typeof sw === 'string') return sw;
    }
    return msg.message ?? msg.mes ?? '';
  }

  function getSnapshotKey(msg) {
    const mid = msg.message_id ?? msg.id ?? 0;
    const sid = msg.swipe_id ?? 0;
    return `${mid}:${sid}`;
  }

  function makeStateSnapshot() {
    return {
      currentTrackId: state.currentTrackId,
      currentPoolName: state.currentPoolName,
      lastAmbientPool: state.lastAmbientPool,
      lastAmbientTrackId: state.lastAmbientTrackId,
      commandKind: state.lastCommandKind || 'none',
      isSilenced: state.isSilenced,
    };
  }

  async function saveChatStateToVariables() {
    const getVars = thFn('getVariables', typeof getVariables === 'function' ? getVariables : null);
    const setVars = thFn('replaceVariables', typeof replaceVariables === 'function' ? replaceVariables : null);
    if (!setVars || !getVars) return;
    try {
      const vars = getVars({ type: 'chat' }) || {};
      vars[SCRIPT_NS] = {
        snapshots: state.snapshots,
        playCounts: state.playCounts,
      };
      await setVars(vars, { type: 'chat' });
    } catch (err) {
      console.warn('[AK-BGM] saveChatStateToVariables error:', err);
    }
  }

  function loadChatStateFromVariables() {
    const getVars = thFn('getVariables', typeof getVariables === 'function' ? getVariables : null);
    if (!getVars) return;
    try {
      const vars = getVars({ type: 'chat' }) || {};
      const saved = vars[SCRIPT_NS];
      if (saved && typeof saved === 'object') {
        state.snapshots = saved.snapshots || {};
        state.playCounts = saved.playCounts || {};
      } else {
        state.snapshots = {};
        state.playCounts = {};
      }
    } catch (_) {
      state.snapshots = {};
      state.playCounts = {};
    }
  }

  function findLatestSnapshotBeforeOrAt(maxIndexInclusive = Infinity) {
    const msgs = fetchChatMessages('0-{{lastMessageId}}');
    for (let i = Math.min(msgs.length - 1, maxIndexInclusive); i >= 0; i--) {
      const key = getSnapshotKey(msgs[i]);
      if (state.snapshots[key]) {
        return { msg: msgs[i], snap: state.snapshots[key] };
      }
    }
    return null;
  }

  function isCurrentlyInPool(targetPool) {
    if (!targetPool || state.isSilenced || !state.currentTrackId) return false;
    if (state.currentPoolName === targetPool) return true;
    const curTrack = PLAYLIST_DATA.tracks[state.currentTrackId];
    return Boolean(curTrack?.scene_pools?.includes(targetPool));
  }

  function restoreFromSnapshot(snap, opts = {}) {
    if (!snap) return;
    const { allowBurstReplay = false, preserveBurstIfPlaying = false } = opts;
    state.lastAmbientPool = snap.lastAmbientPool || DEFAULT_AMBIENT_POOL;
    state.lastAmbientTrackId = snap.lastAmbientTrackId || null;

    if (snap.isSilenced) {
      if (!state.isSilenced) {
        triggerSilence();
      }
      return;
    }

    const snapTrack = snap.currentTrackId ? PLAYLIST_DATA.tracks[snap.currentTrackId] : null;
    const isSnapBurst = isTrackBurstOrFallback(snapTrack, snap.currentPoolName);

    if (isSnapBurst && !allowBurstReplay) {
      const stillPlayingSameBurst =
        !state.isSilenced &&
        state.currentTrackId === snap.currentTrackId &&
        (!audioSlots[activeSlot].paused || state.isLoading || state.pendingFadeTrackId === snap.currentTrackId);
      if (preserveBurstIfPlaying && stillPlayingSameBurst) {
        return;
      }

      const bgPool = snap.lastAmbientPool || DEFAULT_AMBIENT_POOL;
      if (isCurrentlyInPool(bgPool)) {
        const curTrack = PLAYLIST_DATA.tracks[state.currentTrackId];
        state.currentPoolName = bgPool;
        state.lastCommandKind = 'pool';
        updateAmbientMemory(curTrack, bgPool);
        syncNowPlayingPrompt();
        renderUI();
        return;
      }

      const candidateAmbient =
        snap.lastAmbientTrackId && PLAYLIST_DATA.tracks[snap.lastAmbientTrackId]
          ? snap.lastAmbientTrackId
          : pickTrackFromPool(bgPool, state.currentTrackId);
      if (candidateAmbient) {
        playTrackById(candidateAmbient, bgPool, { skipIfSame: true, commandKind: 'pool' });
      }
      return;
    }

    const snapPoolMeta = snap.currentPoolName ? PLAYLIST_DATA.pools[snap.currentPoolName] : null;
    const isAmbientPoolSnap = Boolean(snapPoolMeta && snapPoolMeta.layer === 'ambient');
    const canKeepPoolContinuation =
      isAmbientPoolSnap &&
      isCurrentlyInPool(snap.currentPoolName) &&
      (!allowBurstReplay || snap.commandKind !== 'track');

    if (canKeepPoolContinuation) {
      const curTrack = PLAYLIST_DATA.tracks[state.currentTrackId];
      state.currentPoolName = snap.currentPoolName;
      state.lastCommandKind = snap.commandKind || 'pool';
      updateAmbientMemory(curTrack, snap.currentPoolName);
      syncNowPlayingPrompt();
      renderUI();
      return;
    }

    if (snapTrack) {
      // 退回同一首歌则不断开续播
      playTrackById(snap.currentTrackId, snap.currentPoolName, {
        skipIfSame: true,
        commandKind: snap.commandKind || (isAmbientPoolSnap ? 'pool' : 'track'),
      });
    }
  }

  function syncNowPlayingPrompt() {
    const injectFn = thFn('injectPrompts', typeof injectPrompts === 'function' ? injectPrompts : null);
    const uninjectFn = thFn('uninjectPrompts', typeof uninjectPrompts === 'function' ? uninjectPrompts : null);
    if (!injectFn) return;
    try {
      if (uninjectFn) {
        uninjectFn([PROMPT_INJECT_ID]);
      }
      let content = '[当前背景音乐状态：尚未播放任何背景音乐]';
      if (state.isSilenced) {
        content = '[当前背景音乐状态：静音留白（当前处于彻底静默状态）]';
      } else if (state.currentTrackId && PLAYLIST_DATA.tracks[state.currentTrackId]) {
        const t = PLAYLIST_DATA.tracks[state.currentTrackId];
        const poolNote = state.currentPoolName ? `（归属场景：${state.currentPoolName}）` : '';
        content = `[当前背景音乐：${t.name} [${t.short_tag}]${poolNote}]`;
      }
      injectFn([
        {
          id: PROMPT_INJECT_ID,
          role: 'system',
          content,
          position: 'in_chat',
          depth: 0,
          should_scan: false,
        },
      ]);
    } catch (err) {
      console.warn('[AK-BGM] syncNowPlayingPrompt error:', err);
    }
  }

  // ======================== 5. 酒馆生命周期事件挂载 ========================
  function setupEvents() {
    const onFn = thFn('eventOn', typeof eventOn === 'function' ? eventOn : null);
    const evMap = getTavernEvents();
    if (!onFn || !evMap) return;

    const reg = (ev, fn) => {
      if (!ev) return;
      const sub = onFn(ev, fn);
      if (sub && typeof sub.stop === 'function') unbindFns.push(() => sub.stop());
    };

    // 流式吐字：兼容全量累积与增量 chunk 两种传参，看到顶端出现完整 <bgm>...</bgm> 立即提前拉取
    const streamEv =
      (typeof iframe_events !== 'undefined' && iframe_events?.STREAM_TOKEN_RECEIVED_FULLY) ||
      pWin.iframe_events?.STREAM_TOKEN_RECEIVED_FULLY ||
      evMap.STREAM_TOKEN_RECEIVED ||
      evMap.SMOOTH_STREAM_TOKEN_RECEIVED;
    const handleStreamText = (chunkOrFull) => {
      if (typeof chunkOrFull !== 'string') return;
      if (!state.streamBuffer || chunkOrFull.startsWith(state.streamBuffer)) {
        state.streamBuffer = chunkOrFull;
      } else if (state.streamBuffer.length < 400) {
        state.streamBuffer += chunkOrFull;
      }
      const parsed = extractBgmCommand(state.streamBuffer);
      if (!parsed) return;
      const norm = buildCommandDedupKey(parsed.rawCommand);
      if (!norm || state.streamTriggeredRaw === norm) return;
      const resolved = resolveCommand(parsed.rawCommand);
      if (resolved) {
        state.streamTriggeredRaw = norm;
        applyResolvedAction(resolved);
      }
    };
    reg(streamEv, handleStreamText);

    // 每次生成命令处理后（包含新发送、重 roll swipe、继续生成）：确保按生成前的最近快照反哺提示词
    reg(evMap.GENERATION_AFTER_COMMANDS, (type) => {
      state.streamTriggeredRaw = null;
      state.streamBuffer = '';
      if (type === 'swipe' || type === 'regenerate') {
        const msgs = fetchChatMessages('0-{{lastMessageId}}');
        const preIdx = Math.max(-1, msgs.length - 2);
        const found = preIdx >= 0 ? findLatestSnapshotBeforeOrAt(preIdx) : null;
        if (found) restoreFromSnapshot(found.snap, { allowBurstReplay: false, preserveBurstIfPlaying: true });
      }
      syncNowPlayingPrompt();
    });

    function buildNormalizedBgmTag(resolved) {
      if (!resolved) return '';
      if (resolved.kind === 'silence' || state.isSilenced) {
        return '<bgm mode="silence" pool="静音留白" tag="剧情骤停 · 真空静默">静音留白</bgm>';
      }
      const t = state.currentTrackId ? PLAYLIST_DATA.tracks[state.currentTrackId] : null;
      if (!t) return '';
      const mode = resolved.kind === 'silence_then_fade'
        ? 'fade'
        : isTrackBurstOrFallback(t, state.currentPoolName)
        ? 'burst'
        : 'ambient';
      const basePool = state.currentPoolName || '单曲点播';
      const poolLabel = resolved.kind === 'silence_then_fade' ? `留白渐入 · ${basePool}` : basePool;
      const tagLabel = t.short_tag || '明日方舟原声曲目';
      return `<bgm mode="${escapeHtml(mode)}" pool="${escapeHtml(poolLabel)}" tag="${escapeHtml(tagLabel)}">${escapeHtml(t.name)}</bgm>`;
    }

    // AI 回复落地：核验标签、落盘楼层快照、规范化补全原文标签供展示正则渲染
    const handleMessageReceived = async (messageId) => {
      try {
        const list = fetchChatMessages(messageId);
        const msg = list[0];
        if (!msg || msg.role === 'user') return;

        const text = extractMessageText(msg);
        const parsed = extractBgmCommand(text);
        if (parsed) {
          const norm = buildCommandDedupKey(parsed.rawCommand);
          const resolved = resolveCommand(parsed.rawCommand);
          if (resolved && state.streamTriggeredRaw !== norm) {
            applyResolvedAction(resolved);
          }
          const normalizedTag = buildNormalizedBgmTag(resolved);
          const updatedMessage = normalizedTag
            ? (parsed.cleanedText ? `${normalizedTag}\n${parsed.cleanedText}` : normalizedTag)
            : parsed.cleanedText;
          const setMsgs = thFn('setChatMessages', typeof setChatMessages === 'function' ? setChatMessages : null);
          if (setMsgs && updatedMessage !== text) {
            await setMsgs(
              [{ message_id: msg.message_id ?? messageId, message: updatedMessage }],
              { refresh: 'affected' }
            );
          }
        }
        state.streamTriggeredRaw = null;
        state.streamBuffer = '';

        // 给当前楼层与当前 swipe 写一份状态快照
        state.snapshots[getSnapshotKey(msg)] = makeStateSnapshot();
        await saveChatStateToVariables();
        syncNowPlayingPrompt();
      } catch (err) {
        console.warn('[AK-BGM] MESSAGE_RECEIVED error:', err);
      }
    };
    reg(evMap.MESSAGE_RECEIVED, handleMessageReceived);

    // 切换 swipe 分支
    reg(evMap.MESSAGE_SWIPED, (messageId) => {
      const list = fetchChatMessages(messageId);
      const msg = list[0];
      if (!msg) return;
      const key = getSnapshotKey(msg);
      if (state.snapshots[key]) {
        restoreFromSnapshot(state.snapshots[key], { allowBurstReplay: true, preserveBurstIfPlaying: true });
      } else {
        const msgs = fetchChatMessages('0-{{lastMessageId}}');
        const preIdx = Math.max(-1, msgs.length - 2);
        const found = preIdx >= 0 ? findLatestSnapshotBeforeOrAt(preIdx) : null;
        if (found) restoreFromSnapshot(found.snap, { allowBurstReplay: false, preserveBurstIfPlaying: true });
      }
      syncNowPlayingPrompt();
    });

    // 删楼回退
    reg(evMap.MESSAGE_DELETED, () => {
      const found = findLatestSnapshotBeforeOrAt();
      if (found) {
        restoreFromSnapshot(found.snap, { allowBurstReplay: false, preserveBurstIfPlaying: false });
      } else {
        hardStopAllAudio();
        state.currentTrackId = null;
        state.currentPoolName = null;
        state.lastCommandKind = 'none';
        state.isSilenced = false;
      }
      syncNowPlayingPrompt();
      renderUI();
    });

    // 切换聊天记录
    reg(evMap.CHAT_CHANGED, () => {
      loadChatStateFromVariables();
      const found = findLatestSnapshotBeforeOrAt();
      if (found) {
        restoreFromSnapshot(found.snap, { allowBurstReplay: true, preserveBurstIfPlaying: false });
      } else {
        hardStopAllAudio();
        state.currentTrackId = null;
        state.currentPoolName = null;
        state.lastCommandKind = 'none';
        state.isSilenced = false;
      }
      syncNowPlayingPrompt();
      renderUI();
    });
  }

  // ======================== 6. 可拖拽悬浮小窗 UI ========================
  const PLAY_MODE_LABELS = {
    pool_next: '自动连播',
    single_loop: '单曲循环',
    play_once_stop: '播完即停',
    off: '已关停',
  };
  const PLAY_MODE_ORDER = ['pool_next', 'single_loop', 'play_once_stop', 'off'];

  let rootEl = null;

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
          z-index: 9998;
          right: 18px;
          bottom: 84px;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
          color: #e6edf3;
          user-select: none;
          font-size: 12px;
        }
        #${ROOT_DOM_ID} .ak-card {
          background: rgba(18, 22, 29, 0.92);
          backdrop-filter: blur(10px);
          border: 1px solid rgba(86, 178, 232, 0.35);
          border-radius: 10px;
          box-shadow: 0 8px 26px rgba(0, 0, 0, 0.45);
          width: 310px;
          overflow: hidden;
        }
        #${ROOT_DOM_ID} .ak-pill {
          display: flex;
          align-items: center;
          gap: 8px;
          background: rgba(18, 22, 29, 0.90);
          backdrop-filter: blur(10px);
          border: 1px solid rgba(86, 178, 232, 0.4);
          border-radius: 999px;
          padding: 6px 12px;
          box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
          cursor: grab;
        }
        #${ROOT_DOM_ID} .ak-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 8px 12px;
          background: rgba(33, 40, 52, 0.85);
          border-bottom: 1px solid rgba(255, 255, 255, 0.08);
          cursor: grab;
        }
        #${ROOT_DOM_ID} .ak-badge {
          font-size: 10px;
          padding: 1px 6px;
          border-radius: 4px;
          background: rgba(34, 187, 255, 0.16);
          color: #56c8ff;
          border: 1px solid rgba(86, 200, 255, 0.3);
        }
        #${ROOT_DOM_ID} .ak-body {
          padding: 10px 12px;
          display: flex;
          flex-direction: column;
          gap: 8px;
        }
        #${ROOT_DOM_ID} .ak-title {
          font-size: 14px;
          font-weight: 600;
          color: #ffffff;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        #${ROOT_DOM_ID} .ak-sub {
          font-size: 11px;
          color: #9ba7b4;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        #${ROOT_DOM_ID} .ak-controls {
          display: flex;
          align-items: center;
          gap: 6px;
        }
        #${ROOT_DOM_ID} button.ak-btn {
          background: rgba(255, 255, 255, 0.07);
          color: #e6edf3;
          border: 1px solid rgba(255, 255, 255, 0.12);
          border-radius: 6px;
          padding: 4px 8px;
          cursor: pointer;
          font-size: 11px;
          transition: background 0.15s;
        }
        #${ROOT_DOM_ID} button.ak-btn:hover {
          background: rgba(86, 200, 255, 0.2);
          border-color: rgba(86, 200, 255, 0.45);
        }
        #${ROOT_DOM_ID} .ak-row {
          display: flex;
          align-items: center;
          gap: 6px;
          flex-wrap: wrap;
        }
        #${ROOT_DOM_ID} select.ak-select, #${ROOT_DOM_ID} input.ak-input {
          background: rgba(11, 14, 19, 0.85);
          color: #e6edf3;
          border: 1px solid rgba(255, 255, 255, 0.16);
          border-radius: 6px;
          padding: 4px 6px;
          font-size: 11px;
          flex: 1;
          min-width: 0;
        }
        #${ROOT_DOM_ID} .ak-err {
          font-size: 11px;
          color: #ff7b72;
        }
        details.ak-bgm-fold,
        details.custom-ak-bgm-fold {
          transition: border-color 0.16s ease, background 0.16s ease;
        }
        details.ak-bgm-fold:hover,
        details.custom-ak-bgm-fold:hover {
          background: rgba(20, 26, 35, 0.94) !important;
        }
        details.ak-bgm-fold > summary::-webkit-details-marker,
        details.custom-ak-bgm-fold > summary::-webkit-details-marker {
          display: none;
        }
        details.ak-bgm-fold[open] .ak-bgm-arrow,
        details.custom-ak-bgm-fold[open] .custom-ak-bgm-arrow {
          transform: rotate(180deg);
          display: inline-block;
        }
        details.ak-bgm-fold.ak-bgm-burst,
        details.custom-ak-bgm-fold.custom-ak-bgm-burst {
          border-left-color: #ff8b2c !important;
        }
        details.ak-bgm-fold.ak-bgm-burst .ak-bgm-prefix,
        details.custom-ak-bgm-fold.custom-ak-bgm-burst .custom-ak-bgm-prefix {
          color: #ff9f4d !important;
        }
        details.ak-bgm-fold.ak-bgm-fade,
        details.custom-ak-bgm-fold.custom-ak-bgm-fade {
          border-left-color: #7eb6d9 !important;
        }
        details.ak-bgm-fold.ak-bgm-fade .ak-bgm-prefix,
        details.custom-ak-bgm-fold.custom-ak-bgm-fade .custom-ak-bgm-prefix {
          color: #9ecae6 !important;
        }
        details.ak-bgm-fold.ak-bgm-silence,
        details.custom-ak-bgm-fold.custom-ak-bgm-silence {
          border-left-color: rgba(142, 154, 175, 0.55) !important;
          border-left-style: dashed !important;
        }
        details.ak-bgm-fold.ak-bgm-silence .ak-bgm-prefix,
        details.custom-ak-bgm-fold.custom-ak-bgm-silence .custom-ak-bgm-prefix {
          color: #8f9aa8 !important;
        }
      `;
      pDoc.head.appendChild(style);
    }

    rootEl = pDoc.createElement('div');
    rootEl.id = ROOT_DOM_ID;
    if (config.posX !== null && config.posY !== null) {
      rootEl.style.left = `${config.posX}px`;
      rootEl.style.top = `${config.posY}px`;
      rootEl.style.right = 'auto';
      rootEl.style.bottom = 'auto';
    }
    pDoc.body.appendChild(rootEl);
    renderUI();
  }

  function attachDrag(handleEl) {
    if (!handleEl || !rootEl) return;
    handleEl.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button, input, select')) return;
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
        config.posX = Math.round(x);
        config.posY = Math.round(y);
      };
      const onUp = () => {
        pDoc.removeEventListener('pointermove', onMove);
        pDoc.removeEventListener('pointerup', onUp);
        saveConfig();
      };
      pDoc.addEventListener('pointermove', onMove);
      pDoc.addEventListener('pointerup', onUp);
    });
  }

  function renderUI() {
    if (!rootEl) return;
    const track = state.currentTrackId ? PLAYLIST_DATA.tracks[state.currentTrackId] : null;
    const isOff = config.playMode === 'off';
    const isPendingCue = Boolean(!isOff && state.pendingFadeTrackId && state.pendingFadeTrackId === state.currentTrackId);

    const titleText = isOff
      ? track
        ? `已关停 · ${track.name}`
        : '播控已关停'
      : isPendingCue && track
      ? `留白待命：${track.name}`
      : state.isLoading
      ? `缓冲中：${state.loadingTrackName}`
      : state.isSilenced
      ? '静音留白'
      : track
      ? track.name
      : '待机未播放';

    const subText = isOff
      ? '仅静默同步上下文与楼层快照（点模式切回恢复播放）'
      : isPendingCue
      ? '已硬切留白，滑屏或点击页面后缓缓渐入'
      : track
      ? `${track.short_tag}`
      : state.isSilenced
      ? '剧情骤停 · 等待下一段音乐指令'
      : '在顶部输出 <bgm>指令</bgm> 或下方手动点播';

    const showPlaySymbol = isOff || isPendingCue || state.isPaused || !track;

    if (config.collapsed) {
      rootEl.innerHTML = `
        <div class="ak-pill">
          <span style="color:#56c8ff;font-weight:700;">♪</span>
          <span style="max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(titleText)}</span>
          <button class="ak-btn" data-act="toggle-pause">${showPlaySymbol ? '▶' : '⏸'}</button>
          <button class="ak-btn" data-act="toggle-collapse">展开</button>
        </div>
      `;
      attachDrag(rootEl.querySelector('.ak-pill'));
    } else {
      const poolOptions = Object.keys(PLAYLIST_DATA.pools)
        .filter((k) => k !== '静音留白')
        .map((k) => `<option value="${escapeHtml(k)}" ${state.currentPoolName === k ? 'selected' : ''}>${escapeHtml(k)}</option>`)
        .join('');

      const trackOptions = Object.values(PLAYLIST_DATA.tracks)
        .map((t) => `<option value="${escapeHtml(t.id)}" ${state.currentTrackId === t.id ? 'selected' : ''}>${escapeHtml(t.name)}</option>`)
        .join('');

      rootEl.innerHTML = `
        <div class="ak-card">
          <div class="ak-header">
            <span style="font-weight:600;color:#56c8ff;">${escapeHtml(PLAYLIST_DATA.ui?.terminal_title || 'RHODES BGM TERMINAL')}</span>
            <div style="display:flex;gap:6px;align-items:center;">
              <span class="ak-badge">${escapeHtml(state.currentPoolName || '未指定')}</span>
              <button class="ak-btn" data-act="toggle-collapse">收起</button>
            </div>
          </div>
          <div class="ak-body">
            <div class="ak-title" title="${escapeHtml(titleText)}">${escapeHtml(titleText)}</div>
            <div class="ak-sub" title="${escapeHtml(subText)}">${escapeHtml(subText)}</div>
            <div class="ak-controls">
              <button class="ak-btn" data-act="toggle-pause">${showPlaySymbol ? '播放' : '暂停'}</button>
              <button class="ak-btn" data-act="next-track">换一首</button>
              <button class="ak-btn" data-act="silence">留白</button>
              <button class="ak-btn" data-act="cycle-mode">${PLAY_MODE_LABELS[config.playMode] || PLAY_MODE_LABELS.pool_next}</button>
            </div>
            <div class="ak-row">
              <span style="font-size:11px;color:#9ba7b4;">音量</span>
              <input type="range" min="0" max="1" step="0.02" value="${config.volume}" data-act="volume" style="flex:1;" />
              <span style="width:32px;text-align:right;font-size:11px;">${Math.round(config.volume * 100)}%</span>
            </div>
            <div class="ak-row">
              <select class="ak-select" data-act="pick-pool">
                <option value="">切入场景池...</option>
                ${poolOptions}
              </select>
              <select class="ak-select" data-act="pick-track">
                <option value="">直接点播曲目...</option>
                ${trackOptions}
              </select>
            </div>
            <div class="ak-row">
              <input class="ak-input" type="text" placeholder="静态音频仓 Base URL (如 https://.../static_audio)" value="${escapeHtml(config.audioBaseUrl)}" data-act="base-url-input" />
              <button class="ak-btn" data-act="save-base-url">应用</button>
            </div>
            ${state.errorMsg ? `<div class="ak-err">${escapeHtml(state.errorMsg)}</div>` : ''}
          </div>
        </div>
      `;
      attachDrag(rootEl.querySelector('.ak-header'));
    }

    bindUIEvents();
  }

  function bindUIEvents() {
    if (!rootEl) return;
    rootEl.querySelectorAll('[data-act]').forEach((el) => {
      const act = el.getAttribute('data-act');
      if (act === 'toggle-collapse') {
        el.onclick = () => {
          config.collapsed = !config.collapsed;
          saveConfig();
          renderUI();
        };
      } else if (act === 'toggle-pause') {
        el.onclick = () => {
          if (config.playMode === 'off') {
            config.playMode = 'pool_next';
            saveConfig();
            if (state.currentTrackId && !state.isSilenced) {
              playTrackById(state.currentTrackId, state.currentPoolName, { skipIfSame: false });
              return;
            }
          }
          if (pendingCue && pendingCue.seq === requestSeq) {
            detachActivityListeners();
            pendingCue.userActive = true;
            tryRevealPendingAudio();
            return;
          }
          const cur = audioSlots[activeSlot];
          if (!state.currentTrackId) {
            const nextId = pickTrackFromPool(state.lastAmbientPool || DEFAULT_AMBIENT_POOL);
            if (nextId) playTrackById(nextId, state.lastAmbientPool || DEFAULT_AMBIENT_POOL);
            return;
          }
          if (cur.paused) {
            state.isPaused = false;
            cur.volume = config.volume;
            cur.play().catch(() => {});
          } else {
            state.isPaused = true;
            cur.pause();
          }
          renderUI();
        };
      } else if (act === 'next-track') {
        el.onclick = () => {
          if (config.playMode === 'off') {
            config.playMode = 'pool_next';
            saveConfig();
          }
          const targetPool = state.currentPoolName && state.currentPoolName !== '静音留白'
            ? state.currentPoolName
            : state.lastAmbientPool || DEFAULT_AMBIENT_POOL;
          const nextId = pickTrackFromPool(targetPool, state.currentTrackId);
          if (nextId) playTrackById(nextId, targetPool, { skipIfSame: false, commandKind: 'pool' });
        };
      } else if (act === 'silence') {
        el.onclick = () => triggerSilence();
      } else if (act === 'cycle-mode') {
        el.onclick = () => {
          const prevMode = config.playMode;
          const curIdx = PLAY_MODE_ORDER.indexOf(config.playMode);
          const idx = (curIdx >= 0 ? curIdx + 1 : 0) % PLAY_MODE_ORDER.length;
          config.playMode = PLAY_MODE_ORDER[idx];
          saveConfig();
          if (config.playMode !== 'pool_next') {
            clearPreloadedNext();
          }
          if (config.playMode === 'off') {
            stopHardwareAudioOnly();
            renderUI();
            return;
          }
          audioSlots[activeSlot].loop = config.playMode === 'single_loop';
          if (prevMode === 'off' && state.currentTrackId && !state.isSilenced) {
            playTrackById(state.currentTrackId, state.currentPoolName, { skipIfSame: false });
            return;
          }
          renderUI();
        };
      } else if (act === 'volume') {
        el.oninput = (ev) => {
          config.volume = parseFloat(ev.target.value);
          if (!audioSlots[activeSlot].paused && fadeRafId === null) {
            audioSlots[activeSlot].volume = config.volume;
          }
          saveConfig();
          const label = el.nextElementSibling;
          if (label) label.textContent = `${Math.round(config.volume * 100)}%`;
        };
      } else if (act === 'pick-pool') {
        el.onchange = (ev) => {
          const poolName = ev.target.value;
          if (!poolName) return;
          if (config.playMode === 'off') {
            config.playMode = 'pool_next';
            saveConfig();
          }
          const tid = pickTrackFromPool(poolName, state.currentTrackId);
          if (tid) playTrackById(tid, poolName, { skipIfSame: false, commandKind: 'pool' });
        };
      } else if (act === 'pick-track') {
        el.onchange = (ev) => {
          const tid = ev.target.value;
          if (!tid) return;
          if (config.playMode === 'off') {
            config.playMode = 'pool_next';
            saveConfig();
          }
          const t = PLAYLIST_DATA.tracks[tid];
          playTrackById(tid, t?.scene_pools?.[0] || null, { skipIfSame: false, commandKind: 'track' });
        };
      } else if (act === 'save-base-url') {
        el.onclick = () => {
          const inp = rootEl.querySelector('[data-act="base-url-input"]');
          if (inp) {
            config.audioBaseUrl = inp.value.trim();
            saveConfig();
            state.errorMsg = '';
            renderUI();
          }
        };
      }
    });
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ======================== 7. 初始化与生命周期清理 ========================
  function destroy() {
    hardStopAllAudio();
    clearAllBlobs();
    unbindFns.forEach((fn) => {
      try {
        fn();
      } catch (_) {}
    });
    unbindFns = [];
    const uninjectFn = thFn('uninjectPrompts', typeof uninjectPrompts === 'function' ? uninjectPrompts : null);
    if (uninjectFn) {
      try {
        uninjectFn([PROMPT_INJECT_ID]);
      } catch (_) {}
    }
    const el = pDoc.getElementById(ROOT_DOM_ID);
    if (el) el.remove();
  }

  pWin[`__${SCRIPT_NS}_cleanup`] = destroy;
  pWin.addEventListener('beforeunload', clearAllBlobs);

  loadChatStateFromVariables();
  buildUI();
  setupEvents();
  const initialFound = findLatestSnapshotBeforeOrAt();
  if (initialFound) {
    restoreFromSnapshot(initialFound.snap, { allowBurstReplay: true, preserveBurstIfPlaying: false });
  }
  syncNowPlayingPrompt();
})();
