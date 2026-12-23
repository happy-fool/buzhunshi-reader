/* ==========================================================================
   Bookshelf Manager (Groups / Covers / Pin / Batch) & Online Stream-Cache Reader
   ========================================================================== */

const shelfMeta = _({ groups: [], books: {} });
const shelfMetaLoaded = _(false);
const shelfCoverUris = _({}); // key (filepath or coverUrl) -> dataUri
const shelfCoverFiles = {};   // coverUrl -> local coverFile name
const shelfCoverPending = new Set();

// Bookshelf UI state
const shelfActiveGroup = _('all'); // 'all' | 'reading' | 'finished' | 'ungrouped' | custom group name
const shelfSortBy = _(localStorage.getItem('xiyue_shelf_sort') || 'recent'); // 'recent' | 'title' | 'progress'
const shelfManageMode = _(false);
const shelfSelected = _([]); // array of filepaths
const shelfBatchGroupTarget = _('');
const shelfNewGroupOpen = _(false);
const shelfNewGroupName = _('');
const shelfEditBook = _(null); // { filepath, title, author, group, pinned, coverFile, isEpub }

// Online Stream-and-Cache (边看边下) session state
const onlineSession = _(null); // { bookId, filepath, name, author, intro, coverFile, activeSource, altSources, chapters, cachedCount, loadingSet }
const onlineCachedMap = _({}); // { [chapterIndex]: true } — drives Legado-style cached vs uncached TOC
const onlineLoadingMap = _({}); // { [chapterIndex]: true } — drives active downloading badge in TOC
const onlinePanelOpen = _(false);
const onlineSwitchBusy = _(false);
const onlineCacheAheadBusy = _(false);
const onlineFindMoreStatus = _('');
const onlineCacheModalOpen = _(false);
const onlineCacheLoading = _(false);
const onlineCacheData = _(null);
const onlineCacheBusy = _(false);
let onlinePrefetchTimer = 0;

function formatCacheBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(2) + ' MB';
  return (n / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
}

function shelfHashId(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return 'lg_' + h.toString(16).padStart(8, '0');
}

function isOnlineLegadoPath(path) {
  return typeof path === 'string' && path.startsWith('legado-book:');
}

async function shelfInitMeta() {
  if (shelfMetaLoaded.value) return;
  try {
    const data = await C('bookshelf_load_meta');
    if (data && typeof data === 'object') {
      shelfMeta.value = {
        groups: Array.isArray(data.groups) ? data.groups : [],
        books: data.books && typeof data.books === 'object' ? data.books : {}
      };
    }
  } catch (err) {
    console.warn('bookshelf_load_meta failed:', err);
  } finally {
    shelfMetaLoaded.value = true;
    shelfHydrateAllCovers();
    shelfCleanupUnusedCovers();
  }
}

async function shelfCleanupUnusedCovers() {
  try {
    const activePaths = (A.value || []).map(b => b.filepath).filter(Boolean);
    await C('bookshelf_cleanup_unused_covers', { activePaths });
  } catch {}
}

async function shelfSaveMeta(nextMeta) {
  shelfMeta.value = nextMeta;
  try {
    await C('bookshelf_save_meta', { meta: nextMeta });
    if (typeof lanSyncScheduleAutoPush === 'function') lanSyncScheduleAutoPush();
  } catch (err) {
    F('保存书架信息失败：' + (err?.message || err));
  }
}

function shelfGetBookMeta(filepath) {
  return (filepath && shelfMeta.value.books?.[filepath]) || {};
}

async function shelfPatchBookMeta(filepath, patch) {
  if (!filepath) return;
  const cur = shelfGetBookMeta(filepath);
  const nextBooks = { ...shelfMeta.value.books, [filepath]: { ...cur, ...patch } };
  await shelfSaveMeta({ ...shelfMeta.value, books: nextBooks });
}

function shelfSetCoverUri(key, uri) {
  if (!key || !uri) return;
  shelfCoverUris.value = { ...shelfCoverUris.value, [key]: uri };
}

