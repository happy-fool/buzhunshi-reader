/* ==========================================================================
   Independent Per-Mode Window Size Memory
   Saves & restores logical window dimensions separately for:
   - home (首页)
   - normal (普通滚动阅读)
   - bookpage / bookpage-single / bookpage-double (书页精排)
   - disguise (伪装文档模式)
   - comic-strip / comic-single / comic-double (漫画各阅读方式)
   - pdf (PDF 阅读)
   ========================================================================== */

const winSizeStoreKey = 'xiyue_window_sizes_v1';
const winSizeModeLabels = {
  home: '首页',
  normal: '普通阅读',
  bookpage: '书页排版',
  'bookpage-single': '书页排版（单页）',
  'bookpage-double': '书页排版（双页）',
  disguise: '伪装模式',
  'comic-webtoon': '漫画 · 条漫',
  'comic-vertical': '漫画 · 连续垂直',
  'comic-ltr': '漫画 · 单页左→右',
  'comic-rtl': '漫画 · 单页日漫',
  'comic-double-ltr': '漫画 · 双页左→右',
  'comic-double-rtl': '漫画 · 双页日漫',
  'comic-strip': '漫画 · 条漫滚动',
  'comic-single': '漫画 · 单页',
  'comic-double': '漫画 · 双页',
  pdf: 'PDF 阅读'
};

