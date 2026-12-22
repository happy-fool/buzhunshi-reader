/* ==========================================================================
   Lightweight PDF, Local Comic (CBZ/ZIP) & Online Legado Comic Reader
   Mihon-inspired Comic UI + Smart Temp Cache Auto-Release + Canvas Descrambler
   Zero heavy JS libraries: uses native WebView2 PDF engine + Rust bmedia://
   ========================================================================== */

const mediaState = _(null);
// mediaState shape:
// PDF: { type: 'pdf', filepath, filename, size, streamUrl, pageCount, currentPage, pageInput, nightInvert, reloadNonce }
// Local Comic: { type: 'comic', filepath, filename, size, streamBase, totalPages, chapters, currentPage, mode, scaleType, bgMode, webtoonPadding, coverOffset, zoom, invert, brightness, rotate, hudVisible, settingsOpen }
// Online Comic: { type: 'online-comic', bookId, filepath, name, chapterIndex, chapterTitle, chapterUrl, totalChapters, rawUrls, resolvedUrls, failedUrls, loading, error, currentPage, mode, scaleType, bgMode, webtoonPadding, coverOffset, zoom, invert, brightness, rotate, hudVisible, settingsOpen, retryingMap }

let mediaOnlineLoadTicket = 0;
let mediaStripScrollRaf = 0;
let mediaWheelCoolUntil = 0;

const mediaComicModeDefs = [
  ['webtoon', '条漫（无缝）'],
  ['vertical', '连续垂直'],
  ['ltr', '单页 · 左→右'],
  ['rtl', '单页 · 日漫右→左'],
  ['double-ltr', '双页 · 左→右'],
  ['double-rtl', '双页 · 日漫右→左']
];

const mediaComicScaleDefs = [
  ['fit-screen', '适应屏幕'],
  ['fit-width', '适应宽度'],
  ['fit-height', '适应高度'],
  ['original', '原始大小']
];

const mediaComicBgDefs = [
  ['theme', '跟随主题'],
  ['black', '纯黑'],
  ['gray', '深灰'],
  ['white', '纯白']
];

function isMediaFileExt(name) {
  return /\.(pdf|cbz)$/i.test(String(name || ''));
}

function isMediaReaderBook(book) {
  return Boolean(book && (book.mediaType === 'pdf' || book.mediaType === 'comic' || book.mediaType === 'online-comic'));
}

function mediaIsComicBook(book) {
  return Boolean(book && (book.mediaType === 'comic' || book.mediaType === 'online-comic'));
}

function mediaIsStripMode(mode) {
  return mode === 'webtoon' || mode === 'vertical' || mode === 'strip';
}

function mediaIsDoubleMode(mode) {
  return mode === 'double-ltr' || mode === 'double-rtl' || mode === 'double';
}

function mediaIsRtlMode(mode) {
  return mode === 'rtl' || mode === 'double-rtl';
}

function mediaGetComicCacheConfig() {
  return {
    autoReleaseOnExit: localStorage.getItem('xiyue_comic_auto_release_exit') !== 'false',
    autoReleaseOnChapter: localStorage.getItem('xiyue_comic_auto_release_ch') !== 'false',
    maxTempMb: Math.max(20, Math.min(2048, Number(localStorage.getItem('xiyue_comic_temp_mb')) || 120))
  };
}

function mediaSetComicCacheConfig(patch) {
  if (typeof patch.autoReleaseOnExit === 'boolean') {
    localStorage.setItem('xiyue_comic_auto_release_exit', String(patch.autoReleaseOnExit));
  }
  if (typeof patch.autoReleaseOnChapter === 'boolean') {
    localStorage.setItem('xiyue_comic_auto_release_ch', String(patch.autoReleaseOnChapter));
  }
  if (typeof patch.maxTempMb === 'number' && Number.isFinite(patch.maxTempMb)) {
    localStorage.setItem('xiyue_comic_temp_mb', String(Math.max(20, Math.min(2048, Math.round(patch.maxTempMb)))));
  }
}

function mediaNormalizeSavedMode() {
  const v2 = localStorage.getItem('xiyue_comic_mode_v2');
  if (v2 && mediaComicModeDefs.some(([id]) => id === v2)) return v2;
  const legacy = localStorage.getItem('xiyue_comic_mode') || 'strip';
  const legacyRtl = localStorage.getItem('xiyue_comic_rtl') === 'true';
  if (legacy === 'double') return legacyRtl ? 'double-rtl' : 'double-ltr';
  if (legacy === 'single') return legacyRtl ? 'rtl' : 'ltr';
  return 'webtoon';
}

function mediaGetSavedComicPrefs() {
  const mode = mediaNormalizeSavedMode();
  return {
    mode,
    scaleType: localStorage.getItem('xiyue_comic_scale') || 'fit-screen',
    bgMode: localStorage.getItem('xiyue_comic_bg') || 'theme',
    webtoonPadding: Math.max(0, Math.min(25, Number(localStorage.getItem('xiyue_comic_wt_pad')) || 0)),
    coverOffset: localStorage.getItem('xiyue_comic_cover_offset') !== 'false',
    zoom: Math.max(40, Math.min(200, Number(localStorage.getItem('xiyue_comic_zoom')) || 92)),
    rtl: mediaIsRtlMode(mode),
    invert: localStorage.getItem('xiyue_comic_invert') === 'true',
    brightness: Math.max(50, Math.min(140, Number(localStorage.getItem('xiyue_comic_brightness')) || 100)),
    rotate: 0,
    settingsOpen: false,
    actionsMenuOpen: false
  };
}

function mediaSetComicPref(patch) {
  const st = mediaState.value;
  if (!st || (st.type !== 'comic' && st.type !== 'online-comic')) return;
  const nextPatch = { ...patch };
  if (patch.mode) {
    localStorage.setItem('xiyue_comic_mode_v2', patch.mode);
    nextPatch.rtl = mediaIsRtlMode(patch.mode);
    localStorage.setItem('xiyue_comic_rtl', String(nextPatch.rtl));
  }
  if (patch.scaleType) localStorage.setItem('xiyue_comic_scale', patch.scaleType);
  if (patch.bgMode) localStorage.setItem('xiyue_comic_bg', patch.bgMode);
  if (typeof patch.webtoonPadding === 'number') localStorage.setItem('xiyue_comic_wt_pad', String(patch.webtoonPadding));
  if (typeof patch.coverOffset === 'boolean') localStorage.setItem('xiyue_comic_cover_offset', String(patch.coverOffset));
  if (typeof patch.zoom === 'number') localStorage.setItem('xiyue_comic_zoom', String(patch.zoom));
  if (typeof patch.invert === 'boolean') localStorage.setItem('xiyue_comic_invert', String(patch.invert));
  if (typeof patch.brightness === 'number') localStorage.setItem('xiyue_comic_brightness', String(patch.brightness));
  mediaState.value = { ...st, ...nextPatch };
  if (patch.mode && mediaIsStripMode(patch.mode)) {
    Pt(() => mediaScrollToStripPage(mediaState.value?.currentPage || 0));
  }
}

function mediaClearBlobCache(preserveActive = false) {
  const active = preserveActive ? new Set(Object.values(mediaState.value?.resolvedUrls || {})) : null;
  for (const [key, oldUrl] of mediaProcessedBlobCache) {
    if (active && active.has(oldUrl)) continue;
    mediaProcessedBlobCache.delete(key);
    try { URL.revokeObjectURL(oldUrl); } catch {}
  }
}

/* Generic Comic Image Processor (supports #slices=N, #reverse_slices=N, #h_slices=N, #rotate=90, plus extensible window.buzhunshiImageProcessor) */
const mediaProcessedBlobCache = new Map();

function mediaParseImageDirectives(url) {
  const str = String(url || '');
  const hashIdx = str.indexOf('#');
  if (hashIdx < 0) return null;
  const frag = str.slice(hashIdx + 1);
  if (!frag) return null;
  const opts = {};
  for (const part of frag.split('&')) {
    const [k, v] = part.split('=');
    if (!k) continue;
    if (k === 'slices' || k === 'reverse_slices' || k === 'h_slices' || k === 'rotate') {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) opts[k] = n;
    } else if (k === 'invert') {
      opts.invert = v !== '0' && v !== 'false';
    }
  }
  return Object.keys(opts).length ? opts : null;
}

