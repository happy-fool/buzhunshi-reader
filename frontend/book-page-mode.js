/* ==========================================================================
   TaleTin-Inspired Book Page Mode (实体书精排分页 · 双页/单页 · 原书精排 · 气泡脚注)
   ========================================================================== */

const bookPageMode = Ye(() => !!s.value && !(typeof isMediaReaderBook === 'function' && isMediaReaderBook(s.value)) && t.value.bookPageMode === true && t.value.documentView !== true);
const bookPageIndex = _(0);
const bookPageTotal = _(1);
const bookPageCols = _(2);
const bookPageClock = _('');

let bookPageStride = 0;
let bookPagePendingEnd = false;
let bookPageEntryRatio = null;
let bookPageLastKey = '';
let bookPageWheelLock = 0;
let bookPageWheelAccum = 0;
let bookPageWheelLastTime = 0;
let bookPageWheelPeak = 0;
let bookPageFlipAnim = null;
let bookPageResizeObs = null;
let bookPageMeasureRaf = 0;
let bookPageSnapOnce = false;
let bookPageLightbox = null;

function bookPageCaptureScrollRatio() {
  const box = b.value;
  const el = typeof infCurrent === 'function' ? infCurrent() : null;
  if (!box || !el) return 0;
  const span = Math.max(1, el.offsetHeight - box.clientHeight);
  return Math.min(1, Math.max(0, (box.scrollTop - infTop(el)) / span));
}

function bookPageChapterPercent() {
  const total = Math.max(1, bookPageTotal.value);
  const idx = Math.max(0, Math.min(total - 1, bookPageIndex.value));
  return total <= 1 ? 0 : (idx / (total - 1)) * 100;
}

function toggleBookPageMode() {
  const next = t.value.bookPageMode !== true;
  if (next) {
    bookPageEntryRatio = bookPageCaptureScrollRatio();
  }
  const patch = { bookPageMode: next };
  if (next && t.value.documentView === true) patch.documentView = false;
  Yi(patch);
}

function bookPageClockTick() {
  const now = new Date();
  bookPageClock.value = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
}
bookPageClockTick();
setInterval(bookPageClockTick, 30000);

function bookPageSyncActiveSection() {
  const box = b.value;
  if (!box) return;
  const activeIdx = l.value;
  for (const sec of box.querySelectorAll('[data-inf-chapter]')) {
    const isCurrent = Number(sec.dataset.infChapter) === activeIdx;
    if (isCurrent) sec.setAttribute('data-book-active', 'true');
    else sec.removeAttribute('data-book-active');
  }
}

