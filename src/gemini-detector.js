/**
 * Gemini web state detector: pure episode tracker + DOM adapter with adaptive polling.
 * Dual-export UMD: globalThis.Remielle.geminiDetector (browser) & module.exports (Node).
 */
(function (root, factory) {
  'use strict';
  const isNode = typeof module === 'object' && module.exports;
  const cfg = isNode ? require('./config.js') : (root.Remielle && root.Remielle.config);
  const api = factory(cfg);
  if (isNode) module.exports = api;
  root.Remielle = root.Remielle || {};
  root.Remielle.geminiDetector = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (config) {
  'use strict';

  const TIMING = Object.freeze({
    GROW_WINDOW: 1600,          // chữ tăng trong 1.6s gần nhất -> vẫn đang viết
    STREAM_WINDOW: 2500,        // cửa sổ xét "chữ tăng liên tục"
    STREAM_MIN_EVENTS: 3,       // cần ít nhất 3 lần tăng chữ...
    STREAM_MIN_SPAN: 500,       // ...trải dài >= 0.5s mới coi là Gemini đang stream (khi không có nút Stop/gửi)
    MIN_WRITE_MS: 1400,         // giữ write.gif tối thiểu 1.4s để câu trả lời ngắn không bị lướt mất
    IDLE_GRACE: 900,            // chờ thêm trước khi kết thúc (tránh nháy)
    POST_FINISH_COOLDOWN: 4000, // sau khi trả lời xong, bỏ qua thay đổi DOM lặt vặt (nguồn, highlight code...)
    NAV_COOLDOWN: 3000,         // sau khi chuyển cuộc trò chuyện, bỏ qua lúc Gemini render nội dung cũ
    SUBMIT_TIMEOUT: 60000
  });

  const BUSY_POLL_MS = 300;
  const IDLE_POLL_MS = 1500;
  const EVAL_FALLBACK_MS = 50;

  // Nút Stop xuất hiện trong khi Gemini đang xử lý / trả lời (hỗ trợ đa ngôn ngữ & giao diện mới)
  const STOP_CLASS_SELECTORS = [
    'button.send-button.stop',
    '.send-button-container button.stop',
    'button[data-test-id="stop-button"]',
    'button[data-test-id*="stop"]',
    '.blue-circle.stop-icon',
    'button .stop-icon'
  ];
  const STOP_GENERIC_SELECTORS = [
    'button[aria-label*="Stop" i]',
    'button[aria-label*="Dừng" i]',
    'button[aria-label*="停止"]',
    'button[aria-label*="중지"]',
    'button[aria-label*="Arrêter" i]',
    'button[aria-label*="Detener" i]',
    'mat-icon[fonticon="stop"]',
    'mat-icon[data-mat-icon-name="stop"]',
    'mat-icon[fonticon="stop_circle"]',
    'mat-icon[data-mat-icon-name="stop_circle"]'
  ];
  const INPUT_SELECTOR = 'rich-textarea, .ql-editor, [contenteditable="true"], textarea';
  // Chỉ dùng selector chính xác cho khối suy nghĩ, tuyệt đối không dùng [class*="thought"]
  // vì các thẻ bao ngoài câu trả lời (như .response-container-with-thoughts) cũng chứa từ này!
  const THOUGHT_SELECTOR = 'model-thoughts, .thoughts-container, .thoughts-content, .thoughts-wrapper, .thoughts-panel, .thoughts-expansion-panel, .thoughts-header, thinking-panel, thought-view, [data-test-id="model-thoughts"], [data-test-id="thoughts-container"], [data-test-id="thoughts-content"]';

  /* ==========================================================================
     1. PURE EPISODE TRACKER
     ========================================================================== */
  function createEpisodeTracker(overrides) {
    const opts = overrides && typeof overrides === 'object' ? overrides : {};
    const cfg = { ...TIMING, ...opts };
    const initialNow = typeof opts.now === 'number' ? opts.now : 0;
    const initialHref = typeof opts.href === 'string' ? opts.href : '';

    let lastResp = null;
    let lastLen = 0;
    let lastGrowAt = -Infinity;
    let growTimes = [];          // thời điểm các lần chữ tăng gần đây (cùng một model-response)
    let writeStartedAt = -Infinity;
    let navAt = initialNow;
    let finishedAt = -Infinity;
    let lastUrl = initialHref;
    let lastChatId = config.getChatId(initialHref);
    let episode = null;          // {baseResp, baseLen, minLen, sameRespGrows, sawStop, wrote, submitted, cancelled}
    let submitPendingAt = null;  // thời điểm gửi câu hỏi (null = không chờ)
    let lastBusyAt = -Infinity;

    function resetGrowth() {
      lastGrowAt = -Infinity;
      growTimes = [];
    }

    function startEpisode(submitted = false, inferred = false, respId = null, len = 0) {
      episode = {
        // Episode suy ra từ việc chữ đang stream: chính resp hiện tại là câu trả lời mới
        baseResp: inferred ? null : respId,
        baseLen: inferred ? 0 : len,
        minLen: inferred ? 0 : len, // độ dài nhỏ nhất của baseResp từ lúc bắt đầu (phát hiện Regenerate xoá chữ cũ)
        sameRespGrows: 0,           // số lần chữ tăng trên chính baseResp trong lúc có nút Stop
        sawStop: false,
        wrote: false,
        submitted: !!submitted,
        cancelled: false
      };
      if (!inferred) {
        lastResp = respId;
        lastLen = len;
        resetGrowth();
      }
      writeStartedAt = -Infinity;
    }

    function markSubmit(now, respId = null, len = 0) {
      if (episode && episode.submitted && !episode.wrote && submitPendingAt !== null && (now - submitPendingAt < 500)) {
        submitPendingAt = now;
        lastBusyAt = now;
        return { nextState: 'think', clearPreview: true };
      }
      submitPendingAt = now;
      lastBusyAt = now;
      finishedAt = -Infinity;
      startEpisode(true, false, respId, len);
      return { nextState: 'think', clearPreview: true };
    }

    function markCancelled() {
      if (episode) episode.cancelled = true;
      submitPendingAt = null;
      resetGrowth();
      writeStartedAt = -Infinity;
    }

    function isBusy() {
      return !!(episode || submitPendingAt !== null);
    }

    function evaluate(snapshot) {
      const { now, href, stop, respId, len, isPreviewing, currentState } = snapshot;
      let clearPreview = false;
      let nextState = null;

      if (href !== lastUrl) {
        const nextChatId = config.getChatId(href);
        const switchedAway = lastChatId !== null && nextChatId !== lastChatId;
        lastUrl = href;
        lastChatId = nextChatId;
        if (switchedAway || (submitPendingAt === null && !episode && !stop)) {
          navAt = now;
          lastResp = null;
          lastLen = 0;
          resetGrowth();
          if (switchedAway) {
            episode = null;
            submitPendingAt = null;
            clearPreview = true;
            if (currentState !== 'idle') nextState = 'idle';
          }
        }
      }

      if (isPreviewing && !clearPreview) {
        return { nextState: null, clearPreview: false };
      }

      const hasEvidence = !!stop || submitPendingAt !== null; // bằng chứng chắc chắn Gemini đang xử lý
      const ignoreNoise = !hasEvidence && !episode &&
        (now - navAt < cfg.NAV_COOLDOWN || now - finishedAt < cfg.POST_FINISH_COOLDOWN);

      // Ghi nhận chữ tăng (chỉ khi cùng một model-response)
      if (respId && respId === lastResp && len > lastLen && !ignoreNoise) {
        lastGrowAt = now;
        growTimes.push(now);
      } else if (respId !== lastResp) {
        growTimes = [];
        // model-response mới xuất hiện trong lúc đang xử lý và đã có chữ
        if (respId && len > 0 && episode && respId !== episode.baseResp && !ignoreNoise) {
          lastGrowAt = now;
          growTimes.push(now);
        }
      }
      growTimes = growTimes.filter((t) => now - t < cfg.STREAM_WINDOW);
      lastResp = respId;
      lastLen = len;

      const growingRecent = now - lastGrowAt < cfg.GROW_WINDOW;
      // "Đang stream": chữ tăng liên tục nhiều lần, không phải 1-2 lần render lặt vặt
      const streaming = growTimes.length >= cfg.STREAM_MIN_EVENTS &&
        (growTimes[growTimes.length - 1] - growTimes[0]) >= cfg.STREAM_MIN_SPAN;

      // Không có nút Stop / không vừa gửi -> chỉ coi là đang viết khi chữ stream liên tục
      if (!episode && !hasEvidence && !streaming) {
        if (now - lastBusyAt > cfg.IDLE_GRACE && currentState !== 'impress') {
          nextState = 'idle';
        }
        return { nextState, clearPreview };
      }
      if (!episode) {
        startEpisode(submitPendingAt !== null, !hasEvidence && streaming, respId, len);
      }

      if (episode.cancelled) {
        if (!stop) {
          episode = null;
          resetGrowth();
          finishedAt = now;
          nextState = 'idle';
        }
        return { nextState, clearPreview };
      }

      if (respId && respId === episode.baseResp) {
        if (len < episode.minLen) episode.minLen = len;
        if (stop && growingRecent && now === lastGrowAt) episode.sameRespGrows++;
      }

      // Có chữ trả lời mới thực sự hay không
      let hasNewText = false;
      if (len > 0) {
        if (respId !== episode.baseResp) {
          hasNewText = true; // model-response mới của lượt này -> bật write ngay chữ đầu tiên
        } else if (hasEvidence) {
          // Cùng model-response (Regenerate / sửa câu hỏi dùng lại phần tử):
          // - chữ cũ đã bị xoá rồi mọc lại -> viết ngay
          // - hoặc chữ tăng >= 2 lần khi đang có nút Stop
          hasNewText = (episode.minLen < episode.baseLen && len > episode.minLen) ||
            episode.sameRespGrows >= 2 || streaming;
        } else {
          hasNewText = streaming;
        }
      }

      if (submitPendingAt !== null) {
        const elapsed = now - submitPendingAt;
        if (elapsed > cfg.SUBMIT_TIMEOUT) submitPendingAt = null;
        else if ((episode.sawStop || episode.wrote) && !stop && !growingRecent) submitPendingAt = null;
        else if (elapsed > 10000 && !episode.sawStop && !hasNewText && respId === episode.baseResp) submitPendingAt = null;
      }

      const writeHold = episode.wrote && (now - writeStartedAt < cfg.MIN_WRITE_MS);
      const busy = !!stop || submitPendingAt !== null || streaming || (episode.wrote && growingRecent) || writeHold;

      if (busy) {
        if (stop) episode.sawStop = true;
        lastBusyAt = now;
        if (hasNewText || episode.wrote) {
          if (!episode.wrote) {
            episode.wrote = true;
            writeStartedAt = now;
          }
          if (growingRecent && len > 0) submitPendingAt = null;
          nextState = 'write';
        } else {
          nextState = 'think';
        }
      } else if (now - lastBusyAt > cfg.IDLE_GRACE) {
        const finished = episode.wrote && !episode.cancelled;
        episode = null;
        resetGrowth();
        finishedAt = now;
        if (finished) nextState = 'impress';
        else if (currentState !== 'impress') nextState = 'idle';
      }

      return { nextState, clearPreview };
    }

    return {
      evaluate,
      markSubmit,
      markCancelled,
      isBusy
    };
  }

  /* ==========================================================================
     2. DOM ADAPTER + ADAPTIVE POLLING
     ========================================================================== */
  function isVisible(el) {
    return !!(el && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
  }

  function nearInput(el) {
    let node = el;
    for (let i = 0; i < 10 && node; i++) {
      node = node.parentElement;
      if (node && node.querySelector(INPUT_SELECTOR)) return true;
    }
    return false;
  }

  function isStopVisible() {
    for (const sel of STOP_CLASS_SELECTORS) {
      for (const el of document.querySelectorAll(sel)) {
        if (isVisible(el)) return true;
      }
    }
    for (const sel of STOP_GENERIC_SELECTORS) {
      for (const el of document.querySelectorAll(sel)) {
        const btn = el.closest('button') || el;
        if (isVisible(btn) && nearInput(btn)) return true;
      }
    }
    const icons = document.querySelectorAll('button mat-icon, button .google-symbols, button .material-symbols-outlined');
    for (const icon of icons) {
      const txt = (icon.textContent || '').trim().toLowerCase();
      if ((txt === 'stop' || txt === 'stop_circle' || txt === 'filled_stop') && isVisible(icon) && nearInput(icon)) {
        return true;
      }
    }
    return false;
  }

  function getLastResponse() {
    const list = document.querySelectorAll('model-response, [data-message-author-role="model"], [data-message-author="model"]');
    const resp = list.length ? list[list.length - 1] : null;
    if (!resp) return null;
    // Nếu câu hỏi mới nhất (<user-query>) nằm SAU model-response cuối cùng trong DOM,
    // nghĩa là lượt mới chưa tạo model-response -> không lấy model-response của lượt cũ!
    const queries = document.querySelectorAll('user-query, .user-query-container');
    const lastQuery = queries.length ? queries[queries.length - 1] : null;
    if (
      lastQuery &&
      resp.compareDocumentPosition &&
      typeof Node !== 'undefined' &&
      (resp.compareDocumentPosition(lastQuery) & Node.DOCUMENT_POSITION_FOLLOWING)
    ) {
      return null;
    }
    return resp;
  }

  // Độ dài phần chữ trả lời thực tế (bỏ qua phần "suy nghĩ" model-thoughts và header/logo)
  function answerLength(resp) {
    if (!resp) return 0;
    // Chỉ lấy nội dung bên trong .markdown hoặc message-content (không lấy .response-container-content
    // hay resp.textContent vì sẽ đếm nhầm tiêu đề "Đang suy nghĩ..." / "2.5 Flash" lúc mới gửi)
    let candidates = Array.from(
      resp.querySelectorAll('.markdown-main-panel, .markdown')
    ).filter((el) => !el.closest(THOUGHT_SELECTOR));

    if (!candidates.length) {
      candidates = Array.from(
        resp.querySelectorAll('message-content, code-block')
      ).filter((el) => !el.closest(THOUGHT_SELECTOR));
    }

    // Chỉ lấy các node cấp cao nhất để không cộng trùng lặp cha + con
    const topNodes = candidates.filter((el) => !candidates.some((other) => other !== el && other.contains(el)));

    let len = 0;
    topNodes.forEach((n) => {
      let sub = (n.textContent || '').trim().length;
      const thoughts = Array.from(n.querySelectorAll(THOUGHT_SELECTOR));
      const topThoughts = thoughts.filter((t) => !thoughts.some((o) => o !== t && o.contains(t)));
      topThoughts.forEach((t) => {
        sub -= (t.textContent || '').trim().length;
      });
      len += Math.max(0, sub);
    });

    // Ảnh / media được tạo trong câu trả lời (chỉ tính generated-image/single-image hoặc img bên trong .markdown,
    // tuyệt đối không quét img trên toàn bộ model-response vì sẽ dính icon/logo Gemini lúc bắt đầu nghĩ!)
    if (len <= 0) {
      const genMedia = resp.querySelectorAll('generated-image, single-image, canvas-panel, immersive-editor');
      for (const m of genMedia) {
        if (!m.closest(THOUGHT_SELECTOR)) {
          len = 1;
          break;
        }
      }
      if (len <= 0) {
        for (const n of topNodes) {
          const imgs = n.querySelectorAll('img');
          for (const img of imgs) {
            if (!img.closest('.avatar, bard-avatar, [class*="avatar"], [class*="icon"]')) {
              len = 1;
              break;
            }
          }
          if (len > 0) break;
        }
      }
    }
    return Math.max(0, len);
  }

  function hasSendLigature(btn) {
    if (!btn || !btn.querySelectorAll) return false;
    const icons = btn.querySelectorAll('mat-icon, .google-symbols, .material-symbols-outlined');
    for (const ic of icons) {
      const t = (ic.textContent || '').trim().toLowerCase();
      if (t === 'send' || t === 'arrow_upward' || t === 'north') return true;
    }
    return false;
  }

  function isStopButton(btn) {
    if (!btn) return false;
    if (btn.classList && btn.classList.contains('stop')) return true;
    if (btn.matches && btn.matches('button[data-test-id*="stop"]')) return true;
    if (btn.querySelector && btn.querySelector('.stop-icon, mat-icon[fonticon="stop"], mat-icon[data-mat-icon-name="stop"], mat-icon[fonticon="stop_circle"], mat-icon[data-mat-icon-name="stop_circle"]')) {
      return true;
    }
    const label = btn.getAttribute('aria-label') || btn.getAttribute('title') || '';
    if (/stop|dừng|停止|중지|arrêter|detener/i.test(label)) return true;
    if (btn.querySelectorAll) {
      const icons = btn.querySelectorAll('mat-icon, .google-symbols, .material-symbols-outlined');
      for (const ic of icons) {
        const t = (ic.textContent || '').trim().toLowerCase();
        if (t === 'stop' || t === 'stop_circle' || t === 'filled_stop') return true;
      }
    }
    return false;
  }

  function isDisabledButton(btn) {
    return !!(btn && (btn.disabled || btn.getAttribute('aria-disabled') === 'true'));
  }

  function createGeminiDetector({
    isContextAlive,
    isMascotActive,
    isAnySpriteVisible = isMascotActive,
    containsOwnNode,
    animation,
    onMount,
    onTeardown
  }) {
    const tracker = createEpisodeTracker({
      now: performance.now(),
      href: location.href
    });

    let destroyed = false;
    let started = false;
    let pollTimer = null;
    let pollInterval = IDLE_POLL_MS;
    let obs = null;
    let evalScheduled = false;
    let rafId = null;
    let evalFallbackTimer = null;

    function schedulePoll(ms) {
      if (destroyed) return;
      if (pollTimer !== null) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
      pollInterval = ms;
      pollTimer = setTimeout(pollTick, ms);
    }

    function pollTick() {
      pollTimer = null;
      if (destroyed) return;
      if (!isContextAlive()) {
        if (onTeardown) onTeardown();
        return;
      }
      if (!document.hidden) {
        if (isAnySpriteVisible() && onMount) onMount(); // Gemini là SPA, đảm bảo host không bị gỡ (kể cả khi chỉ hiện kiss)
        if (isMascotActive()) evaluate();
      }
      schedulePoll(tracker.isBusy() ? BUSY_POLL_MS : IDLE_POLL_MS);
    }

    function triggerSubmit() {
      if (!isMascotActive() || destroyed) return;
      const now = performance.now();
      const resp = getLastResponse();
      const len = answerLength(resp);
      const action = tracker.markSubmit(now, resp, len);
      if (action.clearPreview) animation.clearPreview();
      if (action.nextState) animation.setState(action.nextState);
      if (started) schedulePoll(BUSY_POLL_MS);
    }

    function evaluate() {
      if (destroyed) return;
      if (!isContextAlive()) {
        if (onTeardown) onTeardown();
        return;
      }
      if (!isMascotActive() || document.hidden) return;

      const now = performance.now();
      const resp = getLastResponse();
      const len = answerLength(resp);
      const action = tracker.evaluate({
        now,
        href: location.href,
        stop: isStopVisible(),
        respId: resp,
        len,
        isPreviewing: animation.isPreviewing(now),
        currentState: animation.getState()
      });

      if (action.clearPreview) animation.clearPreview();
      if (action.nextState) animation.setState(action.nextState);

      if (started && tracker.isBusy() && pollInterval > BUSY_POLL_MS) {
        schedulePoll(BUSY_POLL_MS);
      }
    }

    function clearScheduledEval() {
      evalScheduled = false;
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (evalFallbackTimer !== null) {
        clearTimeout(evalFallbackTimer);
        evalFallbackTimer = null;
      }
    }

    // Đánh giá lại ngay khung hình kế tiếp (~16ms) khi DOM thay đổi để bật write.gif tức thì
    function scheduleEvaluate() {
      if (destroyed || evalScheduled || !isContextAlive() || !isMascotActive() || document.hidden) return;
      evalScheduled = true;
      const run = () => {
        if (!evalScheduled || destroyed) return;
        clearScheduledEval();
        if (!isContextAlive()) {
          if (onTeardown) onTeardown();
          return;
        }
        evaluate();
      };
      rafId = requestAnimationFrame(run);
      evalFallbackTimer = setTimeout(run, EVAL_FALLBACK_MS); // dự phòng khi tab ở nền (rAF bị tạm dừng)
    }

    // Bắt sự kiện gửi câu hỏi (Enter hoặc bấm nút gửi) đồng bộ ở capture phase để chuyển sang "think" ngay lập tức
    function onKeyDown(e) {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return;
      const input = e.target && e.target.closest && e.target.closest(INPUT_SELECTOR);
      if (!input || containsOwnNode(input)) return;
      if (input.closest && input.closest('#claude-edit-modal')) return;
      const hasClaudeAttachments = Boolean(document.querySelector('#claude-attachment-bar .claude-pasted-card'));
      if (!(input.textContent || input.value || '').trim() && !hasClaudeAttachments) return;
      triggerSubmit();
    }

    function onClick(e) {
      const btn = e.target && e.target.closest && e.target.closest('button, [role="button"]');
      if (!btn || containsOwnNode(btn) || isDisabledButton(btn)) return;
      if (isStopButton(btn) && nearInput(btn)) {
        tracker.markCancelled();
        return;
      }
      const label = (btn.getAttribute('aria-label') || btn.getAttribute('title') || '').toLowerCase();
      if (/stop|dừng|hủy|cancel|mic|micro|voice|thoại|nói|ghi âm/i.test(label)) return;
      const testId = (btn.getAttribute('data-test-id') || '').toLowerCase();
      const isSend =
        (btn.classList && btn.classList.contains('send-button')) ||
        testId.includes('send') ||
        label.includes('send') || label.includes('gửi') || label.includes('submit') ||
        !!(btn.querySelector && btn.querySelector('mat-icon[fonticon="send"], mat-icon[data-mat-icon-name="send"], .send-icon')) ||
        hasSendLigature(btn);
      if (isSend && nearInput(btn)) triggerSubmit();
    }

    function start() {
      if (destroyed || started) return;
      started = true;
      window.addEventListener('keydown', onKeyDown, true);
      window.addEventListener('click', onClick, true);

      schedulePoll(tracker.isBusy() ? BUSY_POLL_MS : IDLE_POLL_MS);

      // Theo dõi DOM thời gian thực để bắt kịp ngay cả những câu trả lời cực nhanh
      obs = new MutationObserver((mutations) => {
        if (destroyed || !isMascotActive() || document.hidden) return;
        for (const m of mutations) {
          const t = m.target;
          const el = t && (t.nodeType === 1 ? t : t.parentElement);
          if (el && !containsOwnNode(el)) {
            if (el.closest && el.closest(INPUT_SELECTOR)) continue;
            scheduleEvaluate();
            break;
          }
        }
      });
      if (document.body) {
        obs.observe(document.body, { childList: true, subtree: true, characterData: true });
      }
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      if (pollTimer !== null) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
      clearScheduledEval();
      if (obs) {
        obs.disconnect();
        obs = null;
      }
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('click', onClick, true);
    }

    return {
      start,
      evaluate,
      isBusy: tracker.isBusy,
      destroy
    };
  }

  return {
    TIMING,
    BUSY_POLL_MS,
    IDLE_POLL_MS,
    THOUGHT_SELECTOR,
    INPUT_SELECTOR,
    createEpisodeTracker,
    createGeminiDetector
  };
});