async function shelfFetchRemoteCover(url, referer = '') {
  if (!url || typeof url !== 'string' || !/^https?:\/\//i.test(url)) return null;
  if (shelfCoverUris.value[url] && shelfCoverFiles[url]) {
    return { dataUri: shelfCoverUris.value[url], coverFile: shelfCoverFiles[url] };
  }
  if (shelfCoverPending.has(url)) return null;
  shelfCoverPending.add(url);
  try {
    const res = await C('book_fetch_remote_cover', { url, referer: referer || null });
    if (res?.dataUri) {
      shelfSetCoverUri(url, res.dataUri);
      if (res.coverFile) {
        shelfCoverFiles[url] = res.coverFile;
        shelfSetCoverUri('file:' + res.coverFile, res.dataUri);
      }
      return res;
    }
  } catch {}
  finally { shelfCoverPending.delete(url); }
  return null;
}

async function shelfEnsureBookCover(book) {
  const fp = book?.filepath;
  if (!fp) return;
  if (shelfCoverUris.value[fp] || shelfCoverPending.has('book:' + fp)) return;
  const meta = shelfGetBookMeta(fp);
  shelfCoverPending.add('book:' + fp);
  try {
    if (meta.coverFile) {
      const cachedKey = 'file:' + meta.coverFile;
      if (shelfCoverUris.value[cachedKey]) {
        shelfSetCoverUri(fp, shelfCoverUris.value[cachedKey]);
        return;
      }
      const res = await C('book_read_cover', { coverFile: meta.coverFile });
      if (res?.dataUri) {
        shelfSetCoverUri(cachedKey, res.dataUri);
        shelfSetCoverUri(fp, res.dataUri);
        return;
      }
    }
    // Auto-extract embedded cover for local EPUB books!
    if (/\.epub$/i.test(book.filename || fp) && !ebookLocalPath(fp) && !isOnlineLegadoPath(fp)) {
      const res = await C('book_extract_epub_cover', { filepath: fp });
      if (res?.dataUri && res.coverFile) {
        shelfSetCoverUri('file:' + res.coverFile, res.dataUri);
        shelfSetCoverUri(fp, res.dataUri);
        await shelfPatchBookMeta(fp, { coverFile: res.coverFile });
      }
    }
  } catch {}
  finally { shelfCoverPending.delete('book:' + fp); }
}

function shelfHydrateAllCovers() {
  for (const book of A.value || []) {
    shelfEnsureBookCover(book);
  }
}

async function shelfAddGroup() {
  const name = shelfNewGroupName.value.trim();
  if (!name) return;
  if (['全部', '在读', '已读完', '本地', '在线', '小说', '漫画', '未归类'].includes(name) || shelfMeta.value.groups.includes(name)) {
    F('分组名已存在');
    return;
  }
  await shelfSaveMeta({ ...shelfMeta.value, groups: [...shelfMeta.value.groups, name] });
  shelfNewGroupName.value = '';
  shelfNewGroupOpen.value = false;
  shelfActiveGroup.value = name;
  F(`已创建分组「${name}」`);
}

async function shelfDeleteGroup(name) {
  const nextGroups = shelfMeta.value.groups.filter(g => g !== name);
  const nextBooks = {};
  for (const [fp, entry] of Object.entries(shelfMeta.value.books || {})) {
    nextBooks[fp] = entry.group === name ? { ...entry, group: null } : entry;
  }
  await shelfSaveMeta({ groups: nextGroups, books: nextBooks });
  if (shelfActiveGroup.value === name) shelfActiveGroup.value = 'all';
  F(`已删除分组「${name}」`);
}

function shelfToggleSelect(filepath) {
  const cur = shelfSelected.value;
  shelfSelected.value = cur.includes(filepath) ? cur.filter(x => x !== filepath) : [...cur, filepath];
}

async function shelfBatchMoveGroup(groupName) {
  const targets = shelfSelected.value;
  if (!targets.length) return;
  const nextBooks = { ...shelfMeta.value.books };
  for (const fp of targets) {
    nextBooks[fp] = { ...(nextBooks[fp] || {}), group: groupName || null };
  }
  await shelfSaveMeta({ ...shelfMeta.value, books: nextBooks });
  F(`已将 ${targets.length} 本书移至「${groupName || '未归类'}」`);
  shelfSelected.value = [];
}

function shelfBatchRemove() {
  const targets = [...shelfSelected.value];
  if (!targets.length) return;
  for (const fp of targets) Ls(fp);
  shelfSelected.value = [];
  shelfManageMode.value = false;
  shelfCleanupUnusedCovers();
  F(`已从书架移除 ${targets.length} 本书`);
}

function shelfOpenEditor(book) {
  const meta = shelfGetBookMeta(book.filepath);
  shelfEditBook.value = {
    filepath: book.filepath,
    filename: book.filename,
    title: meta.title || W(book),
    author: meta.author || '',
    group: meta.group || '',
    pinned: !!meta.pinned,
    coverFile: meta.coverFile || '',
    isEpub: /\.epub$/i.test(book.filename || book.filepath)
  };
}

async function shelfPickCoverForEditor() {
  const ed = shelfEditBook.value;
  if (!ed) return;
  try {
    let res = null;
    if (window.__buzhunshiIsAndroid && typeof window.mobilePickFile === 'function') {
      const picked = await window.mobilePickFile('image/*', false);
      if (picked && picked.bytes?.length) {
        res = await C('book_save_cover_bytes', { filename: picked.name || 'cover.jpg', bytes: picked.bytes });
      }
    } else {
      res = await C('book_pick_cover');
    }
    if (res?.coverFile && res.dataUri) {
      ed.coverFile = res.coverFile;
      shelfSetCoverUri('file:' + res.coverFile, res.dataUri);
      shelfSetCoverUri(ed.filepath, res.dataUri);
      F('封面已选取，点击保存生效');
    }
  } catch (err) {
    F('选取封面失败：' + (err?.message || err));
  }
}

async function shelfExtractEpubCoverForEditor() {
  const ed = shelfEditBook.value;
  if (!ed || !ed.isEpub) return;
  try {
    const res = await C('book_extract_epub_cover', { filepath: ed.filepath });
    if (res?.coverFile && res.dataUri) {
      ed.coverFile = res.coverFile;
      shelfSetCoverUri('file:' + res.coverFile, res.dataUri);
      shelfSetCoverUri(ed.filepath, res.dataUri);
      F('已提取 EPUB 原书封面');
    } else {
      F('该 EPUB 未包含可识别的内置封面');
    }
  } catch (err) {
    F('提取失败：' + (err?.message || err));
  }
}

async function shelfSaveEditor() {
  const ed = shelfEditBook.value;
  if (!ed) return;
  await shelfPatchBookMeta(ed.filepath, {
    title: ed.title.trim() || null,
    author: ed.author.trim() || null,
    group: ed.group || null,
    pinned: !!ed.pinned,
    coverFile: ed.coverFile || null
  });
  if (!ed.coverFile) {
    const copy = { ...shelfCoverUris.value };
    delete copy[ed.filepath];
    shelfCoverUris.value = copy;
  }
  shelfEditBook.value = null;
  F('书籍信息已保存');
}

function shelfDisplayTitle(book) {
  return shelfGetBookMeta(book.filepath).title || W(book);
}

function renderShelfEditModal() {
  const ed = shelfEditBook.value;
  if (!ed) return null;
  const previewUri = (ed.coverFile && shelfCoverUris.value['file:' + ed.coverFile]) || shelfCoverUris.value[ed.filepath] || '';
  return c('div', {
    class: 'legado-modal-mask',
    onClick: e => { if (e.target === e.currentTarget) shelfEditBook.value = null; }
  }, [
    c('div', { class: 'legado-modal shelf-edit-modal', role: 'dialog', 'aria-label': '编辑书籍信息与封面' }, [
      c('header', { class: 'legado-modal-head' }, [
        c('h3', null, '编辑书籍信息与封面'),
        c('button', { type: 'button', class: 'legado-modal-close', onClick: () => { shelfEditBook.value = null; } }, '×')
      ]),
      c('div', { class: 'legado-modal-body shelf-edit-body' }, [
        c('div', { class: 'shelf-edit-cover-col' }, [
          previewUri
            ? c('img', { class: 'shelf-edit-cover-img', src: previewUri, alt: ed.title })
            : c('div', { class: 'shelf-edit-cover-empty' }, ed.title.slice(0, 2)),
          c('button', { type: 'button', class: 'legado-link-btn', onClick: shelfPickCoverForEditor }, '更换本地封面'),
          ed.isEpub ? c('button', { type: 'button', class: 'legado-link-btn', onClick: shelfExtractEpubCoverForEditor }, '提取 EPUB 封面') : null,
          ed.coverFile ? c('button', { type: 'button', class: 'legado-link-btn danger', onClick: () => { ed.coverFile = ''; } }, '清除封面') : null
        ]),
        c('div', { class: 'shelf-edit-fields' }, [
          c('label', null, [
            c('span', null, '显示书名'),
            c('input', { type: 'text', value: ed.title, onInput: e => { ed.title = e.target.value; } })
          ]),
          c('label', null, [
            c('span', null, '作者'),
            c('input', { type: 'text', placeholder: '可选', value: ed.author, onInput: e => { ed.author = e.target.value; } })
          ]),
          c('label', null, [
            c('span', null, '所属分组'),
            c('select', { value: ed.group, onChange: e => { ed.group = e.target.value; } }, [
              c('option', { value: '' }, '未归类'),
              ...shelfMeta.value.groups.map(g => c('option', { key: g, value: g }, g))
            ])
          ]),
          c('label', { class: 'shelf-pin-check' }, [
            c('input', { type: 'checkbox', checked: ed.pinned, onChange: e => { ed.pinned = e.target.checked; } }),
            c('span', null, '在书架中置顶此书')
          ]),
          c('div', { class: 'shelf-edit-actions' }, [
            c('button', { type: 'button', class: 'home-nav-btn primary', onClick: shelfSaveEditor }, '保存修改'),
            c('button', { type: 'button', class: 'home-nav-btn', onClick: () => { shelfEditBook.value = null; } }, '取消')
          ])
        ])
      ])
    ])
  ]);
}

/* ==========================================================================
   Online Legado Reader — Stream & Cache (边看边下 + 阅读中一键换源)
   ========================================================================== */

async function onlineSaveCurrentMeta(sess) {
  if (!sess) return;
  const payload = {
    bookId: sess.bookId,
    name: sess.name,
    author: sess.author,
    intro: sess.intro,
    coverFile: sess.coverFile || '',
    activeSource: sess.activeSource,
    altSources: sess.altSources || [],
    chapters: sess.chapters
  };
  await C('online_save_book_meta', { bookId: sess.bookId, metaJson: JSON.stringify(payload) });
}

async function onlineEnsureChapter(index, forceRefresh = false) {
  const sess = onlineSession.value;
  if (!sess || s.value?.filepath !== sess.filepath) return false;
  if (index < 0 || index >= sess.chapters.length) return false;
  const chMeta = sess.chapters[index];
  const liveCh = i.value[index];
  if (!liveCh) return false;
  if (!forceRefresh && liveCh.__onlineLoaded) return true;
  if (sess.loadingSet.has(index)) return false;
  sess.loadingSet.add(index);
  onlineLoadingMap.value = { ...onlineLoadingMap.value, [index]: true };
  if (!liveCh.content || forceRefresh) {
    liveCh.content = '正在加载章节内容（边看边下）…';
  }
  try {
    const res = await C('online_fetch_and_cache_chapter', {
      bookId: sess.bookId,
      index,
      source: sess.activeSource,
      chapterUrl: chMeta.url,
      forceRefresh
    });
    if (onlineSession.value?.bookId !== sess.bookId || s.value?.filepath !== sess.filepath) return false;
    const rawResText = String(res?.text || '');
    // Auto-promote bookSourceType===0 image/comic chapters (e.g., 紳士漫畫 / 豆包漫画) into the Comic Reader seamlessly!
    if (rawResText.startsWith('__COMIC_IMAGES__\n')) {
      onlineCachedMap.value = { ...onlineCachedMap.value, [index]: true };
      sess.cachedCount = Math.max(res?.cachedCount ?? 0, Object.keys(onlineCachedMap.value).length);
      onlineSession.value = { ...sess };
      if (s.value.mediaType !== 'online-comic') {
        s.value = { ...s.value, mediaType: 'online-comic', format: 'comic' };
        if (typeof mediaLoadOnlineComicChapter === 'function') {
          Pt(() => mediaLoadOnlineComicChapter(l.value, false));
        }
      }
      return true;
    }
    const hasText = !!(rawResText && rawResText.trim());
    liveCh.__rawOnlineText = rawResText;
    liveCh.content = hasText
      ? (typeof advApplyOnlineText === 'function' ? advApplyOnlineText(rawResText, 'body', sess.filepath, sess.name) : rawResText)
      : '（本章未解析到正文，可点击上方「换源」切换其他书源）';
    liveCh.__onlineLoaded = true;
    if (hasText) {
      onlineCachedMap.value = { ...onlineCachedMap.value, [index]: true };
    }
    const nextCount = Math.max(res?.cachedCount ?? 0, Object.keys(onlineCachedMap.value).length);
    sess.cachedCount = nextCount;
    onlineSession.value = { ...sess };
    if (typeof bookPageMode !== 'undefined' && bookPageMode.value && index === l.value && typeof bookPageScheduleMeasure === 'function') {
      Pt(() => bookPageScheduleMeasure(false));
    }
    return true;
  } catch (err) {
    if (onlineSession.value?.bookId === sess.bookId && i.value[index]) {
      i.value[index].content = `本章加载失败：${err?.message || err}\n\n可点击工具栏「换源」切换到其他书源重试。`;
    }
    return false;
  } finally {
    sess.loadingSet.delete(index);
    if (onlineLoadingMap.value[index]) {
      const nextLoading = { ...onlineLoadingMap.value };
      delete nextLoading[index];
      onlineLoadingMap.value = nextLoading;
    }
  }
}

function onlineSchedulePrefetch(centerIdx) {
  clearTimeout(onlinePrefetchTimer);
  onlinePrefetchTimer = setTimeout(async () => {
    const sess = onlineSession.value;
    if (!sess || s.value?.filepath !== sess.filepath) return;
    await onlineEnsureChapter(centerIdx, false);
    // Quietly pre-cache next 3 chapters on disk (边看边下!)
    for (let offset = 1; offset <= 3; offset++) {
      if (onlineSession.value?.bookId !== sess.bookId || s.value?.filepath !== sess.filepath) return;
      if (s.value?.mediaType === 'online-comic') return;
      const nextIdx = centerIdx + offset;
      if (nextIdx >= sess.chapters.length) break;
      await onlineEnsureChapter(nextIdx, false);
    }
  }, 120);
}

async function openOnlineLegadoBook({ name, author, intro, coverUrl, coverFile, activeSource, altSources, chapters, startChapterIndex = null }) {
  if (!chapters?.length) {
    F('该书暂无可用章节目录');
    return;
  }
  const bookId = shelfHashId(name + '|' + (author || ''));
  const filepath = 'legado-book:' + bookId;

  // Cache cover onto disk if provided
  let finalCoverFile = coverFile || shelfGetBookMeta(filepath).coverFile || '';
  if (!finalCoverFile && coverUrl) {
    const cov = await shelfFetchRemoteCover(coverUrl, activeSource?.bookSourceUrl || '');
    if (cov?.coverFile) {
      finalCoverFile = cov.coverFile;
      shelfSetCoverUri(filepath, cov.dataUri);
    }
  }

  let cachedIndices = [];
  try { cachedIndices = await C('online_cached_indices', { bookId }); } catch {}
  const initCached = {};
  if (Array.isArray(cachedIndices)) {
    for (const ci of cachedIndices) initCached[ci] = true;
  }
  onlineCachedMap.value = initCached;
  onlineLoadingMap.value = {};
  onlineFindMoreStatus.value = '';

  const normalizedAlt = Array.isArray(altSources) ? [...altSources] : [];
  if (activeSource?.bookSourceUrl && !normalizedAlt.some(a => a.sourceUrl === activeSource.bookSourceUrl)) {
    normalizedAlt.unshift({
      sourceUrl: activeSource.bookSourceUrl,
      sourceName: activeSource.bookSourceName || '当前书源',
      bookUrl: '',
      author: author || '',
      lastChapter: ''
    });
  }

  const sess = {
    bookId,
    filepath,
    name,
    author: author || '',
    intro: intro || '',
    coverFile: finalCoverFile,
    activeSource,
    altSources: normalizedAlt,
    chapters: chapters.map((ch, idx) => ({ index: idx, title: ch.title, url: ch.url })),
    cachedCount: Object.keys(initCached).length,
    loadingSet: new Set()
  };
  onlineSession.value = sess;
  await onlineSaveCurrentMeta(sess);
  await shelfPatchBookMeta(filepath, {
    title: name,
    author: author || null,
    intro: intro || null,
    coverFile: finalCoverFile || null,
    sourceName: activeSource?.bookSourceName || null,
    isOnline: true
  });

  const isComic = typeof legadoIsComicSource === 'function'
    ? legadoIsComicSource(activeSource)
    : activeSource?.bookSourceType === 2;
  const bookPayload = {
    filename: name,
    filepath,
    format: isComic ? 'comic' : 'txt',
    size: chapters.length,
    encoding: isComic ? 'COMIC' : 'UTF-8',
    onlineBookId: bookId,
    mediaType: isComic ? 'online-comic' : undefined,
    chapters: chapters.map(ch => ({
      title: !isComic && typeof advApplyOnlineText === 'function' ? advApplyOnlineText(ch.title, 'title', filepath, name) : ch.title,
      __rawOnlineTitle: ch.title,
      content: isComic ? '' : '正在加载章节内容（边看边下）…'
    }))
  };
  advBaseZn(bookPayload);
  const explicitIdx = typeof startChapterIndex === 'number' && Number.isFinite(startChapterIndex)
    ? Math.max(0, Math.min(chapters.length - 1, Math.floor(startChapterIndex)))
    : null;
  if (explicitIdx !== null) {
    l.value = explicitIdx;
    if (!isComic) {
      Pt(() => {
        if (typeof infJump === 'function') infJump(explicitIdx);
        if (b.value) b.value.scrollTop = 0;
        onlineSchedulePrefetch(explicitIdx);
      });
    } else {
      Pt(() => mediaLoadOnlineComicChapter(explicitIdx, false));
    }
    return;
  }
  if (isComic) {
    Pt(() => mediaLoadOnlineComicChapter(l.value, false));
  } else {
    Pt(() => onlineSchedulePrefetch(l.value));
  }
}

async function restoreOnlineLegadoBook(filepath) {
  const bookId = filepath.slice('legado-book:'.length);
  try {
    const raw = await C('online_load_book_meta', { bookId });
    if (!raw) {
      F('找不到该在线书籍的缓存记录，请重新搜索打开。');
      return;
    }
    const meta = JSON.parse(raw);
    await openOnlineLegadoBook(meta);
  } catch (err) {
    F('打开在线书籍失败：' + (err?.message || err));
  }
}

async function onlineSwitchActiveSource(altItem) {
  const sess = onlineSession.value;
  if (!sess || onlineSwitchBusy.value) return;
  const targetSource = legadoSources.value.find(src => src.bookSourceUrl === altItem.sourceUrl) || altItem.sourceObj;
  if (!targetSource) { F('找不到该书源配置'); return; }
  onlineSwitchBusy.value = true;
  try {
    const detail = await C('legado_book_detail', { source: targetSource, bookUrl: altItem.bookUrl });
    if (!detail?.chapters?.length) {
      F(`「${targetSource.bookSourceName}」未解析到目录，请换另一个源`);
      return;
    }
    const currentTitle = (i.value[l.value]?.title || '').replace(/\s+/g, '');
    let matchedIdx = detail.chapters.findIndex(ch => ch.title.replace(/\s+/g, '') === currentTitle);
    if (matchedIdx < 0) matchedIdx = Math.min(l.value, detail.chapters.length - 1);

    await C('online_clear_chapter_cache', { bookId: sess.bookId });
    onlineCachedMap.value = {};
    onlineLoadingMap.value = {};
    sess.activeSource = targetSource;
    sess.chapters = detail.chapters.map((ch, idx) => ({ index: idx, title: ch.title, url: ch.url }));
    sess.cachedCount = 0;
    sess.loadingSet.clear();
    onlineSession.value = { ...sess };
    await onlineSaveCurrentMeta(sess);
    await shelfPatchBookMeta(sess.filepath, { sourceName: targetSource.bookSourceName });

    // Swap live chapters seamlessly in reader
    const isComic = typeof legadoIsComicSource === 'function'
      ? legadoIsComicSource(targetSource)
      : targetSource.bookSourceType === 2;
    if (s.value) s.value.mediaType = isComic ? 'online-comic' : undefined;
    i.value = sess.chapters.map(ch => ({
      title: !isComic && typeof advApplyOnlineText === 'function' ? advApplyOnlineText(ch.title, 'title', sess.filepath, sess.name) : ch.title,
      __rawOnlineTitle: ch.title,
      content: isComic ? '' : '正在从新书源加载…'
    }));
    l.value = matchedIdx;
    if (isComic) {
      onlinePanelOpen.value = false;
      F(`已换源至「${targetSource.bookSourceName}」`);
      Pt(() => mediaLoadOnlineComicChapter(matchedIdx, false));
    } else {
      if (typeof mediaCloseSession === 'function') mediaCloseSession();
      infJump(matchedIdx);
      onlinePanelOpen.value = false;
      F(`已换源至「${targetSource.bookSourceName}」`);
      Pt(() => onlineSchedulePrefetch(matchedIdx));
    }
  } catch (err) {
    F('换源失败：' + (err?.message || err));
  } finally {
    onlineSwitchBusy.value = false;
  }
}

async function onlineFindMoreSources() {
  const sess = onlineSession.value;
  if (!sess || typeof legadoFindMoreSources !== 'function' || legadoFindingMoreSources.value) return;
  onlineFindMoreStatus.value = '正在高速并发扫描全部剩余启用书源（无数量上限）…';
  try {
    const existing = sess.altSources || [];
    const { added, searched, exhausted } = await legadoFindMoreSources(sess.name, sess.author, existing);
    if (exhausted) {
      onlineFindMoreStatus.value = `已启用书源均已在列表中（当前共 ${existing.length} 个备选源）`;
      return;
    }
    if (added.length) {
      const mapped = added.map(o => ({
        sourceUrl: o.sourceUrl,
        sourceName: o.sourceName,
        bookUrl: o.bookUrl,
        author: o.author || '',
        lastChapter: o.lastChapter || ''
      }));
      sess.altSources = [...existing, ...mapped];
      onlineSession.value = { ...sess };
      await onlineSaveCurrentMeta(sess);
      onlineFindMoreStatus.value = `扫描 ${searched} 个书源，新增 ${added.length} 个可用换源（共 ${sess.altSources.length} 源）`;
      F(`全源换源扫描完成：新增 ${added.length} 个备选源（共 ${sess.altSources.length} 源）`);
    } else {
      onlineFindMoreStatus.value = `已扫描其余 ${searched} 个书源，未发现更多同名书源（当前共 ${existing.length} 源）`;
    }
  } catch (err) {
    onlineFindMoreStatus.value = '全源搜索出错：' + (err?.message || err);
  }
}

async function onlineCacheNextBatch(count = 30) {
  const sess = onlineSession.value;
  if (!sess || onlineCacheAheadBusy.value) return;
  onlineCacheAheadBusy.value = true;
  const start = l.value;
  const end = Math.min(sess.chapters.length, start + count);
  let ok = 0;
  try {
    for (let idx = start; idx < end; idx++) {
      if (onlineSession.value?.bookId !== sess.bookId || s.value?.filepath !== sess.filepath) break;
      if (await onlineEnsureChapter(idx, false)) ok++;
    }
    const finalCount = onlineSession.value?.cachedCount ?? Object.keys(onlineCachedMap.value).length;
    F(`已离线缓存 ${ok} 章（共已缓存 ${finalCount} / ${sess.chapters.length} 章）`);
  } finally {
    onlineCacheAheadBusy.value = false;
  }
}

function onlineSyncActiveAfterClear(bookId) {
  const sess = onlineSession.value;
  if (!sess) return;
  if (bookId && sess.bookId !== bookId) return;
  onlineCachedMap.value = {};
  onlineLoadingMap.value = {};
  sess.cachedCount = 0;
  sess.loadingSet.clear();
  onlineSession.value = { ...sess };
  if (s.value?.filepath === sess.filepath && Array.isArray(i.value)) {
    for (const ch of i.value) {
      if (ch) ch.__onlineLoaded = false;
    }
  }
}

async function onlineClearCurrentBookCache() {
  const sess = onlineSession.value;
  if (!sess || onlineCacheBusy.value) return;
  onlineCacheBusy.value = true;
  try {
    const res = await C('online_clear_book_cache', { bookId: sess.bookId, removeMeta: false });
    onlineSyncActiveAfterClear(sess.bookId);
    const freed = formatCacheBytes(res?.freedBytes || 0);
    F(`已清理《${sess.name}》的 ${res?.clearedChapters || 0} 章缓存（释放 ${freed}），正在重新拉取当前章节…`);
    if (s.value?.filepath === sess.filepath) {
      if (s.value.mediaType === 'online-comic' && typeof mediaLoadOnlineComicChapter === 'function') {
        await mediaLoadOnlineComicChapter(l.value, true);
      } else {
        await onlineEnsureChapter(l.value, true);
      }
    }
    if (onlineCacheModalOpen.value) await refreshOnlineCacheSummary();
  } catch (err) {
    F('清理缓存失败：' + (err?.message || err));
  } finally {
    onlineCacheBusy.value = false;
  }
}

async function refreshOnlineCacheSummary() {
  onlineCacheLoading.value = true;
  try {
    onlineCacheData.value = await C('online_cache_summary');
  } catch (err) {
    F('读取缓存统计失败：' + (err?.message || err));
  } finally {
    onlineCacheLoading.value = false;
  }
}

async function openOnlineCacheModal() {
  onlineCacheModalOpen.value = true;
  await refreshOnlineCacheSummary();
}

async function onlineClearBookFromManager(bookInfo, removeMeta = false) {
  if (!bookInfo || onlineCacheBusy.value) return;
  onlineCacheBusy.value = true;
  try {
    const res = await C('online_clear_book_cache', { bookId: bookInfo.bookId, removeMeta });
    onlineSyncActiveAfterClear(bookInfo.bookId);
    if (removeMeta && onlineSession.value?.bookId === bookInfo.bookId && s.value?.filepath === bookInfo.filepath) {
      Vi();
    }
    F(removeMeta
      ? `已彻底清除《${bookInfo.name}》的全部缓存（释放 ${formatCacheBytes(res?.freedBytes || 0)}）`
      : `已清理《${bookInfo.name}》的 ${res?.clearedChapters || 0} 章正文缓存（释放 ${formatCacheBytes(res?.freedBytes || 0)}）`);
    await refreshOnlineCacheSummary();
  } catch (err) {
    F('清理失败：' + (err?.message || err));
  } finally {
    onlineCacheBusy.value = false;
  }
}

async function onlineReleaseComicTempFromManager() {
  if (onlineCacheBusy.value) return;
  onlineCacheBusy.value = true;
  try {
    const res = await C('comic_release_temp_images', { bookId: null, keepUrls: null });
    F(`已释放 ${res?.removedFiles || 0} 张漫画临时图片（释放 ${formatCacheBytes(res?.freedBytes || 0)}）`);
    await refreshOnlineCacheSummary();
  } catch (err) {
    F('释放漫画临时图片失败：' + (err?.message || err));
  } finally {
    onlineCacheBusy.value = false;
  }
}

async function onlineClearAllFromManager(includeCovers = false) {
  if (onlineCacheBusy.value) return;
  onlineCacheBusy.value = true;
  try {
    const res = await C('online_clear_all_cache', { includeCovers });
    onlineSyncActiveAfterClear(null);
    if (includeCovers) {
      shelfCoverUris.value = {};
      for (const k of Object.keys(shelfCoverFiles)) delete shelfCoverFiles[k];
    }
    const extraCover = includeCovers && res?.clearedCovers ? `与 ${res.clearedCovers} 张封面` : '';
    F(`已清理 ${res?.clearedBooks || 0} 本书共 ${res?.clearedChapters || 0} 章缓存${extraCover}（释放 ${formatCacheBytes(res?.freedBytes || 0)}）`);
    await refreshOnlineCacheSummary();
  } catch (err) {
    F('清理全部缓存失败：' + (err?.message || err));
  } finally {
    onlineCacheBusy.value = false;
  }
}

async function onlineExportToLocalTxt() {
  const sess = onlineSession.value;
  if (!sess) return;
  if (!legadoSaveDir.value) {
    await legadoPickSaveDir();
    if (!legadoSaveDir.value) return;
  }
  F(`正在下载并保存《${sess.name}》到 ${legadoSaveDir.value}…`);
  try {
    const res = await C('legado_download_book', {
      source: sess.activeSource,
      bookName: sess.name,
      author: sess.author || '',
      chapters: sess.chapters,
      saveDir: legadoSaveDir.value
    });
    if (res?.filepath) {
      await shelfPatchBookMeta(res.filepath, {
        title: sess.name,
        author: sess.author || null,
        intro: sess.intro || null,
        coverFile: sess.coverFile || null,
        sourceName: sess.activeSource?.bookSourceName || null
      });
      F(`已导出至本地：${res.filepath}`);
    }
  } catch (err) {
    F('导出本地 TXT 失败：' + (err?.message || err));
  }
}

async function onlineExportComicLocal(format = 'cbz') {
  const sess = onlineSession.value;
  if (!sess) return;
  if (!legadoSaveDir.value) {
    await legadoPickSaveDir();
    if (!legadoSaveDir.value) return;
  }
  const label = format === 'folder' ? '图片文件夹' : 'CBZ 漫画包';
  F(`正在下载《${sess.name}》为${label}到 ${legadoSaveDir.value}…`);
  try {
    const res = await C('legado_download_comic', {
      source: sess.activeSource,
      bookName: sess.name,
      chapters: sess.chapters,
      saveDir: legadoSaveDir.value,
      format
    });
    if (res?.filepath) {
      if (format === 'cbz') {
        await shelfPatchBookMeta(res.filepath, {
          title: sess.name,
          author: sess.author || null,
          intro: sess.intro || null,
          coverFile: sess.coverFile || null,
          sourceName: sess.activeSource?.bookSourceName || null
        });
      }
      F(`已导出${label}（${res.savedChapters} 话 / ${res.savedImages} 图）：${res.filepath}`);
    }
  } catch (err) {
    F(`导出漫画${label}失败：` + (err?.message || err));
  }
}

function renderOnlineReaderControls() {
  const sess = onlineSession.value;
  if (!s.value || !sess || s.value.filepath !== sess.filepath) return ce('', true);
  return (R(), O('button', {
    type: 'button',
    class: 'btn ebook-mode-toggle online-source-pill',
    title: '在线阅读（边看边下）：点击换源、缓存更多章节或存为本地 TXT',
    onClick: () => { onlinePanelOpen.value = !onlinePanelOpen.value; }
  }, [
    c('span', null, `换源 · ${sess.activeSource?.bookSourceName || '书源'}`),
    c('span', { class: 'online-cache-badge' }, `${sess.cachedCount}/${sess.chapters.length}`)
  ], -2));
}

function renderOnlineSwitchModal() {
  const sess = onlineSession.value;
  if (!onlinePanelOpen.value || !sess || s.value?.filepath !== sess.filepath) return ce('', true);
  return (R(), O('div', {
    class: 'legado-modal-mask',
    onClick: e => { if (e.target === e.currentTarget) onlinePanelOpen.value = false; }
  }, [
    c('div', { class: 'legado-modal', role: 'dialog', 'aria-label': '在线换源与离线缓存' }, [
      c('header', { class: 'legado-modal-head' }, [
        c('h3', null, `在线阅读 · ${sess.name}`),
        c('button', { type: 'button', class: 'legado-modal-close', onClick: () => { onlinePanelOpen.value = false; } }, '×')
      ]),
      c('div', { class: 'legado-modal-body' }, [
        c('div', { class: 'online-status-bar' }, [
          c('span', null, `当前书源：${sess.activeSource?.bookSourceName} · 已边看边下缓存 ${sess.cachedCount} / ${sess.chapters.length} 章`),
          c('div', { class: 'online-status-actions' }, [
            c('button', { type: 'button', class: 'legado-link-btn', onClick: () => onlineEnsureChapter(l.value, true) }, '重拉本章'),
            c('button', { type: 'button', class: 'legado-link-btn', disabled: onlineCacheAheadBusy.value, onClick: () => onlineCacheNextBatch(30) },
              onlineCacheAheadBusy.value ? '缓存中…' : '缓存后 30 章'),
            c('button', { type: 'button', class: 'legado-link-btn danger', disabled: onlineCacheBusy.value, onClick: onlineClearCurrentBookCache },
              onlineCacheBusy.value ? '清理中…' : '清空本书缓存'),
            c('button', { type: 'button', class: 'legado-link-btn', onClick: openOnlineCacheModal }, '存储管理…'),
            s.value?.mediaType === 'online-comic'
              ? c('button', { type: 'button', class: 'legado-link-btn primary-tint', onClick: () => onlineExportComicLocal('cbz') }, '下载为 CBZ')
              : c('button', { type: 'button', class: 'legado-link-btn', onClick: onlineExportToLocalTxt }, '存为本地 TXT'),
            s.value?.mediaType === 'online-comic'
              ? c('button', { type: 'button', class: 'legado-link-btn', onClick: () => onlineExportComicLocal('folder') }, '下载图片文件夹')
              : null
          ])
        ]),
        c('div', { class: 'online-alt-head' }, [
          c('h4', { class: 'online-alt-title' }, `可用书源切换（共 ${Math.max(1, sess.altSources.length)} 个，无上限）`),
          c('button', {
            type: 'button',
            class: 'legado-link-btn primary-tint',
            disabled: typeof legadoFindingMoreSources !== 'undefined' && legadoFindingMoreSources.value,
            onClick: onlineFindMoreSources
          }, (typeof legadoFindingMoreSources !== 'undefined' && legadoFindingMoreSources.value) ? '全源扫描中…' : '全源搜更多书源')
        ]),
        onlineFindMoreStatus.value ? c('p', { class: 'legado-meta' }, onlineFindMoreStatus.value) : null,
        sess.altSources.length
          ? c('ul', { class: 'online-alt-list' }, sess.altSources.map((alt, idx) => {
              const isActive = alt.sourceUrl === sess.activeSource?.bookSourceUrl;
              return c('li', { key: alt.sourceUrl + '|' + idx, class: ue(['online-alt-item', { active: isActive }]) }, [
                c('div', { class: 'online-alt-info' }, [
                  c('strong', null, alt.sourceName),
                  c('span', null, [alt.author, alt.lastChapter].filter(Boolean).join(' · ') || alt.bookUrl)
                ]),
                isActive
                  ? c('span', { class: 'legado-engine-tag is-native' }, '当前使用')
                  : c('button', {
                      type: 'button',
                      class: 'home-nav-btn',
                      disabled: onlineSwitchBusy.value,
                      onClick: () => onlineSwitchActiveSource(alt)
                    }, onlineSwitchBusy.value ? '切换中…' : '切到此源')
              ]);
            }))
          : c('p', { class: 'legado-hint' }, '当前仅有 1 个书源；点击右上角「全源搜更多书源」即可立即检索所有启用书源。')
      ])
    ])
  ], -2));
}

function renderOnlineCacheModal() {
  if (!onlineCacheModalOpen.value) return ce('', true);
  const info = onlineCacheData.value;
  const books = info?.books || [];
  return (R(), O('div', {
    class: 'legado-modal-mask',
    onClick: e => { if (e.target === e.currentTarget) onlineCacheModalOpen.value = false; }
  }, [
    c('div', { class: 'legado-modal online-cache-modal', role: 'dialog', 'aria-label': '在线阅读缓存与本地存储管理' }, [
      c('header', { class: 'legado-modal-head' }, [
        c('h3', null, '在线阅读缓存清理与存储管理'),
        c('button', { type: 'button', class: 'legado-modal-close', 'aria-label': '关闭', onClick: () => { onlineCacheModalOpen.value = false; } }, '×')
      ]),
      c('div', { class: 'legado-modal-body' }, [
        onlineCacheLoading.value && !info
          ? c('p', { class: 'legado-hint' }, '正在统计本地在线缓存占用…')
          : c('div', { class: 'cache-manager-wrap' }, [
              c('div', { class: 'cache-stats-grid' }, [
                c('div', { class: 'cache-stat-card' }, [
                  c('span', { class: 'cache-stat-label' }, '在线章节文本缓存'),
                  c('strong', { class: 'cache-stat-val' }, formatCacheBytes(info?.totalBytes || 0)),
                  c('span', { class: 'cache-stat-sub' }, `${info?.totalBooks || 0} 本书 · ${info?.totalChapters || 0} 章`)
                ]),
                c('div', { class: 'cache-stat-card' }, [
                  c('span', { class: 'cache-stat-label' }, '漫画临时图片缓存（自动释放）'),
                  c('strong', { class: 'cache-stat-val' }, formatCacheBytes(info?.comicTempBytes || 0)),
                  c('span', { class: 'cache-stat-sub' }, `${info?.comicTempFiles || 0} 张未保存图片 · 退出自动清理`)
                ]),
                c('div', { class: 'cache-stat-card' }, [
                  c('span', { class: 'cache-stat-label' }, '本地封面缓存占用'),
                  c('strong', { class: 'cache-stat-val' }, formatCacheBytes(info?.coverBytes || 0)),
                  c('span', { class: 'cache-stat-sub' }, `${info?.coverFiles || 0} 张封面图片`)
                ])
              ]),
              typeof mediaGetComicCacheConfig === 'function' ? (() => {
                const cfg = mediaGetComicCacheConfig();
                return c('div', { class: 'legado-edit-field', style: 'padding:10px 12px;border:1px solid var(--border);border-radius:10px;background:color-mix(in srgb,var(--reader-bg) 55%,var(--panel-bg))' }, [
                  c('strong', { style: 'font-size:12.5px' }, '漫画临时图片自动释放策略（仅影响未离线下载为 CBZ/文件夹的临时图）'),
                  c('div', { style: 'display:flex;gap:14px;flex-wrap:wrap;margin-top:6px;font-size:12.5px' }, [
                    c('label', { style: 'display:inline-flex;align-items:center;gap:5px;cursor:pointer' }, [
                      c('input', {
                        type: 'checkbox',
                        checked: cfg.autoReleaseOnChapter,
                        onChange: e => { mediaSetComicCacheConfig({ autoReleaseOnChapter: e.target.checked }); refreshOnlineCacheSummary(); }
                      }),
                      c('span', null, '切话自动释放旧章节图片')
                    ]),
                    c('label', { style: 'display:inline-flex;align-items:center;gap:5px;cursor:pointer' }, [
                      c('input', {
                        type: 'checkbox',
                        checked: cfg.autoReleaseOnExit,
                        onChange: e => { mediaSetComicCacheConfig({ autoReleaseOnExit: e.target.checked }); refreshOnlineCacheSummary(); }
                      }),
                      c('span', null, '退出漫画/关闭软件自动释放')
                    ]),
                    c('label', { style: 'display:inline-flex;align-items:center;gap:5px' }, [
                      c('span', null, 'LRU 上限：'),
                      c('select', {
                        class: 'legado-group-select',
                        value: String(cfg.maxTempMb),
                        onChange: e => { mediaSetComicCacheConfig({ maxTempMb: Number(e.target.value) }); F(`漫画临时缓存上限已设为 ${e.target.value} MB`); }
                      }, [
                        c('option', { value: '50' }, '50 MB'),
                        c('option', { value: '120' }, '120 MB（默认）'),
                        c('option', { value: '250' }, '250 MB'),
                        c('option', { value: '500' }, '500 MB')
                      ])
                    ])
                  ])
                ]);
              })() : null,
              info?.cacheDir
                ? c('p', { class: 'cache-dir-path', title: info.cacheDir }, `缓存目录：${info.cacheDir}`)
                : null,
              c('div', { class: 'cache-global-actions' }, [
                c('button', {
                  type: 'button',
                  class: 'home-nav-btn primary',
                  disabled: onlineCacheBusy.value || !(info?.comicTempFiles),
                  onClick: onlineReleaseComicTempFromManager
                }, onlineCacheBusy.value ? '释放中…' : `释放全部漫画临时图 (${formatCacheBytes(info?.comicTempBytes || 0)})`),
                c('button', {
                  type: 'button',
                  class: 'legado-link-btn',
                  disabled: onlineCacheBusy.value || (!(info?.totalChapters) && !(info?.comicTempFiles)),
                  onClick: () => onlineClearAllFromManager(false)
                }, '清空全部正文与临时图（保留书架）'),
                c('button', {
                  type: 'button',
                  class: 'legado-link-btn danger',
                  disabled: onlineCacheBusy.value || (!(info?.totalChapters) && !(info?.coverFiles) && !(info?.comicTempFiles)),
                  onClick: () => onlineClearAllFromManager(true)
                }, '清空正文 + 临时图 + 封面'),
                c('button', {
                  type: 'button',
                  class: 'legado-link-btn',
                  disabled: onlineCacheLoading.value,
                  onClick: refreshOnlineCacheSummary
                }, '刷新统计')
              ]),
              c('p', { class: 'legado-hint cache-tip' }, '「清正文缓存」仅删除已下载的章节文本（修复缓存失效、乱码并释放磁盘空间），保留书架记录与阅读进度，再次阅读时会自动重新边看边下。'),
              books.length
                ? c('ul', { class: 'cache-books-list' }, books.map(b =>
                    c('li', { key: b.bookId, class: 'cache-book-row' }, [
                      c('div', { class: 'cache-book-meta' }, [
                        c('strong', null, b.name),
                        c('span', null, [
                          b.sourceName ? `源：${b.sourceName}` : '',
                          `已缓存 ${b.cachedChapters} / ${b.totalChapters} 章`,
                          formatCacheBytes(b.bytes)
                        ].filter(Boolean).join(' · '))
                      ]),
                      c('div', { class: 'cache-book-actions' }, [
                        c('button', {
                          type: 'button',
                          class: 'legado-row-btn',
                          disabled: onlineCacheBusy.value || !b.cachedChapters,
                          onClick: () => onlineClearBookFromManager(b, false)
                        }, '清正文缓存'),
                        c('button', {
                          type: 'button',
                          class: 'legado-row-btn danger',
                          disabled: onlineCacheBusy.value,
                          onClick: () => onlineClearBookFromManager(b, true)
                        }, '彻底删除')
                      ])
                    ])
                  ))
                : c('div', { class: 'legado-empty-state' }, [
                    c('p', null, '当前暂无在线阅读章节缓存，本地存储很干净。')
                  ])
            ])
      ])
    ])
  ], -2));
}

// Keep online stream-and-cache active whenever chapter or visible slice changes
xn(() => [l.value, s.value?.filepath], ([idx, fp]) => {
  if (onlineSession.value && fp === onlineSession.value.filepath) {
    onlineSchedulePrefetch(idx);
  }
});
xn(() => A.value.length, () => {
  if (shelfMetaLoaded.value) shelfHydrateAllCovers();
});

shelfInitMeta();
