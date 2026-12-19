'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const config = require('../src/config.js');
const gifParser = require('../src/gif-parser.js');
const spriteUI = require('../src/sprite-ui.js');
const geminiDetector = require('../src/gemini-detector.js');

function writeUint24LE(arr, val) {
  arr.push(val & 0xFF, (val >> 8) & 0xFF, (val >> 16) & 0xFF);
}

function writeUint32LE(arr, val) {
  arr.push(val & 0xFF, (val >> 8) & 0xFF, (val >> 16) & 0xFF, (val >> 24) & 0xFF);
}

function writeFourCC(arr, code) {
  for (let i = 0; i < 4; i++) arr.push(code.charCodeAt(i));
}

function buildSyntheticWebp({ extraChunks = [], frames = [] } = {}) {
  const body = [];
  writeFourCC(body, 'WEBP');

  for (const chunk of extraChunks) {
    const payload = chunk.payload || [];
    writeFourCC(body, chunk.id);
    writeUint32LE(body, payload.length);
    for (const byte of payload) body.push(byte);
    if (payload.length & 1) body.push(0); // RIFF odd-size padding byte
  }

  for (const frame of frames) {
    const payload = [];
    writeUint24LE(payload, 0); // X
    writeUint24LE(payload, 0); // Y
    writeUint24LE(payload, 0); // Width - 1
    writeUint24LE(payload, 0); // Height - 1
    writeUint24LE(payload, frame.durationMs);
    payload.push(0x02); // Flags
    if (frame.extraBytes) {
      for (const byte of frame.extraBytes) payload.push(byte);
    }
    writeFourCC(body, 'ANMF');
    writeUint32LE(body, payload.length);
    for (const byte of payload) body.push(byte);
    if (payload.length & 1) body.push(0); // RIFF odd-size padding byte
  }

  const bytes = [];
  writeFourCC(bytes, 'RIFF');
  writeUint32LE(bytes, body.length);
  for (const byte of body) bytes.push(byte);
  return new Uint8Array(bytes).buffer;
}

function buildSyntheticGif({ gctEntries = 0, frames = [] } = {}) {
  const bytes = [];
  // Header: GIF89a
  bytes.push(0x47, 0x49, 0x46, 0x38, 0x39, 0x61);
  // Logical Screen Descriptor (width=1, height=1, flags, bg=0, aspect=0)
  let lsdFlags = 0x00;
  if (gctEntries > 0) {
    const n = Math.round(Math.log2(gctEntries)) - 1;
    lsdFlags = 0x80 | (n & 0x07);
  }
  bytes.push(1, 0, 1, 0, lsdFlags, 0, 0);
  // Global Color Table (3 bytes per entry)
  for (let i = 0; i < gctEntries * 3; i++) bytes.push(0);

  for (const frame of frames) {
    if (frame.delayCs !== undefined) {
      // Graphic Control Extension (delay in 1/100s)
      bytes.push(
        0x21, 0xF9, 0x04, 0x00,
        frame.delayCs & 0xFF, (frame.delayCs >> 8) & 0xFF,
        0x00, 0x00
      );
    }
    // Image Descriptor
    const lctEntries = frame.lctEntries || 0;
    let imgFlags = 0x00;
    if (lctEntries > 0) {
      const n = Math.round(Math.log2(lctEntries)) - 1;
      imgFlags = 0x80 | (n & 0x07);
    }
    bytes.push(0x2C, 0, 0, 0, 0, 1, 0, 1, 0, imgFlags);
    for (let i = 0; i < lctEntries * 3; i++) bytes.push(0);
    // LZW min code size + 1 sub-block + block terminator
    bytes.push(0x02, 0x02, 0x44, 0x01, 0x00);
  }

  // Trailer
  bytes.push(0x3B);
  return new Uint8Array(bytes).buffer;
}