let winSizeMap = (() => {
  try {
    const raw = JSON.parse(localStorage.getItem(winSizeStoreKey) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
})();

let winSizeCurrentMode = '';
let winSizeApplyingUntil = 0;
let winSizeSaveTimer = 0;
let winSizeInitialized = false;

function winSizePersistMap() {
  try {
    localStorage.setItem(winSizeStoreKey, JSON.stringify(winSizeMap));
  } catch {}
}

function winSizeComputeMode() {
  if (!s.value) return 'home';
  if (typeof isMediaReaderBook === 'function' && isMediaReaderBook(s.value)) {
    const st = typeof mediaState !== 'undefined' ? mediaState.value : null;
    const mt = st?.type || s.value.mediaType;
    if (mt === 'pdf') return 'pdf';
    if (mt === 'comic' || mt === 'online-comic') {
      const m = st?.mode || localStorage.getItem('xiyue_comic_mode') || 'strip';
      return 'comic-' + m;
    }
  }
  if (typeof documentView !== 'undefined' && documentView.value) return 'disguise';
  if (typeof bookPageMode !== 'undefined' && bookPageMode.value) {
    const col = t.value?.bookPageColumns || 'auto';
    if (col === 'single') return 'bookpage-single';
    if (col === 'double') return 'bookpage-double';
    return 'bookpage';
  }
  return 'normal';
}

async function winSizeCaptureFor(modeKey) {
  if (!modeKey || t.value?.rememberModeWindowSize === false) return;
  if (Date.now() < winSizeApplyingUntil) return;
  try {
    const pair = await C('get_window_logical_size');
    if (!Array.isArray(pair) || pair.length < 2) return;
    const w = Math.round(Number(pair[0]));
    const h = Math.round(Number(pair[1]));
    if (w >= 400 && h >= 320 && w <= 3840 && h <= 2160) {
      if (Date.now() < winSizeApplyingUntil) return;
      winSizeMap[modeKey] = { w, h };
      winSizePersistMap();
    }
  } catch {}
}

async function winSizeApplyFor(modeKey) {
  if (!modeKey || t.value?.rememberModeWindowSize === false) return;
  const saved = winSizeMap[modeKey];
  if (!saved || !(saved.w >= 400) || !(saved.h >= 320)) return;
  winSizeApplyingUntil = Date.now() + 750;
  try {
    await C('set_window_logical_size', { width: saved.w, height: saved.h });
  } catch {}
}

async function winSizeHandleModeChange(nextMode) {
  if (!nextMode) return;
  if (!winSizeInitialized) {
    winSizeInitialized = true;
    winSizeCurrentMode = nextMode;
    if (winSizeMap[nextMode]) {
      await winSizeApplyFor(nextMode);
    } else {
      await winSizeCaptureFor(nextMode);
    }
    return;
  }
  if (nextMode === winSizeCurrentMode) return;
  const prevMode = winSizeCurrentMode;
  clearTimeout(winSizeSaveTimer);
  // Save outgoing mode's size before switching, unless we were still in a programmatic resize
  if (prevMode && Date.now() >= winSizeApplyingUntil) {
    await winSizeCaptureFor(prevMode);
  }
  winSizeCurrentMode = nextMode;
  if (winSizeMap[nextMode]) {
    await winSizeApplyFor(nextMode);
  } else {
    // Capture current size as initial size for this newly visited mode
    await winSizeCaptureFor(nextMode);
  }
}

window.addEventListener('resize', () => {
  if (!winSizeInitialized || !winSizeCurrentMode) return;
  if (t.value?.rememberModeWindowSize === false) return;
  if (Date.now() < winSizeApplyingUntil) return;
  const modeAtResize = winSizeCurrentMode;
  clearTimeout(winSizeSaveTimer);
  winSizeSaveTimer = setTimeout(() => {
    if (modeAtResize === winSizeCurrentMode && Date.now() >= winSizeApplyingUntil) {
      winSizeCaptureFor(modeAtResize);
    }
  }, 360);
});

xn(
  () => [
    s.value?.filepath || '',
    s.value?.mediaType || '',
    typeof bookPageMode !== 'undefined' ? bookPageMode.value : false,
    t.value?.bookPageColumns || 'auto',
    typeof documentView !== 'undefined' ? documentView.value : false,
    typeof mediaState !== 'undefined' ? (mediaState.value?.type || '') : '',
    typeof mediaState !== 'undefined' ? (mediaState.value?.mode || '') : ''
  ],
  () => {
    const nextMode = winSizeComputeMode();
    winSizeHandleModeChange(nextMode);
  },
  { immediate: true }
);

function winSizeResetAll() {
  winSizeMap = {};
  try { localStorage.removeItem(winSizeStoreKey); } catch {}
  F('已重置所有阅读模式的独立窗口尺寸记忆');
}

function appendWindowSizeSettings(host) {
  const card = document.createElement('fieldset');
  card.className = 'reader-info-card';
  card.innerHTML = '<legend>分模式独立窗口大小</legend>';

  const toggleRow = document.createElement('label');
  toggleRow.className = 'interaction-toggle';
  toggleRow.style.margin = '0';
  const chk = document.createElement('input');
  chk.type = 'checkbox';
  chk.checked = t.value.rememberModeWindowSize !== false;
  chk.onchange = () => { Yi({ rememberModeWindowSize: chk.checked }); };
  const txt = document.createElement('span');
  txt.textContent = '为首页、普通阅读、书页排版及漫画各阅读方式单独保存窗口大小（互不影响）';
  toggleRow.append(chk, txt);
  card.append(toggleRow);

  const entries = Object.entries(winSizeMap).filter(([, v]) => v && v.w && v.h);
  const summary = document.createElement('small');
  summary.style.cssText = 'display:block;font-size:12px;opacity:.75;line-height:1.5';
  const renderSummary = () => {
    const list = Object.entries(winSizeMap)
      .filter(([, v]) => v && v.w && v.h)
      .map(([k, v]) => `${winSizeModeLabels[k] || k} ${v.w}×${v.h}`);
    summary.textContent = list.length ? '已记录：' + list.join(' · ') : '调整各阅读模式窗口大小后将自动分别记忆。';
  };
  renderSummary();
  card.append(summary);

  const btnRow = document.createElement('div');
  btnRow.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap';
  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.textContent = '重置已记忆的窗口大小';
  resetBtn.onclick = () => { winSizeResetAll(); renderSummary(); };
  btnRow.append(resetBtn);
  card.append(btnRow);
  host.append(card);
}