async function mediaProcessComicImageUrl(localUrl, meta = {}) {
  const customHook = typeof window !== 'undefined' && typeof window.buzhunshiImageProcessor === 'function'
    ? window.buzhunshiImageProcessor
    : null;
  const dirs = mediaParseImageDirectives(localUrl);
  if (!dirs && !customHook) return localUrl;
  const cacheKey = localUrl;
  if (mediaProcessedBlobCache.has(cacheKey)) return mediaProcessedBlobCache.get(cacheKey);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('图片解码失败'));
      el.src = localUrl;
    });
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) return localUrl;

    const canvas = document.createElement('canvas');
    const rot = ((dirs?.rotate || 0) % 360 + 360) % 360;
    const swap = rot === 90 || rot === 270;
    canvas.width = swap ? h : w;
    canvas.height = swap ? w : h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('画布不可用');

    if (dirs?.slices || dirs?.reverse_slices) {
      const n = Math.min(64, Math.max(2, dirs.reverse_slices || dirs.slices));
      const baseH = Math.floor(h / n);
      const rem = h - baseH * n;
      let dstY = 0;
      for (let idx = 0; idx < n; idx++) {
        const srcIdx = n - 1 - idx;
        const sliceH = baseH + (srcIdx === n - 1 ? rem : 0);
        const srcY = srcIdx * baseH;
        ctx.drawImage(img, 0, srcY, w, sliceH, 0, dstY, w, sliceH);
        dstY += sliceH;
      }
    } else if (dirs?.h_slices) {
      const n = Math.min(64, Math.max(2, dirs.h_slices));
      const baseW = Math.floor(w / n);
      const rem = w - baseW * n;
      let dstX = 0;
      for (let idx = 0; idx < n; idx++) {
        const srcIdx = n - 1 - idx;
        const sliceW = baseW + (srcIdx === n - 1 ? rem : 0);
        const srcX = srcIdx * baseW;
        ctx.drawImage(img, srcX, 0, sliceW, h, dstX, 0, sliceW, h);
        dstX += sliceW;
      }
    } else {
      ctx.save();
      if (rot) {
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate((rot * Math.PI) / 180);
        ctx.drawImage(img, -w / 2, -h / 2);
      } else {
        ctx.drawImage(img, 0, 0);
      }
      ctx.restore();
    }

    if (customHook) {
      await customHook(canvas, ctx, img, { ...meta, directives: dirs || {} });
    }
    const format = Math.max(w, h) > 16383 ? 'image/png' : 'image/webp';
    const blob = await new Promise(res => canvas.toBlob(res, format, 0.92));
    if (!blob) throw new Error('图片过大，无法生成重排后的图像');
    const objUrl = URL.createObjectURL(blob);
    mediaProcessedBlobCache.set(cacheKey, objUrl);
    if (mediaProcessedBlobCache.size > 160) {
      const active = new Set(Object.values(mediaState.value?.resolvedUrls || {}));
      for (const [key, oldUrl] of mediaProcessedBlobCache) {
        if (mediaProcessedBlobCache.size <= 160) break;
        if (key === cacheKey || active.has(oldUrl)) continue;
        mediaProcessedBlobCache.delete(key);
        URL.revokeObjectURL(oldUrl);
      }
    }
    return objUrl;
  } catch (err) {
    if (dirs?.slices || dirs?.reverse_slices || dirs?.h_slices) {
      throw new Error('图片条带重排失败，' + (err?.message || err));
    }
    return localUrl;
  }
}

function mediaWholeBookPercent() {
  const st = mediaState.value;
  if (!st) return 0;
  if (st.type === 'pdf') {
    if (!st.pageCount || st.pageCount <= 0) return 0;
    const p = Math.max(1, Math.min(st.pageCount, Number(st.currentPage) || 1));
    return st.pageCount === 1 ? 100 : Math.min(100, Math.max(0, (p / st.pageCount) * 100));
  }
  if (st.type === 'comic') {
    const total = Math.max(1, st.totalPages || 1);
    const cur = Math.max(0, Math.min(total - 1, Number(st.currentPage) || 0));
    return Math.min(100, Math.max(0, ((cur + 1) / total) * 100));
  }
  if (st.type === 'online-comic') {
    const chTotal = Math.max(1, st.totalChapters || i.value.length || 1);
    const chIdx = Math.max(0, Math.min(chTotal - 1, Number(st.chapterIndex) || 0));
    const pageTotal = Math.max(1, st.rawUrls?.length || 1);
    const cur = Math.max(0, Math.min(pageTotal - 1, Number(st.currentPage) || 0));
    return Math.min(100, Math.max(0, ((chIdx + (cur + 1) / pageTotal) / chTotal) * 100));
  }
  return 0;
}

function mediaChapterBounds(st = mediaState.value) {
  if (!st) return { start: 0, count: 0, localIdx: 0, chIdx: 0, totalChapters: 1, title: '' };
  if (st.type === 'online-comic') {
    const count = st.rawUrls?.length || 0;
    const localIdx = Math.max(0, Math.min(Math.max(0, count - 1), st.currentPage || 0));
    return {
      start: 0,
      count,
      localIdx,
      chIdx: st.chapterIndex || 0,
      totalChapters: Math.max(1, st.totalChapters || 1),
      title: st.chapterTitle || ''
    };
  }
  if (st.type === 'comic') {
    const chIdx = mediaFindComicChapterIdx(st, st.currentPage || 0);
    const grp = st.chapters?.[chIdx] || { title: st.filename || '正篇', startIndex: 0, count: st.totalPages || 0 };
    const count = Math.max(1, grp.count || st.totalPages || 1);
    const localIdx = Math.max(0, Math.min(count - 1, (st.currentPage || 0) - (grp.startIndex || 0)));
    return {
      start: grp.startIndex || 0,
      count,
      localIdx,
      chIdx,
      totalChapters: Math.max(1, st.chapters?.length || 1),
      title: grp.title || ''
    };
  }
  return { start: 0, count: 0, localIdx: 0, chIdx: 0, totalChapters: 1, title: '' };
}

function mediaChapterPercent(st = mediaState.value) {
  if (!st) return 0;
  if (st.type === 'pdf') return mediaWholeBookPercent();
  const bnd = mediaChapterBounds(st);
  if (!bnd.count) return 0;
  return Math.min(100, Math.max(0, ((bnd.localIdx + 1) / bnd.count) * 100));
}

function mediaSaveProgress() {
  const st = mediaState.value;
  if (!st || !s.value || !Kt) return;
  const bookPct = mediaWholeBookPercent();
  const chPct = mediaChapterPercent(st);
  // Top reading progress bar reflects CURRENT CHAPTER progress in comic mode!
  const displayPct = (st.type === 'comic' || st.type === 'online-comic') ? chPct : bookPct;
  U.value = displayPct;
  if (typeof readerProgressExact !== 'undefined') {
    readerProgressExact = { chapter: chPct, book: bookPct };
  }
  if (typeof readerProgress !== 'undefined') {
    readerProgress.value = { chapter: Math.round(chPct), book: Math.round(bookPct) };
  }
  if (st.type === 'pdf') {
    If(Kt, {
      chapterIndex: 0,
      scrollTop: 0,
      percent: bookPct,
      bookPercent: bookPct,
      chapterPercent: bookPct,
      pdfPage: Math.max(1, Number(st.currentPage) || 1),
      infinite: false
    });
  } else if (st.type === 'comic') {
    const chIdx = mediaFindComicChapterIdx(st, st.currentPage);
    If(Kt, {
      chapterIndex: chIdx,
      scrollTop: 0,
      percent: bookPct,
      bookPercent: bookPct,
      chapterPercent: chPct,
      comicPage: Math.max(0, Number(st.currentPage) || 0),
      infinite: false
    });
  } else if (st.type === 'online-comic') {
    If(Kt, {
      chapterIndex: Math.max(0, Number(st.chapterIndex) || 0),
      scrollTop: 0,
      percent: bookPct,
      bookPercent: bookPct,
      chapterPercent: chPct,
      comicPage: Math.max(0, Number(st.currentPage) || 0),
      infinite: false
    });
  }
}

