/**
 * Animation state machine for Remielle mascot states and preview mode.
 * Dual-export UMD: globalThis.Remielle.stateMachine (browser) & module.exports (Node).
 */
(function (root, factory) {
  'use strict';
  const isNode = typeof module === 'object' && module.exports;
  const cfg = isNode ? require('./config.js') : (root.Remielle && root.Remielle.config);
  const api = factory(cfg);
  if (isNode) module.exports = api;
  root.Remielle = root.Remielle || {};
  root.Remielle.stateMachine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (config) {
  'use strict';

  const IMPRESS_LOOPS = 4; // impress.gif (~2.55s) -> phát 4 vòng (~10.2s) rồi về idle
  const DEFAULT_PREVIEW_MS = 4500;
  const VALID_STATES = config ? config.VALID_STATES : ['idle', 'think', 'write', 'impress'];

  function createAnimationController({
    ui,
    getDuration,
    isContextAlive,
    isMascotActive,
    isHidden,
    onPreviewExpired
  }) {
    let currentState = null; // 'idle' | 'think' | 'write' | 'impress'
    let stateToken = 0;      // tăng mỗi lần đổi state để huỷ hẹn giờ cũ
    let leisureKey = 'leisure2';
    let stateTimer = null;
    let previewUntil = 0;
    let previewTimer = null;
    let destroyed = false;

    function nowMs() {
      return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    }

    function clearStateTimer() {
      if (stateTimer !== null) {
        clearTimeout(stateTimer);
        stateTimer = null;
      }
    }

    function clearPreview() {
      previewUntil = 0;
      if (previewTimer !== null) {
        clearTimeout(previewTimer);
        previewTimer = null;
      }
    }

    function isPreviewing(now) {
      const t = now === undefined ? nowMs() : now;
      return t < previewUntil;
    }

    // Phát GIF key rồi sau `loops` vòng gọi next() (nếu state chưa bị đổi)
    function playThen(key, loops, next) {
      const token = stateToken;
      const durationP = getDuration(key);
      ui.showGif(key, () => {
        durationP.then((ms) => {
          if (destroyed || token !== stateToken || !isContextAlive() || !isMascotActive() || isHidden()) return;
          clearStateTimer();
          stateTimer = setTimeout(() => {
            stateTimer = null;
            if (!destroyed && token === stateToken && isContextAlive()) next();
          }, ms * loops);
        });
      });
    }

    function playNextLeisure() {
      leisureKey = leisureKey === 'leisure1' ? 'leisure2' : 'leisure1';
      playThen(leisureKey, 1, playNextLeisure);
    }

    function setState(state) {
      if (destroyed || state === currentState) return;
      currentState = state;
      stateToken++;
      clearStateTimer();
      ui.setDatasetState(state);
      if (state === 'idle') playNextLeisure();
      else if (state === 'impress') playThen('impress', IMPRESS_LOOPS, () => setState('idle'));
      else ui.showGif(state); // 'think' | 'write' -> lặp liên tục
    }

    function previewState(state, durationMs = DEFAULT_PREVIEW_MS) {
      if (destroyed || !VALID_STATES.includes(state) || !isMascotActive()) return false;
      clearPreview();
      previewUntil = nowMs() + durationMs;
      if (state === currentState && state !== 'idle') {
        ui.showGif(state);
      } else if (state === 'idle' && currentState === 'idle') {
        playNextLeisure();
      } else {
        setState(state);
      }
      previewTimer = setTimeout(() => {
        previewTimer = null;
        previewUntil = 0;
        if (destroyed || !isContextAlive() || !isMascotActive()) return;
        if (onPreviewExpired) onPreviewExpired();
      }, durationMs);
      return true;
    }

    function getState() {
      return currentState;
    }

    function pause() {
      clearStateTimer();
    }

    function resume(onEvaluate) {
      if (destroyed || !isMascotActive() || isHidden()) return;
      const prevState = currentState;
      if (currentState === 'impress' && stateTimer === null) {
        currentState = null;
      }
      if (onEvaluate) onEvaluate();
      if (prevState === 'idle' && currentState === 'idle' && stateTimer === null) {
        playNextLeisure();
      }
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      stateToken++;
      clearStateTimer();
      clearPreview();
    }

    return {
      previewState,
      isPreviewing,
      clearPreview,
      getState,
      setState,
      pause,
      resume,
      destroy
    };
  }

  return {
    IMPRESS_LOOPS,
    DEFAULT_PREVIEW_MS,
    createAnimationController
  };
});