describe('config.sanitizeSettings', () => {
  it('returns defaults for null/undefined/empty objects', () => {
    assert.deepEqual(config.sanitizeSettings(null), config.DEFAULTS);
    assert.deepEqual(config.sanitizeSettings(undefined), config.DEFAULTS);
    assert.deepEqual(config.sanitizeSettings({}), config.DEFAULTS);
  });

  it('clamps numeric values to slider bounds', () => {
    const res = config.sanitizeSettings({
      kissSize: 999,
      mascotSize: 10,
      opacity: 5,
      jellyLevel: 500
    });
    assert.equal(res.kissSize, 450);
    assert.equal(res.mascotSize, 80);
    assert.equal(res.opacity, 20);
    assert.equal(res.jellyLevel, 200);
  });

  it('falls back on invalid types and sanitizes positions', () => {
    const res = config.sanitizeSettings({
      enabled: 'yes',
      showKiss: false,
      lockPos: 1,
      autoFadeHover: 'true',
      kissSize: NaN,
      mascotSize: '',
      opacity: true,
      jellyLevel: null,
      kissPos: { x: 12.6, y: 45.2 },
      mascotPos: { x: Infinity, y: 10 }
    });
    assert.equal(res.enabled, true);
    assert.equal(res.showKiss, false);
    assert.equal(res.lockPos, false);
    assert.equal(res.autoFadeHover, false);
    assert.equal(res.kissSize, config.DEFAULTS.kissSize);
    assert.equal(res.mascotSize, config.DEFAULTS.mascotSize);
    assert.equal(res.opacity, config.DEFAULTS.opacity);
    assert.equal(res.jellyLevel, config.DEFAULTS.jellyLevel);
    assert.deepEqual(res.kissPos, { x: 13, y: 45 });
    assert.equal(res.mascotPos, null);
  });

  it('accepts boolean autoFadeHover and supports ratio/legacy sanitizePosition', () => {
    assert.equal(config.DEFAULTS.autoFadeHover, false);
    assert.equal(config.sanitizeSettings({ autoFadeHover: true }).autoFadeHover, true);
    assert.deepEqual(config.sanitizePosition({ rx: 0.123456, ry: 0.87654 }), { rx: 0.1235, ry: 0.8765 });
    assert.deepEqual(config.sanitizePosition({ rx: -0.5, ry: 1.8 }), { rx: 0, ry: 1 });
    assert.deepEqual(config.sanitizePosition({ rx: -0.00001, ry: 0 }), { rx: 0, ry: 0 });
    assert.deepEqual(config.sanitizePosition({ x: 100.4, y: 200.6 }), { x: 100, y: 201 });
    assert.equal(config.sanitizePosition({ rx: NaN, ry: 0.5 }), null);
    assert.equal(config.sanitizePosition({ rx: 0.5 }), null);
    assert.equal(config.sanitizePosition('bad'), null);
  });
});

describe('config.getChatId', () => {
  it('extracts chatId from /app, /u/<n>/app, and /gem/<gemId>/<chatId>', () => {
    assert.equal(config.getChatId('https://gemini.google.com/app/abc123'), 'abc123');
    assert.equal(config.getChatId('https://gemini.google.com/u/1/app/xyz789'), 'xyz789');
    assert.equal(config.getChatId('https://gemini.google.com/gem/mygem/chat42'), 'chat42');
    assert.equal(config.getChatId('/app/rel99'), 'rel99');
  });

  it('returns null for home pages, gem roots, or invalid input', () => {
    assert.equal(config.getChatId('https://gemini.google.com/'), null);
    assert.equal(config.getChatId('https://gemini.google.com/app'), null);
    assert.equal(config.getChatId('https://gemini.google.com/u/0/app'), null);
    assert.equal(config.getChatId('https://gemini.google.com/gem/onlygem'), null);
    assert.equal(config.getChatId(''), null);
    assert.equal(config.getChatId(null), null);
  });
});

describe('gifParser.parseGifDuration', () => {
  it('sums durations across multi-frame synthetic GIF with GCT', () => {
    const buf = buildSyntheticGif({
      gctEntries: 4,
      frames: [
        { delayCs: 12 },  // 120ms
        { delayCs: 25 },  // 250ms
        { delayCs: 50 }   // 500ms
      ]
    });
    assert.equal(gifParser.parseGifDuration(buf), 870);
  });

  it('coerces delays <= 10ms (0 or 1 cs) to 100ms per Chrome behavior', () => {
    const buf = buildSyntheticGif({
      frames: [
        { delayCs: 0 },   // 0ms -> 100ms
        { delayCs: 1 },   // 10ms -> 100ms
        { delayCs: 2 }    // 20ms -> 20ms
      ]
    });
    assert.equal(gifParser.parseGifDuration(buf), 220);
  });

  it('handles Local Color Table (LCT) on individual frames', () => {
    const buf = buildSyntheticGif({
      gctEntries: 2,
      frames: [
        { delayCs: 30, lctEntries: 4 },
        { delayCs: 40, lctEntries: 8 }
      ]
    });
    assert.equal(gifParser.parseGifDuration(buf), 700);
  });

  it('returns 0 safely for invalid or truncated buffers', () => {
    assert.equal(gifParser.parseGifDuration(null), 0);
    assert.equal(gifParser.parseGifDuration(new Uint8Array([0x47, 0x49, 0x46]).buffer), 0);
    assert.equal(gifParser.parseGifDuration(new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0, 0, 0, 0, 0, 0, 0, 0, 0]).buffer), 0);
    // Truncated right after GCT flag header claiming 256 colors
    const truncGct = new Uint8Array(13);
    truncGct[0] = 0x47; truncGct[1] = 0x49; truncGct[2] = 0x46;
    truncGct[10] = 0x87;
    assert.equal(gifParser.parseGifDuration(truncGct.buffer), 0);
    // Truncated inside GCE / image descriptor
    const truncImg = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0, 0, 0, 0, 0x2C, 0, 0]);
    assert.equal(gifParser.parseGifDuration(truncImg.buffer), 0);
  });
});