function mediaCloseSession() {
  const prev = mediaState.value;
  mediaOnlineLoadTicket++;
  mediaState.value = null;
  mediaClearBlobCache(false);
  if (typeof H !== 'undefined') H.value = false;
  if (typeof zo === 'function') zo();
  if (prev?.type === 'online-comic' && prev.bookId && mediaGetComicCacheConfig().autoReleaseOnExit) {
    C('comic_release_temp_images', { bookId: prev.bookId, keepUrls: null }).catch(() => {});
  }
}

function mediaFindComicChapterIdx(st, pageIdx) {
  const list = st?.chapters || [];
  let found = 0;
  for (let k = 0; k < list.length; k++) {
    if (pageIdx >= list[k].startIndex) found = k;
    else break;
  }
  return found;
}

/* ==========================================================================
   WebView & System Browser Open for Online Comic Chapters
   ========================================================================== */

function mediaCurrentComicOriginUrl() {
  const st = mediaState.value;
  const sess = onlineSession.value;
  if (!st || st.type !== 'online-comic' || !sess) return '';
  const chMeta = sess.chapters?.[st.chapterIndex];
  const raw = (chMeta?.url || st.chapterUrl || sess.activeSource?.bookSourceUrl || '').trim();
  const clean = raw.split(',{')[0].split('@Header:')[0].split('@header:')[0].trim();
  return /^https?:\/\//i.test(clean) ? clean : (sess.activeSource?.bookSourceUrl || '');
}

async function mediaOpenComicInWebView() {
  const url = mediaCurrentComicOriginUrl();
  const st = mediaState.value;
  if (!url) { F('当前漫画没有可打开的原网页地址'); return; }
  try {
    await C('legado_open_login_window', {
      url,
      title: `WebView 查看 · ${st?.name || '在线漫画'} · ${st?.chapterTitle || ''}`
    });
    F('已在内置 WebView 打开原网页（关闭窗口会自动同步 Cookie）');
  } catch (err) {
    F('WebView 打开失败：' + (err?.message || err));
  }
}

async function mediaOpenComicInBrowser() {
  const url = mediaCurrentComicOriginUrl();
  if (!url) { F('当前漫画没有可打开的原网页地址'); return; }
  try {
    const opened = await C('open_url_in_browser', { url });
    if (opened === false) {
      window.open(url, '_blank', 'noopener');
    }
  } catch (err) {
    try { window.open(url, '_blank', 'noopener'); }
    catch { F('浏览器打开失败：' + (err?.message || err)); }
  }
}

/* ==========================================================================
   Open Local PDF & Local CBZ / ZIP Comic Archives
   ========================================================================== */

async function openLocalPdfBook(path, opening = null) {
  const info = await C('media_open_pdf', { path });
  if (!info?.streamUrl) throw Error('无法初始化 PDF 流式视图');
  const key = Wl(info.filepath, info.size);
  const saved = kf(key) || {};
  const initPage = Math.max(1, info.pageCount ? Math.min(info.pageCount, Number(saved.pdfPage) || 1) : (Number(saved.pdfPage) || 1));

  mediaState.value = {
    type: 'pdf',
    filepath: info.filepath,
    filename: info.filename,
    size: info.size,
    streamUrl: info.streamUrl,
    pageCount: info.pageCount || 0,
    currentPage: initPage,
    pageInput: String(initPage),
    nightInvert: localStorage.getItem('xiyue_pdf_invert') === 'true',
    reloadNonce: 0
  };

  const payload = {
    filepath: info.filepath,
    filename: info.filename,
    size: info.size,
    lastModified: info.lastModified,
    format: 'pdf',
    encoding: 'PDF',
    mediaType: 'pdf',
    chapters: [{ title: info.filename.replace(/\.pdf$/i, ''), content: '' }]
  };
  advBaseZn(payload, opening);
  Pt(() => {
    mediaSaveProgress();
    if (typeof v11HideGuards === 'function') v11HideGuards();
  });
}

async function openLocalComicBook(path, opening = null) {
  const info = await C('media_open_comic_archive', { path });
  if (!info?.totalPages) throw Error('漫画压缩包中没有可显示的图片');

  if (info.coverFile && info.coverDataUri && typeof shelfSetCoverUri === 'function') {
    shelfSetCoverUri('file:' + info.coverFile, info.coverDataUri);
    shelfSetCoverUri(info.filepath, info.coverDataUri);
    shelfPatchBookMeta(info.filepath, { coverFile: info.coverFile }).catch(() => {});
  }

  const key = Wl(info.filepath, info.size);
  const saved = kf(key) || {};
  const initPage = Math.max(0, Math.min(info.totalPages - 1, Number(saved.comicPage) || 0));
  const prefs = mediaGetSavedComicPrefs();

  mediaState.value = {
    type: 'comic',
    filepath: info.filepath,
    filename: info.filename,
    size: info.size,
    streamBase: info.streamBase,
    totalPages: info.totalPages,
    chapters: info.chapters || [{ title: '正篇', startIndex: 0, count: info.totalPages }],
    currentPage: initPage,
    ...prefs
  };

  const tocChapters = (info.chapters || []).map(ch => ({
    title: `${ch.title} (${ch.count} 页)`,
    startIndex: ch.startIndex,
    count: ch.count,
    content: ''
  }));

  const payload = {
    filepath: info.filepath,
    filename: info.filename,
    size: info.size,
    lastModified: info.lastModified,
    format: 'cbz',
    encoding: 'COMIC',
    mediaType: 'comic',
    chapters: tocChapters.length ? tocChapters : [{ title: info.filename, startIndex: 0, count: info.totalPages, content: '' }]
  };
  advBaseZn(payload, opening);
  l.value = mediaFindComicChapterIdx(mediaState.value, initPage);
  Pt(() => {
    mediaSaveProgress();
    if (mediaIsStripMode(prefs.mode) && initPage > 0) mediaScrollToStripPage(initPage);
    if (typeof v11HideGuards === 'function') v11HideGuards();
  });
}

/* ==========================================================================
   Online Legado Comic (bookSourceType === 2) Loader & Progressive Image Proxy
   ========================================================================== */