function bookPageApplyTransform(animate = true, direction = 0) {
  const box = b.value;
  const content = box?.querySelector('.reader-content');
  if (!box || !content) return;
  if (bookPageFlipAnim) {
    try { bookPageFlipAnim.cancel(); } catch {}
    bookPageFlipAnim = null;
  }
  const targetTx = (-bookPageIndex.value * bookPageStride) + 'px';
  const prevTx = content.style.getPropertyValue('--book-tx');
  const changed = prevTx !== targetTx;
  // Always snap multi-column offset cleanly so text NEVER drags horizontally across the central book spine!
  content.style.setProperty('--book-tx', targetTx);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches || t.value.pageTurnEffect === 'none';
  if (!animate || reduced || bookPageSnapOnce || !changed || !direction) {
    bookPageSnapOnce = false;
    return;
  }
  const effect = t.value.pageTurnEffect || 'fade';
  const duration = Math.max(110, Math.min(260, Math.round((Number(t.value.pageTurnDuration) || 260) * 0.65)));
  // Subtle crisp page-settle crossfade (never shifts text across the spine)
  if (effect === 'curl' || effect === 'cover') {
    const tilt = direction > 0 ? 'translateX(10px)' : 'translateX(-10px)';
    bookPageFlipAnim = content.animate([
      { opacity: 0.48, transform: 'translateX(' + targetTx + ') ' + tilt },
      { opacity: 1, transform: 'translateX(' + targetTx + ')' }
    ], { duration, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  } else {
    bookPageFlipAnim = content.animate([
      { opacity: 0.56 },
      { opacity: 1 }
    ], { duration: Math.min(180, duration), easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  }
  bookPageFlipAnim.onfinish = () => { bookPageFlipAnim = null; };
  bookPageFlipAnim.oncancel = () => { bookPageFlipAnim = null; };
}

function bookPageSyncProgress() {
  if (!bookPageMode.value || !s.value) return;
  const total = Math.max(1, bookPageTotal.value);
  const idx = Math.max(0, Math.min(total - 1, bookPageIndex.value));
  const chapterFrac = total <= 1 ? 1 : idx / (total - 1);
  const chapterPct = Math.round(chapterFrac * 100);
  const chCount = Math.max(1, i.value.length);
  const bookFrac = (l.value + (idx + 1) / total) / chCount;
  const bookPct = Math.min(100, Math.max(0, Math.round(bookFrac * 100)));
  if (typeof readerProgressExact !== 'undefined') {
    readerProgressExact = { chapter: chapterFrac * 100, book: Math.min(100, Math.max(0, bookFrac * 100)) };
  }
  if (typeof readerProgress !== 'undefined') {
    readerProgress.value = { chapter: chapterPct, book: bookPct };
  }
  U.value = infBook.value ? (bookFrac * 100) : (chapterFrac * 100);
}

function bookPageMeasure(preserveRatio = false) {
  bookPageMeasureRaf = 0;
  const box = b.value;
  const content = box?.querySelector('.reader-content');
  if (!bookPageMode.value || !box || !content) return;

  const prevRatio = preserveRatio && bookPageTotal.value > 1
    ? bookPageIndex.value / (bookPageTotal.value - 1)
    : null;

  bookPageSyncActiveSection();
  if (box.scrollTop !== 0) box.scrollTop = 0;
  if (box.scrollLeft !== 0) box.scrollLeft = 0;

  const vw = box.clientWidth;
  const vh = box.clientHeight;
  if (vw < 120 || vh < 120) return;

  const showEdges = t.value.bookPageEdges !== false;
  const edgePad = showEdges ? (vw >= 900 ? 18 : 11) : 6;
  const padX = Math.round(Math.max(20, Math.min(54, vw * 0.042)));
  const topReserve = 34;
  const bottomReserve = 30;

  const colPref = t.value.bookPageColumns || 'auto';
  const availW = Math.max(240, vw - 2 * (edgePad + padX));
  const cols = colPref === 'single' ? 1
    : colPref === 'double' ? (availW >= 500 ? 2 : 1)
    : (availW >= 760 ? 2 : 1);
  bookPageCols.value = cols;

  const gap = cols === 2 ? (availW >= 1020 ? 78 : 60) : 36;
  const maxSingleW = cols === 1 ? Math.min(availW, Number(t.value.pageWidth) || 760) : availW;
  const colW = cols === 2
    ? Math.max(200, Math.floor((availW - gap) / 2))
    : Math.max(240, Math.floor(maxSingleW));
  const viewW = cols === 2 ? (colW * 2 + gap) : colW;
  const innerH = Math.max(180, Math.floor(vh - topReserve - bottomReserve));
  const padLeft = Math.max(edgePad + 12, Math.floor((vw - viewW) / 2));
  const padRight = Math.max(edgePad + 12, vw - padLeft - viewW);

  bookPageStride = viewW + gap;

  box.style.setProperty('--book-view-width', viewW + 'px');
  box.style.setProperty('--book-page-height', innerH + 'px');
  box.style.setProperty('--book-cols', String(cols));
  box.style.setProperty('--book-col-width', colW + 'px');
  box.style.setProperty('--book-col-gap', gap + 'px');
  box.style.setProperty('--book-pad-left', padLeft + 'px');
  box.style.setProperty('--book-pad-right', padRight + 'px');
  box.style.setProperty('--book-pad-top', topReserve + 'px');
  box.style.setProperty('--book-edge-width', (showEdges ? (vw >= 900 ? 13 : 8) : 0) + 'px');
  box.style.setProperty('--book-font-weight', String(Number(t.value.bookPageWeight) || 400));

  // Force clean column reflow before reading total column width
  void content.offsetWidth;
  let measuredW = content.scrollWidth;
  const activeSec = content.querySelector('[data-inf-chapter][data-book-active="true"]');
  if (activeSec) {
    const contentLeft = content.getBoundingClientRect().left;
    const probe = activeSec.lastElementChild;
    if (probe) {
      const r = probe.getBoundingClientRect();
      if (r.width > 0 && r.right - contentLeft > measuredW) {
        measuredW = r.right - contentLeft;
      }
    }
  }
  const totalCols = Math.max(1, Math.round((measuredW + gap - 2) / (colW + gap)));
  const totalSpreads = Math.max(1, Math.ceil(totalCols / cols));
  bookPageTotal.value = totalSpreads;

  if (bookPagePendingEnd) {
    bookPagePendingEnd = false;
    bookPageEntryRatio = null;
    bookPageIndex.value = totalSpreads - 1;
    bookPageSnapOnce = true;
  } else if (bookPageEntryRatio !== null) {
    const ratio = bookPageEntryRatio;
    bookPageEntryRatio = null;
    bookPageIndex.value = Math.max(0, Math.min(totalSpreads - 1, Math.round(ratio * (totalSpreads - 1))));
    bookPageSnapOnce = true;
  } else if (prevRatio !== null) {
    bookPageIndex.value = Math.max(0, Math.min(totalSpreads - 1, Math.round(prevRatio * (totalSpreads - 1))));
    bookPageSnapOnce = true;
  } else if (bookPageIndex.value >= totalSpreads) {
    bookPageIndex.value = totalSpreads - 1;
    bookPageSnapOnce = true;
  }

  bookPageApplyTransform(!bookPageSnapOnce);
  bookPageSyncProgress();
  if (s.value?.ebook && typeof updateEbookTocPosition === 'function') updateEbookTocPosition();
}

function bookPageScheduleMeasure(preserveRatio = false) {
  if (!bookPageMode.value) return;
  if (bookPageMeasureRaf) cancelAnimationFrame(bookPageMeasureRaf);
  bookPageMeasureRaf = requestAnimationFrame(() => bookPageMeasure(preserveRatio));
}

function bookPageFocusElement(target) {
  if (!bookPageMode.value || !target || !b.value || bookPageStride <= 0) return;
  const content = b.value.querySelector('.reader-content');
  if (!content) return;
  bookPageMeasure(false);
  const offset = target.getBoundingClientRect().left - content.getBoundingClientRect().left;
  const spread = Math.max(0, Math.min(bookPageTotal.value - 1, Math.floor((offset + 8) / bookPageStride)));
  bookPageIndex.value = spread;
  bookPageApplyTransform(false);
  bookPageSyncProgress();
  No();
}

function bookPageStep(direction) {
  if (!bookPageMode.value || !s.value) return false;
  if (typeof annPopupClose === 'function') annPopupClose();
  if (typeof closeEbookNotePopover === 'function') closeEbookNotePopover();
  if (direction > 0) {
    if (bookPageIndex.value < bookPageTotal.value - 1) {
      bookPageIndex.value++;
      bookPageApplyTransform(true, 1);
      bookPageSyncProgress();
      if (s.value?.ebook && typeof updateEbookTocPosition === 'function') updateEbookTocPosition();
      No();
      return true;
    }
    if (l.value < i.value.length - 1) {
      bookPageIndex.value = 0;
      bookPagePendingEnd = false;
      bookPageEntryRatio = null;
      bookPageSnapOnce = true;
      qt(l.value + 1);
      return true;
    }
    F('已到最后一页');
    return true;
  } else {
    if (bookPageIndex.value > 0) {
      bookPageIndex.value--;
      bookPageApplyTransform(true, -1);
      bookPageSyncProgress();
      if (s.value?.ebook && typeof updateEbookTocPosition === 'function') updateEbookTocPosition();
      No();
      return true;
    }
    if (l.value > 0) {
      bookPagePendingEnd = true;
      bookPageEntryRatio = null;
      bookPageSnapOnce = true;
      qt(l.value - 1);
      return true;
    }
    F('已是第一页');
    return true;
  }
}

function bookPageSeek(percentValue) {
  if (!bookPageMode.value || !s.value) return false;
  if (typeof closeEbookNotePopover === 'function') closeEbookNotePopover();
  const value = Math.min(100, Math.max(0, Number(percentValue) || 0));
  if (infBook.value) {
    const pos = (value / 100) * i.value.length;
    const chIdx = Math.min(i.value.length - 1, Math.floor(pos));
    const localFrac = Math.min(1, Math.max(0, pos - chIdx));
    bookPageEntryRatio = localFrac;
    bookPagePendingEnd = false;
    if (chIdx !== l.value) {
      bookPageSnapOnce = true;
      infJump(chIdx);
    } else {
      Pt(() => requestAnimationFrame(() => bookPageMeasure(false)));
    }
  } else {
    const target = Math.min(bookPageTotal.value - 1, Math.max(0, Math.round((value / 100) * Math.max(0, bookPageTotal.value - 1))));
    bookPageIndex.value = target;
    bookPageApplyTransform(true);
    bookPageSyncProgress();
    No();
  }
  return true;
}

function bookPageHandleWheel(event) {
  if (!bookPageMode.value || !s.value) return false;
  if (event.target?.closest?.('.ebook-note-popover')) return true;
  if (event.cancelable) event.preventDefault();
  const now = performance.now();
  const raw = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
  const absRaw = Math.abs(raw);
  if (absRaw < 2) return true;

  // Reset accumulation after a gesture pause
  if (now - bookPageWheelLastTime > 150) {
    bookPageWheelAccum = 0;
    bookPageWheelPeak = 0;
  }
  bookPageWheelLastTime = now;

  // Hard lockout after a page turn + ignore decaying touchpad inertia tail
  if (now < bookPageWheelLock) {
    if (absRaw <= bookPageWheelPeak) return true;
    // Only allow breaking tail early if user starts a fresh stronger flick
    if (now < bookPageWheelLock - 120) return true;
  }

  // Flip sign cleanly if direction reverses
  if (bookPageWheelAccum !== 0 && Math.sign(bookPageWheelAccum) !== Math.sign(raw)) {
    bookPageWheelAccum = 0;
  }
  bookPageWheelAccum += raw;
  if (absRaw > bookPageWheelPeak) bookPageWheelPeak = absRaw;

  // Standard Windows mouse wheel notch is ~100-120px; require >= 55px to trigger 1 exact turn
  if (Math.abs(bookPageWheelAccum) < 55) return true;

  const dir = bookPageWheelAccum > 0 ? 1 : -1;
  bookPageWheelAccum = 0;
  bookPageWheelLock = now + 340;
  bookPageStep(dir);
  return true;
}

/* Click-to-zoom Image Lightbox for book illustrations */
function closeBookImageLightbox() {
  if (!bookPageLightbox) return;
  bookPageLightbox.remove();
  bookPageLightbox = null;
}

function openBookImageLightbox(img) {
  if (!img?.src) return false;
  closeBookImageLightbox();
  const overlay = document.createElement('div');
  overlay.className = 'book-image-lightbox';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-label', '插图预览');
  const caption = img.closest('figure')?.querySelector('figcaption')?.textContent?.trim() || img.alt || '';
  const figure = document.createElement('figure');
  const preview = document.createElement('img');
  preview.src = img.src;
  preview.alt = caption;
  figure.append(preview);
  if (caption) {
    const fc = document.createElement('figcaption');
    fc.textContent = caption;
    figure.append(fc);
  }
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'book-lightbox-close';
  closeBtn.setAttribute('aria-label', '关闭插图预览');
  closeBtn.textContent = '×';
  closeBtn.onclick = closeBookImageLightbox;
  overlay.append(closeBtn, figure);
  overlay.onclick = event => { if (event.target === overlay) closeBookImageLightbox(); };
  (document.querySelector('.app') || document.body).append(overlay);
  bookPageLightbox = overlay;
  return true;
}

function handleBookImageClick(event) {
  const img = event.target?.closest?.('.ebook-content img');
  if (!img || img.closest('.ebook-note-reference,[data-ebook-link]')) return false;
  const rect = img.getBoundingClientRect();
  if (rect.width < 48 || rect.height < 48) return false;
  event.preventDefault();
  event.stopPropagation();
  return openBookImageLightbox(img);
}

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && bookPageLightbox) {
    event.preventDefault();
    event.stopPropagation();
    closeBookImageLightbox();
  }
}, true);

function renderBookPageButton() {
  if (!s.value) return ce('', true);
  const active = bookPageMode.value;
  const label = active ? '退出书页精排模式' : '书页精排模式（双页/单页 · 仿 TaleTin）';
  return (R(), O('button', {
    class: 'btn icon-btn',
    type: 'button',
    'data-suite-id': '书页模式',
    title: label,
    'aria-label': label,
    'aria-pressed': String(active),
    onClick: toggleBookPageMode
  }, [
    c('svg', { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.65, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, [
      c('path', { d: 'M2 5.5C5.2 4.5 8.8 4.8 12 7c3.2-2.2 6.8-2.5 10-1.5v13c-3.2-1-6.8-.7-10 1.5-3.2-2.2-6.8-2.5-10-1.5z M12 7v13 M5.5 9.5h3.5 M5.5 13h3.5 M15 9.5h3.5 M15 13h3.5' })
    ])
  ], -2));
}

function renderBookPageChrome() {
  if (!bookPageMode.value) return ce('', true);
  const showEdges = t.value.bookPageEdges !== false;
  const pct = (typeof readerProgress !== 'undefined' ? readerProgress.value.book : Math.round(U.value || 0));
  return (R(), O('div', { class: 'book-page-chrome', 'aria-hidden': 'false' }, [
    showEdges ? c('div', { class: 'book-edge book-edge-left', 'aria-hidden': 'true' }) : null,
    showEdges ? c('div', { class: 'book-edge book-edge-right', 'aria-hidden': 'true' }) : null,
    showEdges && bookPageCols.value === 2 ? c('div', { class: 'book-page-spine', 'aria-hidden': 'true' }) : null,
    c('header', { class: 'book-running-header' }, [
      c('span', { class: 'book-running-chapter', title: currentReaderChapterTitle() }, currentReaderChapterTitle()),
      c('span', { class: 'book-running-title', title: tn(s.value?.filename || '') }, tn(s.value?.filename || ''))
    ]),
    c('footer', { class: 'book-running-footer' }, [
      c('span', { class: 'book-page-counter' },
        '第 ' + (bookPageIndex.value + 1) + ' / ' + bookPageTotal.value + ' 页 · 全书 ' + pct + '%'),
      c('span', { class: 'book-page-clock' }, bookPageClock.value)
    ])
  ], -2));
}

function appendBookPageSettings(host) {
  const card = document.createElement('section');
  card.className = 'document-view-settings book-page-settings';
  card.innerHTML = `<label class="interaction-toggle"><input type="checkbox" role="switch" aria-label="书页精排模式"> 书页精排模式（仿 TaleTin 实体书精排）</label>
    <p class="preference-intro">宽屏自动双页对开、窄屏自动单页，带纸张书边与书脊折影、中文标点避头尾与中英混排间距、原书卡片/旁批/拼音/绕图样式保留、脚注气泡框及插图点击放大。</p>
    <div class="book-page-setting-grid">
      <label>分栏方式
        <select data-book-cols aria-label="书页分栏方式">
          <option value="auto">自动（宽屏双页 / 窄屏单页）</option>
          <option value="double">始终双页</option>
          <option value="single">始终单页</option>
        </select>
      </label>
      <label>正文字重
        <select data-book-weight aria-label="书页正文字重">
          <option value="300">较细 (300)</option>
          <option value="400">常规 (400)</option>
          <option value="500">中等 (500)</option>
          <option value="600">偏粗 (600)</option>
        </select>
      </label>
      <label class="book-page-edge-check"><input type="checkbox" data-book-edges aria-label="显示纸张书边"> 显示纸张书边与中央书脊折影</label>
      <label class="book-page-edge-check"><input type="checkbox" data-book-rich aria-label="保留原书精排样式"> 保留 EPUB 原书精排样式（卡片 / 旁批夹批 / 文字绕图 / 配色）</label>
    </div>`;
  const toggle = card.querySelector('[aria-label="书页精排模式"]');
  const cols = card.querySelector('[data-book-cols]');
  const weight = card.querySelector('[data-book-weight]');
  const edges = card.querySelector('[data-book-edges]');
  const rich = card.querySelector('[data-book-rich]');
  toggle.checked = t.value.bookPageMode === true;
  cols.value = t.value.bookPageColumns || 'auto';
  weight.value = String(Number(t.value.bookPageWeight) || 400);
  edges.checked = t.value.bookPageEdges !== false;
  rich.checked = t.value.ebookRichCss !== false;
  toggle.onchange = () => {
    if (toggle.checked) bookPageEntryRatio = bookPageCaptureScrollRatio();
    const patch = { bookPageMode: toggle.checked };
    if (toggle.checked && t.value.documentView === true) patch.documentView = false;
    Yi(patch);
  };
  cols.onchange = () => Yi({ bookPageColumns: cols.value });
  weight.onchange = () => Yi({ bookPageWeight: Number(weight.value) });
  edges.onchange = () => Yi({ bookPageEdges: edges.checked });
  rich.onchange = () => Yi({ ebookRichCss: rich.checked, ...(rich.checked ? { ebookUniformLayout: false } : {}) });
  host.append(card);
}

// Watch mode enable/disable lifecycle
xn(() => bookPageMode.value, enabled => {
  if (bookPageResizeObs) { bookPageResizeObs.disconnect(); bookPageResizeObs = null; }
  if (typeof closeEbookNotePopover === 'function') closeEbookNotePopover();
  if (!enabled) {
    const exitRatio = bookPageTotal.value > 1 ? bookPageIndex.value / (bookPageTotal.value - 1) : 0;
    const box = b.value;
    const content = box?.querySelector('.reader-content');
    if (content) content.style.removeProperty('--book-tx');
    if (box) {
      for (const sec of box.querySelectorAll('[data-book-active]')) sec.removeAttribute('data-book-active');
    }
    bookPageLastKey = '';
    if (s.value && typeof infReset === 'function') {
      infReset();
      Pt(() => {
        const el = typeof infCurrent === 'function' ? infCurrent() : null;
        if (el && b.value) {
          b.value.scrollTop = infTop(el) + Math.round(exitRatio * Math.max(0, el.offsetHeight - b.value.clientHeight));
        }
        if (typeof infRelease === 'function') infRelease();
        if (typeof Zn === 'function') Zn();
        if (typeof v11ScheduleEdges === 'function') v11ScheduleEdges();
      });
    }
    return;
  }
  bookPageLastKey = (s.value?.filepath || '') + '|' + l.value + '|' + (s.value?.ebookMode || '');
  bookPageSnapOnce = true;
  if (typeof infReset === 'function') infReset();
  Pt(() => {
    const box = b.value;
    if (!box) return;
    bookPageResizeObs = new ResizeObserver(() => bookPageScheduleMeasure(true));
    bookPageResizeObs.observe(box);
    bookPageMeasure(false);
    if (typeof infRelease === 'function') infRelease();
    if (typeof v11ScheduleEdges === 'function') v11ScheduleEdges();
  });
});

// Watch true chapter/book/mode changes (never reset page on harmless re-renders!)
xn(() => [
  l.value,
  s.value?.filepath,
  s.value?.ebookMode,
  i.value[l.value]?.sectionReady,
  i.value[l.value]?.content?.length
], () => {
  if (!bookPageMode.value) return;
  const nextKey = (s.value?.filepath || '') + '|' + l.value + '|' + (s.value?.ebookMode || '');
  const chapterChanged = nextKey !== bookPageLastKey;
  if (chapterChanged) {
    bookPageLastKey = nextKey;
    if (!bookPagePendingEnd && bookPageEntryRatio === null) bookPageIndex.value = 0;
    bookPageSnapOnce = true;
    if (typeof closeEbookNotePopover === 'function') closeEbookNotePopover();
    Pt(() => bookPageScheduleMeasure(false));
  } else {
    // Same chapter finished hydrating lazy section content: preserve current position!
    Pt(() => bookPageScheduleMeasure(true));
  }
});

xn(() => [
  t.value.fontSize,
  t.value.lineHeight,
  t.value.paragraphGap,
  t.value.letterSpacing,
  t.value.textIndent,
  t.value.fontFamily,
  t.value.customFont,
  t.value.pageWidth,
  t.value.bookPageColumns,
  t.value.bookPageEdges,
  t.value.bookPageWeight,
  t.value.ebookRichCss,
  t.value.ebookUniformLayout,
  o.value,
  H.value
], () => {
  if (bookPageMode.value) Pt(() => bookPageScheduleMeasure(true));
});

// Recalculate column count cleanly when lazy ebook images finish decoding
document.addEventListener('load', event => {
  if (bookPageMode.value && event.target instanceof HTMLImageElement && b.value?.contains(event.target)) {
    bookPageScheduleMeasure(true);
  }
}, true);
