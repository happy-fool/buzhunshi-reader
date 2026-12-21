/* ==========================================================================
   Lightweight PDF, Local Comic (CBZ/ZIP) & Online Legado Comic Reader
   Zero heavy JS libraries: uses native WebView2 PDF engine + Rust bmedia://
   ========================================================================== */

const mediaState = _(null);
// mediaState shape:
// PDF: { type: 'pdf', filepath, filename, size, streamUrl, pageCount, currentPage, pageInput, nightInvert, reloadNonce }
// Local Comic: { type: 'comic', filepath, filename, size, streamBase, totalPages, chapters, currentPage, mode, zoom, rtl }
// Online Comic: { type: 'online-comic', bookId, filepath, name, chapterIndex, chapterTitle, totalChapters, rawUrls, resolvedUrls, failedUrls, loading, error, currentPage, mode, zoom, rtl }

let mediaOnlineLoadTicket = 0;
let mediaStripScrollRaf = 0;

function isMediaFileExt(name) {
  return /\.(pdf|cbz)$/i.test(String(name || ''));
}

function isMediaReaderBook(book) {
  return Boolean(book && (book.mediaType === 'pdf' || book.mediaType === 'comic' || book.mediaType === 'online-comic'));
}

function mediaGetSavedComicPrefs() {
  return {
    mode: localStorage.getItem('xiyue_comic_mode') || 'strip', // 'strip' | 'single' | 'double'
    zoom: Math.max(40, Math.min(180, Number(localStorage.getItem('xiyue_comic_zoom')) || 92)),
    rtl: localStorage.getItem('xiyue_comic_rtl') === 'true'
  };
}

function mediaSetComicPref(patch) {
  const st = mediaState.value;
  if (!st || (st.type !== 'comic' && st.type !== 'online-comic')) return;
  if (patch.mode) localStorage.setItem('xiyue_comic_mode', patch.mode);
  if (typeof patch.zoom === 'number') localStorage.setItem('xiyue_comic_zoom', String(patch.zoom));
  if (typeof patch.rtl === 'boolean') localStorage.setItem('xiyue_comic_rtl', String(patch.rtl));
  mediaState.value = { ...st, ...patch };
  if (patch.mode && patch.mode === 'strip') {
    Pt(() => mediaScrollToStripPage(mediaState.value?.currentPage || 0));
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

function mediaSaveProgress() {
  const st = mediaState.value;
  if (!st || !s.value || !Kt) return;
  const pct = mediaWholeBookPercent();
  U.value = pct;
  if (typeof readerProgressExact !== 'undefined') {
    readerProgressExact = { chapter: pct, book: pct };
  }
  if (typeof readerProgress !== 'undefined') {
    readerProgress.value = { chapter: Math.round(pct), book: Math.round(pct) };
  }
  if (st.type === 'pdf') {
    If(Kt, {
      chapterIndex: 0,
      scrollTop: 0,
      percent: pct,
      bookPercent: pct,
      chapterPercent: pct,
      pdfPage: Math.max(1, Number(st.currentPage) || 1),
      infinite: false
    });
  } else if (st.type === 'comic') {
    const chIdx = mediaFindComicChapterIdx(st, st.currentPage);
    If(Kt, {
      chapterIndex: chIdx,
      scrollTop: 0,
      percent: pct,
      bookPercent: pct,
      chapterPercent: pct,
      comicPage: Math.max(0, Number(st.currentPage) || 0),
      infinite: false
    });
  } else if (st.type === 'online-comic') {
    const pageTotal = Math.max(1, st.rawUrls?.length || 1);
    const chPct = Math.min(100, ((Math.max(0, st.currentPage) + 1) / pageTotal) * 100);
    If(Kt, {
      chapterIndex: Math.max(0, Number(st.chapterIndex) || 0),
      scrollTop: 0,
      percent: pct,
      bookPercent: pct,
      chapterPercent: chPct,
      comicPage: Math.max(0, Number(st.currentPage) || 0),
      infinite: false
    });
  }
}

function mediaCloseSession() {
  mediaOnlineLoadTicket++;
  mediaState.value = null;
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
    mode: prefs.mode,
    zoom: prefs.zoom,
    rtl: prefs.rtl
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
    if (prefs.mode === 'strip' && initPage > 0) mediaScrollToStripPage(initPage);
    if (typeof v11HideGuards === 'function') v11HideGuards();
  });
}