async function mediaLoadOnlineComicChapter(chapterIdx, forceRefresh = false, startAtEnd = false) {
  const sess = onlineSession.value;
  if (!sess || !s.value || s.value.filepath !== sess.filepath) return;
  if (chapterIdx < 0 || chapterIdx >= sess.chapters.length) return;
  const ticket = ++mediaOnlineLoadTicket;
  const chMeta = sess.chapters[chapterIdx];
  const prefs = mediaGetSavedComicPrefs();
  const prev = mediaState.value;

  mediaClearBlobCache(false);

  mediaState.value = {
    type: 'online-comic',
    bookId: sess.bookId,
    filepath: sess.filepath,
    name: sess.name,
    chapterIndex: chapterIdx,
    chapterTitle: chMeta.title,
    chapterUrl: chMeta.url || '',
    totalChapters: sess.chapters.length,
    rawUrls: [],
    resolvedUrls: {},
    failedUrls: {},
    loading: true,
    error: '',
    currentPage: 0,
    mode: prev?.mode || prefs.mode,
    scaleType: prev?.scaleType || prefs.scaleType,
    bgMode: prev?.bgMode || prefs.bgMode,
    webtoonPadding: prev?.webtoonPadding ?? prefs.webtoonPadding,
    coverOffset: prev?.coverOffset ?? prefs.coverOffset,
    zoom: prev?.zoom || prefs.zoom,
    rtl: prev?.rtl ?? prefs.rtl,
    invert: prev?.invert ?? prefs.invert,
    brightness: prev?.brightness ?? prefs.brightness,
    rotate: prev?.rotate ?? 0,
    settingsOpen: false,
    actionsMenuOpen: false,
    retryingMap: {}
  };
  l.value = chapterIdx;
  if (b.value) b.value.scrollTop = 0;

  onlineLoadingMap.value = { ...onlineLoadingMap.value, [chapterIdx]: true };
  try {
    const res = await C('online_fetch_and_cache_chapter', {
      bookId: sess.bookId,
      index: chapterIdx,
      source: sess.activeSource,
      chapterUrl: chMeta.url,
      forceRefresh
    });
    if (ticket !== mediaOnlineLoadTicket || !mediaState.value || mediaState.value.bookId !== sess.bookId) return;
    const rawText = String(res?.text || '');
    const urls = rawText
      .replace(/^__COMIC_IMAGES__\s*\n?/, '')
      .split('\n')
      .map(x => x.trim())
      .filter(x => x.startsWith('http://') || x.startsWith('https://') || x.startsWith('data:image/'));

    if (!urls.length) {
      mediaState.value = {
        ...mediaState.value,
        loading: false,
        error: '本章未解析到漫画图片，可点击「WebView 打开」查看原站或点击工具栏「换源」重试。'
      };
      return;
    }

    // Auto-release previous chapter's un-saved temp comic images so disk stays lean!
    const cacheCfg = mediaGetComicCacheConfig();
    if (cacheCfg.autoReleaseOnChapter) {
      C('comic_release_temp_images', { bookId: sess.bookId, keepUrls: urls }).catch(() => {});
    }

    onlineCachedMap.value = { ...onlineCachedMap.value, [chapterIdx]: true };
    sess.cachedCount = Math.max(res?.cachedCount ?? 0, Object.keys(onlineCachedMap.value).length);
    onlineSession.value = { ...sess };

    const initPage = startAtEnd ? Math.max(0, urls.length - 1) : 0;
    mediaState.value = {
      ...mediaState.value,
      rawUrls: urls,
      resolvedUrls: {},
      failedUrls: {},
      loading: false,
      error: '',
      currentPage: initPage
    };
    mediaSaveProgress();
    if (startAtEnd && mediaIsStripMode(mediaState.value.mode)) {
      Pt(() => mediaScrollToStripPage(initPage));
    }

    // Progressive 6-worker concurrent proxy fetch with automatic backoff retry (up to 2 retries)
    let cursor = 0;
    const workerCount = Math.min(6, urls.length);
    const runWorker = async () => {
      while (cursor < urls.length) {
        if (ticket !== mediaOnlineLoadTicket) return;
        const idx = cursor++;
        const imgUrl = urls[idx];
        await mediaFetchSingleOnlineComicImage(sess, chMeta, idx, imgUrl, ticket, forceRefresh, 2);
      }
    };
    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  } catch (err) {
    if (ticket !== mediaOnlineLoadTicket || !mediaState.value) return;
    mediaState.value = {
      ...mediaState.value,
      loading: false,
      error: '漫画章节加载失败：' + (err?.message || err)
    };
  } finally {
    if (onlineLoadingMap.value[chapterIdx]) {
      const next = { ...onlineLoadingMap.value };
      delete next[chapterIdx];
      onlineLoadingMap.value = next;
    }
  }
}

async function mediaFetchSingleOnlineComicImage(sess, chMeta, idx, imgUrl, ticket, forceRefresh = false, maxAutoRetries = 2) {
  const maxCacheMb = mediaGetComicCacheConfig().maxTempMb;
  let lastErr = null;
  for (let attempt = 0; attempt <= maxAutoRetries; attempt++) {
    if (ticket !== mediaOnlineLoadTicket || !mediaState.value) return false;
    try {
      const localUrl = imgUrl.startsWith('data:image/') ? imgUrl : await C('comic_fetch_remote_image', {
        bookId: sess.bookId,
        url: imgUrl,
        referer: chMeta?.url || sess.activeSource?.bookSourceUrl || null,
        source: sess.activeSource,
        forceRefresh: forceRefresh || attempt > 0,
        maxCacheMb
      });
      if (ticket !== mediaOnlineLoadTicket || !mediaState.value) return false;
      const finalUrl = await mediaProcessComicImageUrl(localUrl, { bookId: sess.bookId, pageIndex: idx, rawUrl: imgUrl });
      if (ticket !== mediaOnlineLoadTicket || !mediaState.value) return false;
      const nextFail = { ...(mediaState.value.failedUrls || {}) };
      delete nextFail[idx];
      const nextRetry = { ...(mediaState.value.retryingMap || {}) };
      delete nextRetry[idx];
      mediaState.value = {
        ...mediaState.value,
        resolvedUrls: { ...(mediaState.value.resolvedUrls || {}), [idx]: finalUrl },
        failedUrls: nextFail,
        retryingMap: nextRetry
      };
      return true;
    } catch (err) {
      lastErr = err;
      if (attempt < maxAutoRetries) {
        const delayMs = attempt === 0 ? 550 : 1300;
        await new Promise(r => setTimeout(r, delayMs));
      }
    }
  }
  if (ticket !== mediaOnlineLoadTicket || !mediaState.value) return false;
  const nextRetry = { ...(mediaState.value.retryingMap || {}) };
  delete nextRetry[idx];
  mediaState.value = {
    ...mediaState.value,
    failedUrls: { ...(mediaState.value.failedUrls || {}), [idx]: String(lastErr?.message || lastErr || '加载失败') },
    retryingMap: nextRetry
  };
  return false;
}

async function mediaRetryOnlineComicImage(idx) {
  const st = mediaState.value;
  const sess = onlineSession.value;
  if (!st || st.type !== 'online-comic' || !sess) return;
  const imgUrl = st.rawUrls?.[idx];
  if (!imgUrl) return;
  const ticket = mediaOnlineLoadTicket;
  const nextFail = { ...(st.failedUrls || {}) };
  delete nextFail[idx];
  const nextResolved = { ...(st.resolvedUrls || {}) };
  delete nextResolved[idx];
  mediaState.value = {
    ...st,
    resolvedUrls: nextResolved,
    failedUrls: nextFail,
    retryingMap: { ...(st.retryingMap || {}), [idx]: true }
  };
  const chMeta = sess.chapters[st.chapterIndex];
  await mediaFetchSingleOnlineComicImage(sess, chMeta, idx, imgUrl, ticket, true, 1);
}

async function mediaRetryAllFailedComicImages() {
  const st = mediaState.value;
  if (!st || st.type !== 'online-comic') return;
  const failedIndices = Object.keys(st.failedUrls || {}).map(Number).filter(n => Number.isFinite(n));
  if (!failedIndices.length) return;
  F(`正在重试 ${failedIndices.length} 张加载失败的漫画图片…`);
  let cursor = 0;
  const workers = Math.min(4, failedIndices.length);
  await Promise.all(Array.from({ length: workers }, async () => {
    while (cursor < failedIndices.length) {
      const idx = failedIndices[cursor++];
      await mediaRetryOnlineComicImage(idx);
    }
  }));
}

function mediaMarkComicImageDecodeError(idx) {
  const st = mediaState.value;
  if (!st || st.type !== 'online-comic') return;
  const nextResolved = { ...(st.resolvedUrls || {}) };
  delete nextResolved[idx];
  mediaState.value = {
    ...st,
    resolvedUrls: nextResolved,
    failedUrls: { ...(st.failedUrls || {}), [idx]: '图片解码失败（文件可能不完整，点击重试）' }
  };
}

/* ==========================================================================
   Navigation, Jump, Double-Page Spread Pairing, Wheel & Keyboard Handling
   ========================================================================== */

function mediaPdfJump(page) {
  const st = mediaState.value;
  if (!st || st.type !== 'pdf') return;
  const clamped = st.pageCount > 0 ? Math.max(1, Math.min(st.pageCount, Math.round(page))) : Math.max(1, Math.round(page));
  mediaState.value = {
    ...st,
    currentPage: clamped,
    pageInput: String(clamped),
    reloadNonce: st.reloadNonce + 1
  };
  mediaSaveProgress();
}