describe('gifParser.parseWebpDuration & parseAnimationDuration', () => {
  it('parses synthetic Animated WebP with odd-size chunks and <=10ms -> 100ms coercion', () => {
    const buf = buildSyntheticWebp({
      extraChunks: [
        { id: 'VP8X', payload: [0x12, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
        { id: 'ICCP', payload: [1, 2, 3] }, // odd size (3) -> requires 1-byte pad
        { id: 'ANIM', payload: [0, 0, 0, 0, 0, 0] }
      ],
      frames: [
        { durationMs: 0, extraBytes: [0xAA] },    // 0 -> 100ms, odd ANMF payload (17) -> padded
        { durationMs: 10 },                       // 10 -> 100ms
        { durationMs: 50, extraBytes: [1, 2, 3] }, // 50ms, odd ANMF payload (19) -> padded
        { durationMs: 420 }                       // 420ms (>255ms checks 24-bit LE)
      ]
    });
    assert.equal(gifParser.parseWebpDuration(buf), 670);
    assert.equal(gifParser.parseAnimationDuration(buf), 670);
  });

  it('returns 0 safely for invalid or truncated WebP buffers', () => {
    assert.equal(gifParser.parseWebpDuration(null), 0);
    assert.equal(gifParser.parseWebpDuration(new Uint8Array([0x52, 0x49, 0x46, 0x46]).buffer), 0);
    // Valid RIFF/WEBP header but ANMF chunk claims huge size beyond buffer
    const badChunk = new Uint8Array(20);
    badChunk.set([0x52, 0x49, 0x46, 0x46, 12, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
    badChunk.set([0x41, 0x4E, 0x4D, 0x46, 0xFF, 0xFF, 0x00, 0x00], 12);
    assert.equal(gifParser.parseWebpDuration(badChunk.buffer), 0);
    // ANMF chunk shorter than 16 bytes is ignored
    const shortAnmf = new Uint8Array(28);
    shortAnmf.set([0x52, 0x49, 0x46, 0x46, 20, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
    shortAnmf.set([0x41, 0x4E, 0x4D, 0x46, 8, 0, 0, 0], 12);
    assert.equal(gifParser.parseWebpDuration(shortAnmf.buffer), 0);
  });

  it('auto-detects GIF vs WebP vs unknown in parseAnimationDuration', () => {
    const gifBuf = buildSyntheticGif({ frames: [{ delayCs: 15 }, { delayCs: 25 }] });
    const webpBuf = buildSyntheticWebp({ frames: [{ durationMs: 120 }, { durationMs: 180 }] });
    assert.equal(gifParser.parseAnimationDuration(gifBuf), 400);
    assert.equal(gifParser.parseAnimationDuration(webpBuf), 300);
    assert.equal(gifParser.parseAnimationDuration(new Uint8Array([1, 2, 3, 4]).buffer), 0);
  });

  it('parses real converted assets/impress.webp and assets/leisure1.webp durations', () => {
    const assetsDir = path.join(__dirname, '..', 'assets');
    const impressBytes = fs.readFileSync(path.join(assetsDir, 'impress.webp'));
    const leisure1Bytes = fs.readFileSync(path.join(assetsDir, 'leisure1.webp'));
    assert.equal(gifParser.parseWebpDuration(impressBytes), 2550);
    assert.equal(gifParser.parseWebpDuration(leisure1Bytes), 5100);
    assert.equal(gifParser.parseAnimationDuration(impressBytes), 2550);
    assert.equal(gifParser.parseAnimationDuration(leisure1Bytes), 5100);
  });
});

describe('spriteUI geometry helpers', () => {
  it('clampPosition keeps sprites inside viewport bounds', () => {
    const vp = { width: 1000, height: 800 };
    const size = { w: 200, h: 150 };
    assert.deepEqual(spriteUI.clampPosition({ x: -50, y: -20 }, size, vp), { x: 0, y: 0 });
    assert.deepEqual(spriteUI.clampPosition({ x: 950, y: 900 }, size, vp), { x: 800, y: 650 });
    assert.deepEqual(spriteUI.clampPosition({ x: 300, y: 200 }, size, vp), { x: 300, y: 200 });
    // Oversized sprite clamps to 0
    assert.deepEqual(spriteUI.clampPosition({ x: 50, y: 50 }, { w: 1200, h: 900 }, vp), { x: 0, y: 0 });
  });

  it('computeLockedStretch returns null when jellyLevel <= 0 and bounded transform otherwise', () => {
    assert.equal(spriteUI.computeLockedStretch(50, 20, 0), null);
    assert.equal(spriteUI.computeLockedStretch(50, 20, -10), null);
    const s = spriteUI.computeLockedStretch(90, 0, 100);
    assert.ok(s);
    assert.ok(s.tx > 0 && s.tx < 14);
    assert.equal(s.ty, 0);
    assert.ok(s.sx > 1 && s.sy < 1);
    assert.ok(s.rot > 0);
    assert.match(s.transform, /^translate\(.+px, .+px\) rotate\(.+deg\) scale\(.+, .+\)$/);
    // High jellyLevel clamps scale floor at 0.5
    const extreme = spriteUI.computeLockedStretch(0, 500, 1000);
    assert.ok(extreme.sx >= 0.5);
  });

  it('toNormalizedPosition and resolvePosition support ratio anchoring, resize, and legacy {x, y}', () => {
    const vp1 = { width: 1200, height: 800 };
    const size = { w: 200, h: 200 };
    // Available travel: availX = 1000, availY = 600
    const norm = spriteUI.toNormalizedPosition({ x: 250, y: 450 }, size, vp1);
    assert.deepEqual(norm, { rx: 0.25, ry: 0.75 });
    assert.deepEqual(spriteUI.resolvePosition(norm, 'mascot', size, vp1), { x: 250, y: 450 });

    // Resizing viewport scales position proportionally to the new available area
    const vp2 = { width: 1800, height: 1000 }; // availX = 1600, availY = 800
    assert.deepEqual(spriteUI.resolvePosition(norm, 'mascot', size, vp2), { x: 400, y: 600 });

    // Out-of-bounds and oversized sprites clamp cleanly to [0, 1] / { rx: 0, ry: 0 }
    assert.deepEqual(spriteUI.toNormalizedPosition({ x: -30, y: 9999 }, size, vp1), { rx: 0, ry: 1 });
    assert.deepEqual(spriteUI.toNormalizedPosition({ x: 50, y: 50 }, { w: 1400, h: 900 }, vp1), { rx: 0, ry: 0 });

    // Legacy { x, y } compatibility and clamping
    assert.deepEqual(spriteUI.resolvePosition({ x: 320, y: 900 }, 'mascot', size, vp1), { x: 320, y: 600 });
    // Null falls back to default clamped position
    assert.deepEqual(
      spriteUI.resolvePosition(null, 'mascot', size, vp1),
      spriteUI.clampPosition(spriteUI.getDefaultPosition('mascot', size, vp1), size, vp1)
    );
  });
});

describe('geminiDetector.createEpisodeTracker', () => {
  const URL_A = 'https://gemini.google.com/app/chat-a';
  const URL_B = 'https://gemini.google.com/app/chat-b';

  it('transitions submit -> think -> write -> impress across a normal response', () => {
    const tracker = geminiDetector.createEpisodeTracker({ now: 0, href: URL_A });

    const submitAction = tracker.markSubmit(0, 'resp-1', 100);
    assert.deepEqual(submitAction, { nextState: 'think', clearPreview: true });
    assert.equal(tracker.isBusy(), true);

    // Stop appears, no new model-response yet -> still thinking
    let res = tracker.evaluate({
      now: 300, href: URL_A, stop: true, respId: null, len: 0,
      isPreviewing: false, currentState: 'think'
    });
    assert.equal(res.nextState, 'think');

    // New model-response appears with first characters -> write immediately
    res = tracker.evaluate({
      now: 600, href: URL_A, stop: true, respId: 'resp-2', len: 12,
      isPreviewing: false, currentState: 'think'
    });
    assert.equal(res.nextState, 'write');

    // More text streams in
    res = tracker.evaluate({
      now: 1200, href: URL_A, stop: true, respId: 'resp-2', len: 48,
      isPreviewing: false, currentState: 'write'
    });
    assert.equal(res.nextState, 'write');

    // Stop disappears, still within MIN_WRITE_MS (writeStartedAt=600, +1400=2000) -> hold write
    res = tracker.evaluate({
      now: 1500, href: URL_A, stop: false, respId: 'resp-2', len: 48,
      isPreviewing: false, currentState: 'write'
    });
    assert.equal(res.nextState, 'write');

    // Still within GROW_WINDOW (lastGrowAt=1200 -> 2800) -> stay write
    res = tracker.evaluate({
      now: 2300, href: URL_A, stop: false, respId: 'resp-2', len: 48,
      isPreviewing: false, currentState: 'write'
    });
    assert.equal(res.nextState, 'write');
    assert.equal(tracker.isBusy(), true);

    // Past GROW_WINDOW (2800) and MIN_WRITE_MS (2000), within IDLE_GRACE from lastBusyAt=2300 -> grace
    res = tracker.evaluate({
      now: 2900, href: URL_A, stop: false, respId: 'resp-2', len: 48,
      isPreviewing: false, currentState: 'write'
    });
    assert.equal(res.nextState, null);
    assert.equal(tracker.isBusy(), true);

    // After IDLE_GRACE (3300 - 2300 = 1000 > 900) -> impress
    res = tracker.evaluate({
      now: 3300, href: URL_A, stop: false, respId: 'resp-2', len: 48,
      isPreviewing: false, currentState: 'write'
    });
    assert.equal(res.nextState, 'impress');
    assert.equal(tracker.isBusy(), false);
  });

  it('cancels on Stop click -> idle without impress', () => {
    const tracker = geminiDetector.createEpisodeTracker({ now: 1000, href: URL_A });

    tracker.markSubmit(1000, null, 0);
    let res = tracker.evaluate({
      now: 1300, href: URL_A, stop: true, respId: 'resp-1', len: 20,
      isPreviewing: false, currentState: 'think'
    });
    assert.equal(res.nextState, 'write');

    tracker.markCancelled();
    // While Stop is still visible, stay cancelled without switching to impress
    res = tracker.evaluate({
      now: 1500, href: URL_A, stop: true, respId: 'resp-1', len: 20,
      isPreviewing: false, currentState: 'write'
    });
    assert.equal(res.nextState, null);

    // Once Stop disappears -> idle (NOT impress)
    res = tracker.evaluate({
      now: 1700, href: URL_A, stop: false, respId: 'resp-1', len: 20,
      isPreviewing: false, currentState: 'write'
    });
    assert.equal(res.nextState, 'idle');
    assert.equal(tracker.isBusy(), false);
  });

  it('detects Regenerate reusing the same respId via length reset and repeated grows', () => {
    // Case 1: Old text cleared then new text grows on same respId
    const t1 = geminiDetector.createEpisodeTracker({ now: 1000, href: URL_A });
    t1.markSubmit(1000, 'resp-1', 100);
    let res = t1.evaluate({
      now: 1200, href: URL_A, stop: true, respId: 'resp-1', len: 0,
      isPreviewing: false, currentState: 'think'
    });
    assert.equal(res.nextState, 'think');
    res = t1.evaluate({
      now: 1500, href: URL_A, stop: true, respId: 'resp-1', len: 15,
      isPreviewing: false, currentState: 'think'
    });
    assert.equal(res.nextState, 'write');

    // Case 2: Text grows >= 2 times on same respId while Stop is visible
    const t2 = geminiDetector.createEpisodeTracker({ now: 1000, href: URL_A });
    t2.markSubmit(1000, 'resp-1', 100);
    res = t2.evaluate({
      now: 1200, href: URL_A, stop: true, respId: 'resp-1', len: 105,
      isPreviewing: false, currentState: 'think'
    });
    assert.equal(res.nextState, 'think');
    res = t2.evaluate({
      now: 1500, href: URL_A, stop: true, respId: 'resp-1', len: 120,
      isPreviewing: false, currentState: 'think'
    });
    assert.equal(res.nextState, 'write');
  });

  it('resets episode on chat switch and ignores render noise during NAV_COOLDOWN', () => {
    const tracker = geminiDetector.createEpisodeTracker({ now: 1000, href: URL_A });
    tracker.markSubmit(1000, null, 0);
    tracker.evaluate({
      now: 1200, href: URL_A, stop: true, respId: 'resp-a', len: 30,
      isPreviewing: false, currentState: 'think'
    });
    assert.equal(tracker.isBusy(), true);

    // Switch chat while previewing -> clears preview, resets episode, forces idle
    let res = tracker.evaluate({
      now: 1500, href: URL_B, stop: false, respId: 'resp-b', len: 50,
      isPreviewing: true, currentState: 'write'
    });
    assert.deepEqual(res, { nextState: 'idle', clearPreview: true });
    assert.equal(tracker.isBusy(), false);

    // Repeated text growth during NAV_COOLDOWN (1500 + 3000 = 4500) without Stop is ignored
    for (const [t, len] of [[1800, 60], [2200, 70], [2600, 80], [3000, 90]]) {
      res = tracker.evaluate({
        now: t, href: URL_B, stop: false, respId: 'resp-b', len,
        isPreviewing: false, currentState: 'idle'
      });
      assert.equal(tracker.isBusy(), false);
      assert.notEqual(res.nextState, 'write');
      assert.notEqual(res.nextState, 'think');
    }

    // After NAV_COOLDOWN, sustained streaming starts an inferred write episode
    for (const [t, len] of [[5000, 100], [5300, 110], [5600, 120], [5900, 130]]) {
      res = tracker.evaluate({
        now: t, href: URL_B, stop: false, respId: 'resp-b', len,
        isPreviewing: false, currentState: 'idle'
      });
    }
    assert.equal(res.nextState, 'write');
    assert.equal(tracker.isBusy(), true);
  });
});

describe('v1.3.0 regression tests', () => {
  const vm = require('node:vm');

  function withGlobals(overrides, fn) {
    const saved = new Map();
    for (const [key, value] of Object.entries(overrides)) {
      saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
      Object.defineProperty(globalThis, key, {
        value,
        configurable: true,
        writable: true,
        enumerable: true
      });
    }
    try {
      return fn();
    } finally {
      for (const [key, desc] of saved.entries()) {
        if (desc === undefined) delete globalThis[key];
        else Object.defineProperty(globalThis, key, desc);
      }
    }
  }

  function createDetectorHarness({
    hasClaudeAttachments = false,
    isMascotActive = () => true,
    isAnySpriteVisible,
    documentHidden = false
  } = {}) {
    const winListeners = new Map();
    const timeouts = [];
    const animationCalls = { states: [], clearPreview: 0 };
    let mountCalls = 0;
    let teardownCalls = 0;
    let nextTimerId = 1;
    let now = 1000;

    const fakeWindow = {
      addEventListener(type, fn) {
        if (!winListeners.has(type)) winListeners.set(type, []);
        winListeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const list = winListeners.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx !== -1) list.splice(idx, 1);
      }
    };

    const fakeDocument = {
      hidden: documentHidden,
      body: {},
      querySelector(sel) {
        if (sel === '#claude-attachment-bar .claude-pasted-card') {
          return hasClaudeAttachments ? { className: 'claude-pasted-card' } : null;
        }
        return null;
      },
      querySelectorAll() {
        return [];
      }
    };

    const fakeAnimation = {
      clearPreview() { animationCalls.clearPreview++; },
      setState(state) { animationCalls.states.push(state); },
      isPreviewing() { return false; },
      getState() { return 'idle'; }
    };

    const fakeSetTimeout = (fn, ms) => {
      const id = nextTimerId++;
      timeouts.push({ id, fn, ms, cleared: false });
      return id;
    };
    const fakeClearTimeout = (id) => {
      const entry = timeouts.find((t) => t.id === id);
      if (entry) entry.cleared = true;
    };

    class FakeMutationObserver {
      observe() {}
      disconnect() {}
    }

    const opts = {
      isContextAlive: () => true,
      isMascotActive,
      containsOwnNode: () => false,
      animation: fakeAnimation,
      onMount: () => { mountCalls++; },
      onTeardown: () => { teardownCalls++; }
    };
    if (isAnySpriteVisible !== undefined) {
      opts.isAnySpriteVisible = isAnySpriteVisible;
    }

    const globals = {
      window: fakeWindow,
      document: fakeDocument,
      location: { href: 'https://gemini.google.com/app/test-chat' },
      performance: { now: () => now },
      MutationObserver: FakeMutationObserver,
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: () => {},
      setTimeout: fakeSetTimeout,
      clearTimeout: fakeClearTimeout
    };

    function run(fn) {
      return withGlobals(globals, fn);
    }

    const detector = run(() => geminiDetector.createGeminiDetector(opts));
    run(() => detector.start());

    return {
      detector,
      animationCalls,
      getMountCalls: () => mountCalls,
      getTeardownCalls: () => teardownCalls,
      setHasClaudeAttachments(val) { hasClaudeAttachments = val; },
      setHidden(val) { fakeDocument.hidden = val; },
      dispatchKeyDown(event) {
        const list = winListeners.get('keydown') || [];
        run(() => {
          for (const fn of list) fn(event);
        });
      },
      runNextPoll() {
        const next = timeouts.find((t) => !t.cleared);
        assert.ok(next, 'expected a scheduled poll timer');
        next.cleared = true;
        now += next.ms;
        run(() => next.fn());
      },
      destroy() {
        run(() => detector.destroy());
      }
    };
  }

  function makeMockInput({ text = '', value = '', inClaudeEditModal = false } = {}) {
    const input = {
      textContent: text,
      value,
      closest(sel) {
        if (sel === geminiDetector.INPUT_SELECTOR) return input;
        if (sel === '#claude-edit-modal') return inClaudeEditModal ? { id: 'claude-edit-modal' } : null;
        return null;
      }
    };
    return input;
  }

  it('onKeyDown ignores Enter inside #claude-edit-modal even with text or attachments', () => {
    const h = createDetectorHarness({ hasClaudeAttachments: true });
    try {
      const modalInput = makeMockInput({ text: 'edited prompt', inClaudeEditModal: true });
      h.dispatchKeyDown({
        key: 'Enter',
        shiftKey: false,
        isComposing: false,
        ctrlKey: false,
        altKey: false,
        metaKey: false,
        target: modalInput
      });
      assert.deepEqual(h.animationCalls.states, []);
      assert.equal(h.detector.isBusy(), false);
    } finally {
      h.destroy();
    }
  });

  it('onKeyDown triggers think on empty input only when Claude attachment cards exist', () => {
    const h = createDetectorHarness({ hasClaudeAttachments: false });
    try {
      const emptyInput = makeMockInput({ text: '   ', value: '' });
      h.dispatchKeyDown({
        key: 'Enter',
        shiftKey: false,
        isComposing: false,
        ctrlKey: false,
        altKey: false,
        metaKey: false,
        target: emptyInput
      });
      assert.deepEqual(h.animationCalls.states, []);
      assert.equal(h.detector.isBusy(), false);

      h.setHasClaudeAttachments(true);
      h.dispatchKeyDown({
        key: 'Enter',
        shiftKey: false,
        isComposing: false,
        ctrlKey: false,
        altKey: false,
        metaKey: false,
        target: emptyInput
      });
      assert.deepEqual(h.animationCalls.states, ['think']);
      assert.equal(h.detector.isBusy(), true);
    } finally {
      h.destroy();
    }
  });

  it('pollTick calls onMount when isAnySpriteVisible is true and isMascotActive is false, and falls back when omitted', () => {
    const kissOnly = createDetectorHarness({
      isMascotActive: () => false,
      isAnySpriteVisible: () => true
    });
    try {
      kissOnly.runNextPoll();
      assert.equal(kissOnly.getMountCalls(), 1);
      assert.deepEqual(kissOnly.animationCalls.states, []);

      kissOnly.setHidden(true);
      kissOnly.runNextPoll();
      assert.equal(kissOnly.getMountCalls(), 1);
    } finally {
      kissOnly.destroy();
    }

    const fallback = createDetectorHarness({
      isMascotActive: () => false
    });
    try {
      fallback.runNextPoll();
      assert.equal(fallback.getMountCalls(), 0);
    } finally {
      fallback.destroy();
    }
  });

  it('spriteUI raises host z-index to 1000001 while context menu is open and resets it on close', () => {
    function makeClassList() {
      const set = new Set();
      return {
        add: (...names) => names.forEach((n) => set.add(n)),
        remove: (...names) => names.forEach((n) => set.delete(n)),
        contains: (name) => set.has(name),
        toggle(name, force) {
          const next = force === undefined ? !set.has(name) : !!force;
          if (next) set.add(name);
          else set.delete(name);
          return next;
        }
      };
    }

    function makeElement(tag) {
      const listeners = new Map();
      const children = [];
      const el = {
        tagName: tag.toUpperCase(),
        id: '',
        className: '',
        title: '',
        textContent: '',
        dataset: {},
        style: {
          zIndex: '',
          setProperty(k, v) { this[k] = v; }
        },
        classList: makeClassList(),
        isConnected: false,
        shadowRoot: null,
        children,
        attachShadow() {
          el.shadowRoot = makeElement('#shadow-root');
          return el.shadowRoot;
        },
        appendChild(child) {
          children.push(child);
          child.parentElement = el;
          child.isConnected = true;
          return child;
        },
        remove() {
          if (el.parentElement) {
            const idx = el.parentElement.children.indexOf(el);
            if (idx !== -1) el.parentElement.children.splice(idx, 1);
            el.parentElement = null;
          }
          el.isConnected = false;
        },
        setAttribute() {},
        removeAttribute() {},
        contains(node) {
          if (node === el) return true;
          return children.some((c) => c.contains && c.contains(node));
        },
        querySelector(sel) {
          if (sel === '.body') {
            return children.find((c) => c.className === 'body') || null;
          }
          return null;
        },
        getBoundingClientRect() {
          return { left: 10, top: 10, width: 200, height: 150 };
        },
        addEventListener(type, fn) {
          if (!listeners.has(type)) listeners.set(type, []);
          listeners.get(type).push(fn);
        },
        dispatchEvent(evt) {
          for (const fn of listeners.get(evt.type) || []) fn(evt);
        }
      };
      return el;
    }

    const winListeners = new Map();
    const fakeBody = makeElement('body');
    const fakeDocument = {
      body: fakeBody,
      documentElement: fakeBody,
      createElement: makeElement
    };
    const fakeWindow = {
      innerWidth: 1200,
      innerHeight: 800,
      addEventListener(type, fn) {
        if (!winListeners.has(type)) winListeners.set(type, []);
        winListeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const list = winListeners.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx !== -1) list.splice(idx, 1);
      }
    };

    let ui;
    withGlobals({ window: fakeWindow, document: fakeDocument }, () => {
      ui = spriteUI.createSpriteUI({
        gifs: { kiss: 'kiss.webp' },
        getSettings: () => ({ ...config.DEFAULTS }),
        onSavePos: () => {},
        onQuickAction: () => {}
      });
      ui.mount();
      const host = fakeBody.children[0];
      assert.equal(host.id, 'remielle-gemini-host');
      assert.equal(host.style.zIndex, '');

      const kissEl = host.shadowRoot.children.find((c) => c.className === 'sprite kiss');
      kissEl.dispatchEvent({
        type: 'contextmenu',
        clientX: 40,
        clientY: 40,
        preventDefault() {},
        stopPropagation() {}
      });
      assert.equal(host.style.zIndex, '1000001');

      for (const fn of winListeners.get('keydown') || []) {
        fn({ key: 'Escape' });
      }
      assert.equal(host.style.zIndex, '');

      // Opening menu and clicking an item also resets z-index
      kissEl.dispatchEvent({
        type: 'contextmenu',
        clientX: 40,
        clientY: 40,
        preventDefault() {},
        stopPropagation() {}
      });
      assert.equal(host.style.zIndex, '1000001');
      const menu = host.shadowRoot.children.find((c) => c.className === 'rm-ctx-menu');
      menu.children[0].dispatchEvent({ type: 'click' });
      assert.equal(host.style.zIndex, '');

      ui.destroy();
    });
  });

  it('content.js passes isAnySpriteVisible and resets window.__REMIELLE_GEMINI__ on teardown', () => {
    const contentSource = fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8');
    let detectorOpts = null;
    let storageChangedListener = null;
    const fakeWindow = { __REMIELLE_GEMINI__: false };
    const fakeChrome = {
      runtime: {
        id: 'test-ext',
        getURL: (p) => 'chrome-extension://test-ext/' + p,
        onMessage: { addListener() {}, removeListener() {} }
      },
      storage: {
        onChanged: {
          addListener(fn) { storageChangedListener = fn; },
          removeListener() {}
        },
        local: {
          get(_defaults, cb) {
            cb({ ...config.DEFAULTS, enabled: true, showKiss: true, showMascot: false });
          },
          set() {}
        }
      }
    };

    const sandbox = {
      window: fakeWindow,
      document: {
        hidden: false,
        addEventListener() {},
        removeEventListener() {}
      },
      chrome: fakeChrome,
      Image: class { decode() { return Promise.resolve(); } },
      globalThis: {
        Remielle: {
          config,
          gifParser: { createGifDurationLoader: () => ({ getDuration: () => 1000 }) },
          spriteUI: {
            createSpriteUI: () => ({
              mount() {},
              applyVisualSettings() {},
              containsNode: () => false,
              destroy() {}
            })
          },
          stateMachine: {
            DEFAULT_PREVIEW_MS: 2000,
            createAnimationController: () => ({
              pause() {},
              resume() {},
              previewState: () => true,
              getState: () => 'idle',
              setState() {},
              destroy() {}
            })
          },
          geminiDetector: {
            createGeminiDetector(opts) {
              detectorOpts = opts;
              return { start() {}, evaluate() {}, isBusy: () => false, destroy() {} };
            }
          }
        }
      }
    };

    vm.runInNewContext(contentSource, sandbox, { filename: 'content.js' });
    assert.equal(fakeWindow.__REMIELLE_GEMINI__, true);
    assert.equal(typeof detectorOpts.isAnySpriteVisible, 'function');
    assert.equal(detectorOpts.isMascotActive(), false);
    assert.equal(detectorOpts.isAnySpriteVisible(), true);

    storageChangedListener({ enabled: { newValue: false } }, 'local');
    assert.equal(detectorOpts.isAnySpriteVisible(), false);

    detectorOpts.onTeardown();
    assert.equal(fakeWindow.__REMIELLE_GEMINI__, false);
  });

  it('popup.js syncs storage.onChanged without overwriting pending debounced sliders', () => {
    const popupSource = fs.readFileSync(path.join(__dirname, '..', 'popup.js'), 'utf8');
    const elements = new Map();
    function makeEl(id, extra = {}) {
      const listeners = new Map();
      const el = {
        id,
        checked: false,
        value: '',
        textContent: '',
        dataset: {},
        className: '',
        classList: {
          classes: new Set(),
          toggle(name, force) {
            const next = force === undefined ? !this.classes.has(name) : !!force;
            if (next) this.classes.add(name);
            else this.classes.delete(name);
            return next;
          }
        },
        addEventListener(type, fn) {
          if (!listeners.has(type)) listeners.set(type, []);
          listeners.get(type).push(fn);
        },
        dispatchEvent(evt) {
          for (const fn of listeners.get(evt.type) || []) fn(evt);
        },
        ...extra
      };
      elements.set(id, el);
      return el;
    }

    ['controls', 'statusDot', 'statusText', 'version', 'resetPos', 'resetAll'].forEach((id) => makeEl(id));
    ['enabled', 'showKiss', 'showMascot', 'lockPos', 'autoFadeHover'].forEach((id) => makeEl(id));
    ['kissSize', 'mascotSize', 'opacity', 'jellyLevel'].forEach((id) => {
      makeEl(id);
      makeEl(id + 'Val');
    });

    const timers = [];
    let nextTimerId = 1;
    let onChangedListener = null;
    const sentMessages = [];
    const storageSets = [];
    let mockTabState = { state: 'idle', enabled: true, showMascot: true };

    const sandbox = {
      document: {
        getElementById: (id) => elements.get(id),
        querySelectorAll: () => []
      },
      window: { addEventListener() {} },
      setTimeout(fn, ms) {
        const id = nextTimerId++;
        timers.push({ id, fn, ms, cleared: false });
        return id;
      },
      clearTimeout(id) {
        const entry = timers.find((t) => t.id === id);
        if (entry) entry.cleared = true;
      },
      chrome: {
        runtime: {
          lastError: null,
          getManifest: () => ({ version: '1.3.0' })
        },
        tabs: {
          query(_q, cb) { cb([{ id: 1 }]); },
          sendMessage(_id, msg, cb) {
            sentMessages.push(msg);
            cb(mockTabState);
          }
        },
        storage: {
          local: {
            get(_defaults, cb) { cb({ ...config.DEFAULTS }); },
            set(partial, cb) {
              storageSets.push(partial);
              if (cb) cb();
            }
          },
          onChanged: {
            addListener(fn) { onChangedListener = fn; }
          }
        }
      },
      globalThis: { Remielle: { config } }
    };

    vm.runInNewContext(popupSource, sandbox, { filename: 'popup.js' });
    assert.equal(typeof onChangedListener, 'function');
    const initialMsgCount = sentMessages.length;

    // User starts dragging opacity slider -> pending debounced value = 42
    const opacityEl = elements.get('opacity');
    opacityEl.value = '42';
    opacityEl.dispatchEvent({ type: 'input' });
    assert.equal(elements.get('opacityVal').textContent, '42%');

    // Context menu toggles lockPos & autoFadeHover while another change tries to update opacity
    mockTabState = { state: 'idle', enabled: true, showMascot: false };
    onChangedListener({
      lockPos: { newValue: true },
      autoFadeHover: { newValue: true },
      showMascot: { newValue: false },
      opacity: { newValue: 90 }
    }, 'local');

    assert.equal(elements.get('lockPos').checked, true);
    assert.equal(elements.get('autoFadeHover').checked, true);
    assert.equal(elements.get('showMascot').checked, false);
    assert.equal(opacityEl.value, '42');
    assert.equal(elements.get('opacityVal').textContent, '42%');
    assert.equal(sentMessages.length, initialMsgCount + 1);
    assert.deepEqual({ ...sentMessages[sentMessages.length - 1] }, { type: 'GET_STATE' });
    assert.equal(elements.get('statusText').textContent, 'Đang ẩn nhân vật trạng thái');

    // Non-local storage changes are ignored
    onChangedListener({ lockPos: { newValue: false } }, 'sync');
    assert.equal(elements.get('lockPos').checked, true);

    // Flush debounced slider save; subsequent local changes can now update opacity
    const pendingTimer = timers.find((t) => !t.cleared);
    assert.ok(pendingTimer);
    pendingTimer.cleared = true;
    pendingTimer.fn();
    assert.deepEqual({ ...storageSets[storageSets.length - 1] }, { opacity: 42 });

    onChangedListener({ opacity: { newValue: 75 } }, 'local');
    assert.equal(opacityEl.value, 75);
    assert.equal(elements.get('opacityVal').textContent, '75%');
  });
});
