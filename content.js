/**
 * Remielle - Gemini Companion (bootstrap)
 * - kiss.webp: luôn cố định bên trái màn hình
 * - Nhân vật bên phải đổi hoạt ảnh (Animated WebP) theo trạng thái Gemini:
 *     idle    -> leisure1.webp / leisure2.webp luân phiên (mỗi vòng chạy hết rồi đổi)
 *     think   -> think.webp (Gemini đang suy nghĩ, chưa có chữ trả lời)
 *     write   -> write.webp (Gemini đang viết câu trả lời ra)
 *     impress -> impress.webp (vừa trả lời xong, phát vài vòng rồi về idle)
 * - Nhấn vào nhân vật: hiệu ứng jelly/wobble.
 *   Nhấp đúp: về vị trí mặc định. Kéo thả: di chuyển (lưu theo tỉ lệ khung hình).
 *   Chuột phải: menu thao tác nhanh.
 * Dùng Shadow DOM để cô lập CSS, không dùng innerHTML (tương thích Trusted Types).
 */
(function () {
  'use strict';

  if (window.__REMIELLE_GEMINI__) return;
  window.__REMIELLE_GEMINI__ = true;

  const { config, gifParser, spriteUI, stateMachine, geminiDetector } = globalThis.Remielle;

  const url = (name) => chrome.runtime.getURL('assets/' + name);
  const GIFS = {
    kiss: url('kiss.webp'),
    leisure1: url('leisure1.webp'),
    leisure2: url('leisure2.webp'),
    think: url('think.webp'),
    write: url('write.webp'),
    impress: url('impress.webp')
  };

  let settings = { ...config.DEFAULTS };
  let destroyed = false;
  let gifsPreloaded = false;
  const preloaded = [];

  function isContextAlive() {
    try {
      return !destroyed && !!chrome.runtime && !!chrome.runtime.id;
    } catch (_) {
      return false;
    }
  }

  function isMascotActive() {
    return !!(settings.enabled && settings.showMascot);
  }

  function isAnySpriteVisible() {
    return !!(settings.enabled && (settings.showKiss || settings.showMascot));
  }

  function save(partial) {
    try { chrome.storage.local.set(partial); } catch (_) {}
  }

  const durationLoader = gifParser.createGifDurationLoader(GIFS);

  const ui = spriteUI.createSpriteUI({
    gifs: GIFS,
    getSettings: () => settings,
    onSavePos: (partial) => {
      Object.assign(settings, partial);
      save(partial);
    },
    onQuickAction: (payload) => {
      if (!isContextAlive() || !payload || typeof payload !== 'object') return;
      if (payload.action === 'toggleLock') {
        const next = !settings.lockPos;
        settings.lockPos = next;
        save({ lockPos: next });
        applySettings();
      } else if (payload.action === 'toggleAutoFade') {
        const next = !settings.autoFadeHover;
        settings.autoFadeHover = next;
        save({ autoFadeHover: next });
        applySettings();
      } else if (payload.action === 'resetPos') {
        const posKey = payload.kind === 'kiss' ? 'kissPos' : 'mascotPos';
        settings[posKey] = null;
        save({ [posKey]: null });
        applySettings();
      } else if (payload.action === 'hideSprite') {
        const key = payload.kind === 'kiss' ? 'showKiss' : 'showMascot';
        settings[key] = false;
        save({ [key]: false });
        applySettings();
      } else if (payload.action === 'preview') {
        if (config.VALID_STATES.includes(payload.state) && isMascotActive()) {
          animation.previewState(payload.state, stateMachine.DEFAULT_PREVIEW_MS);
        }
      }
    }
  });

  let detector = null;

  const animation = stateMachine.createAnimationController({
    ui,
    getDuration: durationLoader.getDuration,
    isContextAlive,
    isMascotActive,
    isHidden: () => document.hidden,
    onPreviewExpired: () => {
      if (!detector) return;
      if (!detector.isBusy() && animation.getState() !== 'idle') {
        animation.setState('idle');
      }
      detector.evaluate();
    }
  });

  // Nạp & giải mã sẵn toàn bộ Animated WebP để chuyển trạng thái không phải chờ tải file
  function preloadGifs() {
    if (gifsPreloaded) return;
    gifsPreloaded = true;
    for (const key of ['think', 'write', 'impress', 'leisure1', 'leisure2']) {
      const img = new Image();
      img.src = GIFS[key];
      if (img.decode) img.decode().catch(() => {});
      preloaded.push(img);
    }
    durationLoader.getDuration('leisure1');
    durationLoader.getDuration('leisure2');
    durationLoader.getDuration('impress');
  }

  function applySettings() {
    ui.applyVisualSettings();
    if (!isMascotActive()) {
      animation.pause();
    } else {
      preloadGifs();
      animation.resume(() => detector && detector.evaluate());
    }
  }

  function onStorageChanged(changes, area) {
    if (area !== 'local' || !isContextAlive()) return;
    let touched = false;
    const nextRaw = { ...settings };
    for (const k of Object.keys(changes)) {
      if (k in config.DEFAULTS) {
        nextRaw[k] = changes[k].newValue === undefined ? config.DEFAULTS[k] : changes[k].newValue;
        touched = true;
      }
    }
    if (touched) {
      settings = config.sanitizeSettings(nextRaw);
      applySettings();
    }
  }

  function onMessage(msg, _sender, sendResponse) {
    if (!isContextAlive() || !msg || typeof msg !== 'object') return;
    if (msg.type === 'GET_STATE') {
      sendResponse({
        state: animation.getState() || 'idle',
        enabled: !!settings.enabled,
        showMascot: !!settings.showMascot
      });
      return;
    }
    if (msg.type === 'PREVIEW_STATE') {
      if (!config.VALID_STATES.includes(msg.state) || !isMascotActive()) {
        sendResponse({ ok: false });
        return;
      }
      const ok = animation.previewState(msg.state, stateMachine.DEFAULT_PREVIEW_MS);
      sendResponse(ok ? { ok: true, state: msg.state } : { ok: false });
    }
  }

  function onVisibilityChange() {
    if (!isContextAlive()) { teardown(); return; }
    if (document.hidden) animation.pause();
    else animation.resume(() => detector && detector.evaluate());
  }

  function teardown() {
    if (destroyed) return;
    destroyed = true;
    if (detector) detector.destroy();
    animation.destroy();
    ui.destroy();
    document.removeEventListener('visibilitychange', onVisibilityChange);
    try { chrome.storage.onChanged.removeListener(onStorageChanged); } catch (_) {}
    try { chrome.runtime.onMessage.removeListener(onMessage); } catch (_) {}
    preloaded.length = 0;
    window.__REMIELLE_GEMINI__ = false;
  }

  detector = geminiDetector.createGeminiDetector({
    isContextAlive,
    isMascotActive,
    isAnySpriteVisible,
    containsOwnNode: ui.containsNode,
    animation,
    onMount: ui.mount,
    onTeardown: teardown
  });

  function init(stored) {
    if (!isContextAlive()) return;
    settings = config.sanitizeSettings(stored);
    ui.mount();
    applySettings();
    detector.start();
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  try { chrome.storage.onChanged.addListener(onStorageChanged); } catch (_) {}
  try { chrome.runtime.onMessage.addListener(onMessage); } catch (_) {}

  try {
    chrome.storage.local.get(config.DEFAULTS, init);
  } catch (_) {
    init(null);
  }
})();
