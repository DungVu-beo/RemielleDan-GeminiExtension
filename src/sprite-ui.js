/**
 * Sprite layout math helpers and Shadow DOM UI builder for Remielle.
 * Dual-export UMD: globalThis.Remielle.spriteUI (browser) & module.exports (Node).
 */
(function (root, factory) {
  'use strict';
  const isNode = typeof module === 'object' && module.exports;
  const cfg = isNode ? require('./config.js') : (root.Remielle && root.Remielle.config);
  const styles = isNode ? require('./shadow-styles.js') : (root.Remielle && root.Remielle.shadowStyles);
  const api = factory(cfg, styles);
  if (isNode) module.exports = api;
  root.Remielle = root.Remielle || {};
  root.Remielle.spriteUI = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (config, shadowStyles) {
  'use strict';

  const MARGIN = 8;
  const MASCOT_MARGIN = 16;
  const DBL_WINDOW = 350;
  const HINT = ' (kéo để di chuyển • nhấp đúp để về chỗ cũ)';
  const LOCKED_HINT = ' (đã khóa vị trí)';

  const PREVIEW_CHIPS = Object.freeze([
    { state: 'idle', label: 'Rảnh' },
    { state: 'think', label: 'Nghĩ' },
    { state: 'write', label: 'Viết' },
    { state: 'impress', label: 'Xong' }
  ]);
  const CTX_MARGIN = 8;

  const KISS_ASPECT_RATIO = config ? config.KISS_ASPECT_RATIO : 1000 / 1200;
  const clamp = config ? config.clamp : (val, min, max) => Math.min(max, Math.max(min, val));
  const SHADOW_CSS = shadowStyles ? shadowStyles.SHADOW_CSS : '';

  function round4(val) {
    return Math.round(val * 10000) / 10000 || 0;
  }

  function getSpriteSize(kind, settings) {
    if (kind === 'kiss') {
      return {
        w: settings.kissSize,
        h: Math.round(settings.kissSize * KISS_ASPECT_RATIO)
      };
    }
    return { w: settings.mascotSize, h: settings.mascotSize };
  }

  function getDefaultPosition(kind, size, viewport) {
    if (kind === 'kiss') {
      return { x: MARGIN, y: viewport.height - size.h - MARGIN };
    }
    return {
      x: viewport.width - size.w - MASCOT_MARGIN,
      y: viewport.height - size.h - MASCOT_MARGIN
    };
  }

  function clampPosition(pos, size, viewport) {
    return {
      x: clamp(pos.x, 0, Math.max(0, viewport.width - size.w)),
      y: clamp(pos.y, 0, Math.max(0, viewport.height - size.h))
    };
  }

  function toNormalizedPosition(pxPos, size, viewport) {
    const availX = Math.max(0, viewport.width - size.w);
    const availY = Math.max(0, viewport.height - size.h);
    return {
      rx: availX > 0 ? round4(clamp(pxPos.x / availX, 0, 1)) : 0,
      ry: availY > 0 ? round4(clamp(pxPos.y / availY, 0, 1)) : 0
    };
  }

  function resolvePosition(saved, kind, size, viewport) {
    if (!saved || typeof saved !== 'object') {
      return clampPosition(getDefaultPosition(kind, size, viewport), size, viewport);
    }
    if ('rx' in saved && 'ry' in saved &&
        typeof saved.rx === 'number' && typeof saved.ry === 'number' &&
        Number.isFinite(saved.rx) && Number.isFinite(saved.ry)) {
      const availX = Math.max(0, viewport.width - size.w);
      const availY = Math.max(0, viewport.height - size.h);
      return clampPosition({
        x: Math.round(clamp(saved.rx, 0, 1) * availX),
        y: Math.round(clamp(saved.ry, 0, 1) * availY)
      }, size, viewport);
    }
    if (typeof saved.x === 'number' && typeof saved.y === 'number' &&
        Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
      return clampPosition(saved, size, viewport);
    }
    return clampPosition(getDefaultPosition(kind, size, viewport), size, viewport);
  }

  function computeLockedStretch(dx, dy, jellyLevel) {
    const k = Math.max(0, (jellyLevel ?? 100) / 100);
    if (k <= 0) return null;
    const tx = Math.tanh(dx / 90) * 14 * k;
    const ty = Math.tanh(dy / 90) * 14 * k;
    const sx = Math.max(
      0.5,
      1 + (Math.tanh(Math.abs(dx) / 110) * 0.16 - Math.tanh(Math.abs(dy) / 110) * 0.08) * k
    );
    const sy = Math.max(
      0.5,
      1 + (Math.tanh(Math.abs(dy) / 110) * 0.16 - Math.tanh(Math.abs(dx) / 110) * 0.08) * k
    );
    const rot = Math.tanh(dx / 110) * 4 * k;
    return {
      tx,
      ty,
      sx,
      sy,
      rot,
      transform: `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px) rotate(${rot.toFixed(1)}deg) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`
    };
  }

  function createSpriteUI({ gifs, getSettings, onSavePos, onQuickAction }) {
    let destroyed = false;
    let frontLayer = 0;
    let showToken = 0;
    let ctxMenu = null;
    const clickTimers = new Set();

    const host = document.createElement('div');
    host.id = 'remielle-gemini-host';
    const shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = SHADOW_CSS;
    shadow.appendChild(style);

    // kiss.gif (bên trái, vĩnh viễn)
    const kissEl = document.createElement('div');
    kissEl.className = 'sprite kiss';
    kissEl.title = 'Remielle 💕' + HINT;
    const kissBody = document.createElement('div');
    kissBody.className = 'body';
    const kissImg = document.createElement('img');
    kissImg.alt = '';
    kissImg.draggable = false;
    kissImg.src = gifs.kiss;
    kissBody.appendChild(kissImg);
    kissEl.appendChild(kissBody);

    // Nhân vật trạng thái (bên phải) – 2 layer để chuyển GIF mượt, không nháy
    const mascotEl = document.createElement('div');
    mascotEl.className = 'sprite mascot';
    mascotEl.title = 'Remielle' + HINT;
    const mascotBody = document.createElement('div');
    mascotBody.className = 'body';
    const layers = [document.createElement('img'), document.createElement('img')];
    layers.forEach((img) => {
      img.className = 'layer';
      img.alt = '';
      img.draggable = false;
      mascotBody.appendChild(img);
    });
    mascotEl.appendChild(mascotBody);

    shadow.appendChild(kissEl);
    shadow.appendChild(mascotEl);

    function getViewport() {
      return { width: window.innerWidth, height: window.innerHeight };
    }

    function getEl(kind) {
      return kind === 'kiss' ? kissEl : mascotEl;
    }

    function mount() {
      if (destroyed) return;
      if (!host.isConnected) {
        (document.body || document.documentElement).appendChild(host);
      }
    }

    function placeSprite(kind, posOverride) {
      const s = getSettings();
      const el = getEl(kind);
      const posKey = kind === 'kiss' ? 'kissPos' : 'mascotPos';
      const saved = arguments.length >= 2 ? posOverride : s[posKey];
      const size = getSpriteSize(kind, s);
      const viewport = getViewport();
      const pos = resolvePosition(saved, kind, size, viewport);
      el.style.width = size.w + 'px';
      el.style.height = size.h + 'px';
      el.style.left = pos.x + 'px';
      el.style.top = pos.y + 'px';
    }

    function applyVisualSettings() {
      const s = getSettings();
      const op = clamp(s.opacity / 100, 0.1, 1);
      const j = Math.max(0, (s.jellyLevel ?? 100) / 100);
      host.style.setProperty('--j', String(j));
      kissEl.style.opacity = op;
      mascotEl.style.opacity = op;
      kissEl.classList.toggle('hidden', !s.enabled || !s.showKiss);
      mascotEl.classList.toggle('hidden', !s.enabled || !s.showMascot);
      kissEl.classList.toggle('locked', !!s.lockPos);
      mascotEl.classList.toggle('locked', !!s.lockPos);
      kissEl.classList.toggle('auto-fade', !!s.autoFadeHover);
      mascotEl.classList.toggle('auto-fade', !!s.autoFadeHover);
      const hint = s.lockPos ? LOCKED_HINT : HINT;
      kissEl.title = 'Remielle 💕' + hint;
      mascotEl.title = 'Remielle' + hint;
      placeSprite('kiss');
      placeSprite('mascot');
    }

    function closeContextMenu() {
      if (ctxMenu) {
        ctxMenu.remove();
        ctxMenu = null;
      }
      host.style.zIndex = '';
    }

    function openContextMenu(kind, clientX, clientY) {
      if (destroyed) return;
      closeContextMenu();
      const s = getSettings();

      const menu = document.createElement('div');
      menu.className = 'rm-ctx-menu';
      menu.setAttribute('role', 'menu');
      menu.style.visibility = 'hidden';
      menu.style.left = '0px';
      menu.style.top = '0px';
      menu.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });

      const addItem = (label, payload, checked) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'rm-ctx-item';
        btn.setAttribute('role', 'menuitem');
        const txt = document.createElement('span');
        txt.textContent = label;
        btn.appendChild(txt);
        if (checked) {
          const mark = document.createElement('span');
          mark.className = 'rm-ctx-check';
          mark.textContent = '✓';
          btn.appendChild(mark);
        }
        btn.addEventListener('click', () => {
          closeContextMenu();
          if (onQuickAction) onQuickAction(payload);
        });
        menu.appendChild(btn);
      };

      addItem(
        s.lockPos ? '🔓 Mở khóa vị trí' : '🔒 Khóa vị trí',
        { action: 'toggleLock' },
        false
      );
      addItem(
        '👻 Tự mờ khi di chuột',
        { action: 'toggleAutoFade' },
        !!s.autoFadeHover
      );
      addItem('↺ Đặt lại vị trí', { action: 'resetPos', kind }, false);
      addItem('👁️ Ẩn nhân vật này', { action: 'hideSprite', kind }, false);

      if (kind === 'mascot') {
        const sep = document.createElement('div');
        sep.className = 'rm-ctx-sep';
        menu.appendChild(sep);

        const row = document.createElement('div');
        row.className = 'rm-ctx-preview-row';
        PREVIEW_CHIPS.forEach((chip) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'rm-ctx-chip';
          btn.textContent = chip.label;
          btn.addEventListener('click', () => {
            closeContextMenu();
            if (onQuickAction) onQuickAction({ action: 'preview', state: chip.state });
          });
          row.appendChild(btn);
        });
        menu.appendChild(row);
      }

      shadow.appendChild(menu);
      ctxMenu = menu;
      host.style.zIndex = '1000001';

      const vp = getViewport();
      const rect = menu.getBoundingClientRect();
      const maxX = Math.max(CTX_MARGIN, vp.width - rect.width - CTX_MARGIN);
      const maxY = Math.max(CTX_MARGIN, vp.height - rect.height - CTX_MARGIN);
      const x = clamp(clientX, CTX_MARGIN, maxX);
      const y = clamp(clientY, CTX_MARGIN, maxY);
      menu.style.left = Math.round(x) + 'px';
      menu.style.top = Math.round(y) + 'px';
      menu.style.visibility = '';
    }

    function onOutsidePointerDown(e) {
      if (!ctxMenu) return;
      const path = typeof e.composedPath === 'function' ? e.composedPath() : null;
      if (path ? path.includes(ctxMenu) : ctxMenu.contains(e.target)) return;
      closeContextMenu();
    }

    function onKeyDown(e) {
      if (ctxMenu && e.key === 'Escape') closeContextMenu();
    }

    function onScroll() {
      if (ctxMenu) closeContextMenu();
    }

    function onResize() {
      if (destroyed) return;
      closeContextMenu();
      placeSprite('kiss');
      placeSprite('mascot');
    }

    function attachContextMenu(el, kind) {
      el.addEventListener('contextmenu', (e) => {
        if (destroyed) return;
        e.preventDefault();
        e.stopPropagation();
        openContextMenu(kind, e.clientX, e.clientY);
      });
    }

    window.addEventListener('resize', onResize);
    window.addEventListener('pointerdown', onOutsidePointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onScroll, true);

    /* ---------- Kéo thả, jelly & nhấp đúp về chỗ cũ ---------- */
    function makeDraggable(el, kind, posKey) {
      // Khai báo body & click handlers trước khi gắn các listener pointermove/pointerup
      const body = el.querySelector('.body');
      let start = null;
      let clicks = 0;
      let clickTimer = null;

      function clearLocalClickTimer() {
        if (clickTimer !== null) {
          clearTimeout(clickTimer);
          clickTimers.delete(clickTimer);
          clickTimer = null;
        }
      }

      function jelly() {
        if ((getSettings().jellyLevel ?? 100) <= 0) return;
        body.classList.remove('jelly');
        void body.offsetWidth; // reflow để animation chạy lại từ đầu
        body.classList.add('jelly');
      }

      body.addEventListener('animationend', () => body.classList.remove('jelly'));

      function handleClick() {
        jelly();
        if (getSettings().lockPos) return;
        clicks++;
        clearLocalClickTimer();
        if (clicks >= 2) {
          clicks = 0;
          if (onSavePos) onSavePos({ [posKey]: null });
          placeSprite(kind, null);
          return;
        }
        const timerId = setTimeout(() => {
          clickTimers.delete(timerId);
          if (clickTimer === timerId) clickTimer = null;
          clicks = 0;
        }, DBL_WINDOW);
        clickTimer = timerId;
        clickTimers.add(timerId);
      }

      el.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || destroyed) return;
        const rect = el.getBoundingClientRect();
        start = { px: e.clientX, py: e.clientY, x: rect.left, y: rect.top, moved: false };
        el.setPointerCapture(e.pointerId);
        e.preventDefault();
      });

      el.addEventListener('pointermove', (e) => {
        if (!start || destroyed) return;
        const dx = e.clientX - start.px;
        const dy = e.clientY - start.py;
        if (!start.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
        start.moved = true;
        el.classList.add('dragging');
        const s = getSettings();
        if (s.lockPos) {
          // Khi khóa vị trí: kéo sẽ làm nhân vật giãn nhẹ đàn hồi như thạch theo mức jellyLevel
          const stretch = computeLockedStretch(dx, dy, s.jellyLevel);
          if (stretch) {
            body.classList.remove('jelly');
            body.style.transform = stretch.transform;
          }
          return;
        }
        const size = getSpriteSize(kind, s);
        const pos = clampPosition({ x: start.x + dx, y: start.y + dy }, size, getViewport());
        el.style.left = pos.x + 'px';
        el.style.top = pos.y + 'px';
      });

      const end = (e) => {
        if (!start) return;
        const moved = start.moved;
        start = null;
        el.classList.remove('dragging');
        body.style.transform = '';
        try { el.releasePointerCapture(e.pointerId); } catch (_) {}
        if (destroyed) return;
        if (moved) {
          if (getSettings().lockPos) {
            jelly();
          } else {
            const rect = el.getBoundingClientRect();
            const size = getSpriteSize(kind, getSettings());
            const pos = toNormalizedPosition({ x: rect.left, y: rect.top }, size, getViewport());
            if (onSavePos) onSavePos({ [posKey]: pos });
          }
        } else if (e.type === 'pointerup') {
          handleClick();
        }
      };

      el.addEventListener('pointerup', end);
      el.addEventListener('pointercancel', end);
    }

    makeDraggable(kissEl, 'kiss', 'kissPos');
    makeDraggable(mascotEl, 'mascot', 'mascotPos');
    attachContextMenu(kissEl, 'kiss');
    attachContextMenu(mascotEl, 'mascot');

    // Chuyển layer mượt, không dùng setTimeout xóa src (tránh lỗi race condition làm mất write.gif)
    function showGif(key, onShown) {
      if (destroyed) return;
      const token = ++showToken;
      const nextIdx = 1 - frontLayer;
      const back = layers[nextIdx];
      const front = layers[frontLayer];
      back.onload = null;
      back.onerror = null;
      back.removeAttribute('src');

      let done = false;
      const commit = () => {
        if (done || token !== showToken || destroyed) return;
        done = true;
        back.onload = null;
        back.classList.add('show');
        front.classList.remove('show');
        frontLayer = nextIdx;
        if (onShown) onShown();
      };

      back.onload = commit;
      back.src = gifs[key];
      if (back.complete && back.naturalWidth > 0) commit();
    }

    function setDatasetState(state) {
      mascotEl.dataset.state = state;
    }

    function containsNode(node) {
      return !!(node && host.contains(node));
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      showToken++;
      closeContextMenu();
      layers.forEach((img) => {
        img.onload = null;
        img.onerror = null;
      });
      clickTimers.forEach((timerId) => clearTimeout(timerId));
      clickTimers.clear();
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointerdown', onOutsidePointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', onScroll, true);
      host.remove();
    }

    return {
      mount,
      applyVisualSettings,
      showGif,
      setDatasetState,
      containsNode,
      destroy
    };
  }

  return {
    MARGIN,
    getSpriteSize,
    getDefaultPosition,
    clampPosition,
    toNormalizedPosition,
    resolvePosition,
    computeLockedStretch,
    createSpriteUI
  };
});