function mediaTogglePdfInvert() {
  const st = mediaState.value;
  if (!st || st.type !== 'pdf') return;
  const next = !st.nightInvert;
  localStorage.setItem('xiyue_pdf_invert', String(next));
  mediaState.value = { ...st, nightInvert: next };
}

function mediaComicTotalPages(st = mediaState.value) {
  if (!st) return 0;
  return st.type === 'comic' ? (st.totalPages || 0) : (st.rawUrls?.length || 0);
}

function mediaComputeSpreadPair(st, cur, total) {
  if (!mediaIsDoubleMode(st.mode) || total <= 1) return [cur];
  const offset = st.coverOffset !== false ? 1 : 0;
  if (offset && cur === 0) return [0];
  let first = cur;
  if (offset) {
    first = cur % 2 === 1 ? cur : Math.max(1, cur - 1);
  } else {
    first = cur % 2 === 0 ? cur : cur - 1;
  }
  const second = first + 1;
  if (second < total) {
    return mediaIsRtlMode(st.mode) ? [second, first] : [first, second];
  }
  return [first];
}

function mediaComicSetPage(targetIdx) {
  const st = mediaState.value;
  if (!st || (st.type !== 'comic' && st.type !== 'online-comic')) return;
  const total = mediaComicTotalPages(st);
  if (total <= 0) return;
  const clamped = Math.max(0, Math.min(total - 1, Math.round(targetIdx)));
  mediaState.value = { ...st, currentPage: clamped };
  if (st.type === 'comic') {
    l.value = mediaFindComicChapterIdx(st, clamped);
  }
  mediaSaveProgress();
  if (mediaIsStripMode(st.mode)) {
    Pt(() => mediaScrollToStripPage(clamped));
  } else if (b.value) {
    b.value.scrollTop = 0;
  }
}

function mediaScrollToStripPage(pageIdx) {
  const box = b.value;
  if (!box) return;
  const target = box.querySelector(`[data-comic-page="${pageIdx}"]`);
  if (target) target.scrollIntoView({ behavior: 'auto', block: 'start' });
}

function mediaFitLongPage(event) {
  const img = event.currentTarget;
  img.classList.toggle('is-long-page', img.naturalWidth > 0 && img.naturalHeight >= img.naturalWidth * 2.2);
}

function mediaComicStep(delta, forcePage = false) {
  const st = mediaState.value;
  if (!st) return false;
  if (st.type === 'pdf') {
    mediaPdfJump((st.currentPage || 1) + delta);
    return true;
  }
  if (st.type !== 'comic' && st.type !== 'online-comic') return false;
  if (mediaIsStripMode(st.mode)) {
    const box = b.value;
    if (box) {
      if (delta > 0 && box.scrollTop >= box.scrollHeight - box.clientHeight - 4 && st.type === 'online-comic' && st.chapterIndex < st.totalChapters - 1) {
        mediaLoadOnlineComicChapter(st.chapterIndex + 1, false, false);
        return true;
      }
      box.scrollBy({ top: delta * box.clientHeight * 0.85, behavior: 'smooth' });
    }
    return true;
  }
  const box = b.value;
  if (!forcePage && box?.querySelector('.media-comic-img-fit.is-long-page')) {
    const left = delta > 0 ? box.scrollHeight - box.clientHeight - box.scrollTop : box.scrollTop;
    if (left > 2) {
      const bar = box.querySelector('.mihon-top-hud')?.offsetHeight || 0;
      box.scrollBy({ top: delta * Math.max(40, (box.clientHeight - bar) * 0.85), behavior: 'smooth' });
      return true;
    }
  }
  const total = mediaComicTotalPages(st);
  let next;
  if (mediaIsDoubleMode(st.mode)) {
    const pair = mediaComputeSpreadPair(st, st.currentPage, total);
    const minP = Math.min(...pair);
    const maxP = Math.max(...pair);
    next = delta > 0 ? maxP + 1 : minP - 1;
  } else {
    next = st.currentPage + delta;
  }
  if (next >= 0 && next < total) {
    mediaComicSetPage(next);
    return true;
  }
  if (st.type === 'online-comic') {
    if (delta > 0 && st.chapterIndex < st.totalChapters - 1) {
      mediaLoadOnlineComicChapter(st.chapterIndex + 1, false, false);
      return true;
    }
    if (delta < 0 && st.chapterIndex > 0) {
      mediaLoadOnlineComicChapter(st.chapterIndex - 1, false, true);
      return true;
    }
  }
  F(delta > 0 ? '已到最后一页' : '已是第一页');
  return true;
}

function mediaJumpChapter(chIdx) {
  const st = mediaState.value;
  if (!st) return false;
  if (st.type === 'comic') {
    const grp = st.chapters?.[chIdx];
    if (grp) {
      l.value = chIdx;
      mediaComicSetPage(grp.startIndex);
    }
    return true;
  }
  if (st.type === 'online-comic') {
    mediaLoadOnlineComicChapter(chIdx);
    return true;
  }
  if (st.type === 'pdf') return true;
  return false;
}

function mediaSeekPercent(pct) {
  const st = mediaState.value;
  if (!st) return false;
  const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
  if (st.type === 'pdf') {
    if (st.pageCount > 0) {
      mediaPdfJump(Math.max(1, Math.round((clamped / 100) * st.pageCount)));
    }
    return true;
  }
  // Comic progress bar seeks WITHIN CURRENT CHAPTER!
  const bnd = mediaChapterBounds(st);
  if (bnd.count > 0) {
    const targetLocal = Math.min(bnd.count - 1, Math.floor((clamped / 100) * bnd.count));
    mediaComicSetPage(bnd.start + targetLocal);
    return true;
  }
  return false;
}

function mediaHandleStripScroll() {
  const st = mediaState.value;
  if (!st || (st.type !== 'comic' && st.type !== 'online-comic') || !mediaIsStripMode(st.mode)) return;
  if (mediaStripScrollRaf) return;
  mediaStripScrollRaf = requestAnimationFrame(() => {
    mediaStripScrollRaf = 0;
    const box = b.value;
    if (!box || !mediaState.value) return;
    const boxRect = box.getBoundingClientRect();
    const midY = boxRect.top + boxRect.height * 0.32;
    const nodes = box.querySelectorAll('[data-comic-page]');
    let active = mediaState.value.currentPage || 0;
    for (const el of nodes) {
      const r = el.getBoundingClientRect();
      if (r.top <= midY && r.bottom >= boxRect.top) {
        active = Number(el.dataset.comicPage) || 0;
      }
    }
    if (active !== mediaState.value.currentPage) {
      mediaState.value = { ...mediaState.value, currentPage: active };
      if (mediaState.value.type === 'comic') {
        l.value = mediaFindComicChapterIdx(mediaState.value, active);
      }
      mediaSaveProgress();
    }
  });
}

function mediaHandlePagedWheel(event) {
  const st = mediaState.value;
  if (!st || (st.type !== 'comic' && st.type !== 'online-comic') || mediaIsStripMode(st.mode)) return;
  if (st.settingsOpen) return;
  const box = b.value;
  if (box && box.scrollHeight > box.clientHeight + 6) {
    const atTop = box.scrollTop <= 2;
    const atBot = box.scrollTop >= box.scrollHeight - box.clientHeight - 2;
    if ((event.deltaY > 0 && !atBot) || (event.deltaY < 0 && !atTop)) return;
  }
  if (Math.abs(event.deltaY) < 10) return;
  event.preventDefault();
  const now = Date.now();
  if (now < mediaWheelCoolUntil) return;
  mediaWheelCoolUntil = now + 220;
  mediaComicStep(event.deltaY > 0 ? 1 : -1, true);
}

function mediaSetComicImmersive(immersive) {
  const st = mediaState.value;
  if (!st || (st.type !== 'comic' && st.type !== 'online-comic')) return;
  if (typeof zo === 'function') zo();
  const nextHidden = !!immersive;
  if (typeof H !== 'undefined') H.value = nextHidden;
  if (nextHidden && (st.settingsOpen || st.actionsMenuOpen)) {
    mediaState.value = { ...st, settingsOpen: false, actionsMenuOpen: false };
  }
}

