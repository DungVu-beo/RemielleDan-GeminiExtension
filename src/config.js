/**
 * Single source of truth for Remielle configuration, constants, and sanitizers.
 * Dual-export UMD: globalThis.Remielle.config (browser) & module.exports (Node).
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.Remielle = root.Remielle || {};
  root.Remielle.config = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULTS = Object.freeze({
    enabled: true,
    showKiss: true,
    showMascot: true,
    kissSize: 200,     // chiều rộng kiss.webp (px)
    mascotSize: 170,   // kích thước nhân vật trạng thái (px)
    opacity: 100,      // %
    jellyLevel: 100,   // mức độ hiệu ứng jelly / đàn hồi (0 - 200%)
    lockPos: false,    // khóa kéo thả & nhấp đúp đặt lại vị trí
    autoFadeHover: false, // tự mờ khi di chuột qua
    kissPos: null,     // {rx, ry} tỉ lệ khung hình hoặc {x, y} kiểu cũ khi người dùng kéo thả
    mascotPos: null
  });

  const STATE_LABELS = Object.freeze({
    idle: 'Đang rảnh',
    think: 'Đang suy nghĩ',
    write: 'Đang viết',
    impress: 'Vừa trả lời xong'
  });

  const VALID_STATES = Object.freeze(['idle', 'think', 'write', 'impress']);

  const KISS_ASPECT_RATIO = 1000 / 1200;

  const BOUNDS = Object.freeze({
    kissSize: Object.freeze({ min: 100, max: 450 }),
    mascotSize: Object.freeze({ min: 80, max: 350 }),
    opacity: Object.freeze({ min: 20, max: 100 }),
    jellyLevel: Object.freeze({ min: 0, max: 200 })
  });

  function clamp(val, min, max) {
    return Math.min(max, Math.max(min, val));
  }

  function round4(val) {
    return Math.round(val * 10000) / 10000 || 0;
  }

  function sanitizePosition(pos) {
    if (!pos || typeof pos !== 'object') return null;
    if (typeof pos.rx === 'number' && typeof pos.ry === 'number' &&
        Number.isFinite(pos.rx) && Number.isFinite(pos.ry)) {
      return {
        rx: round4(clamp(pos.rx, 0, 1)),
        ry: round4(clamp(pos.ry, 0, 1))
      };
    }
    if (typeof pos.x === 'number' && typeof pos.y === 'number' &&
        Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
      return { x: Math.round(pos.x) || 0, y: Math.round(pos.y) || 0 };
    }
    return null;
  }

  function sanitizeNumber(raw, fallback, min, max) {
    if (raw === null || raw === undefined || raw === '' || typeof raw === 'boolean') {
      return fallback;
    }
    const n = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isFinite(n)) return fallback;
    return clamp(n, min, max);
  }

  function sanitizeSettings(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      enabled: typeof src.enabled === 'boolean' ? src.enabled : DEFAULTS.enabled,
      showKiss: typeof src.showKiss === 'boolean' ? src.showKiss : DEFAULTS.showKiss,
      showMascot: typeof src.showMascot === 'boolean' ? src.showMascot : DEFAULTS.showMascot,
      kissSize: sanitizeNumber(src.kissSize, DEFAULTS.kissSize, BOUNDS.kissSize.min, BOUNDS.kissSize.max),
      mascotSize: sanitizeNumber(src.mascotSize, DEFAULTS.mascotSize, BOUNDS.mascotSize.min, BOUNDS.mascotSize.max),
      opacity: sanitizeNumber(src.opacity, DEFAULTS.opacity, BOUNDS.opacity.min, BOUNDS.opacity.max),
      jellyLevel: sanitizeNumber(src.jellyLevel, DEFAULTS.jellyLevel, BOUNDS.jellyLevel.min, BOUNDS.jellyLevel.max),
      lockPos: typeof src.lockPos === 'boolean' ? src.lockPos : DEFAULTS.lockPos,
      autoFadeHover: typeof src.autoFadeHover === 'boolean' ? src.autoFadeHover : DEFAULTS.autoFadeHover,
      kissPos: sanitizePosition(src.kissPos),
      mascotPos: sanitizePosition(src.mascotPos)
    };
  }

  function getChatId(href) {
    if (!href || typeof href !== 'string') return null;
    try {
      const origin = (typeof location !== 'undefined' && location.origin && location.origin !== 'null')
        ? location.origin
        : 'https://gemini.google.com';
      const parts = new URL(href, origin).pathname.split('/').filter(Boolean);
      // /app/<chatId> or /u/<n>/app/<chatId>
      const appIdx = parts.indexOf('app');
      if (appIdx !== -1) return parts[appIdx + 1] || null;
      // /gem/<gemId>/<chatId>
      const gemIdx = parts.indexOf('gem');
      if (gemIdx !== -1) return parts[gemIdx + 2] || null;
    } catch (_) {}
    return null;
  }

  return {
    DEFAULTS,
    STATE_LABELS,
    VALID_STATES,
    KISS_ASPECT_RATIO,
    BOUNDS,
    clamp,
    sanitizePosition,
    sanitizeSettings,
    getChatId
  };
});
