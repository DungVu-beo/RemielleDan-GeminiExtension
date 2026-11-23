const DEFAULTS = {
  enabled: true,
  showKiss: true,
  showMascot: true,
  lockPos: false,
  kissSize: 200,
  mascotSize: 170,
  opacity: 100,
  jellyLevel: 100,
  kissPos: null,
  mascotPos: null
};

const STATE_LABELS = {
  idle: 'Đang rảnh',
  think: 'Đang suy nghĩ',
  write: 'Đang viết',
  impress: 'Vừa trả lời xong'
};

const toggles = ['enabled', 'showKiss', 'showMascot', 'lockPos'];
const ranges = { kissSize: 'px', mascotSize: 'px', opacity: '%', jellyLevel: '%' };

const controlsEl = document.getElementById('controls');
const statusDot = document.getElementById('statusDot');
const statusText = document.getElementById('statusText');
const versionEl = document.getElementById('version');
const legendItems = Array.from(document.querySelectorAll('.legend-item'));

try {
  const manifest = chrome.runtime.getManifest();
  if (manifest && manifest.version) {
    versionEl.textContent = 'Gemini Companion v' + manifest.version;
  }
} catch (_) {}

function syncControlsState(enabled) {
  controlsEl.classList.toggle('disabled', !enabled);
}

function setActiveLegend(state) {
  legendItems.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.state === state);
  });
}

function updateStatusDisplay(res) {
  if (!res) {
    statusDot.className = 'status-dot';
    statusText.textContent = 'Chưa mở tab Gemini';
    setActiveLegend(null);
    return;
  }
  const state = res.state || 'idle';
  const isBusy = state === 'think' || state === 'write' || state === 'impress';
  statusDot.className = 'status-dot ' + (isBusy ? 'busy' : 'online');
  if (!res.enabled) {
    statusText.textContent = 'Đang tắt trên Gemini';
    setActiveLegend(null);
  } else if (!res.showMascot) {
    statusText.textContent = 'Đang ẩn nhân vật trạng thái';
    setActiveLegend(null);
  } else {
    statusText.textContent = STATE_LABELS[state] || 'Đang rảnh';
    setActiveLegend(state);
  }
}

function renderSettings(s) {
  syncControlsState(!!s.enabled);
  toggles.forEach((id) => {
    document.getElementById(id).checked = !!s[id];
  });
  Object.entries(ranges).forEach(([id, unit]) => {
    document.getElementById(id).value = s[id];
    document.getElementById(id + 'Val').textContent = s[id] + unit;
  });
}

function sendToActiveTab(message, callback) {
  try {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (chrome.runtime.lastError || !tabs || !tabs[0] || !tabs[0].id) {
        if (callback) callback(null);
        return;
      }
      chrome.tabs.sendMessage(tabs[0].id, message, (res) => {
        if (chrome.runtime.lastError) {
          if (callback) callback(null);
          return;
        }
        if (callback) callback(res || null);
      });
    });
  } catch (_) {
    if (callback) callback(null);
  }
}

function flashButton(btn, msg) {
  if (!btn.dataset.orig) btn.dataset.orig = btn.textContent;
  btn.textContent = msg;
  clearTimeout(btn._flashTimer);
  btn._flashTimer = setTimeout(() => {
    btn.textContent = btn.dataset.orig;
  }, 1200);
}

chrome.storage.local.get(DEFAULTS, (s) => {
  renderSettings(s);

  toggles.forEach((id) => {
    const el = document.getElementById(id);
    el.addEventListener('change', () => {
      if (id === 'enabled') syncControlsState(el.checked);
      chrome.storage.local.set({ [id]: el.checked }, () => {
        sendToActiveTab({ type: 'GET_STATE' }, updateStatusDisplay);
      });
    });
  });

  Object.entries(ranges).forEach(([id, unit]) => {
    const el = document.getElementById(id);
    const out = document.getElementById(id + 'Val');
    el.addEventListener('input', () => {
      out.textContent = el.value + unit;
      chrome.storage.local.set({ [id]: Number(el.value) });
    });
  });
});

sendToActiveTab({ type: 'GET_STATE' }, updateStatusDisplay);

legendItems.forEach((btn) => {
  btn.addEventListener('click', () => {
    const state = btn.dataset.state;
    sendToActiveTab({ type: 'PREVIEW_STATE', state }, (res) => {
      if (res && res.ok) {
        updateStatusDisplay({ state, enabled: true, showMascot: true });
      }
    });
  });
});

document.getElementById('resetPos').addEventListener('click', (e) => {
  chrome.storage.local.set({ kissPos: null, mascotPos: null });
  flashButton(e.currentTarget, 'Đã đặt lại ✓');
});

document.getElementById('resetAll').addEventListener('click', (e) => {
  chrome.storage.local.set(DEFAULTS, () => {
    renderSettings(DEFAULTS);
    sendToActiveTab({ type: 'GET_STATE' }, updateStatusDisplay);
  });
  flashButton(e.currentTarget, 'Đã đặt lại ✓');
});