/* ==========================================================================
   Online Legado Comic (bookSourceType === 2) Loader & Progressive Image Proxy
   ========================================================================== */

async function mediaLoadOnlineComicChapter(chapterIdx, forceRefresh = false) {
  const sess = onlineSession.value;
  if (!sess || !s.value || s.value.filepath !== sess.filepath) return;
  if (chapterIdx < 0 || chapterIdx >= sess.chapters.length) return;
  const ticket = ++mediaOnlineLoadTicket;
  const chMeta = sess.chapters[chapterIdx];
  const prefs = mediaGetSavedComicPrefs();
  const prev = mediaState.value;

  mediaState.value = {
    type: 'online-comic',
    bookId: sess.bookId,
    filepath: sess.filepath,
    name: sess.name,
    chapterIndex: chapterIdx,
    chapterTitle: chMeta.title,
    totalChapters: sess.chapters.length,
    rawUrls: [],
    resolvedUrls: {},
    failedUrls: {},
    loading: true,
    error: '',
    currentPage: 0,
    mode: prev?.mode || prefs.mode,
    zoom: prev?.zoom || prefs.zoom,
    rtl: prev?.rtl ?? prefs.rtl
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
        error: '本章未解析到漫画图片，可点击工具栏「换源」切换其他漫画源重试。'
      };
      return;
    }

    onlineCachedMap.value = { ...onlineCachedMap.value, [chapterIdx]: true };
    sess.cachedCount = Math.max(res?.cachedCount ?? 0, Object.keys(onlineCachedMap.value).length);
    onlineSession.value = { ...sess };

    mediaState.value = {
      ...mediaState.value,
      rawUrls: urls,
      resolvedUrls: {},
      failedUrls: {},
      loading: false,
      error: '',
      currentPage: 0
    };
    mediaSaveProgress();

    // Progressive 6-worker concurrent proxy fetch & local disk cache
    let cursor = 0;
    const workerCount = Math.min(6, urls.length);
    const runWorker = async () => {
      while (cursor < urls.length) {
        if (ticket !== mediaOnlineLoadTicket) return;
        const idx = cursor++;
        const imgUrl = urls[idx];
        try {
          const localUrl = await C('comic_fetch_remote_image', {
            bookId: sess.bookId,
            url: imgUrl,
            referer: chMeta.url || sess.activeSource?.bookSourceUrl || null,
            source: sess.activeSource
          });
          if (ticket !== mediaOnlineLoadTicket || !mediaState.value) return;
          mediaState.value = {
            ...mediaState.value,
            resolvedUrls: { ...mediaState.value.resolvedUrls, [idx]: localUrl }
          };
        } catch (err) {
          if (ticket !== mediaOnlineLoadTicket || !mediaState.value) return;
          mediaState.value = {
            ...mediaState.value,
            failedUrls: { ...mediaState.value.failedUrls, [idx]: String(err?.message || err || '加载失败') }
          };
        }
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

async function mediaRetryOnlineComicImage(idx) {
  const st = mediaState.value;
  const sess = onlineSession.value;
  if (!st || st.type !== 'online-comic' || !sess) return;
  const imgUrl = st.rawUrls?.[idx];
  if (!imgUrl) return;
  const nextFail = { ...st.failedUrls };
  delete nextFail[idx];
  mediaState.value = { ...st, failedUrls: nextFail };
  try {
    const chMeta = sess.chapters[st.chapterIndex];
    const localUrl = await C('comic_fetch_remote_image', {
      bookId: sess.bookId,
      url: imgUrl,
      referer: chMeta?.url || sess.activeSource?.bookSourceUrl || null,
      source: sess.activeSource
    });
    if (mediaState.value?.bookId === sess.bookId && mediaState.value.chapterIndex === st.chapterIndex) {
      mediaState.value = {
        ...mediaState.value,
        resolvedUrls: { ...mediaState.value.resolvedUrls, [idx]: localUrl }
      };
    }
  } catch (err) {
    if (mediaState.value?.bookId === sess.bookId && mediaState.value.chapterIndex === st.chapterIndex) {
      mediaState.value = {
        ...mediaState.value,
        failedUrls: { ...mediaState.value.failedUrls, [idx]: String(err?.message || err) }
      };
    }
  }
}

/* ==========================================================================
   Navigation, Jump, PDF Controls & Keyboard Handling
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

function mediaComicSetPage(targetIdx) {
  const st = mediaState.value;
  if (!st || (st.type !== 'comic' && st.type !== 'online-comic')) return;
  const total = mediaComicTotalPages(st);
  if (total <= 0) return;
  const clamped = Math.max(0, Math.min(total - 1, targetIdx));
  mediaState.value = { ...st, currentPage: clamped };
  if (st.type === 'comic') {
    l.value = mediaFindComicChapterIdx(st, clamped);
  }
  mediaSaveProgress();
  if (st.mode === 'strip') {
    Pt(() => mediaScrollToStripPage(clamped));
  }
}

function mediaScrollToStripPage(pageIdx) {
  const box = b.value;
  if (!box) return;
  const target = box.querySelector(`[data-comic-page="${pageIdx}"]`);
  if (target) target.scrollIntoView({ behavior: 'auto', block: 'start' });
}

function mediaComicStep(delta) {
  const st = mediaState.value;
  if (!st) return false;
  if (st.type === 'pdf') {
    mediaPdfJump((st.currentPage || 1) + delta);
    return true;
  }
  if (st.type !== 'comic' && st.type !== 'online-comic') return false;
  if (st.mode === 'strip') {
    const box = b.value;
    if (box) box.scrollBy({ top: delta * box.clientHeight * 0.85, behavior: 'smooth' });
    return true;
  }
  const total = mediaComicTotalPages(st);
  const step = st.mode === 'double' ? 2 : 1;
  const next = st.currentPage + delta * step;
  if (next >= 0 && next < total) {
    mediaComicSetPage(next);
    return true;
  }
  if (st.type === 'online-comic') {
    if (delta > 0 && st.chapterIndex < st.totalChapters - 1) {
      mediaLoadOnlineComicChapter(st.chapterIndex + 1);
      return true;
    }
    if (delta < 0 && st.chapterIndex > 0) {
      mediaLoadOnlineComicChapter(st.chapterIndex - 1);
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
  if (st.type === 'comic') {
    const total = Math.max(1, st.totalPages);
    mediaComicSetPage(Math.min(total - 1, Math.floor((clamped / 100) * total)));
    return true;
  }
  if (st.type === 'online-comic') {
    const chTotal = Math.max(1, st.totalChapters);
    const chIdx = Math.min(chTotal - 1, Math.floor((clamped / 100) * chTotal));
    if (chIdx !== st.chapterIndex) {
      mediaLoadOnlineComicChapter(chIdx);
    } else {
      const total = Math.max(1, st.rawUrls?.length || 1);
      mediaComicSetPage(Math.min(total - 1, Math.floor(((clamped / 100) * chTotal - chIdx) * total)));
    }
    return true;
  }
  return false;
}

function mediaHandleStripScroll() {
  const st = mediaState.value;
  if (!st || (st.type !== 'comic' && st.type !== 'online-comic') || st.mode !== 'strip') return;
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

document.addEventListener('keydown', event => {
  const st = mediaState.value;
  if (!st || !s.value || !isMediaReaderBook(s.value)) return;
  if (event.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName)) return;
  if (event.key === 'ArrowRight' || event.key === 'PageDown') {
    if (st.type === 'comic' || st.type === 'online-comic') {
      event.preventDefault();
      mediaComicStep(st.rtl && st.mode !== 'strip' ? -1 : 1);
    }
  } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
    if (st.type === 'comic' || st.type === 'online-comic') {
      event.preventDefault();
      mediaComicStep(st.rtl && st.mode !== 'strip' ? 1 : -1);
    }
  }
});

/* ==========================================================================
   Renderer: PDF Viewer & Comic Viewer (Strip / Single / Double)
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

  // Local Comic (.cbz/.zip) OR Online Legado Comic (bookSourceType === 2)
  const isOnline = st.type === 'online-comic';
  const total = mediaComicTotalPages(st);
  const cur = Math.max(0, Math.min(Math.max(0, total - 1), st.currentPage || 0));

  const controlBar = c('div', { class: 'media-control-bar' }, [
    c('span', { class: 'media-badge is-comic' }, isOnline ? '在线漫画' : '本地漫画'),
    c('div', { class: 'media-ctrl-group' }, [
      ['strip', '条漫滚动'],
      ['single', '单页'],
      ['double', '双页']
    ].map(([id, label]) =>
      c('button', {
        key: id,
        type: 'button',
        class: ue(['media-btn', { active: st.mode === id }]),
        onClick: () => mediaSetComicPref({ mode: id })
      }, label)
    )),
    st.mode === 'double' ? c('button', {
      type: 'button',
      class: ue(['media-btn', { active: st.rtl }]),
      title: '切换双页排布方向（日漫右向左 / 普通左向右）',
      onClick: () => mediaSetComicPref({ rtl: !st.rtl })
    }, st.rtl ? '日漫右→左' : '左→右') : null,
    c('div', { class: 'media-ctrl-group' }, [
      c('button', { type: 'button', class: 'media-btn', onClick: () => mediaSetComicPref({ zoom: Math.max(40, st.zoom - 10) }) }, '−'),
      c('span', { class: 'media-zoom-label' }, `${st.zoom}%`),
      c('button', { type: 'button', class: 'media-btn', onClick: () => mediaSetComicPref({ zoom: Math.min(180, st.zoom + 10) }) }, '+')
    ]),
    c('div', { class: 'media-ctrl-group media-ctrl-right' }, [
      c('span', { class: 'media-page-stat' }, total ? `第 ${cur + 1} / ${total} 页` : '加载中…'),
      isOnline ? c('button', {
        type: 'button', class: 'media-btn', disabled: st.chapterIndex <= 0,
        onClick: () => mediaLoadOnlineComicChapter(st.chapterIndex - 1)
      }, '上一话') : null,
      isOnline ? c('button', {
        type: 'button', class: 'media-btn', disabled: st.chapterIndex >= st.totalChapters - 1,
        onClick: () => mediaLoadOnlineComicChapter(st.chapterIndex + 1)
      }, '下一话') : null,
      isOnline ? c('button', {
        type: 'button', class: 'media-btn',
        onClick: () => mediaLoadOnlineComicChapter(st.chapterIndex, true)
      }, '重拉本话') : null
    ])
  ]);

  let stageNode;
  if (st.loading) {
    stageNode = c('div', { class: 'media-comic-status' }, [
      c('p', null, `正在解析「${st.chapterTitle || ''}」漫画图片列表（边看边下）…`)
    ]);
  } else if (st.error) {
    stageNode = c('div', { class: 'media-comic-status is-error' }, [
      c('p', null, st.error),
      isOnline ? c('button', { type: 'button', class: 'media-btn active', onClick: () => mediaLoadOnlineComicChapter(st.chapterIndex, true) }, '重试加载') : null
    ]);
  } else if (st.mode === 'strip') {
    const indices = Array.from({ length: total }, (_, idx) => idx);
    stageNode = c('div', {
      class: 'media-comic-strip',
      style: { '--comic-zoom': st.zoom + '%' }
    }, [
      ...indices.map(idx => {
        const src = mediaPageSrc(st, idx);
        const err = isOnline ? st.failedUrls?.[idx] : '';
        return c('figure', { key: idx, class: 'media-comic-figure', 'data-comic-page': idx }, [
          src
            ? c('img', { class: 'media-comic-img', src, alt: `第 ${idx + 1} 页`, loading: idx < 4 ? 'eager' : 'lazy' })
            : err
              ? c('div', { class: 'media-comic-placeholder is-fail' }, [
                  c('span', null, `第 ${idx + 1} 页加载失败：${err}`),
                  c('button', { type: 'button', class: 'media-btn', onClick: () => mediaRetryOnlineComicImage(idx) }, '重试')
                ])
              : c('div', { class: 'media-comic-placeholder' }, `正在加载第 ${idx + 1} / ${total} 页…`)
        ]);
      }),
      isOnline ? c('div', { class: 'media-comic-chapter-foot' }, [
        st.chapterIndex > 0
          ? c('button', { type: 'button', class: 'media-btn', onClick: () => mediaLoadOnlineComicChapter(st.chapterIndex - 1) }, '← 上一话')
          : null,
        st.chapterIndex < st.totalChapters - 1
          ? c('button', { type: 'button', class: 'media-btn active', onClick: () => mediaLoadOnlineComicChapter(st.chapterIndex + 1) }, '继续阅读下一话 →')
          : c('span', { class: 'media-page-stat' }, '已是最新一话')
      ]) : null
    ]);
  } else {
    // Single-page or Double-page spread mode
    const pair = st.mode === 'double' && cur + 1 < total
      ? (st.rtl ? [cur + 1, cur] : [cur, cur + 1])
      : [cur];
    stageNode = c('div', {
      class: ue(['media-comic-paged', st.mode === 'double' ? 'is-double' : 'is-single']),
      style: { '--comic-zoom': st.zoom + '%' },
      onClick: e => {
        if (e.target.closest('button')) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const rightHalf = (e.clientX - rect.left) > rect.width / 2;
        const dir = rightHalf ? (st.rtl ? -1 : 1) : (st.rtl ? 1 : -1);
        mediaComicStep(dir);
      }
    }, [
      c('div', { class: 'media-comic-spread' }, pair.map(idx => {
        const src = mediaPageSrc(st, idx);
        const err = isOnline ? st.failedUrls?.[idx] : '';
        return c('div', { key: idx, class: 'media-comic-slot' }, [
          src
            ? c('img', { class: 'media-comic-img-fit', src, alt: `第 ${idx + 1} 页` })
            : err
              ? c('div', { class: 'media-comic-placeholder is-fail' }, [
                  c('span', null, `第 ${idx + 1} 页加载失败`),
                  c('button', { type: 'button', class: 'media-btn', onClick: () => mediaRetryOnlineComicImage(idx) }, '重试')
                ])
              : c('div', { class: 'media-comic-placeholder' }, `加载第 ${idx + 1} 页…`)
        ]);
      })),
      c('div', { class: 'media-comic-paged-nav' }, [
        c('button', { type: 'button', class: 'media-btn', onClick: () => mediaComicStep(-1) }, '← 上一页'),
        c('span', { class: 'media-page-stat' }, `第 ${cur + 1}${pair.length === 2 ? `–${cur + 2}` : ''} / ${total} 页`),
        c('button', { type: 'button', class: 'media-btn', onClick: () => mediaComicStep(1) }, '下一页 →')
      ])
    ]);
  }

  return (R(), O('div', { class: 'media-reader-root media-comic-root' }, [
    controlBar,
    stageNode
  ], -2));
}