function mediaToggleComicHud() {
  const currentlyHidden = typeof H !== 'undefined' ? !!H.value : false;
  mediaSetComicImmersive(!currentlyHidden);
}

document.addEventListener('pointerdown', event => {
  const st = mediaState.value;
  if (!st?.actionsMenuOpen) return;
  if (event.target instanceof Element && event.target.closest('.mihon-menu-wrap')) return;
  mediaState.value = { ...st, actionsMenuOpen: false };
}, true);

document.addEventListener('keydown', event => {
  const st = mediaState.value;
  if (!st || !s.value || !isMediaReaderBook(s.value)) return;
  if (event.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName)) return;
  if (st.type !== 'comic' && st.type !== 'online-comic') return;
  const isRtl = mediaIsRtlMode(st.mode);
  const isStrip = mediaIsStripMode(st.mode);
  if (event.key === 'ArrowRight' || event.key === 'PageDown') {
    event.preventDefault();
    mediaComicStep(isRtl && !isStrip ? -1 : 1);
  } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
    event.preventDefault();
    mediaComicStep(isRtl && !isStrip ? 1 : -1);
  } else if (event.key === ' ') {
    event.preventDefault();
    mediaComicStep(event.shiftKey ? -1 : 1);
  } else if (event.key === 'h' || event.key === 'H') {
    event.preventDefault();
    mediaToggleComicHud();
  }
});

/* ==========================================================================
   Renderer: PDF Viewer & Mihon-Inspired Comic Viewer
   ========================================================================== */

function mediaPageSrc(st, idx) {
  if (st.type === 'comic') return `${st.streamBase}/${idx}`;
  if (st.type === 'online-comic') return st.resolvedUrls?.[idx] || '';
  return '';
}

