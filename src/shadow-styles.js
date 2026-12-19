/**
 * Isolated Shadow DOM stylesheet for Remielle sprites.
 * Dual-export UMD: globalThis.Remielle.shadowStyles (browser) & module.exports (Node).
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.Remielle = root.Remielle || {};
  root.Remielle.shadowStyles = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SHADOW_CSS = `
    :host {
      all: initial;
      position: fixed;
      inset: 0;
      pointer-events: none;
      z-index: 999;
    }
    .sprite {
      position: fixed;
      pointer-events: auto;
      cursor: grab;
      user-select: none;
      -webkit-user-select: none;
      touch-action: none;
      transition: opacity 0.25s ease, filter 0.2s ease;
      filter: drop-shadow(0 4px 10px rgba(0, 0, 0, 0.18));
    }
    .sprite.dragging {
      cursor: grabbing;
      filter: drop-shadow(0 8px 18px rgba(0, 0, 0, 0.35));
    }
    .sprite.locked { cursor: pointer; }
    .sprite.hidden { display: none; }
    .sprite.auto-fade:hover:not(.dragging) { opacity: 0.22 !important; }
    .sprite .body {
      position: relative;
      width: 100%;
      height: 100%;
      transform-origin: 50% 100%;
      transition: opacity 0.35s ease;
      will-change: transform;
    }
    /* Hiệu ứng jelly / wobble khi nhấn */
    .sprite .body.jelly {
      animation: rm-jelly 0.65s cubic-bezier(0.25, 0.8, 0.35, 1);
    }
    @keyframes rm-jelly {
      0%   { transform: scale(1, 1); }
      18%  { transform: scale(calc(1 + 0.18 * var(--j, 1)), calc(1 - 0.18 * var(--j, 1))); }
      34%  { transform: scale(calc(1 - 0.14 * var(--j, 1)), calc(1 + 0.14 * var(--j, 1))) rotate(calc(-2deg * var(--j, 1))); }
      50%  { transform: scale(calc(1 + 0.08 * var(--j, 1)), calc(1 - 0.07 * var(--j, 1))) rotate(calc(1.5deg * var(--j, 1))); }
      66%  { transform: scale(calc(1 - 0.04 * var(--j, 1)), calc(1 + 0.04 * var(--j, 1))) rotate(calc(-0.8deg * var(--j, 1))); }
      82%  { transform: scale(calc(1 + 0.02 * var(--j, 1)), calc(1 - 0.02 * var(--j, 1))); }
      100% { transform: scale(1, 1); }
    }
    .sprite img {
      display: block;
      width: 100%;
      height: auto;
      pointer-events: none;
      -webkit-user-drag: none;
    }
    .mascot .layer {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      object-fit: contain;
      opacity: 0;
      transition: opacity 0.1s ease;
    }
    .mascot .layer.show { opacity: 1; }
    /* Menu chuột phải nhanh trong Shadow DOM */
    .rm-ctx-menu {
      position: fixed;
      z-index: 10000;
      min-width: 204px;
      padding: 6px;
      border-radius: 12px;
      background: rgba(27, 23, 32, 0.9);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      border: 1px solid rgba(255, 143, 184, 0.28);
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(255, 255, 255, 0.04) inset;
      color: #f1e8ee;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      font-size: 12.5px;
      line-height: 1.3;
      pointer-events: auto;
      user-select: none;
      -webkit-user-select: none;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .rm-ctx-item {
      appearance: none;
      border: 0;
      background: transparent;
      color: #f1e8ee;
      font: inherit;
      text-align: left;
      width: 100%;
      padding: 7px 10px;
      border-radius: 8px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      transition: background 0.14s ease, color 0.14s ease;
    }
    .rm-ctx-item:hover {
      background: rgba(255, 111, 165, 0.18);
      color: #ffd1e3;
    }
    .rm-ctx-item:active {
      background: rgba(255, 111, 165, 0.28);
    }
    .rm-ctx-check {
      color: #ff8fb8;
      font-weight: 700;
      font-size: 12px;
    }
    .rm-ctx-sep {
      height: 1px;
      margin: 4px 6px;
      background: rgba(255, 143, 184, 0.18);
    }
    .rm-ctx-preview-row {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 4px;
      padding: 2px 2px 1px;
    }
    .rm-ctx-chip {
      appearance: none;
      border: 1px solid rgba(255, 143, 184, 0.25);
      background: rgba(255, 111, 165, 0.08);
      color: #f1e8ee;
      font: inherit;
      font-size: 11px;
      padding: 4px 6px;
      border-radius: 7px;
      cursor: pointer;
      text-align: center;
      transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
    }
    .rm-ctx-chip:hover {
      background: rgba(255, 111, 165, 0.26);
      border-color: rgba(255, 143, 184, 0.55);
      color: #ffd1e3;
    }
  `;

  return { SHADOW_CSS };
});
