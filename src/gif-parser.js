/**
 * Animation duration parser (GIF & Animated WebP) and cached loader (để leisure1/leisure2 chạy hết 1 vòng rồi mới đổi).
 * Dual-export UMD: globalThis.Remielle.gifParser (browser) & module.exports (Node).
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.Remielle = root.Remielle || {};
  root.Remielle.gifParser = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const FALLBACK_DURATION_MS = 8000;
  const MIN_VALID_DURATION_MS = 500;

  function toBytes(buf) {
    if (!buf) return null;
    if (buf instanceof Uint8Array) return buf;
    if (ArrayBuffer.isView(buf)) {
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
    if (typeof ArrayBuffer !== 'undefined' && buf instanceof ArrayBuffer) {
      return new Uint8Array(buf);
    }
    return null;
  }

  function parseGifDuration(arrayBuffer) {
    const b = toBytes(arrayBuffer);
    if (!b || b.length < 13 || b[0] !== 0x47 || b[1] !== 0x49 || b[2] !== 0x46) return 0;

    let p = 13;
    const lsdFlags = b[10];
    if (lsdFlags & 0x80) p += 3 * (1 << ((lsdFlags & 0x07) + 1));
    if (p > b.length) return 0;

    let total = 0;
    let pendingDelay = 0;

    const skipSubBlocks = () => {
      while (p < b.length) {
        const size = b[p++];
        if (size === 0) break;
        if (p + size > b.length) {
          p = b.length;
          break;
        }
        p += size;
      }
    };

    while (p < b.length) {
      const id = b[p++];
      if (id === 0x21) {
        if (p >= b.length) break;
        const label = b[p++];
        if (label === 0xF9 && p + 4 < b.length && b[p] === 4) {
          // Graphic Control Extension: delay tính theo 1/100 giây
          pendingDelay = (b[p + 2] | (b[p + 3] << 8)) * 10;
        }
        skipSubBlocks();
      } else if (id === 0x2C) {
        if (p + 9 >= b.length) break;
        const flags = b[p + 8];
        p += 9;
        if (flags & 0x80) p += 3 * (1 << ((flags & 0x07) + 1));
        if (p >= b.length) break;
        p += 1; // LZW min code size
        skipSubBlocks();
        // Chrome coi delay <= 10ms là 100ms
        total += pendingDelay <= 10 ? 100 : pendingDelay;
        pendingDelay = 0;
      } else if (id === 0x3B) {
        break;
      } else {
        break; // dữ liệu lỗi
      }
    }
    return total;
  }

  function matchesAscii(b, offset, str) {
    if (offset + str.length > b.length) return false;
    for (let i = 0; i < str.length; i++) {
      if (b[offset + i] !== str.charCodeAt(i)) return false;
    }
    return true;
  }

  function parseWebpDuration(arrayBuffer) {
    const b = toBytes(arrayBuffer);
    if (!b || b.length < 12) return 0;
    if (!matchesAscii(b, 0, 'RIFF') || !matchesAscii(b, 8, 'WEBP')) return 0;

    let offset = 12;
    let total = 0;

    while (offset + 8 <= b.length) {
      const chunkSize = (
        b[offset + 4] |
        (b[offset + 5] << 8) |
        (b[offset + 6] << 16) |
        (b[offset + 7] << 24)
      ) >>> 0;
      const dataOffset = offset + 8;
      if (chunkSize > b.length - dataOffset) break;

      if (matchesAscii(b, offset, 'ANMF') && chunkSize >= 16) {
        const dur = (
          b[dataOffset + 12] |
          (b[dataOffset + 13] << 8) |
          (b[dataOffset + 14] << 16)
        ) >>> 0;
        // Đồng bộ với hành vi trình duyệt: delay <= 10ms coi như 100ms
        total += dur <= 10 ? 100 : dur;
      }

      const padded = chunkSize + (chunkSize & 1);
      if (padded > b.length - dataOffset) break;
      offset = dataOffset + padded;
    }

    return total;
  }

  function parseAnimationDuration(arrayBuffer) {
    const b = toBytes(arrayBuffer);
    if (!b) return 0;
    if (b.length >= 3 && matchesAscii(b, 0, 'GIF')) {
      return parseGifDuration(b);
    }
    if (b.length >= 12 && matchesAscii(b, 0, 'RIFF') && matchesAscii(b, 8, 'WEBP')) {
      return parseWebpDuration(b);
    }
    return 0;
  }

  function createGifDurationLoader(gifMap, fetchFn) {
    const cache = Object.create(null);
    const pending = Object.create(null);
    const doFetch = fetchFn || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);

    async function getDuration(key) {
      if (cache[key]) return cache[key];
      if (pending[key]) return pending[key];

      const src = gifMap && gifMap[key];
      if (!src || !doFetch) {
        cache[key] = FALLBACK_DURATION_MS;
        return cache[key];
      }

      pending[key] = (async () => {
        try {
          const res = await doFetch(src);
          const ms = parseAnimationDuration(await res.arrayBuffer());
          cache[key] = ms > MIN_VALID_DURATION_MS ? ms : FALLBACK_DURATION_MS;
        } catch (_) {
          cache[key] = FALLBACK_DURATION_MS;
        } finally {
          delete pending[key];
        }
        return cache[key];
      })();

      return pending[key];
    }

    return { getDuration };
  }

  return {
    FALLBACK_DURATION_MS,
    parseGifDuration,
    parseWebpDuration,
    parseAnimationDuration,
    createGifDurationLoader
  };
});