function renderMediaReaderView() {
  const st = mediaState.value;
  if (!st) return ce('', true);

  if (st.type === 'pdf') {
    const src = `${st.streamUrl}?r=${st.reloadNonce}#page=${st.currentPage}&view=FitH`;
    return (R(), O('div', { class: 'media-reader-root media-pdf-root' }, [
      c('div', { class: 'media-control-bar' }, [
        c('span', { class: 'media-badge' }, 'PDF'),
        c('div', { class: 'media-ctrl-group' }, [
          c('button', {
            type: 'button', class: 'media-btn', disabled: st.currentPage <= 1,
            onClick: () => mediaPdfJump(st.currentPage - 1)
          }, '上一页'),
          c('span', { class: 'media-page-jump' }, [
            '第',
            c('input', {
              type: 'number',
              min: 1,
              max: st.pageCount || 99999,
              class: 'media-page-input',
              'aria-label': 'PDF 页码',
              value: st.pageInput,
              onInput: e => { mediaState.value = { ...st, pageInput: e.target.value }; },
              onKeydown: e => { if (e.key === 'Enter') mediaPdfJump(Number(st.pageInput) || 1); },
              onBlur: () => {
                const n = Number(st.pageInput);
                if (n && n !== st.currentPage) mediaPdfJump(n);
              }
            }),
            st.pageCount ? `/ ${st.pageCount} 页` : '页'
          ]),
          c('button', {
            type: 'button', class: 'media-btn', disabled: st.pageCount > 0 && st.currentPage >= st.pageCount,
            onClick: () => mediaPdfJump(st.currentPage + 1)
          }, '下一页')
        ]),
        c('div', { class: 'media-ctrl-group' }, [
          c('button', {
            type: 'button',
            class: ue(['media-btn', { active: st.nightInvert }]),
            onClick: mediaTogglePdfInvert
          }, st.nightInvert ? '夜间反色：开' : '夜间反色'),
          c('button', {
            type: 'button',
            class: 'media-btn',
            onClick: () => mediaPdfJump(st.currentPage)
          }, '适应宽度')
        ])
      ]),
      c('iframe', {
        key: `${st.streamUrl}|${st.reloadNonce}`,
        class: ue(['media-pdf-frame', { 'is-inverted': st.nightInvert }]),
        src,
        title: st.filename
      })
    ], -2));
  }

  // Mihon-Inspired Local & Online Comic Viewer
  const isOnline = st.type === 'online-comic';
  const total = mediaComicTotalPages(st);
  const cur = Math.max(0, Math.min(Math.max(0, total - 1), st.currentPage || 0));
  const bnd = mediaChapterBounds(st);
  const isStrip = mediaIsStripMode(st.mode);
  const isDouble = mediaIsDoubleMode(st.mode);
  const isRtl = mediaIsRtlMode(st.mode);
  const scaleType = st.scaleType || 'fit-screen';
  const bgMode = st.bgMode || 'theme';
  // Unified with global toolbar visibility H.value: hiding toolbar & comic immersive mode share one state!
  const hudVisible = !(typeof H !== 'undefined' && H.value);
  const failedCount = isOnline ? Object.keys(st.failedUrls || {}).length : 0;
  const brightness = st.brightness || 100;
  const rotate = st.rotate || 0;
  const modeLabel = (mediaComicModeDefs.find(([id]) => id === st.mode) || ['', '条漫'])[1];
  const imgFilter = [
    st.invert ? 'invert(0.9) hue-rotate(180deg)' : '',
    brightness !== 100 ? `brightness(${brightness}%)` : ''
  ].filter(Boolean).join(' ') || 'none';
  const imgStyle = {
    filter: imgFilter,
    transform: rotate ? `rotate(${rotate}deg)` : ''
  };
  const cacheCfg = mediaGetComicCacheConfig();

  // Top Mihon HUD Bar
  const topHud = c('div', { class: ue(['mihon-top-hud', { 'is-hidden': !hudVisible }]) }, [
    c('div', { class: 'mihon-hud-left' }, [
      c('span', { class: 'media-badge is-comic' }, isOnline ? '在线漫画' : '本地漫画'),
      c('span', { class: 'mihon-ch-title', title: bnd.title }, bnd.title || st.name || st.filename),
      c('span', { class: 'mihon-mode-pill' }, modeLabel)
    ]),
    c('div', { class: 'mihon-hud-actions' }, [
      failedCount > 0 ? c('button', {
        type: 'button',
        class: 'media-btn is-retry-warn',
        title: '批量重新拉取当前章节所有加载失败的漫画图片',
        onClick: mediaRetryAllFailedComicImages
      }, `重试失败页 (${failedCount})`) : null,
      isOnline ? c('div', { class: 'mihon-menu-wrap' }, [
        c('button', {
          type: 'button',
          class: ue(['media-btn', { active: !!st.actionsMenuOpen }]),
          'aria-haspopup': 'menu',
          'aria-expanded': String(!!st.actionsMenuOpen),
          title: '章节操作：WebView 打开 / 浏览器打开 / 重拉本话',
          onClick: e => {
            e.stopPropagation();
            if (typeof zo === 'function') zo();
            mediaState.value = { ...st, actionsMenuOpen: !st.actionsMenuOpen, settingsOpen: false };
          }
        }, '更多操作 ▾'),
        st.actionsMenuOpen ? c('div', { class: 'mihon-action-menu', role: 'menu' }, [
          c('button', {
            type: 'button', class: 'mihon-action-item', role: 'menuitem',
            onClick: () => {
              mediaState.value = { ...st, actionsMenuOpen: false };
              mediaOpenComicInWebView();
            }
          }, [
            c('span', { class: 'mihon-action-title' }, 'WebView 打开'),
            c('span', { class: 'mihon-action-sub' }, '内置窗口查看原页并自动同步 Cookie')
          ]),
          c('button', {
            type: 'button', class: 'mihon-action-item', role: 'menuitem',
            onClick: () => {
              mediaState.value = { ...st, actionsMenuOpen: false };
              mediaOpenComicInBrowser();
            }
          }, [
            c('span', { class: 'mihon-action-title' }, '浏览器打开'),
            c('span', { class: 'mihon-action-sub' }, '在系统默认浏览器中打开本章链接')
          ]),
          c('button', {
            type: 'button', class: 'mihon-action-item', role: 'menuitem',
            onClick: () => {
              mediaState.value = { ...st, actionsMenuOpen: false };
              mediaLoadOnlineComicChapter(st.chapterIndex, true);
            }
          }, [
            c('span', { class: 'mihon-action-title' }, '重拉本话'),
            c('span', { class: 'mihon-action-sub' }, '跳过缓存重新抓取本话图集与图片')
          ])
        ]) : null
      ]) : null,
      c('button', {
        type: 'button',
        class: ue(['media-btn', { active: !!st.settingsOpen }]),
        title: '打开 Mihon 风格漫画阅读设置（翻页模式 / 图片格式 / 背景 / 滤镜 / 缓存）',
        onClick: () => {
          if (typeof zo === 'function') zo();
          if (typeof H !== 'undefined') H.value = false;
          mediaState.value = { ...st, settingsOpen: !st.settingsOpen, actionsMenuOpen: false };
        }
      }, '⚙ 阅读设置'),
      c('button', {
        type: 'button',
        class: 'media-btn',
        title: '一键隐藏顶部工具栏与漫画菜单进入沉浸模式（快捷键 H 或点击画面中央恢复）',
        onClick: () => mediaSetComicImmersive(true)
      }, '沉浸隐藏')
    ])
  ]);

  // Mihon Floating Reader Settings Drawer
  const settingsDrawer = st.settingsOpen ? c('div', {
    class: 'mihon-settings-backdrop',
    onClick: e => { if (e.target === e.currentTarget) mediaState.value = { ...st, settingsOpen: false }; }
  }, [
    c('section', { class: 'mihon-settings-sheet', role: 'dialog', 'aria-label': '漫画阅读设置' }, [
      c('header', { class: 'mihon-sheet-head' }, [
        c('strong', null, '漫画阅读设置（Mihon 排版与缓存）'),
        c('button', { type: 'button', class: 'media-btn', onClick: () => { mediaState.value = { ...st, settingsOpen: false }; } }, '完成')
      ]),
      c('div', { class: 'mihon-sheet-body' }, [
        c('div', { class: 'mihon-sheet-group' }, [
          c('span', { class: 'mihon-sheet-label' }, '翻页与阅读模式（各模式窗口大小独立记忆）'),
          c('div', { class: 'mihon-chip-grid' }, mediaComicModeDefs.map(([id, label]) =>
            c('button', {
              key: id, type: 'button',
              class: ue(['media-btn', { active: st.mode === id }]),
              onClick: () => mediaSetComicPref({ mode: id })
            }, label)
          ))
        ]),
        c('div', { class: 'mihon-sheet-group' }, [
          c('span', { class: 'mihon-sheet-label' }, '图片格式与缩放适配'),
          c('div', { class: 'mihon-chip-row' }, mediaComicScaleDefs.map(([id, label]) =>
            c('button', {
              key: id, type: 'button',
              class: ue(['media-btn', { active: scaleType === id }]),
              onClick: () => mediaSetComicPref({ scaleType: id })
            }, label)
          )),
          c('div', { class: 'mihon-slider-row' }, [
            c('span', null, `缩放比例：${st.zoom}%`),
            c('input', {
              type: 'range', min: 40, max: 200, step: 4, value: st.zoom,
              onInput: e => mediaSetComicPref({ zoom: Number(e.target.value) })
            }),
            c('button', { type: 'button', class: 'media-btn', onClick: () => mediaSetComicPref({ zoom: 100 }) }, '100%')
          ])
        ]),
        isStrip ? c('div', { class: 'mihon-sheet-group' }, [
          c('span', { class: 'mihon-sheet-label' }, `条漫左右留白边距：${st.webtoonPadding || 0}%`),
          c('div', { class: 'mihon-chip-row' }, [0, 5, 10, 15, 20].map(pad =>
            c('button', {
              key: pad, type: 'button',
              class: ue(['media-btn', { active: (st.webtoonPadding || 0) === pad }]),
              onClick: () => mediaSetComicPref({ webtoonPadding: pad })
            }, pad === 0 ? '无边距' : `${pad}%`)
          ))
        ]) : null,
        isDouble ? c('div', { class: 'mihon-sheet-group' }, [
          c('label', { class: 'mihon-check-row' }, [
            c('input', {
              type: 'checkbox',
              checked: st.coverOffset !== false,
              onChange: e => mediaSetComicPref({ coverOffset: e.target.checked })
            }),
            c('span', null, '双页首图单独成页（封面偏移，日漫跨页对齐）')
          ])
        ]) : null,
        c('div', { class: 'mihon-sheet-group' }, [
          c('span', { class: 'mihon-sheet-label' }, '画布背景色与图像滤镜'),
          c('div', { class: 'mihon-chip-row' }, [
            ...mediaComicBgDefs.map(([id, label]) =>
              c('button', {
                key: id, type: 'button',
                class: ue(['media-btn', { active: bgMode === id }]),
                onClick: () => mediaSetComicPref({ bgMode: id })
              }, label)
            ),
            c('button', {
              type: 'button',
              class: ue(['media-btn', { active: !!st.invert }]),
              onClick: () => mediaSetComicPref({ invert: !st.invert })
            }, st.invert ? '反色：开' : '夜间反色'),
            c('button', {
              type: 'button',
              class: ue(['media-btn', { active: rotate !== 0 }]),
              onClick: () => mediaSetComicPref({ rotate: (rotate + 90) % 360 })
            }, rotate ? `旋转 ${rotate}°` : '旋转 90°')
          ]),
          c('div', { class: 'mihon-slider-row' }, [
            c('span', null, `图片亮度：${brightness}%`),
            c('input', {
              type: 'range', min: 50, max: 140, step: 5, value: brightness,
              onInput: e => mediaSetComicPref({ brightness: Number(e.target.value) })
            }),
            c('button', { type: 'button', class: 'media-btn', onClick: () => mediaSetComicPref({ brightness: 100 }) }, '重置')
          ])
        ]),
        isOnline ? c('div', { class: 'mihon-sheet-group' }, [
          c('span', { class: 'mihon-sheet-label' }, '临时漫画图片缓存与自动释放（防止磁盘膨胀）'),
          c('label', { class: 'mihon-check-row' }, [
            c('input', {
              type: 'checkbox',
              checked: cacheCfg.autoReleaseOnChapter,
              onChange: e => {
                mediaSetComicCacheConfig({ autoReleaseOnChapter: e.target.checked });
                mediaState.value = { ...st };
              }
            }),
            c('span', null, '切换章节时自动释放上一话未保存的临时图片')
          ]),
          c('label', { class: 'mihon-check-row' }, [
            c('input', {
              type: 'checkbox',
              checked: cacheCfg.autoReleaseOnExit,
              onChange: e => {
                mediaSetComicCacheConfig({ autoReleaseOnExit: e.target.checked });
                mediaState.value = { ...st };
              }
            }),
            c('span', null, '退出阅读或关闭软件时自动释放全部未保存的临时漫画图片')
          ]),
          c('div', { class: 'mihon-chip-row' }, [
            c('span', { class: 'media-page-stat' }, '临时缓存上限：'),
            ...[50, 120, 250, 500].map(mb =>
              c('button', {
                key: mb, type: 'button',
                class: ue(['media-btn', { active: cacheCfg.maxTempMb === mb }]),
                onClick: () => {
                  mediaSetComicCacheConfig({ maxTempMb: mb });
                  mediaState.value = { ...st };
                  F(`临时漫画缓存上限已设为 ${mb} MB`);
                }
              }, `${mb} MB`)
            ),
            c('button', {
              type: 'button', class: 'media-btn is-retry-warn',
              onClick: async () => {
                try {
                  const res = await C('comic_release_temp_images', { bookId: st.bookId, keepUrls: st.rawUrls || [] });
                  F(`已释放 ${res?.removedFiles || 0} 张旧临时漫画图（${typeof formatCacheBytes === 'function' ? formatCacheBytes(res?.freedBytes || 0) : ''}）`);
                } catch {}
              }
            }, '立即清理旧图')
          ])
        ]) : null
      ])
    ])
  ]) : null;

  // Stage Content
  let stageNode;
  if (st.loading) {
    stageNode = c('div', { class: 'media-comic-status' }, [
      c('p', null, `正在解析「${st.chapterTitle || ''}」漫画图片列表（边看边下）…`)
    ]);
  } else if (st.error) {
    stageNode = c('div', { class: 'media-comic-status is-error' }, [
      c('p', null, st.error),
      c('div', { class: 'media-ctrl-group' }, [
        isOnline ? c('button', { type: 'button', class: 'media-btn active', onClick: () => mediaLoadOnlineComicChapter(st.chapterIndex, true) }, '重试加载') : null,
        isOnline ? c('button', { type: 'button', class: 'media-btn', onClick: mediaOpenComicInWebView }, 'WebView 打开') : null,
        isOnline ? c('button', { type: 'button', class: 'media-btn', onClick: mediaOpenComicInBrowser }, '浏览器打开') : null
      ])
    ]);
  } else if (isStrip) {
    const indices = Array.from({ length: total }, (_, idx) => idx);
    stageNode = c('div', {
      class: ue([
        'media-comic-strip',
        st.mode === 'vertical' ? 'is-vertical-gap' : 'is-webtoon',
        'scale-' + scaleType
      ]),
      style: {
        '--comic-zoom': st.zoom / 100,
        '--comic-wt-pad': (st.webtoonPadding || 0) + '%'
      },
      onClick: e => {
        if (e.target.closest('button,input,select,a')) return;
        mediaToggleComicHud();
      }
    }, [
      ...indices.map(idx => {
        const src = mediaPageSrc(st, idx);
        const err = isOnline ? st.failedUrls?.[idx] : '';
        const retrying = isOnline && !!st.retryingMap?.[idx];
        return c('figure', { key: idx, class: 'media-comic-figure', 'data-comic-page': idx }, [
          src
            ? c('img', {
                class: 'media-comic-img',
                src,
                style: imgStyle,
                alt: `第 ${idx + 1} 页`,
                loading: idx < 4 ? 'eager' : 'lazy',
                onError: isOnline ? () => mediaMarkComicImageDecodeError(idx) : undefined
              })
            : err
              ? c('div', { class: 'media-comic-placeholder is-fail' }, [
                  c('strong', null, `第 ${idx + 1} 页加载失败`),
                  c('span', { class: 'media-comic-err-msg' }, err),
                  c('button', { type: 'button', class: 'media-btn active', onClick: e => { e.stopPropagation(); mediaRetryOnlineComicImage(idx); } }, `重试第 ${idx + 1} 页`)
                ])
              : c('div', { class: 'media-comic-placeholder' }, retrying ? `正在重新拉取第 ${idx + 1} / ${total} 页…` : `正在加载第 ${idx + 1} / ${total} 页…`)
        ]);
      }),
      isOnline ? c('div', { class: 'media-comic-chapter-foot' }, [
        st.chapterIndex > 0
          ? c('button', { type: 'button', class: 'media-btn', onClick: e => { e.stopPropagation(); mediaLoadOnlineComicChapter(st.chapterIndex - 1); } }, '← 上一话')
          : null,
        st.chapterIndex < st.totalChapters - 1
          ? c('button', { type: 'button', class: 'media-btn active', onClick: e => { e.stopPropagation(); mediaLoadOnlineComicChapter(st.chapterIndex + 1); } }, '继续阅读下一话 →')
          : c('span', { class: 'media-page-stat' }, '已是最新一话')
      ]) : null
    ]);
  } else {
    // Mihon Paged Mode (Single LTR / Single RTL / Double LTR / Double RTL) with 3-Zone Tap
    const pair = mediaComputeSpreadPair(st, cur, total);
    stageNode = c('div', {
      class: ue([
        'media-comic-paged',
        isDouble ? 'is-double' : 'is-single',
        'scale-' + scaleType
      ]),
      style: { '--comic-zoom': st.zoom / 100 },
      onWheel: mediaHandlePagedWheel,
      onClick: e => {
        if (e.target.closest('button,input,select,a')) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
        if (relX >= 0.3 && relX <= 0.7) {
          mediaToggleComicHud();
          return;
        }
        const clickedRight = relX > 0.7;
        const dir = clickedRight ? (isRtl ? -1 : 1) : (isRtl ? 1 : -1);
        mediaComicStep(dir);
      }
    }, [
      c('div', { class: 'media-comic-spread' }, pair.map(idx => {
        const src = mediaPageSrc(st, idx);
        const err = isOnline ? st.failedUrls?.[idx] : '';
        const retrying = isOnline && !!st.retryingMap?.[idx];
        return c('div', { key: idx, class: 'media-comic-slot' }, [
          src
            ? c('img', {
                class: 'media-comic-img-fit',
                onLoad: mediaFitLongPage,
                src,
                style: imgStyle,
                alt: `第 ${idx + 1} 页`,
                onError: isOnline ? () => mediaMarkComicImageDecodeError(idx) : undefined
              })
            : err
              ? c('div', { class: 'media-comic-placeholder is-fail' }, [
                  c('strong', null, `第 ${idx + 1} 页加载失败`),
                  c('span', { class: 'media-comic-err-msg' }, err),
                  c('button', { type: 'button', class: 'media-btn active', onClick: e => { e.stopPropagation(); mediaRetryOnlineComicImage(idx); } }, `重试第 ${idx + 1} 页`)
                ])
              : c('div', { class: 'media-comic-placeholder' }, retrying ? `正在重新拉取第 ${idx + 1} 页…` : `加载第 ${idx + 1} 页…`)
        ]);
      }))
    ]);
  }

  // Bottom Mihon Chapter-Only Page Seeker HUD
  const hasPrevCh = bnd.chIdx > 0;
  const hasNextCh = bnd.chIdx < bnd.totalChapters - 1;
  const chPctNum = Math.round(mediaChapterPercent(st));
  const bottomHud = c('div', { class: ue(['mihon-bottom-hud', { 'is-hidden': !hudVisible }]) }, [
    c('button', {
      type: 'button',
      class: 'mihon-hud-nav-btn',
      disabled: !hasPrevCh,
      title: '上一话',
      onClick: () => mediaJumpChapter(bnd.chIdx - 1)
    }, '‹ 上一话'),
    c('div', { class: 'mihon-seeker-wrap' }, [
      c('span', { class: 'mihon-seeker-num' }, bnd.count ? `${bnd.localIdx + 1}` : '0'),
      c('input', {
        type: 'range',
        class: ue(['mihon-seeker-slider', { 'is-rtl': isRtl && !isStrip }]),
        min: 0,
        max: Math.max(0, bnd.count - 1),
        value: bnd.localIdx,
        disabled: bnd.count <= 1,
        'aria-label': '本章节页码进度',
        onInput: e => mediaComicSetPage(bnd.start + Number(e.target.value))
      }),
      c('span', { class: 'mihon-seeker-num' }, `${bnd.count}`),
      c('span', { class: 'mihon-seeker-pct' }, `本章 ${chPctNum}%`)
    ]),
    c('button', {
      type: 'button',
      class: 'mihon-hud-nav-btn',
      disabled: !hasNextCh,
      title: '下一话',
      onClick: () => mediaJumpChapter(bnd.chIdx + 1)
    }, '下一话 ›')
  ]);

  // Subtle floating page badge when HUD is hidden (Mihon style)
  const miniIndicator = !hudVisible && bnd.count ? c('button', {
    type: 'button',
    class: 'mihon-mini-pill',
    title: '点击恢复漫画菜单栏 (快捷键 H)',
    onClick: mediaToggleComicHud
  }, `${bnd.localIdx + 1} / ${bnd.count}`) : null;

  return (R(), O('div', {
    class: ue(['media-reader-root media-comic-root', 'mihon-bg-' + bgMode, { 'mihon-hud-hidden': !hudVisible }])
  }, [
    topHud,
    stageNode,
    bottomHud,
    miniIndicator,
    settingsDrawer
  ], -2));
}
