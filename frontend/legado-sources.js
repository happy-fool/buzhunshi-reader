/* ==========================================================================
   Legado / Legado_Max Book Source Search, Full-Page Manager & Local Saver
   ========================================================================== */

const legadoSaveDirKey = 'xiyue_legado_save_dir_v1';
const legadoHistoryKey = 'xiyue_legado_history_v1';
const legadoCustomGroupsKey = 'xiyue_legado_custom_groups_v1';
const legadoHomeTab = _('bookshelf'); // 'bookshelf' | 'legado' | 'sources'
const legadoSources = _([]);
const legadoLoaded = _(false);
const legadoCustomGroups = _((() => {
  try { const a = JSON.parse(localStorage.getItem(legadoCustomGroupsKey) || '[]'); return Array.isArray(a) ? a.filter(Boolean) : []; } catch { return []; }
})());

// Search state (Legado_Max aggregated search + history + precise match + group/favorite priority)
const legadoQuery = _('');
const legadoSearchScope = _('all'); // 'all' | 'favorites' | 'group:<name>' | 'source:<url>'
const legadoSearchLimit = _(80); // 40 | 80 | 200 | 0 (unlimited)
const legadoSearching = _(false);
const legadoSearchProgress = _(null); // { searchId, done, total, matchedSources, hitItems, failedSources, lastSource, finished, cancelled }
let legadoActiveSearchId = 0;
const legadoResults = _([]);
const legadoSearchMeta = _('');
const legadoPreciseOnly = _(false);
const legadoFindingMoreSources = _(false);
const legadoFindMoreStatus = _('');
const legadoHistory = _((() => {
  try { const a = JSON.parse(localStorage.getItem(legadoHistoryKey) || '[]'); return Array.isArray(a) ? a.slice(0, 12) : []; } catch { return []; }
})());

// Book detail & instant source switcher state
const legadoDetailGroup = _(null); // aggregated book { key, name, author, kind, intro, coverUrl, lastChapter, origins: [...] }
const legadoDetailBook = _(null);  // currently selected origin item
const legadoDetailData = _(null);
const legadoDetailLoading = _(false);
const legadoDetailError = _('');
const legadoSourcePickerOpen = _(false);
const legadoTocFilter = _('');
const legadoTocPage = _(0);
const legadoTocPageSize = 300;
const legadoRangeStart = _(1);
const legadoRangeEnd = _(0);

const legadoSaveDir = _(localStorage.getItem(legadoSaveDirKey) || '');
const legadoDownloading = _(false);
const legadoDownloadProgress = _(null);
const legadoLastSaved = _(null);
const legadoComicFormat = _(localStorage.getItem('xiyue_comic_dl_format') || 'cbz'); // 'cbz' | 'folder'
const legadoProtectFavs = _(localStorage.getItem('xiyue_legado_protect_favs') !== 'false'); // default true
const legadoAuthMap = _({}); // { [host]: string[] cookie names }

// Modals (chapter preview with prev/next + single source rule inspector + source group/order editor + source debugger/login + 4-step comic debugger + selective collection import)
const legadoPreview = _(null); // { index, title, content, loading, error, isComic, comicPages }
const legadoInspectSource = _(null);
const legadoEditSource = _(null); // { bookSourceUrl, bookSourceName, favorite, customOrder, groups: [], newGroup: '' }
const legadoDebugModal = _(null); // { source, keyword, running, result, cookieText, syncing }
const legadoComicDebugModal = _(null); // { source, keyword, running, result, cookieText, syncing }
const legadoImportPicker = _(null); // { sources, skipped, nativeCount, jsCount, comicCount, query, filter, group, selectedMap, page, committing, onCommitted }
const legadoManageDeleteConfirm = _(false);

// Full-page Source Manager state
const legadoImportMode = _('url'); // 'url' | 'file' | 'paste'
const legadoImportUrl = _('');
const legadoImportPaste = _('');
const legadoImportBusy = _(false);
const legadoManageStatus = _('');
const legadoManageError = _('');
const legadoManageQuery = _('');
const legadoManageFilter = _('all'); // 'all' | 'favorite' | 'native' | 'enabled' | 'disabled' | 'js'
const legadoManageGroup = _('');
const legadoManageSort = _('priority'); // 'priority' | 'name' | 'group' | 'speed'
const legadoManagePage = _(1);
const legadoManagePageSize = 40;
const legadoTestResults = _({}); // { [sourceUrl]: { testing, ok, count, elapsedMs, message, sampleTitle } }
const legadoBatchTesting = _(false);
const legadoNewGroupOpen = _(false);
const legadoNewGroupName = _('');
const legadoManageSelectMode = _(false);
const legadoManageSelected = _([]); // array of bookSourceUrl
const legadoManageBatchGroup = _('');

function legadoIsComicSource(src) {
  if (!src) return false;
  if (Number(src.bookSourceType) === 2) return true;
  const contentRule = String(src.ruleContent?.content || '');
  if (/<img\s+src/i.test(contentRule) || /@tag\.img@|@img@(?:src|data-)/i.test(contentRule)) return true;
  const grp = String(src.bookSourceGroup || '');
  if (/圖集|图集|漫画|漫畫/i.test(grp)) return true;
  return false;
}

function legadoSplitGroups(raw) {
  if (!raw || typeof raw !== 'string') return [];
  const seen = new Set();
  const out = [];
  for (const part of raw.split(/[,，;；]/)) {
    const t = part.trim();
    if (t && !seen.has(t)) { seen.add(t); out.push(t); }
  }
  return out;
}

function legadoJoinGroups(list) {
  const seen = new Set();
  const out = [];
  for (const g of list || []) {
    const t = String(g || '').trim();
    if (t && !seen.has(t)) { seen.add(t); out.push(t); }
  }
  return out.join(',');
}

function legadoSaveCustomGroups(next) {
  const unique = [...new Set((next || []).map(x => String(x || '').trim()).filter(Boolean))];
  legadoCustomGroups.value = unique;
  try { localStorage.setItem(legadoCustomGroupsKey, JSON.stringify(unique)); } catch {}
}

function legadoGetAllGroups() {
  const set = new Set(legadoCustomGroups.value);
  for (const s of legadoSources.value) {
    for (const g of legadoSplitGroups(s.bookSourceGroup)) set.add(g);
  }
  return [...set].sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

function legadoGetPrioritizedSources(list) {
  const arr = Array.isArray(list) ? list : legadoSources.value;
  const idxMap = new Map();
  legadoSources.value.forEach((s, idx) => idxMap.set(s.bookSourceUrl, idx));
  return [...arr].sort((a, b) => {
    const fa = a.favorite ? 0 : 1;
    const fb = b.favorite ? 0 : 1;
    if (fa !== fb) return fa - fb;
    const ja = a.usesJs ? 1 : 0;
    const jb = b.usesJs ? 1 : 0;
    if (ja !== jb) return ja - jb;
    const oa = Number(a.customOrder) || 0;
    const ob = Number(b.customOrder) || 0;
    if (oa !== ob) return oa - ob;
    return (idxMap.get(a.bookSourceUrl) ?? 0) - (idxMap.get(b.bookSourceUrl) ?? 0);
  });
}

async function legadoToggleFavorite(sourceUrl) {
  const next = legadoSources.value.map(item =>
    item.bookSourceUrl === sourceUrl ? { ...item, favorite: !item.favorite } : item
  );
  await legadoPersistSources(next);
}

async function legadoMoveSource(sourceUrl, direction) {
  const ordered = legadoGetPrioritizedSources(legadoSources.value);
  const pos = ordered.findIndex(s => s.bookSourceUrl === sourceUrl);
  if (pos < 0) return;
  const target = ordered[pos];
  // Move within same favorite+engine tier (or top of tier for 'top') so customOrder stays intuitive
  const tierIndices = [];
  ordered.forEach((s, idx) => {
    if (!!s.favorite === !!target.favorite && !!s.usesJs === !!target.usesJs) tierIndices.push(idx);
  });
  const tierPos = tierIndices.indexOf(pos);
  if (tierPos < 0) return;

  const moved = [...ordered];
  if (direction === 'top') {
    const firstIdx = tierIndices[0];
    if (pos === firstIdx) return;
    const [item] = moved.splice(pos, 1);
    moved.splice(firstIdx, 0, item);
  } else if (direction === 'up') {
    if (tierPos <= 0) return;
    const swapIdx = tierIndices[tierPos - 1];
    [moved[swapIdx], moved[pos]] = [moved[pos], moved[swapIdx]];
  } else if (direction === 'down') {
    if (tierPos >= tierIndices.length - 1) return;
    const swapIdx = tierIndices[tierPos + 1];
    [moved[pos], moved[swapIdx]] = [moved[swapIdx], moved[pos]];
  }

  const orderMap = new Map();
  moved.forEach((s, i) => orderMap.set(s.bookSourceUrl, i + 1));
  const next = moved.map(s => ({ ...s, customOrder: orderMap.get(s.bookSourceUrl) || 0 }));
  await legadoPersistSources(next);
  legadoManageSort.value = 'priority';
}

async function legadoCommitSortedOrder(sortedList) {
  if (!sortedList.length) return;
  const orderMap = new Map();
  sortedList.forEach((s, idx) => orderMap.set(s.bookSourceUrl, idx + 1));
  let tail = sortedList.length + 1;
  const next = legadoSources.value.map(s => {
    const ord = orderMap.get(s.bookSourceUrl);
    return { ...s, customOrder: ord != null ? ord : tail++ };
  });
  await legadoPersistSources(next);
  legadoManageSort.value = 'priority';
  legadoManageStatus.value = `已将当前 ${sortedList.length} 个书源的顺序固化为默认搜索优先级。`;
  F('已固化当前排序为默认搜索顺序');
}

function legadoAddCustomGroup() {
  const name = legadoNewGroupName.value.trim().replace(/[,，;；]/g, '');
  if (!name) return;
  if (legadoGetAllGroups().includes(name)) {
    F('分组「' + name + '」已存在');
    return;
  }
  legadoSaveCustomGroups([...legadoCustomGroups.value, name]);
  legadoNewGroupName.value = '';
  legadoNewGroupOpen.value = false;
  legadoManageGroup.value = name;
  legadoManagePage.value = 1;
  legadoManageStatus.value = `已创建书源分组「${name}」，可点击书源的「分组」或「批量管理」将书源加入该分组。`;
  F(`已创建书源分组「${name}」`);
}

async function legadoDeleteCustomGroup(groupName) {
  if (!groupName) return;
  legadoSaveCustomGroups(legadoCustomGroups.value.filter(g => g !== groupName));
  const next = legadoSources.value.map(src => {
    const gs = legadoSplitGroups(src.bookSourceGroup);
    if (!gs.includes(groupName)) return src;
    const filtered = gs.filter(g => g !== groupName);
    return { ...src, bookSourceGroup: filtered.length ? legadoJoinGroups(filtered) : null };
  });
  await legadoPersistSources(next);
  if (legadoManageGroup.value === groupName) legadoManageGroup.value = '';
  if (legadoSearchScope.value === 'group:' + groupName) legadoSearchScope.value = 'all';
  legadoManageStatus.value = `已删除书源分组「${groupName}」（书源本身保留）。`;
  F(`已删除分组「${groupName}」`);
}

function legadoOpenEditSource(src) {
  if (!src) return;
  legadoEditSource.value = {
    bookSourceUrl: src.bookSourceUrl,
    bookSourceName: src.bookSourceName,
    bookSourceType: Number(src.bookSourceType) || 0,
    favorite: !!src.favorite,
    customOrder: Number(src.customOrder) || 0,
    groups: legadoSplitGroups(src.bookSourceGroup),
    newGroup: ''
  };
}

async function legadoSaveEditSource() {
  const ed = legadoEditSource.value;
  if (!ed) return;
  const groups = [...ed.groups];
  const extra = (ed.newGroup || '').trim().replace(/[,，;；]/g, '');
  if (extra && !groups.includes(extra)) {
    groups.push(extra);
    if (!legadoCustomGroups.value.includes(extra)) {
      legadoSaveCustomGroups([...legadoCustomGroups.value, extra]);
    }
  }
  const joined = legadoJoinGroups(groups);
  const next = legadoSources.value.map(src =>
    src.bookSourceUrl === ed.bookSourceUrl
      ? {
          ...src,
          bookSourceType: Number(ed.bookSourceType) || 0,
          favorite: !!ed.favorite,
          customOrder: Number(ed.customOrder) || 0,
          bookSourceGroup: joined || null
        }
      : src
  );
  await legadoPersistSources(next);
  legadoEditSource.value = null;
  F(`已保存「${ed.bookSourceName}」的类型、分组与优先级`);
}

function legadoToggleSelectManage(url) {
  const cur = legadoManageSelected.value;
  legadoManageSelected.value = cur.includes(url) ? cur.filter(x => x !== url) : [...cur, url];
  legadoManageDeleteConfirm.value = false;
}

async function legadoBatchDeleteSelected() {
  const targets = new Set(legadoManageSelected.value);
  if (!targets.size) return;
  const protect = legadoProtectFavs.value;
  let skippedProtected = 0;
  const actuallyDeleted = new Set();
  const next = legadoSources.value.filter(src => {
    if (!targets.has(src.bookSourceUrl)) return true;
    if (protect && src.favorite) {
      skippedProtected++;
      return true;
    }
    actuallyDeleted.add(src.bookSourceUrl);
    return false;
  });
  if (!actuallyDeleted.size) {
    legadoManageDeleteConfirm.value = false;
    F(`选中的 ${skippedProtected} 个均为受保护的 ★ 收藏书源，请先取消收藏或关闭「保护收藏源」`);
    return;
  }
  await legadoPersistSources(next);
  if (legadoSearchScope.value.startsWith('source:')) {
    const scopeUrl = legadoSearchScope.value.slice('source:'.length);
    if (actuallyDeleted.has(scopeUrl)) legadoSearchScope.value = 'all';
  }
  const nextTests = { ...legadoTestResults.value };
  for (const u of actuallyDeleted) delete nextTests[u];
  legadoTestResults.value = nextTests;
  legadoManageSelected.value = [];
  legadoManageDeleteConfirm.value = false;
  const protNote = skippedProtected ? `，已保护跳过 ${skippedProtected} 个 ★ 收藏源` : '';
  legadoManageStatus.value = `已删除 ${actuallyDeleted.size} 个书源${protNote}（当前剩余 ${next.length} 源）。`;
  F(`已删除 ${actuallyDeleted.size} 个书源${protNote}`);
}

async function legadoBatchAssignGroup(groupName, remove = false) {
  const targets = new Set(legadoManageSelected.value);
  if (!targets.size || !groupName) return;
  if (!remove && !legadoCustomGroups.value.includes(groupName)) {
    legadoSaveCustomGroups([...legadoCustomGroups.value, groupName]);
  }
  const next = legadoSources.value.map(src => {
    if (!targets.has(src.bookSourceUrl)) return src;
    const gs = legadoSplitGroups(src.bookSourceGroup);
    const updated = remove
      ? gs.filter(g => g !== groupName)
      : (gs.includes(groupName) ? gs : [...gs, groupName]);
    return { ...src, bookSourceGroup: updated.length ? legadoJoinGroups(updated) : null };
  });
  await legadoPersistSources(next);
  legadoManageStatus.value = remove
    ? `已将 ${targets.size} 个书源移出分组「${groupName}」。`
    : `已将 ${targets.size} 个书源加入分组「${groupName}」。`;
  F(legadoManageStatus.value);
  legadoManageSelected.value = [];
}

async function legadoBatchSetFavorite(flag) {
  const targets = new Set(legadoManageSelected.value);
  if (!targets.size) return;
  const next = legadoSources.value.map(src =>
    targets.has(src.bookSourceUrl) ? { ...src, favorite: !!flag } : src
  );
  await legadoPersistSources(next);
  legadoManageStatus.value = flag ? `已收藏 ${targets.size} 个书源。` : `已取消收藏 ${targets.size} 个书源。`;
  F(legadoManageStatus.value);
  legadoManageSelected.value = [];
}

async function legadoBatchSetEnabled(flag) {
  const targets = new Set(legadoManageSelected.value);
  if (!targets.size) return;
  const next = legadoSources.value.map(src =>
    targets.has(src.bookSourceUrl) ? { ...src, enabled: !!flag } : src
  );
  await legadoPersistSources(next);
  legadoManageStatus.value = flag ? `已启用 ${targets.size} 个书源。` : `已停用 ${targets.size} 个书源。`;
  F(legadoManageStatus.value);
  legadoManageSelected.value = [];
}

async function legadoRefreshAuthStatus() {
  try {
    const map = await C('legado_list_auth_status');
    if (map && typeof map === 'object') legadoAuthMap.value = map;
  } catch {}
}

function legadoSourceHost(url) {
  try { return new URL(String(url || '').trim()).hostname.toLowerCase(); } catch { return ''; }
}

function legadoGetSourceAuthKeys(src) {
  if (!src) return [];
  const host = legadoSourceHost(src.loginUrl && /^https?:\/\//i.test(src.loginUrl) ? src.loginUrl : src.bookSourceUrl) || legadoSourceHost(src.bookSourceUrl);
  const srcHost = legadoSourceHost(src.bookSourceUrl);
  const hosts = [host, srcHost].filter(Boolean);
  if (!hosts.length) return [];
  const map = legadoAuthMap.value || {};
  const found = new Set();
  for (const [storedHost, names] of Object.entries(map)) {
    const clean = String(storedHost || '').replace(/^\./, '').toLowerCase();
    if (!clean || !Array.isArray(names)) continue;
    for (const h of hosts) {
      if (clean === h || h.endsWith('.' + clean) || clean.endsWith('.' + h)) {
        for (const n of names) found.add(n);
      }
    }
  }
  return [...found];
}

async function legadoClearAuthForSource(src) {
  if (!src) return;
  try {
    await C('legado_clear_source_cookie', { sourceUrl: src.bookSourceUrl });
    if (src.loginUrl && /^https?:\/\//i.test(src.loginUrl)) {
      await C('legado_clear_source_cookie', { sourceUrl: src.loginUrl });
    }
    await legadoRefreshAuthStatus();
    if (legadoDebugModal.value?.source?.bookSourceUrl === src.bookSourceUrl) {
      legadoDebugModal.value.cookieText = '';
    }
    if (legadoComicDebugModal.value?.source?.bookSourceUrl === src.bookSourceUrl) {
      legadoComicDebugModal.value.cookieText = '';
    }
    F(`已清除「${src.bookSourceName}」的登录授权 Cookie`);
  } catch (err) {
    F('清除授权失败：' + (err?.message || err));
  }
}

function legadoToggleProtectFavs() {
  const next = !legadoProtectFavs.value;
  legadoProtectFavs.value = next;
  localStorage.setItem('xiyue_legado_protect_favs', String(next));
  F(next ? '已开启「保护收藏源」：清空与删除时自动保留 ★ 收藏书源' : '已关闭「保护收藏源」：允许删除或清空收藏书源');
}

async function legadoInitSources() {
  if (legadoLoaded.value) return;
  try {
    const list = await C('legado_load_sources');
    if (Array.isArray(list)) legadoSources.value = list;
  } catch (err) {
    console.warn('legado_load_sources failed:', err);
  } finally {
    legadoLoaded.value = true;
    legadoRefreshAuthStatus();
  }
}

async function legadoPersistSources(nextList) {
  legadoSources.value = nextList;
  try {
    await C('legado_save_sources', { sources: nextList });
  } catch (err) {
    F('保存书源失败：' + (err?.message || err));
  }
}

function legadoApplyImportResult(res) {
  if (!res) return;
  if (Array.isArray(res.sources)) legadoSources.value = res.sources;
  const msg = `导入成功：新增 ${res.added} 个` +
    (res.updated ? `，更新 ${res.updated} 个` : '') +
    (res.skipped ? `，跳过 ${res.skipped} 个无效项` : '') +
    `（当前共 ${res.total} 源，其中原生直连 ${res.nativeCount} 个 / 含 JS 规则 ${res.jsCount} 个）`;
  legadoManageStatus.value = msg;
  legadoManageError.value = '';
  legadoManagePage.value = 1;
  F(`已导入 ${res.added + res.updated} 个书源`);
}

function legadoOpenImportPicker(preview, onCommitted = null) {
  const list = Array.isArray(preview?.sources) ? preview.sources : [];
  if (!list.length) return;
  const selectedMap = {};
  for (const src of list) selectedMap[src.bookSourceUrl] = true;
  legadoImportPicker.value = {
    sources: list,
    skipped: preview.skipped || 0,
    nativeCount: preview.nativeCount || 0,
    jsCount: preview.jsCount || 0,
    comicCount: preview.comicCount || 0,
    query: '',
    filter: 'all', // 'all' | 'novel' | 'comic' | 'native' | 'js' | 'new' | 'existing'
    group: '',
    selectedMap,
    page: 1,
    committing: false,
    onCommitted
  };
  legadoManageStatus.value = `已解析合集共 ${list.length} 个书源，请在弹窗中勾选需要导入的书源。`;
}

async function legadoHandlePreviewedImport(preview, onCommitted = null) {
  if (!preview || !Array.isArray(preview.sources) || !preview.sources.length) {
    legadoManageStatus.value = '';
    return;
  }
  if (preview.sources.length === 1) {
    const res = await C('legado_commit_import_sources', {
      sources: preview.sources,
      skipped: preview.skipped || 0
    });
    legadoApplyImportResult(res);
    if (typeof onCommitted === 'function') onCommitted();
    return;
  }
  legadoOpenImportPicker(preview, onCommitted);
}

async function legadoConfirmSelectedImport() {
  const pk = legadoImportPicker.value;
  if (!pk || pk.committing) return;
  const chosen = pk.sources.filter(s => !!pk.selectedMap[s.bookSourceUrl]);
  if (!chosen.length) {
    F('请至少勾选 1 个书源再导入');
    return;
  }
  legadoImportPicker.value = { ...pk, committing: true };
  try {
    const res = await C('legado_commit_import_sources', {
      sources: chosen,
      skipped: pk.skipped || 0
    });
    const cb = pk.onCommitted;
    legadoImportPicker.value = null;
    legadoApplyImportResult(res);
    if (typeof cb === 'function') cb();
  } catch (err) {
    legadoManageError.value = '导入选中书源失败：' + (err?.message || err);
    if (legadoImportPicker.value) {
      legadoImportPicker.value = { ...legadoImportPicker.value, committing: false };
    }
  }
}

async function legadoImportFile() {
  legadoImportBusy.value = true;
  legadoManageError.value = '';
  legadoManageStatus.value = '正在选择并解析本地书源文件…';
  try {
    let preview = null;
    if (window.__buzhunshiIsAndroid && typeof window.mobilePickFile === 'function') {
      const picked = await window.mobilePickFile('.json,.txt,application/json,text/plain', true);
      if (picked && picked.text) {
        preview = await C('legado_preview_import_from_text', { rawText: picked.text });
      }
    } else {
      preview = await C('legado_preview_import_from_file');
    }
    if (preview) await legadoHandlePreviewedImport(preview);
    else legadoManageStatus.value = '';
  } catch (err) {
    legadoManageStatus.value = '';
    legadoManageError.value = '本地导入失败：' + (err?.message || err);
  } finally {
    legadoImportBusy.value = false;
  }
}

async function legadoImportFromUrl() {
  const url = legadoImportUrl.value.trim();
  if (!/^https?:\/\//i.test(url)) {
    legadoManageError.value = '请输入以 http:// 或 https:// 开头的书源链接。';
    return;
  }
  legadoImportBusy.value = true;
  legadoManageError.value = '';
  legadoManageStatus.value = '正在下载并解析远程书源（大合集可能需要数秒）…';
  try {
    const preview = await C('legado_preview_import_from_url', { url });
    await legadoHandlePreviewedImport(preview, () => { legadoImportUrl.value = ''; });
  } catch (err) {
    legadoManageStatus.value = '';
    legadoManageError.value = '网络导入失败：' + (err?.message || err);
  } finally {
    legadoImportBusy.value = false;
  }
}

async function legadoImportFromPaste() {
  const rawText = legadoImportPaste.value.trim();
  if (!rawText) {
    legadoManageError.value = '请先粘贴 Legado JSON 书源或远程书源链接。';
    return;
  }
  legadoImportBusy.value = true;
  legadoManageError.value = '';
  legadoManageStatus.value = /^https?:\/\//i.test(rawText) ? '检测到链接，正在下载并解析…' : '正在解析粘贴的书源 JSON…';
  try {
    const preview = await C('legado_preview_import_from_text', { rawText });
    await legadoHandlePreviewedImport(preview, () => { legadoImportPaste.value = ''; });
  } catch (err) {
    legadoManageStatus.value = '';
    legadoManageError.value = '导入失败：' + (err?.message || err);
  } finally {
    legadoImportBusy.value = false;
  }
}

async function legadoExportSourcesList(list, label = '书源') {
  const arr = Array.isArray(list) ? list : [];
  if (!arr.length) {
    F('当前没有可导出的书源');
    return;
  }
  const safeLabel = String(label || '书源').replace(/[<>:"/\\|?*]+/g, '_').slice(0, 32);
  const suggestedName = `不准时阅读-${safeLabel}-${arr.length}源.json`;
  try {
    const savedPath = await C('legado_export_sources', { sources: arr, suggestedName });
    if (savedPath) {
      legadoManageStatus.value = `已导出 ${arr.length} 个书源至：${savedPath}`;
      F(`已导出 ${arr.length} 个书源至：${savedPath}`);
    }
  } catch (err) {
    F('导出失败：' + (err?.message || err));
  }
}

async function legadoExportAllSources() {
  return legadoExportSourcesList(legadoSources.value, '全部书源');
}

async function legadoExportSelectedSources() {
  const sel = new Set(legadoManageSelected.value);
  const list = legadoSources.value.filter(s => sel.has(s.bookSourceUrl));
  return legadoExportSourcesList(list, '选中书源');
}

async function legadoToggleSource(sourceUrl, enabled) {
  const next = legadoSources.value.map(item =>
    item.bookSourceUrl === sourceUrl ? { ...item, enabled } : item
  );
  await legadoPersistSources(next);
}

async function legadoEnableNativeOnly() {
  const next = legadoSources.value.map(item => ({
    ...item,
    enabled: !item.usesJs && (item.bookSourceType === 0 || item.bookSourceType === 2)
  }));
  await legadoPersistSources(next);
  const count = next.filter(x => x.enabled).length;
  legadoManageStatus.value = `已仅启用 ${count} 个原生直连书源（含小说与漫画源，已自动停用含 Android JS 脚本的书源）。`;
  legadoManageError.value = '';
  F(`已启用 ${count} 个原生直连书源`);
}

async function legadoSetAllSourcesEnabled(enabled) {
  const next = legadoSources.value.map(item => ({ ...item, enabled }));
  await legadoPersistSources(next);
  legadoManageStatus.value = enabled ? '已全部启用。' : '已全部停用。';
  legadoManageError.value = '';
}

async function legadoDisableFailedTested() {
  const map = legadoTestResults.value;
  let disabled = 0;
  const next = legadoSources.value.map(item => {
    const t = map[item.bookSourceUrl];
    if (t && !t.testing && !t.ok && item.enabled) {
      disabled++;
      return { ...item, enabled: false };
    }
    return item;
  });
  await legadoPersistSources(next);
  legadoManageStatus.value = disabled ? `已停用 ${disabled} 个测活失败的书源。` : '当前没有测活失败且处于启用状态的书源。';
}

async function legadoRemoveSource(sourceUrl) {
  const target = legadoSources.value.find(item => item.bookSourceUrl === sourceUrl);
  if (target && target.favorite && legadoProtectFavs.value) {
    F(`「${target.bookSourceName}」已收藏受保护，请先取消 ★ 收藏或关闭「保护收藏源」`);
    return;
  }
  const next = legadoSources.value.filter(item => item.bookSourceUrl !== sourceUrl);
  await legadoPersistSources(next);
  if (legadoSearchScope.value === 'source:' + sourceUrl) legadoSearchScope.value = 'all';
}

async function legadoClearAllSources() {
  if (!legadoSources.value.length) return;
  const kept = legadoProtectFavs.value ? legadoSources.value.filter(item => item.favorite) : [];
  const removedCount = legadoSources.value.length - kept.length;
  if (removedCount === 0) {
    legadoManageStatus.value = `当前全部 ${kept.length} 个书源均为受保护的 ★ 收藏源；如需清空请先关闭「保护收藏源」。`;
    F('已保护全部 ★ 收藏书源，未执行清空');
    return;
  }
  await legadoPersistSources(kept);
  legadoSearchScope.value = 'all';
  legadoResults.value = [];
  legadoDetailBook.value = null;
  legadoDetailData.value = null;
  legadoTestResults.value = {};
  legadoManageStatus.value = kept.length
    ? `已清空 ${removedCount} 个非收藏书源，已自动保护保留 ${kept.length} 个 ★ 收藏书源。`
    : '已清空全部书源。';
  legadoManageError.value = '';
  F(kept.length ? `已清空 ${removedCount} 源，保护保留 ${kept.length} 个收藏源` : '已清空全部书源');
}

async function legadoOpenDebug(src) {
  if (!src) return;
  let existingCookie = '';
  try { existingCookie = await C('legado_get_source_cookie', { sourceUrl: src.bookSourceUrl }); } catch {}
  legadoDebugModal.value = {
    source: src,
    keyword: legadoQuery.value.trim() || '重生巨龙',
    running: false,
    result: null,
    cookieText: existingCookie || '',
    syncing: false
  };
  await legadoRunDebug();
}

async function legadoRunDebug() {
  const dm = legadoDebugModal.value;
  if (!dm || dm.running) return;
  dm.running = true;
  try {
    const res = await C('legado_debug_source', { source: dm.source, keyword: dm.keyword || '重生巨龙' });
    dm.result = res;
    try { dm.cookieText = await C('legado_get_source_cookie', { sourceUrl: dm.source.bookSourceUrl }); } catch {}
    legadoRefreshAuthStatus();
  } catch (err) {
    dm.result = { ok: false, count: 0, elapsedMs: 0, logs: ['调试异常：' + (err?.message || err)], sampleItems: [] };
  } finally {
    dm.running = false;
  }
}

async function legadoOpenComicDebug(src) {
  if (!src) return;
  let existingCookie = '';
  try { existingCookie = await C('legado_get_source_cookie', { sourceUrl: src.bookSourceUrl }); } catch {}
  legadoComicDebugModal.value = {
    source: src,
    keyword: legadoQuery.value.trim() || '',
    running: false,
    result: null,
    cookieText: existingCookie || '',
    syncing: false
  };
  await legadoRunComicDebug();
}

async function legadoRunComicDebug() {
  const cm = legadoComicDebugModal.value;
  if (!cm || cm.running) return;
  cm.running = true;
  try {
    const res = await C('legado_debug_comic_source', {
      source: cm.source,
      keyword: (cm.keyword || '').trim() || null
    });
    cm.result = res;
    try { cm.cookieText = await C('legado_get_source_cookie', { sourceUrl: cm.source.bookSourceUrl }); } catch {}
    legadoRefreshAuthStatus();
  } catch (err) {
    cm.result = {
      ok: false,
      elapsedMs: 0,
      stage1Search: { ok: false, elapsedMs: 0, summary: '调试执行异常', detail: String(err?.message || err) },
      stage2Toc: { ok: false, elapsedMs: 0, summary: '未执行', detail: '' },
      stage3Images: { ok: false, elapsedMs: 0, summary: '未执行', detail: '' },
      stage4Preview: { ok: false, elapsedMs: 0, summary: '未执行', detail: '' },
      logs: ['图源调试异常：' + (err?.message || err)]
    };
  } finally {
    cm.running = false;
  }
}

async function legadoOpenLoginForSource(src) {
  if (!src) return;
  const target = (src.loginUrl && /^https?:\/\//i.test(src.loginUrl.trim())) ? src.loginUrl.trim() : src.bookSourceUrl;
  try {
    await C('legado_open_login_window', { url: target, title: `书源登录 · ${src.bookSourceName}` });
    F(`已打开「${src.bookSourceName}」内置登录窗口：待页面加载完成/登录后关闭窗口即可自动同步 Cookie`);
  } catch (err) {
    F('打开登录窗口失败：' + (err?.message || err));
  }
}

async function legadoSyncLoginCookiesForModal(modalRef) {
  const dm = modalRef.value;
  if (!dm || dm.syncing) return;
  dm.syncing = true;
  try {
    const res = await C('legado_sync_login_cookies', {
      sourceUrl: dm.source.bookSourceUrl,
      loginUrl: dm.source.loginUrl || null,
      userAgent: navigator.userAgent || null
    });
    dm.cookieText = await C('legado_get_source_cookie', { sourceUrl: dm.source.bookSourceUrl });
    await legadoRefreshAuthStatus();
    if (res?.count) {
      F(`已从内置浏览器同步 ${res.count} 条 Cookie（${res.names.slice(0, 5).join(', ')}）`);
    } else {
      F('当前未检测到该域名的 WebView Cookie，请先在登录窗口等待页面加载完成');
    }
  } catch (err) {
    F('同步 Cookie 失败：' + (err?.message || err));
  } finally {
    dm.syncing = false;
  }
}

async function legadoSyncLoginCookiesForDebug() {
  return legadoSyncLoginCookiesForModal(legadoDebugModal);
}

async function legadoSaveManualCookieForModal(modalRef) {
  const dm = modalRef.value;
  if (!dm) return;
  try {
    await C('legado_set_source_cookie', { sourceUrl: dm.source.bookSourceUrl, cookieStr: dm.cookieText || '' });
    await legadoRefreshAuthStatus();
    F(dm.cookieText?.trim() ? '已保存该书源 Cookie（下次请求自动携带）' : '已清除该书源 Cookie');
  } catch (err) {
    F('保存 Cookie 失败：' + (err?.message || err));
  }
}

async function legadoSaveManualCookieForDebug() {
  return legadoSaveManualCookieForModal(legadoDebugModal);
}

async function legadoTestOneSource(src) {
  if (!src) return;
  legadoTestResults.value = {
    ...legadoTestResults.value,
    [src.bookSourceUrl]: { testing: true, ok: false, count: 0, elapsedMs: 0, message: '测活中…', sampleTitle: '' }
  };
  try {
    const res = await C('legado_test_source', { source: src, keyword: '凡人' });
    legadoTestResults.value = {
      ...legadoTestResults.value,
      [src.bookSourceUrl]: { testing: false, ...res }
    };
  } catch (err) {
    legadoTestResults.value = {
      ...legadoTestResults.value,
      [src.bookSourceUrl]: { testing: false, ok: false, count: 0, elapsedMs: 0, message: String(err), sampleTitle: '' }
    };
  }
}

async function legadoTestVisibleBatch(list) {
  if (legadoBatchTesting.value || !list.length) return;
  const batch = list.filter(s => !s.usesJs).slice(0, 12);
  if (!batch.length) {
    F('当前筛选列表中没有可测活的原生直连书源');
    return;
  }
  legadoBatchTesting.value = true;
  legadoManageStatus.value = `正在并发测活 ${batch.length} 个原生书源…`;
  try {
    await Promise.all(batch.map(src => legadoTestOneSource(src)));
    const okCount = batch.filter(s => legadoTestResults.value[s.bookSourceUrl]?.ok).length;
    legadoManageStatus.value = `测活完成：${okCount} / ${batch.length} 个书源响应正常。`;
  } finally {
    legadoBatchTesting.value = false;
  }
}

async function legadoPickSaveDir() {
  try {
    const dir = await C('legado_pick_save_dir');
    if (dir) {
      legadoSaveDir.value = dir;
      localStorage.setItem(legadoSaveDirKey, dir);
      F('保存目录已设为：' + dir);
    }
  } catch (err) {
    F('选择目录失败：' + (err?.message || err));
  }
}

function legadoPushHistory(kw) {
  const clean = kw.trim();
  if (!clean) return;
  const next = [clean, ...legadoHistory.value.filter(x => x !== clean)].slice(0, 12);
  legadoHistory.value = next;
  try { localStorage.setItem(legadoHistoryKey, JSON.stringify(next)); } catch {}
}

function legadoClearHistory() {
  legadoHistory.value = [];
  try { localStorage.removeItem(legadoHistoryKey); } catch {}
}

function legadoAggregateResults(items, keyword, preciseOnly) {
  const kw = (keyword || '').trim().toLowerCase();
  const norm = s => String(s || '').replace(/[\s《》【】\[\]()（）·・\-_:：]/g, '').toLowerCase();
  const map = new Map();
  for (const item of items) {
    if (preciseOnly && kw) {
      const hit = (item.name || '').toLowerCase().includes(kw) || (item.author || '').toLowerCase().includes(kw);
      if (!hit) continue;
    }
    const nName = norm(item.name);
    const nAuthor = norm(item.author);
    let key = nName + '|' + nAuthor;
    // Merge authorless entry into an existing same-name group if present
    if (!nAuthor) {
      for (const existingKey of map.keys()) {
        if (existingKey.startsWith(nName + '|')) { key = existingKey; break; }
      }
    } else if (map.has(nName + '|')) {
      const old = map.get(nName + '|');
      map.delete(nName + '|');
      old.author = item.author;
      map.set(key, old);
    }
    if (!map.has(key)) {
      map.set(key, {
        key,
        name: item.name,
        author: item.author || '',
        kind: item.kind || '',
        intro: item.intro || '',
        coverUrl: item.coverUrl || '',
        coverReferer: item.sourceUrl || '',
        lastChapter: item.lastChapter || '',
        origins: [item]
      });
    } else {
      const group = map.get(key);
      if (!group.origins.some(o => o.sourceUrl === item.sourceUrl && o.bookUrl === item.bookUrl)) {
        group.origins.push(item);
      }
      if (!group.author && item.author) group.author = item.author;
      if (!group.kind && item.kind) group.kind = item.kind;
      if ((!group.intro || item.intro.length > group.intro.length) && item.intro) group.intro = item.intro;
      if (!group.coverUrl && item.coverUrl) { group.coverUrl = item.coverUrl; group.coverReferer = item.sourceUrl; }
      if (!group.lastChapter && item.lastChapter) group.lastChapter = item.lastChapter;
    }
  }
  const priorityList = legadoGetPrioritizedSources(legadoSources.value);
  const priorityRank = new Map();
  priorityList.forEach((s, idx) => priorityRank.set(s.bookSourceUrl, idx));

  const groups = [...map.values()];
  for (const g of groups) {
    g.origins.sort((a, b) => (priorityRank.get(a.sourceUrl) ?? 999999) - (priorityRank.get(b.sourceUrl) ?? 999999));
  }
  groups.sort((a, b) => {
    const an = a.name.toLowerCase(), bn = b.name.toLowerCase();
    const as = an === kw ? 0 : an.startsWith(kw) ? 1 : an.includes(kw) ? 2 : 3;
    const bs = bn === kw ? 0 : bn.startsWith(kw) ? 1 : bn.includes(kw) ? 2 : 3;
    if (as !== bs) return as - bs;
    const aFav = priorityRank.get(a.origins[0]?.sourceUrl) ?? 999999;
    const bFav = priorityRank.get(b.origins[0]?.sourceUrl) ?? 999999;
    if (b.origins.length !== a.origins.length) return b.origins.length - a.origins.length;
    return aFav - bFav;
  });
  // Trigger lazy cover fetch via Rust proxy for top 18 results
  if (typeof shelfFetchRemoteCover === 'function') {
    for (const g of groups.slice(0, 18)) {
      if (g.coverUrl) shelfFetchRemoteCover(g.coverUrl, g.coverReferer);
    }
  }
  return groups;
}

async function legadoRunSearch(overrideKeyword) {
  if (typeof overrideKeyword === 'string') legadoQuery.value = overrideKeyword;
  const kw = legadoQuery.value.trim();
  if (!kw) { F('请输入要搜索的书名或作者'); return; }

  const scope = legadoSearchScope.value || 'all';
  const enabledSupported = legadoSources.value.filter(
    item => item.enabled && (item.bookSourceType === 0 || item.bookSourceType === 2) && item.searchUrl
  );
  let pool = [];
  let scopeDesc = '全部启用源（收藏与自定义顺序优先）';
  if (scope === 'favorites') {
    pool = enabledSupported.filter(item => item.favorite);
    scopeDesc = '★ 仅收藏书源';
    if (!pool.length) {
      F('当前没有已启用的收藏书源，请先在「书源管理」中点亮 ★ 收藏');
      return;
    }
  } else if (scope === 'novel') {
    pool = enabledSupported.filter(item => item.bookSourceType === 0);
    scopeDesc = '仅小说书源';
    if (!pool.length) {
      F('当前没有已启用的小说书源');
      return;
    }
  } else if (scope === 'comic') {
    pool = enabledSupported.filter(item => item.bookSourceType === 2);
    scopeDesc = '仅漫画书源';
    if (!pool.length) {
      F('当前没有已启用的漫画书源，请先在「书源管理」中导入并启用漫画源');
      return;
    }
  } else if (scope.startsWith('group:')) {
    const grpName = scope.slice('group:'.length);
    pool = enabledSupported.filter(item => legadoSplitGroups(item.bookSourceGroup).includes(grpName));
    scopeDesc = `分组「${grpName}」`;
    if (!pool.length) {
      F(`分组「${grpName}」下没有已启用的可搜索书源`);
      return;
    }
  } else if (scope.startsWith('source:')) {
    const targetUrl = scope.slice('source:'.length);
    pool = legadoSources.value.filter(item => item.bookSourceUrl === targetUrl);
    scopeDesc = pool[0]?.bookSourceName || '指定书源';
  } else {
    pool = enabledSupported;
  }

  if (!pool.length) {
    F('请先在「书源管理」中导入并启用至少一个小说或漫画书源');
    legadoHomeTab.value = 'sources';
    return;
  }

  // Strictly sort pool by: favorite -> native -> customOrder -> list order!
  const prioritizedPool = legadoGetPrioritizedSources(pool);
  const favInPool = prioritizedPool.filter(s => s.favorite).length;

  legadoPushHistory(kw);
  legadoSearching.value = true;
  legadoResults.value = [];
  legadoDetailGroup.value = null;
  legadoDetailBook.value = null;
  legadoDetailData.value = null;
  legadoSourcePickerOpen.value = false;
  legadoLastSaved.value = null;
  const reqLimit = scope.startsWith('source:') ? 1 : Number(legadoSearchLimit.value);
  const effectiveLimit = Number.isFinite(reqLimit) && reqLimit >= 0 ? reqLimit : 80;
  const targetCount = effectiveLimit === 0 ? prioritizedPool.length : Math.min(prioritizedPool.length, effectiveLimit);
  const searchId = ++legadoActiveSearchId;
  legadoSearchProgress.value = {
    searchId,
    done: 0,
    total: targetCount,
    matchedSources: 0,
    hitItems: 0,
    failedSources: 0,
    lastSource: '',
    finished: false,
    cancelled: false
  };
  legadoSearchMeta.value = `正在按「${scopeDesc}」高速并发检索 ${targetCount} 个书源` + (favInPool && scope !== 'favorites' ? `（含 ${favInPool} 个收藏源优先）…` : '…');
  try {
    const res = await C('legado_search', {
      sources: prioritizedPool,
      keyword: kw,
      maxSources: effectiveLimit,
      searchId,
      emitProgress: true
    });
    if (searchId !== legadoActiveSearchId) return;
    legadoResults.value = Array.isArray(res?.items) ? res.items : [];
    const grouped = legadoAggregateResults(legadoResults.value, kw, legadoPreciseOnly.value);
    const failedCount = res?.failedSources?.length || 0;
    const searchedCount = res?.searchedSources ?? targetCount;
    legadoSearchProgress.value = {
      searchId,
      done: searchedCount,
      total: Math.max(targetCount, searchedCount),
      matchedSources: legadoSearchProgress.value?.matchedSources || 0,
      hitItems: legadoResults.value.length,
      failedSources: failedCount,
      lastSource: '',
      finished: true,
      cancelled: !!res?.cancelled
    };
    const failedDetail = failedCount > 0 && failedCount <= 3 && Array.isArray(res?.failedSources)
      ? ` · 失败详情：${res.failedSources.join('；')}`
      : (failedCount ? ` · ${failedCount} 个源超时或未命中` : '');
    legadoSearchMeta.value = `${res?.cancelled ? '已停止 · ' : ''}范围：${scopeDesc} · 已搜索 ${searchedCount} 源 · 聚合 ${grouped.length} 本书（共 ${legadoResults.value.length} 条记录）` + failedDetail;
  } catch (err) {
    if (searchId !== legadoActiveSearchId) return;
    legadoSearchMeta.value = '搜索出错：' + (err?.message || err);
  } finally {
    if (searchId === legadoActiveSearchId) {
      legadoSearching.value = false;
    }
  }
}

async function legadoCancelSearch() {
  if (!legadoSearching.value) return;
  try { await C('legado_cancel_search'); } catch {}
}

function legadoNormTitle(s) {
  return String(s || '').replace(/[\s《》【】\[\]()（）·・\-_:：]/g, '').toLowerCase();
}

async function legadoFindMoreSources(bookName, author = '', existingOrigins = []) {
  const cleanName = String(bookName || '').trim();
  if (!cleanName || legadoFindingMoreSources.value) return { added: [], searched: 0 };
  const existingSet = new Set(existingOrigins.map(o => o.sourceUrl));
  const rawPool = legadoSources.value.filter(
    item => item.enabled && (item.bookSourceType === 0 || item.bookSourceType === 2) && item.searchUrl && !existingSet.has(item.bookSourceUrl)
  );
  const pool = legadoGetPrioritizedSources(rawPool);
  if (!pool.length) {
    return { added: [], searched: 0, exhausted: true };
  }
  legadoFindingMoreSources.value = true;
  try {
    const res = await C('legado_search', { sources: pool, keyword: cleanName, maxSources: 0, emitProgress: false });
    const rawItems = Array.isArray(res?.items) ? res.items : [];
    const targetName = legadoNormTitle(cleanName);
    const targetAuthor = legadoNormTitle(author);
    const seen = new Set(existingOrigins.map(o => `${o.sourceUrl}|${o.bookUrl}`));
    const added = [];
    for (const it of rawItems) {
      const nName = legadoNormTitle(it.name);
      if (nName !== targetName) continue;
      const nAuthor = legadoNormTitle(it.author);
      if (targetAuthor && nAuthor && nAuthor !== targetAuthor && !nAuthor.includes(targetAuthor) && !targetAuthor.includes(nAuthor)) {
        continue;
      }
      const key = `${it.sourceUrl}|${it.bookUrl}`;
      if (seen.has(key)) continue;
      seen.add(key);
      added.push(it);
    }
    return { added, searched: res?.searchedSources || pool.length, exhausted: false };
  } finally {
    legadoFindingMoreSources.value = false;
  }
}

async function legadoFindMoreInDetail() {
  const item = legadoDetailBook.value;
  if (!item || legadoFindingMoreSources.value) return;
  const detail = legadoDetailData.value;
  const name = detail?.name || item.name;
  const author = detail?.author || item.author || legadoDetailGroup.value?.author || '';
  const currentOrigins = legadoDetailGroup.value?.origins || [item];
  legadoFindMoreStatus.value = '正在高速并发扫描全部剩余启用书源（无数量上限）…';
  try {
    const { added, searched, exhausted } = await legadoFindMoreSources(name, author, currentOrigins);
    if (exhausted) {
      legadoFindMoreStatus.value = `已启用书源均已在列表中（当前共 ${currentOrigins.length} 个备选源）`;
      return;
    }
    if (added.length) {
      const merged = [...currentOrigins, ...added];
      if (legadoDetailGroup.value) {
        legadoDetailGroup.value = { ...legadoDetailGroup.value, origins: merged };
      } else {
        legadoDetailGroup.value = {
          key: legadoNormTitle(name) + '|' + legadoNormTitle(author),
          name,
          author,
          kind: item.kind || '',
          intro: detail?.intro || item.intro || '',
          coverUrl: detail?.coverUrl || item.coverUrl || '',
          coverReferer: item.sourceUrl,
          lastChapter: item.lastChapter || '',
          origins: merged
        };
      }
      legadoFindMoreStatus.value = `扫描 ${searched} 个书源，新增 ${added.length} 个可用换源（共 ${merged.length} 源）`;
      F(`新发现 ${added.length} 个备选书源，当前共 ${merged.length} 源`);
    } else {
      legadoFindMoreStatus.value = `已扫描其余 ${searched} 个书源，未发现更多同名书源（当前共 ${currentOrigins.length} 源）`;
    }
  } catch (err) {
    legadoFindMoreStatus.value = '全源搜索出错：' + (err?.message || err);
  }
}

let legadoDetailRequest = 0;
async function legadoOpenBookDetail(item, group = null) {
  const source = legadoSources.value.find(src => src.bookSourceUrl === item.sourceUrl);
  if (!source) { F('找不到对应的书源配置'); return; }
  const request = ++legadoDetailRequest;
  if (group) legadoDetailGroup.value = group;
  legadoDetailBook.value = item;
  legadoDetailData.value = null;
  legadoDetailError.value = '';
  legadoSourcePickerOpen.value = false;
  legadoFindMoreStatus.value = '';
  legadoTocFilter.value = '';
  legadoTocPage.value = 0;
  legadoLastSaved.value = null;
  legadoDownloadProgress.value = null;
  legadoDetailLoading.value = true;
  try {
    const detail = await C('legado_book_detail', { source, bookUrl: item.bookUrl });
    if (request !== legadoDetailRequest || !legadoDetailBook.value) return;
    legadoDetailData.value = detail;
    const total = detail?.chapters?.length || 0;
    legadoRangeStart.value = 1;
    legadoRangeEnd.value = total;
    const bestCover = detail?.coverUrl || item.coverUrl || legadoDetailGroup.value?.coverUrl;
    if (bestCover && typeof shelfFetchRemoteCover === 'function') {
      shelfFetchRemoteCover(bestCover, source.bookSourceUrl);
    }
  } catch (err) {
    if (request !== legadoDetailRequest) return;
    legadoDetailError.value = '加载书籍目录失败：' + (err?.message || err);
  } finally {
    if (request === legadoDetailRequest) legadoDetailLoading.value = false;
  }
}

async function legadoLaunchOnlineReading() {
  const item = legadoDetailBook.value;
  const detail = legadoDetailData.value;
  if (!item || !detail?.chapters?.length) { F('暂无可阅读章节，请尝试换源'); return; }
  const source = legadoSources.value.find(src => src.bookSourceUrl === item.sourceUrl);
  if (!source) { F('找不到对应书源'); return; }
  const altSources = (legadoDetailGroup.value?.origins || [item]).map(o => ({
    sourceUrl: o.sourceUrl,
    sourceName: o.sourceName,
    bookUrl: o.bookUrl,
    author: o.author || '',
    lastChapter: o.lastChapter || ''
  }));
  await openOnlineLegadoBook({
    name: detail.name || item.name,
    author: detail.author || item.author || '',
    intro: detail.intro || item.intro || legadoDetailGroup.value?.intro || '',
    coverUrl: detail.coverUrl || item.coverUrl || legadoDetailGroup.value?.coverUrl || '',
    activeSource: source,
    altSources,
    chapters: detail.chapters
  });
}

async function legadoPreviewOneChapter(chapter) {
  const item = legadoDetailBook.value;
  const source = item && legadoSources.value.find(src => src.bookSourceUrl === item.sourceUrl);
  if (!source) return;
  const isComic = source.bookSourceType === 2;
  legadoPreview.value = { index: chapter.index, title: chapter.title, content: '', isComic, comicPages: [], loading: true, error: '' };
  try {
    const text = await C('legado_fetch_chapter', { source, chapterUrl: chapter.url });
    if (isComic || (typeof text === 'string' && text.startsWith('__COMIC_IMAGES__\n'))) {
      const urls = String(text || '').replace(/^__COMIC_IMAGES__\n/, '').split('\n').map(x => x.trim()).filter(Boolean);
      const previewPages = [];
      for (const u of urls.slice(0, 12)) {
        try {
          const proxied = await C('comic_fetch_remote_image', {
            bookId: 'preview',
            url: u,
            referer: chapter.url || source.bookSourceUrl,
            source
          });
          previewPages.push(proxied || u);
        } catch {
          previewPages.push(u);
        }
      }
      legadoPreview.value = {
        index: chapter.index,
        title: chapter.title,
        content: '',
        isComic: true,
        comicPages: previewPages,
        totalImages: urls.length,
        loading: false,
        error: previewPages.length ? '' : '（本章未解析到漫画图片，可尝试换源）'
      };
      return;
    }
    legadoPreview.value = {
      index: chapter.index,
      title: chapter.title,
      content: text || '（本章未解析到正文内容，可尝试换源）',
      isComic: false,
      comicPages: [],
      loading: false,
      error: ''
    };
  } catch (err) {
    legadoPreview.value = {
      index: chapter.index,
      title: chapter.title,
      content: '',
      isComic,
      comicPages: [],
      loading: false,
      error: '试读失败：' + (err?.message || err)
    };
  }
}

const legadoMissing = _(null);
const legadoActiveDownload = _(null);
function legadoMissingFor(item) {
  const last = legadoMissing.value;
  return last && item && item.bookUrl === last.bookUrl && item.sourceUrl === last.sourceUrl ? last.chapters : [];
}

async function legadoStartDownload(repair = false) {
  const item = legadoDetailBook.value;
  const detail = legadoDetailData.value;
  if (!item || !detail?.chapters?.length || legadoDownloading.value) return;
  const source = legadoSources.value.find(src => src.bookSourceUrl === item.sourceUrl);
  if (!source) { F('找不到对应书源'); return; }
  if (!legadoSaveDir.value) {
    await legadoPickSaveDir();
    if (!legadoSaveDir.value) return;
  }
  const total = detail.chapters.length;
  const start = Math.max(1, Math.min(total, Number(legadoRangeStart.value) || 1));
  const end = Math.max(start, Math.min(total, Number(legadoRangeEnd.value) || total));
  const slice = repair === true ? legadoMissingFor(item) : detail.chapters.slice(start - 1, end);
  if (!slice.length || legadoDownloading.value || item !== legadoDetailBook.value) return;
  const request = legadoDetailRequest;
  const group = legadoDetailGroup.value;
  const title = (detail.name || item.name) + (repair === true ? '（补章）' : '');

  legadoActiveDownload.value = { sourceUrl: item.sourceUrl, bookUrl: item.bookUrl, title };
  legadoDownloading.value = true;
  legadoLastSaved.value = null;
  legadoDownloadProgress.value = { done: 0, total: slice.length, chapterTitle: '准备开始…', failed: 0 };
  try {
    const result = await C('legado_download_book', {
      source,
      bookName: title,
      author: detail.author || item.author || '',
      chapters: slice,
      saveDir: legadoSaveDir.value
    });
    const missing = (result.retryPositions || []).map(n => slice[n]).filter(Boolean);
    if (missing.length || legadoMissingFor(item).length) {
      legadoMissing.value = missing.length ? {bookUrl: item.bookUrl, sourceUrl: item.sourceUrl, chapters: missing} : null;
    }
    if (request === legadoDetailRequest && legadoDetailBook.value) {
      legadoLastSaved.value = result;
      legadoDownloadProgress.value = {done: result.savedChapters + result.failedChapters, total: slice.length,
        failed: result.failedChapters, chapterTitle: result.cancelled ? '已取消' : '已结束'};
    }
    // Automatically bind cached cover + author + intro to the saved local TXT book in bookshelf_meta.json!
    if (result?.filepath && typeof shelfPatchBookMeta === 'function') {
      try {
        const bestCover = detail.coverUrl || item.coverUrl || group?.coverUrl || '';
        let coverFile = null;
        if (bestCover && typeof shelfFetchRemoteCover === 'function') {
          const cov = await shelfFetchRemoteCover(bestCover, source.bookSourceUrl);
          if (cov?.coverFile) {
            coverFile = cov.coverFile;
            shelfSetCoverUri(result.filepath, cov.dataUri);
          }
        }
        await shelfPatchBookMeta(result.filepath, {
          title,
          author: detail.author || item.author || null,
          intro: detail.intro || item.intro || group?.intro || null,
          coverFile,
          sourceName: source.bookSourceName
        });
      } catch (err) { console.warn('保存书架信息失败', err); }
    }
    const status = title + (result.cancelled ? ' 已取消' : ' 下载结束');
    F(status + '，已保存 ' + result.savedChapters + ' 章' + (missing.length ? '，另有 ' + missing.length + ' 章可单独补下' : ''));
  } catch (err) {
    F('下载失败：' + (err?.message || err));
  } finally {
    legadoDownloading.value = false;
    legadoActiveDownload.value = null;
  }
}

async function legadoStartComicDownload(formatOverride = null) {
  const item = legadoDetailBook.value;
  const detail = legadoDetailData.value;
  if (!item || !detail?.chapters?.length || legadoDownloading.value) return;
  const source = legadoSources.value.find(src => src.bookSourceUrl === item.sourceUrl);
  if (!source) { F('找不到对应漫画图源'); return; }
  if (!legadoSaveDir.value) {
    await legadoPickSaveDir();
    if (!legadoSaveDir.value) return;
  }
  const format = formatOverride || legadoComicFormat.value || 'cbz';
  const total = detail.chapters.length;
  const start = Math.max(1, Math.min(total, Number(legadoRangeStart.value) || 1));
  const end = Math.max(start, Math.min(total, Number(legadoRangeEnd.value) || total));
  const slice = detail.chapters.slice(start - 1, end);
  if (!slice.length || legadoDownloading.value || item !== legadoDetailBook.value) return;
  const request = legadoDetailRequest;
  const group = legadoDetailGroup.value;
  const title = detail.name || item.name;
  const label = format === 'folder' ? '图片文件夹' : 'CBZ 漫画包';

  legadoActiveDownload.value = { sourceUrl: item.sourceUrl, bookUrl: item.bookUrl, title };
  legadoDownloading.value = true;
  legadoLastSaved.value = null;
  legadoDownloadProgress.value = { done: 0, total: slice.length, chapterTitle: `准备下载${label}…`, failed: 0 };
  try {
    const result = await C('legado_download_comic', {
      source,
      bookName: title,
      chapters: slice,
      saveDir: legadoSaveDir.value,
      format
    });
    if (request === legadoDetailRequest && legadoDetailBook.value) {
      legadoLastSaved.value = result;
      legadoDownloadProgress.value = {
        done: result.savedChapters + result.failedChapters,
        total: slice.length,
        failed: result.failedChapters,
        chapterTitle: result.cancelled ? '已取消' : `已保存 ${result.savedImages} 张图片`
      };
    }
    if (result?.filepath && format === 'cbz' && typeof shelfPatchBookMeta === 'function') {
      try {
        const bestCover = detail.coverUrl || item.coverUrl || group?.coverUrl || '';
        let coverFile = null;
        if (bestCover && typeof shelfFetchRemoteCover === 'function') {
          const cov = await shelfFetchRemoteCover(bestCover, source.bookSourceUrl);
          if (cov?.coverFile) {
            coverFile = cov.coverFile;
            shelfSetCoverUri(result.filepath, cov.dataUri);
          }
        }
        await shelfPatchBookMeta(result.filepath, {
          title,
          author: detail.author || item.author || null,
          intro: detail.intro || item.intro || group?.intro || null,
          coverFile,
          sourceName: source.bookSourceName
        });
      } catch (err) { console.warn('保存漫画书架信息失败', err); }
    }
    F(`${title} ${result.cancelled ? '已取消' : '漫画下载完成'}：${result.savedChapters} 话 / ${result.savedImages} 张图片（${label}）`);
  } catch (err) {
    F(`漫画下载失败：` + (err?.message || err));
  } finally {
    legadoDownloading.value = false;
    legadoActiveDownload.value = null;
  }
}

async function legadoCancelDownload() {
  try { await C('legado_cancel_download'); } catch {}
}

if (typeof un === 'function') {
  un('legado-auth-updated', () => {
    legadoRefreshAuthStatus();
  }).catch(() => {});
  un('legado-download-progress', event => {
    const active = legadoActiveDownload.value;
    const item = legadoDetailBook.value;
    if (event?.payload && active && active.sourceUrl === item?.sourceUrl && active.bookUrl === item?.bookUrl) {
      legadoDownloadProgress.value = event.payload;
    }
  }).catch(() => {});
  un('legado-search-progress', event => {
    const p = event?.payload;
    if (!p || p.searchId !== legadoActiveSearchId) return;
    legadoSearchProgress.value = {
      searchId: p.searchId,
      done: p.done || 0,
      total: p.total || 0,
      matchedSources: p.matchedSources || 0,
      hitItems: p.hitItems || 0,
      failedSources: p.failedSources || 0,
      lastSource: p.lastSource || '',
      finished: !!p.finished,
      cancelled: !!p.cancelled
    };
    if (Array.isArray(p.newItems) && p.newItems.length) {
      legadoResults.value = [...legadoResults.value, ...p.newItems];
    }
  }).catch(() => {});
}
legadoInitSources();

/* ==========================================================================
   Workspace 2: Home Legado Search & Download View
   ========================================================================== */
function renderLegadoSearchWorkspace() {
  const enabledAll = legadoGetPrioritizedSources(
    legadoSources.value.filter(src => src.enabled && (src.bookSourceType === 0 || src.bookSourceType === 2) && src.searchUrl)
  );
  const enabledNovel = enabledAll.filter(src => src.bookSourceType === 0);
  const enabledComic = enabledAll.filter(src => src.bookSourceType === 2);
  const enabledNative = enabledAll.filter(src => !src.usesJs);
  const favEnabled = enabledAll.filter(src => src.favorite);
  const allGroups = legadoGetAllGroups();
  const groupCounts = new Map();
  for (const g of allGroups) {
    groupCounts.set(g, enabledAll.filter(s => legadoSplitGroups(s.bookSourceGroup).includes(g)).length);
  }
  const activeGroups = allGroups.filter(g => (groupCounts.get(g) || 0) > 0);
  const totalCount = legadoSources.value.length;
  const scope = legadoSearchScope.value || 'all';

  const searchHero = c('section', { class: 'legado-search-card' }, [
    c('div', { class: 'legado-search-row' }, [
      c('input', {
        class: 'legado-search-input',
        type: 'search',
        placeholder: totalCount ? '输入书名或作者，按回车跨书源聚合搜索（默认优先收藏与排序靠前书源）…' : '尚未导入书源，请先到「书源管理」导入 Legado 书源…',
        'aria-label': '书源搜索关键词',
        value: legadoQuery.value,
        onInput: e => { legadoQuery.value = e.target.value; },
        onKeydown: e => { if (e.key === 'Enter') legadoRunSearch(); }
      }),
      c('select', {
        class: 'legado-source-select',
        'aria-label': '选择搜索范围与书源分组',
        value: scope,
        onChange: e => { legadoSearchScope.value = e.target.value; }
      }, [
        c('option', { value: 'all' }, `全部启用源·收藏顺序优先 (${enabledNative.length} 原生 / ${enabledAll.length} 总)`),
        c('option', { value: 'favorites' }, `★ 仅搜收藏书源 (${favEnabled.length} 源)`),
        enabledComic.length ? c('option', { value: 'novel' }, `仅搜小说源 (${enabledNovel.length} 源)`) : null,
        enabledComic.length ? c('option', { value: 'comic' }, `仅搜漫画源 (${enabledComic.length} 源)`) : null,
        activeGroups.length ? c('optgroup', { label: '按书源分组搜索' }, activeGroups.map(g =>
          c('option', { key: 'grp:' + g, value: 'group:' + g }, `分组：${g} (${groupCounts.get(g)} 源)`)
        )) : null,
        enabledAll.length ? c('optgroup', { label: '指定单个书源' }, enabledAll.slice(0, 200).map(src =>
          c('option', { key: 'src:' + src.bookSourceUrl, value: 'source:' + src.bookSourceUrl },
            (src.favorite ? '★ ' : '') + (src.bookSourceType === 2 ? '[漫] ' : '') + (src.usesJs ? '[JS] ' : '') + src.bookSourceName)
        )) : null
      ]),
      !scope.startsWith('source:') ? c('select', {
        class: 'legado-limit-select',
        'aria-label': '并发搜索书源上限',
        title: '单次搜索并发查询的书源数量（按收藏与顺序优先，全量无上限）',
        value: String(legadoSearchLimit.value),
        onChange: e => { legadoSearchLimit.value = Number(e.target.value); }
      }, [
        c('option', { value: '40' }, '搜前 40 源'),
        c('option', { value: '80' }, '搜前 80 源'),
        c('option', { value: '200' }, '搜前 200 源'),
        c('option', { value: '0' }, `全量无上限 (${enabledAll.length} 源)`)
      ]) : null,
      c('label', { class: 'legado-precise-check', title: '仅保留书名或作者包含搜索词的结果' }, [
        c('input', { type: 'checkbox', checked: legadoPreciseOnly.value, onChange: e => { legadoPreciseOnly.value = e.target.checked; } }),
        c('span', null, '精准')
      ]),
      legadoSearching.value
        ? c('button', {
            type: 'button',
            class: 'home-nav-btn legado-btn-stop',
            onClick: legadoCancelSearch
          }, '停止搜索')
        : c('button', {
            type: 'button',
            class: 'home-nav-btn primary legado-btn-search',
            onClick: () => legadoRunSearch()
          }, '搜书')
    ]),
    legadoSearchProgress.value && legadoSearchProgress.value.total > 0 && !legadoDetailBook.value ? (() => {
      const sp = legadoSearchProgress.value;
      const pct = Math.min(100, Math.round((sp.done / Math.max(1, sp.total)) * 100));
      return c('div', { class: ue(['legado-search-progress', { active: legadoSearching.value, done: sp.finished }]) }, [
        c('div', { class: 'legado-search-progress-top' }, [
          c('span', { class: 'legado-search-progress-text' },
            legadoSearching.value
              ? `高速并发搜索中：${sp.done} / ${sp.total} 源 (${pct}%) · 已命中 ${sp.hitItems} 条` + (sp.lastSource ? ` · ${sp.lastSource}` : '')
              : `${sp.cancelled ? '已手动停止' : '搜索完成'}：${sp.done} / ${sp.total} 源 (${pct}%) · 命中 ${sp.hitItems} 条` + (sp.failedSources ? ` · 未命中/超时 ${sp.failedSources}` : '')
          ),
          c('span', { class: 'legado-search-progress-pct' }, `${pct}%`)
        ]),
        c('div', { class: 'legado-search-bar-track', role: 'progressbar', 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100 }, [
          c('div', { class: 'legado-search-bar-fill', style: { width: pct + '%' } })
        ])
      ]);
    })() : null,
    (activeGroups.length || favEnabled.length || enabledComic.length) && !legadoDetailBook.value ? c('div', { class: 'legado-scope-pills' }, [
      c('span', { class: 'legado-savedir-label' }, '快捷范围'),
      c('button', {
        type: 'button',
        class: ue(['legado-scope-chip', { active: scope === 'all' }]),
        onClick: () => { legadoSearchScope.value = 'all'; }
      }, `全部 (${enabledAll.length})`),
      favEnabled.length ? c('button', {
        type: 'button',
        class: ue(['legado-scope-chip is-fav', { active: scope === 'favorites' }]),
        onClick: () => { legadoSearchScope.value = 'favorites'; }
      }, `★ 收藏 (${favEnabled.length})`) : null,
      enabledComic.length ? c('button', {
        type: 'button',
        class: ue(['legado-scope-chip', { active: scope === 'comic' }]),
        onClick: () => { legadoSearchScope.value = 'comic'; }
      }, `漫画源 (${enabledComic.length})`) : null,
      ...activeGroups.slice(0, 16).map(g =>
        c('button', {
          key: 'sc:' + g,
          type: 'button',
          class: ue(['legado-scope-chip', { active: scope === 'group:' + g }]),
          onClick: () => { legadoSearchScope.value = 'group:' + g; }
        }, `${g} (${groupCounts.get(g)})`)
      )
    ]) : null,
    legadoHistory.value.length && !legadoDetailBook.value ? c('div', { class: 'legado-history-row' }, [
      c('span', { class: 'legado-savedir-label' }, '搜索历史'),
      ...legadoHistory.value.map(kw =>
        c('button', { key: kw, type: 'button', class: 'legado-history-chip', onClick: () => legadoRunSearch(kw) }, kw)
      ),
      c('button', { type: 'button', class: 'legado-history-clear', onClick: legadoClearHistory }, '清空')
    ]) : null,
    c('div', { class: 'legado-savedir-row' }, [
      c('span', { class: 'legado-savedir-label' }, '本地保存目录'),
      c('span', { class: 'legado-savedir-path', title: legadoSaveDir.value || '未设置' },
        legadoSaveDir.value || '尚未指定（下载整本 TXT 时可选择本地任意文件夹）'),
      c('button', { type: 'button', class: 'legado-link-btn', onClick: legadoPickSaveDir },
        legadoSaveDir.value ? '更改目录' : '选择目录')
    ])
  ]);

  let bodyNode;
  if (legadoDetailBook.value) {
    const item = legadoDetailBook.value;
    const grp = legadoDetailGroup.value;
    const origins = grp?.origins || [item];
    const detail = legadoDetailData.value;
    const chapters = detail?.chapters || [];
    const filterKw = legadoTocFilter.value.trim().toLowerCase();
    const visibleChapters = filterKw
      ? chapters.filter(ch => ch.title.toLowerCase().includes(filterKw))
      : chapters;
    const pageCount = Math.max(1, Math.ceil(visibleChapters.length / legadoTocPageSize));
    const page = Math.min(legadoTocPage.value, pageCount - 1);
    const first = page * legadoTocPageSize;
    const prog = legadoDownloadProgress.value;
    const pct = prog && prog.total ? Math.round((prog.done / prog.total) * 100) : 0;
    const bestCoverUrl = detail?.coverUrl || item.coverUrl || grp?.coverUrl || '';
    const coverUri = (bestCoverUrl && shelfCoverUris.value[bestCoverUrl]) || '';

    bodyNode = c('section', { class: 'legado-detail' }, [
      c('div', { class: 'legado-detail-head' }, [
        c('button', {
          type: 'button',
          class: 'legado-back-btn',
          onClick: () => {
            legadoDetailBook.value = null; legadoDetailData.value = null; legadoSourcePickerOpen.value = false;
            if (typeof legadoDetailReturnTab !== 'undefined' && legadoDetailReturnTab === 'explore') {
              legadoDetailReturnTab = '';
              legadoHomeTab.value = 'explore';
            }
          }
        }, (typeof legadoDetailReturnTab !== 'undefined' && legadoDetailReturnTab === 'explore') ? '← 返回发现列表' : '← 返回聚合搜索'),
        c('div', { class: 'legado-detail-source-bar' }, [
          c('span', { class: 'legado-source-badge' }, `当前源：${item.sourceName}`),
          c('button', {
            type: 'button',
            class: ue(['legado-switch-btn', { active: legadoSourcePickerOpen.value }]),
            onClick: () => { legadoSourcePickerOpen.value = !legadoSourcePickerOpen.value; }
          }, `换源 (${origins.length} 源) ⇄`)
        ])
      ]),
      legadoSourcePickerOpen.value ? c('div', { class: 'legado-source-switcher' }, [
        c('div', { class: 'legado-switcher-head' }, [
          c('strong', null, `为《${detail?.name || item.name}》切换书源（当前 ${origins.length} 个备选源，无数量上限）`),
          c('div', { class: 'legado-switcher-head-actions' }, [
            c('button', {
              type: 'button',
              class: 'legado-link-btn primary-tint',
              disabled: legadoFindingMoreSources.value,
              onClick: legadoFindMoreInDetail
            }, legadoFindingMoreSources.value ? '全源扫描中…' : '全源搜更多书源'),
            c('button', { type: 'button', class: 'legado-link-btn', onClick: () => { legadoSourcePickerOpen.value = false; } }, '收起')
          ])
        ]),
        legadoFindMoreStatus.value ? c('p', { class: 'legado-meta' }, legadoFindMoreStatus.value) : null,
        c('ul', { class: 'legado-switcher-list' }, origins.map((o, idx) => {
          const isCur = o.sourceUrl === item.sourceUrl && o.bookUrl === item.bookUrl;
          return c('li', { key: o.sourceUrl + '|' + idx, class: ue(['legado-switcher-row', { active: isCur }]) }, [
            c('div', { class: 'legado-switcher-meta' }, [
              c('strong', null, o.sourceName),
              c('span', null, [o.author, o.lastChapter].filter(Boolean).join(' · ') || o.bookUrl)
            ]),
            isCur
              ? c('span', { class: 'legado-engine-tag is-native' }, '当前使用')
              : c('button', { type: 'button', class: 'home-nav-btn', onClick: () => legadoOpenBookDetail(o, grp) }, '切到此源')
          ]);
        }))
      ]) : null,
      c('div', { class: 'legado-detail-card' }, [
        c('div', { class: 'legado-detail-hero' }, [
          coverUri
            ? c('img', { class: 'legado-detail-cover', src: coverUri, alt: detail?.name || item.name })
            : c('div', { class: 'legado-detail-cover-fallback', 'aria-hidden': 'true' }, (detail?.name || item.name).slice(0, 2)),
          c('div', { class: 'legado-detail-info' }, [
            c('h3', null, detail?.name || item.name),
            c('p', { class: 'legado-detail-meta' }, [
              (detail?.author || item.author) ? '作者：' + (detail?.author || item.author) : '',
              (item.kind || grp?.kind) ? '分类：' + (item.kind || grp?.kind) : '',
              chapters.length ? `共 ${chapters.length} 章` : ''
            ].filter(Boolean).join(' · ')),
            (detail?.intro || item.intro || grp?.intro)
              ? c('p', { class: 'legado-detail-intro' }, detail?.intro || item.intro || grp?.intro)
              : null,
            chapters.length ? (() => {
              const curSrc = legadoSources.value.find(src => src.bookSourceUrl === item.sourceUrl);
              const isComicSrc = legadoIsComicSource(curSrc) || item.bookSourceType === 2;
              const lastIsCbz = legadoLastSaved.value?.format === 'cbz' || /\.cbz$/i.test(legadoLastSaved.value?.filepath || '');
              const lastIsFolder = legadoLastSaved.value?.format === 'folder';
              return c('div', { class: 'legado-primary-ctas' }, [
                c('button', { type: 'button', class: 'home-nav-btn primary', onClick: legadoLaunchOnlineReading },
                  isComicSrc ? '立即在线看漫（边看边下）' : '立即在线阅读（边看边下）'),
                isComicSrc && !legadoDownloading.value ? c('select', {
                  class: 'legado-comic-fmt-select',
                  'aria-label': '漫画下载格式',
                  value: legadoComicFormat.value,
                  onChange: e => {
                    legadoComicFormat.value = e.target.value;
                    localStorage.setItem('xiyue_comic_dl_format', e.target.value);
                  }
                }, [
                  c('option', { value: 'cbz' }, '下载格式：CBZ 漫画包'),
                  c('option', { value: 'folder' }, '下载格式：图片文件夹')
                ]) : null,
                !legadoDownloading.value
                  ? c('button', {
                      type: 'button',
                      class: 'home-nav-btn',
                      onClick: () => isComicSrc ? legadoStartComicDownload() : legadoStartDownload()
                    }, isComicSrc
                      ? (legadoComicFormat.value === 'folder' ? '按范围下载图片文件夹' : '按范围下载 CBZ')
                      : '按范围下载 TXT')
                  : c('button', { type: 'button', class: 'home-nav-btn', onClick: legadoCancelDownload }, '取消下载 · ' + (legadoActiveDownload.value?.title || '当前任务')),
                legadoLastSaved.value?.filepath && !lastIsFolder
                  ? c('button', {
                      type: 'button',
                      class: 'home-nav-btn legado-open-saved',
                      onClick: () => ot(legadoLastSaved.value.filepath, lastIsCbz ? '打开已下载漫画' : '打开已下载书籍')
                    }, lastIsCbz ? '打开本地 CBZ ↗' : '打开本地 TXT ↗')
                  : null
              ]);
            })() : null
          ])
        ]),
        chapters.length ? c('div', { class: 'legado-download-box' }, [
          c('div', { class: 'legado-range-row' }, [
            c('span', null, '本地保存范围：第'),
            c('input', {
              type: 'number', min: 1, max: chapters.length,
              value: legadoRangeStart.value,
              onInput: e => { legadoRangeStart.value = Number(e.target.value) || 1; }
            }),
            c('span', null, '章 至 第'),
            c('input', {
              type: 'number', min: 1, max: chapters.length,
              value: legadoRangeEnd.value,
              onInput: e => { legadoRangeEnd.value = Number(e.target.value) || chapters.length; }
            }),
            c('span', null, `章（共 ${Math.max(0, (Number(legadoRangeEnd.value) || chapters.length) - (Number(legadoRangeStart.value) || 1) + 1)} 章）`)
          ]),
          prog ? c('div', { class: 'legado-progress-wrap' }, [
            c('progress', { value: prog.done, max: Math.max(1, prog.total) }),
            c('span', null, `${prog.done} / ${prog.total} (${pct}%) · ${prog.chapterTitle}` + (prog.failed ? ` · 失败 ${prog.failed}` : ''))
          ]) : null,
          !legadoDownloading.value && legadoMissingFor(item).length
            ? c('div', { class: 'legado-range-row' }, [
                c('button', { type: 'button', class: 'home-nav-btn', onClick: () => legadoStartDownload(true) },
                  '补下未保存的 ' + legadoMissingFor(item).length + ' 章'),
                c('span', null, '另存为补章 TXT，保留原文件'),
                legadoLastSaved.value?.firstError ? c('span', { class: 'legado-error' }, String(legadoLastSaved.value.firstError).split('http')[0].slice(0, 100)) : null
              ]) : null,
          legadoLastSaved.value?.filepath
            ? c('p', { class: 'legado-saved-notice' }, `已保存至：${legadoLastSaved.value.filepath}`)
            : null
        ]) : null
      ]),
      legadoDetailLoading.value
        ? c('p', { class: 'legado-hint' }, '正在解析书籍详情、封面与章节目录…')
        : legadoDetailError.value
          ? c('div', { class: 'legado-error-box' }, [
              c('p', { class: 'legado-error' }, legadoDetailError.value),
              origins.length > 1 ? c('button', { type: 'button', class: 'home-nav-btn', onClick: () => { legadoSourcePickerOpen.value = true; } }, '尝试切换其他书源 ⇄') : null
            ])
          : chapters.length
            ? c('div', { class: 'legado-toc-section' }, [
                detail?.tocWarning ? c('p', { class: 'legado-error', role: 'alert' }, detail.tocWarning) : null,
                c('div', { class: 'legado-toc-bar' }, [
                  c('strong', null, '章节目录（点击任意章节可在线试读）'),
                  c('input', {
                    class: 'legado-toc-filter',
                    type: 'search',
                    placeholder: '筛选章节名…',
                    value: legadoTocFilter.value,
                    onInput: e => { legadoTocPage.value = 0; legadoTocFilter.value = e.target.value; }
                  })
                ]),
                c('ul', { class: 'legado-toc-grid' }, visibleChapters.slice(first, first + legadoTocPageSize).map(ch =>
                  c('li', { key: ch.index }, [
                    c('button', {
                      type: 'button',
                      class: 'legado-toc-item',
                      title: ch.title,
                      onClick: () => legadoPreviewOneChapter(ch)
                    }, ch.title)
                  ])
                )),
                pageCount > 1
                  ? c('div', { class: 'legado-toc-bar' }, [
                      c('button', { type: 'button', class: 'legado-link-btn', disabled: page === 0, onClick: () => { legadoTocPage.value = page - 1; } }, '上一页'),
                      c('select', { 'aria-label': '目录页码', value: page, onChange: e => { legadoTocPage.value = Number(e.target.value); } },
                        Array.from({ length: pageCount }, (_, n) => c('option', { key: n, value: n },
                          `第 ${n + 1} 页 · ${n * legadoTocPageSize + 1}–${Math.min((n + 1) * legadoTocPageSize, visibleChapters.length)} / ${visibleChapters.length}`))),
                      c('button', { type: 'button', class: 'legado-link-btn', disabled: page + 1 >= pageCount, onClick: () => { legadoTocPage.value = page + 1; } }, '下一页')
                    ])
                  : null
              ])
            : c('p', { class: 'legado-hint' }, '未能从该书源解析到章节目录，可点击右上角「换源」尝试其他书源。')
    ]);
  } else {
    const grouped = legadoAggregateResults(legadoResults.value, legadoQuery.value, legadoPreciseOnly.value);
    bodyNode = c('section', { class: 'legado-results-wrap' }, [
      legadoSearchMeta.value ? c('p', { class: 'legado-meta' }, legadoSearchMeta.value) : null,
      grouped.length
        ? c('ul', { class: 'legado-results-grid' }, grouped.map(g => {
            const first = g.origins[0];
            const coverUri = g.coverUrl ? shelfCoverUris.value[g.coverUrl] : '';
            return c('li', { key: g.key, class: 'legado-book-card', onClick: () => legadoOpenBookDetail(first, g) }, [
              c('div', { class: 'legado-book-top' }, [
                coverUri
                  ? c('img', { class: 'legado-book-cover', src: coverUri, alt: g.name })
                  : c('div', { class: 'legado-book-monogram', 'aria-hidden': 'true' }, g.name.slice(0, 2)),
                c('div', { class: 'legado-book-info' }, [
                  c('div', { class: 'legado-book-title-row' }, [
                    c('strong', { title: g.name }, g.name),
                    first.bookSourceType === 2 ? c('span', { class: 'legado-type-tag is-comic' }, '漫画') : null,
                    c('span', { class: 'legado-source-count-pill' },
                      g.origins.length > 1 ? `${g.origins.length} 个书源` : first.sourceName)
                  ]),
                  c('p', { class: 'legado-book-sub' }, [g.author, g.kind].filter(Boolean).join(' · ') || '未知作者'),
                  g.lastChapter ? c('p', { class: 'legado-book-latest', title: g.lastChapter }, '最新：' + g.lastChapter) : null,
                  g.intro ? c('p', { class: 'legado-book-intro' }, g.intro) : null
                ])
              ]),
              c('div', { class: 'legado-book-foot' }, [
                c('span', { class: 'legado-book-origin-hint' },
                  g.origins.length > 1 ? `主源：${first.sourceName} 等 · 进入可一键换源` : `来源：${first.sourceName}`),
                c('span', { class: 'legado-card-cta' }, '阅读 / 下载 →')
              ])
            ]);
          }))
        : c('div', { class: 'legado-empty-state' }, [
            c('p', null, totalCount
              ? '输入书名或作者即可跨源聚合搜索（同名同作者自动合并展示），支持封面预览、一键换源、在线边看边下与本地保存。'
              : '尚未导入书源。切换到「书源管理」即可通过网络链接（如 jsDelivr / GitHub JSON）、本地文件或粘贴 JSON 批量导入。'),
            !totalCount ? c('button', {
              type: 'button',
              class: 'home-nav-btn primary',
              onClick: () => { legadoHomeTab.value = 'sources'; }
            }, '前往书源管理导入') : null
          ])
    ]);
  }

  return c('div', { class: 'legado-workspace' }, [searchHero, bodyNode]);
}

/* ==========================================================================
   Workspace 3: Full-Page Professional Legado Book Source Manager
   ========================================================================== */
function renderLegadoManagerWorkspace() {
  const all = legadoSources.value;
  const favCount = all.filter(s => s.favorite).length;
  const nativeCount = all.filter(s => !s.usesJs && (s.bookSourceType === 0 || s.bookSourceType === 2)).length;
  const comicCount = all.filter(s => s.bookSourceType === 2).length;
  const authCount = all.filter(s => legadoGetSourceAuthKeys(s).length > 0).length;
  const jsCount = all.filter(s => s.usesJs).length;
  const enabledCount = all.filter(s => s.enabled).length;
  const disabledCount = all.length - enabledCount;
  const groups = legadoGetAllGroups();

  // Filter list
  const q = legadoManageQuery.value.trim().toLowerCase();
  const mode = legadoManageFilter.value;
  const grp = legadoManageGroup.value;
  const sortMode = legadoManageSort.value;
  const filteredRaw = all.filter(src => {
    if (mode === 'favorite' && !src.favorite) return false;
    if (mode === 'native' && (src.usesJs || (src.bookSourceType !== 0 && src.bookSourceType !== 2))) return false;
    if (mode === 'comic' && src.bookSourceType !== 2) return false;
    if (mode === 'authed' && !legadoGetSourceAuthKeys(src).length) return false;
    if (mode === 'js' && !src.usesJs) return false;
    if (mode === 'enabled' && !src.enabled) return false;
    if (mode === 'disabled' && src.enabled) return false;
    if (grp === '__ungrouped__') {
      if (legadoSplitGroups(src.bookSourceGroup).length > 0) return false;
    } else if (grp && !legadoSplitGroups(src.bookSourceGroup).includes(grp)) {
      return false;
    }
    if (q) {
      const hay = (src.bookSourceName + ' ' + (src.bookSourceGroup || '') + ' ' + src.bookSourceUrl).toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  // Sort list cleanly
  let filtered;
  if (sortMode === 'name') {
    filtered = [...filteredRaw].sort((a, b) => a.bookSourceName.localeCompare(b.bookSourceName, 'zh-CN'));
  } else if (sortMode === 'group') {
    filtered = [...filteredRaw].sort((a, b) => (a.bookSourceGroup || '\uffff').localeCompare(b.bookSourceGroup || '\uffff', 'zh-CN'));
  } else if (sortMode === 'speed') {
    filtered = [...filteredRaw].sort((a, b) => {
      const ta = legadoTestResults.value[a.bookSourceUrl];
      const tb = legadoTestResults.value[b.bookSourceUrl];
      const sa = ta && ta.ok ? ta.elapsedMs : 999999;
      const sb = tb && tb.ok ? tb.elapsedMs : 999999;
      if (sa !== sb) return sa - sb;
      return (b.favorite ? 1 : 0) - (a.favorite ? 1 : 0);
    });
  } else {
    filtered = legadoGetPrioritizedSources(filteredRaw);
  }

  const totalPages = Math.max(1, Math.ceil(filtered.length / legadoManagePageSize));
  const curPage = Math.max(1, Math.min(totalPages, legadoManagePage.value));
  const pageItems = filtered.slice((curPage - 1) * legadoManagePageSize, curPage * legadoManagePageSize);

  const importCard = c('section', { class: 'legado-import-card' }, [
    c('div', { class: 'legado-import-tabs' }, [
      ['url', '网络链接导入'],
      ['file', '本地文件导入'],
      ['paste', '粘贴 JSON / 链接']
    ].map(([id, label]) =>
      c('button', {
        key: id,
        type: 'button',
        class: ue(['legado-import-tab', { active: legadoImportMode.value === id }]),
        onClick: () => { legadoImportMode.value = id; }
      }, label)
    )),
    legadoImportMode.value === 'url'
      ? c('div', { class: 'legado-import-row' }, [
          c('input', {
            class: 'legado-url-input',
            type: 'url',
            placeholder: '输入书源合集或单源链接，如 https://cdn.jsdelivr.net/gh/.../xxx.json',
            value: legadoImportUrl.value,
            onInput: e => { legadoImportUrl.value = e.target.value; },
            onKeydown: e => { if (e.key === 'Enter') legadoImportFromUrl(); }
          }),
          c('button', {
            type: 'button',
            class: 'home-nav-btn primary',
            disabled: legadoImportBusy.value,
            onClick: legadoImportFromUrl
          }, legadoImportBusy.value ? '拉取解析中…' : '立即导入')
        ])
      : legadoImportMode.value === 'file'
        ? c('div', { class: 'legado-import-row' }, [
            c('span', { class: 'legado-hint', style: 'flex:1' }, '支持 Legado 3.0 / Legado_Max / 异次元图源导出的 .json / .txt 文件（支持单源或合集选择导入）。'),
            c('button', {
              type: 'button',
              class: 'home-nav-btn primary',
              disabled: legadoImportBusy.value,
              onClick: legadoImportFile
            }, legadoImportBusy.value ? '解析中…' : '选择本地书源文件')
          ])
        : c('div', { class: 'legado-paste-row' }, [
            c('textarea', {
              class: 'legado-paste-input',
              rows: 3,
              placeholder: '粘贴 Legado 书源或异次元图源 JSON（{...} 或 [...]），也可直接粘贴 https:// 书源链接',
              value: legadoImportPaste.value,
              onInput: e => { legadoImportPaste.value = e.target.value; }
            }),
            c('button', {
              type: 'button',
              class: 'home-nav-btn primary',
              disabled: legadoImportBusy.value,
              onClick: legadoImportFromPaste
            }, legadoImportBusy.value ? '解析中…' : '解析并导入')
          ]),
    legadoManageStatus.value ? c('p', { class: 'legado-manage-status', role: 'status' }, legadoManageStatus.value) : null,
    legadoManageError.value ? c('p', { class: 'legado-error', role: 'alert' }, legadoManageError.value) : null
  ]);

  // Custom group management strip
  const customGroupStrip = c('div', { class: 'legado-groups-strip' }, [
    c('span', { class: 'legado-savedir-label' }, '书源分组'),
    c('button', {
      type: 'button',
      class: ue(['shelf-group-pill', { active: grp === '' }]),
      onClick: () => { legadoManageGroup.value = ''; legadoManagePage.value = 1; }
    }, `全部 (${all.length})`),
    c('button', {
      type: 'button',
      class: ue(['shelf-group-pill', { active: grp === '__ungrouped__' }]),
      onClick: () => { legadoManageGroup.value = '__ungrouped__'; legadoManagePage.value = 1; }
    }, '未分组'),
    ...groups.slice(0, 40).map(g => {
      const cnt = all.filter(s => legadoSplitGroups(s.bookSourceGroup).includes(g)).length;
      return c('span', { key: 'mg:' + g, class: ue(['shelf-group-custom', { active: grp === g }]) }, [
        c('button', {
          type: 'button',
          class: 'shelf-group-custom-btn',
          onClick: () => { legadoManageGroup.value = g; legadoManagePage.value = 1; }
        }, `${g} (${cnt})`),
        c('button', {
          type: 'button',
          class: 'shelf-group-del',
          title: `删除分组「${g}」（保留书源）`,
          onClick: () => legadoDeleteCustomGroup(g)
        }, '×')
      ]);
    }),
    legadoNewGroupOpen.value
      ? c('span', { class: 'shelf-new-group-form' }, [
          c('input', {
            type: 'text',
            class: 'legado-new-group-input',
            placeholder: '新分组名…',
            maxlength: 20,
            value: legadoNewGroupName.value,
            onInput: e => { legadoNewGroupName.value = e.target.value; },
            onKeydown: e => { if (e.key === 'Enter') legadoAddCustomGroup(); if (e.key === 'Escape') legadoNewGroupOpen.value = false; }
          }),
          c('button', { type: 'button', class: 'legado-link-btn primary-tint', onClick: legadoAddCustomGroup }, '创建'),
          c('button', { type: 'button', class: 'legado-link-btn', onClick: () => { legadoNewGroupOpen.value = false; } }, '取消')
        ])
      : c('button', {
          type: 'button',
          class: 'shelf-group-add',
          onClick: () => { legadoNewGroupOpen.value = true; }
        }, '+ 新建书源分组')
  ]);

  const filterBar = c('div', { class: 'legado-manager-controls' }, [
    c('div', { class: 'legado-filter-pills' }, [
      ['all', `全部 (${all.length})`],
      ['favorite', `★ 已收藏 (${favCount})`],
      ['native', `原生直连 (${nativeCount})`],
      ...(comicCount ? [['comic', `漫画源 (${comicCount})`]] : []),
      ...(authCount ? [['authed', `🔑 已授权 (${authCount})`]] : []),
      ['enabled', `已启用 (${enabledCount})`],
      ['disabled', `已停用 (${disabledCount})`],
      ['js', `含 JS 规则 (${jsCount})`]
    ].map(([id, label]) =>
      c('button', {
        key: id,
        type: 'button',
        class: ue(['legado-filter-pill', { active: mode === id }]),
        onClick: () => { legadoManageFilter.value = id; legadoManagePage.value = 1; }
      }, label)
    )),
    customGroupStrip,
    c('div', { class: 'legado-manager-tools' }, [
      c('input', {
        type: 'search',
        class: 'legado-toc-filter',
        placeholder: '搜索书源名称 / 分组 / 网址…',
        value: legadoManageQuery.value,
        onInput: e => { legadoManageQuery.value = e.target.value; legadoManagePage.value = 1; }
      }),
      c('select', {
        class: 'legado-group-select',
        'aria-label': '书源排序方式',
        value: sortMode,
        onChange: e => { legadoManageSort.value = e.target.value; legadoManagePage.value = 1; }
      }, [
        c('option', { value: 'priority' }, '排序：默认优先（收藏+顺序）'),
        c('option', { value: 'name' }, '排序：按名称 A-Z'),
        c('option', { value: 'group' }, '排序：按分组'),
        c('option', { value: 'speed' }, '排序：按测活速度')
      ]),
      sortMode !== 'priority' && filtered.length
        ? c('button', {
            type: 'button',
            class: 'legado-link-btn primary-tint',
            title: '将当前显示的顺序写入每个书源的优先级，以后搜书默认按此顺序优先',
            onClick: () => legadoCommitSortedOrder(filtered)
          }, '固化为搜索顺序')
        : null,
      c('button', {
        type: 'button',
        class: ue(['legado-link-btn', { active: legadoManageSelectMode.value }]),
        disabled: !all.length,
        onClick: () => {
          legadoManageSelectMode.value = !legadoManageSelectMode.value;
          legadoManageSelected.value = [];
          legadoManageDeleteConfirm.value = false;
        }
      }, legadoManageSelectMode.value ? '退出批量' : '批量管理'),
      c('button', { type: 'button', class: 'legado-link-btn', disabled: !all.length, onClick: legadoEnableNativeOnly, title: '只开启原生 CSS/JSON 书源，关闭需 Android JS 引擎的源' }, '仅启用原生源'),
      c('button', { type: 'button', class: 'legado-link-btn', disabled: legadoBatchTesting.value || !filtered.length, onClick: () => legadoTestVisibleBatch(pageItems) }, legadoBatchTesting.value ? '测活中…' : '测活本页前12源'),
      c('button', { type: 'button', class: 'legado-link-btn', disabled: !Object.keys(legadoTestResults.value).length, onClick: legadoDisableFailedTested }, '停用失效源'),
      typeof openOnlineCacheModal === 'function'
        ? c('button', { type: 'button', class: 'legado-link-btn', onClick: openOnlineCacheModal }, '缓存清理')
        : null,
      c('button', {
        type: 'button',
        class: 'legado-link-btn primary-tint',
        disabled: !all.length,
        title: '将当前书源导出为标准 Legado / 异次元兼容 JSON 文件',
        onClick: legadoExportAllSources
      }, `导出全部 (${all.length})`),
      filtered.length && filtered.length < all.length ? c('button', {
        type: 'button',
        class: 'legado-link-btn',
        title: '仅导出当前筛选/分组视图下的书源',
        onClick: () => legadoExportSourcesList(filtered, grp || mode || '筛选书源')
      }, `导出当前筛选 (${filtered.length})`) : null,
      c('button', { type: 'button', class: 'legado-link-btn', disabled: !all.length, onClick: () => legadoSetAllSourcesEnabled(true) }, '全启用'),
      c('button', {
        type: 'button',
        class: ue(['legado-protect-chip', { active: legadoProtectFavs.value }]),
        title: legadoProtectFavs.value ? '已开启收藏源保护：清空与删除时自动保留 ★ 收藏书源' : '已关闭收藏源保护：清空与删除将包含 ★ 收藏书源',
        'aria-pressed': String(legadoProtectFavs.value),
        onClick: legadoToggleProtectFavs
      }, legadoProtectFavs.value ? '🛡 保护收藏源：开' : '🛡 保护收藏源：关'),
      c('button', { type: 'button', class: 'legado-link-btn danger', disabled: !all.length, onClick: legadoClearAllSources }, legadoProtectFavs.value && favCount ? '清空(保收藏)' : '清空')
    ]),
    legadoManageSelectMode.value ? c('div', { class: 'shelf-batch-bar' }, [
      c('span', { class: 'shelf-batch-count' }, `已选 ${legadoManageSelected.value.length} 源`),
      c('button', {
        type: 'button',
        class: 'legado-link-btn',
        onClick: () => {
          const allSelected = pageItems.length && pageItems.every(s => legadoManageSelected.value.includes(s.bookSourceUrl));
          legadoManageSelected.value = allSelected ? [] : pageItems.map(s => s.bookSourceUrl);
          legadoManageDeleteConfirm.value = false;
        }
      }, pageItems.length && pageItems.every(s => legadoManageSelected.value.includes(s.bookSourceUrl)) ? '取消本页全选' : '全选本页'),
      filtered.length > pageItems.length ? c('button', {
        type: 'button',
        class: 'legado-link-btn',
        onClick: () => {
          const allFiltered = filtered.length && filtered.every(s => legadoManageSelected.value.includes(s.bookSourceUrl));
          legadoManageSelected.value = allFiltered ? [] : filtered.map(s => s.bookSourceUrl);
          legadoManageDeleteConfirm.value = false;
        }
      }, filtered.length && filtered.every(s => legadoManageSelected.value.includes(s.bookSourceUrl)) ? '取消全部筛选' : `全选当前筛选 (${filtered.length})`) : null,
      c('select', {
        class: 'legado-group-select',
        value: legadoManageBatchGroup.value,
        onChange: e => { legadoManageBatchGroup.value = e.target.value; }
      }, [
        c('option', { value: '' }, '选择目标分组…'),
        ...groups.map(g => c('option', { key: 'bg:' + g, value: g }, g))
      ]),
      c('button', {
        type: 'button', class: 'legado-link-btn primary-tint',
        disabled: !legadoManageSelected.value.length || !legadoManageBatchGroup.value,
        onClick: () => legadoBatchAssignGroup(legadoManageBatchGroup.value, false)
      }, '加入分组'),
      c('button', {
        type: 'button', class: 'legado-link-btn',
        disabled: !legadoManageSelected.value.length || !legadoManageBatchGroup.value,
        onClick: () => legadoBatchAssignGroup(legadoManageBatchGroup.value, true)
      }, '移出分组'),
      c('button', {
        type: 'button', class: 'legado-link-btn',
        disabled: !legadoManageSelected.value.length,
        onClick: () => legadoBatchSetFavorite(true)
      }, '★ 批量收藏'),
      c('button', {
        type: 'button', class: 'legado-link-btn',
        disabled: !legadoManageSelected.value.length,
        onClick: () => legadoBatchSetFavorite(false)
      }, '取消收藏'),
      c('button', {
        type: 'button', class: 'legado-link-btn',
        disabled: !legadoManageSelected.value.length,
        onClick: () => legadoBatchSetEnabled(true)
      }, '启用'),
      c('button', {
        type: 'button', class: 'legado-link-btn',
        disabled: !legadoManageSelected.value.length,
        onClick: () => legadoBatchSetEnabled(false)
      }, '停用'),
      c('button', {
        type: 'button', class: 'legado-link-btn primary-tint',
        disabled: !legadoManageSelected.value.length,
        onClick: legadoExportSelectedSources
      }, `导出选中${legadoManageSelected.value.length ? ' (' + legadoManageSelected.value.length + ')' : ''}`),
      legadoManageDeleteConfirm.value && legadoManageSelected.value.length
        ? c('span', { class: 'legado-delete-confirm-group' }, [
            c('button', {
              type: 'button',
              class: 'legado-link-btn danger-solid',
              onClick: legadoBatchDeleteSelected
            }, `确认删除选中 (${legadoManageSelected.value.length})`),
            c('button', {
              type: 'button',
              class: 'legado-link-btn',
              onClick: () => { legadoManageDeleteConfirm.value = false; }
            }, '取消')
          ])
        : c('button', {
            type: 'button',
            class: 'legado-link-btn danger',
            disabled: !legadoManageSelected.value.length,
            onClick: () => { legadoManageDeleteConfirm.value = true; }
          }, `删除选中${legadoManageSelected.value.length ? ' (' + legadoManageSelected.value.length + ')' : ''}`)
    ]) : null
  ]);

  const listNode = pageItems.length
    ? c('ul', { class: 'legado-source-list-full' }, pageItems.map(src => {
        const test = legadoTestResults.value[src.bookSourceUrl];
        const isSel = legadoManageSelected.value.includes(src.bookSourceUrl);
        const srcGroups = legadoSplitGroups(src.bookSourceGroup);
        const authKeys = legadoGetSourceAuthKeys(src);
        const isComicRow = legadoIsComicSource(src);
        return c('li', { key: src.bookSourceUrl, class: ue(['legado-source-row', { disabled: !src.enabled, favorited: !!src.favorite, selected: isSel }]) }, [
          legadoManageSelectMode.value ? c('input', {
            type: 'checkbox',
            class: 'shelf-select-inline',
            checked: isSel,
            'aria-label': '批量选择 ' + src.bookSourceName,
            onChange: () => legadoToggleSelectManage(src.bookSourceUrl)
          }) : null,
          c('button', {
            type: 'button',
            class: ue(['legado-fav-btn', { active: !!src.favorite }]),
            title: src.favorite
              ? (legadoProtectFavs.value ? '已收藏且受保护（不会被清空，点击取消收藏）' : '取消收藏（收藏书源默认最优先搜索）')
              : '收藏此书源（搜索最优先且默认防误清空保护）',
            'aria-pressed': String(!!src.favorite),
            onClick: () => legadoToggleFavorite(src.bookSourceUrl)
          }, src.favorite ? '★' : '☆'),
          c('label', { class: 'legado-source-check' }, [
            c('input', {
              type: 'checkbox',
              checked: src.enabled,
              onChange: e => legadoToggleSource(src.bookSourceUrl, e.target.checked)
            }),
            c('span', { class: 'legado-source-name', title: src.bookSourceName }, src.bookSourceName)
          ]),
          isComicRow ? c('span', { class: 'legado-type-tag is-comic' }, '漫画') : null,
          authKeys.length ? c('span', {
            class: 'legado-auth-tag',
            title: `已保存 ${authKeys.length} 项授权 Cookie：${authKeys.slice(0, 6).join(', ')}`
          }, `🔑 已授权 (${authKeys.length})`) : null,
          c('span', { class: ue(['legado-engine-tag', src.usesJs ? 'is-js' : 'is-native']) },
            src.usesJs ? 'JS 兼容' : '原生直连'),
          srcGroups.length ? c('span', { class: 'legado-source-groups-inline' }, srcGroups.slice(0, 3).map(g =>
            c('button', {
              key: g,
              type: 'button',
              class: 'legado-source-group',
              title: '筛选分组：' + g,
              onClick: () => { legadoManageGroup.value = g; legadoManagePage.value = 1; }
            }, g)
          )) : null,
          test ? c('span', {
            class: ue(['legado-test-tag', test.testing ? 'is-wait' : (test.ok ? 'is-ok' : 'is-fail')]),
            title: test.sampleTitle ? `示例命中：${test.sampleTitle}` : test.message
          }, test.testing ? '测活中…' : (test.ok ? `${test.elapsedMs}ms · ${test.message}` : test.message)) : null,
          c('span', { class: 'legado-source-url', title: src.bookSourceUrl }, src.bookSourceUrl),
          c('div', { class: 'legado-row-actions' }, [
            sortMode === 'priority' ? c('div', { class: 'legado-order-btns' }, [
              c('button', { type: 'button', class: 'legado-order-btn', title: '移至同级最前（置顶）', onClick: () => legadoMoveSource(src.bookSourceUrl, 'top') }, '⤒'),
              c('button', { type: 'button', class: 'legado-order-btn', title: '上移一位', onClick: () => legadoMoveSource(src.bookSourceUrl, 'up') }, '↑'),
              c('button', { type: 'button', class: 'legado-order-btn', title: '下移一位', onClick: () => legadoMoveSource(src.bookSourceUrl, 'down') }, '↓')
            ]) : null,
            c('button', {
              type: 'button',
              class: 'legado-row-btn',
              onClick: () => legadoOpenEditSource(src)
            }, '分组'),
            isComicRow ? c('button', {
              type: 'button',
              class: 'legado-row-btn primary-tint',
              title: '漫画图源全链路 4 步调试：搜索/发现 → 目录 → 图集提取 → 首图防盗链拉图实测',
              onClick: () => legadoOpenComicDebug(src)
            }, '图源调试') : c('button', {
              type: 'button',
              class: 'legado-row-btn primary-tint',
              title: '检查缺失规则和 JS 接口，测试实际搜索结果',
              onClick: () => legadoOpenDebug(src)
            }, '调试'),
            c('button', {
              type: 'button',
              class: 'legado-row-btn',
              title: authKeys.length ? `已授权 (${authKeys.length} 项 Cookie)，点击重新打开登录窗口` : '打开内置 WebView 登录/加载首页，关闭后自动同步 Cookie',
              onClick: () => legadoOpenLoginForSource(src)
            }, authKeys.length ? '重登' : '登录'),
            authKeys.length ? c('button', {
              type: 'button',
              class: 'legado-row-btn',
              title: '清除该书源已保存的 Cookie 授权状态',
              onClick: () => legadoClearAuthForSource(src)
            }, '退登') : null,
            c('button', {
              type: 'button',
              class: 'legado-row-btn',
              disabled: !!test?.testing,
              onClick: () => legadoTestOneSource(src)
            }, '测活'),
            c('button', {
              type: 'button',
              class: 'legado-row-btn',
              onClick: () => { legadoInspectSource.value = src; }
            }, '规则'),
            c('button', {
              type: 'button',
              class: 'legado-row-btn danger',
              onClick: () => legadoRemoveSource(src.bookSourceUrl)
            }, '删除')
          ])
        ]);
      }))
    : c('div', { class: 'legado-empty-state' }, [
        c('p', null, all.length ? '当前筛选条件下没有匹配的书源。' : '暂未导入任何 Legado 书源，请在上方粘贴书源链接（如 jsDelivr JSON）或选择本地文件导入。')
      ]);

  const pager = totalPages > 1 ? c('div', { class: 'legado-pager' }, [
    c('button', { type: 'button', class: 'legado-link-btn', disabled: curPage <= 1, onClick: () => { legadoManagePage.value = curPage - 1; } }, '上一页'),
    c('span', { class: 'legado-hint' }, `第 ${curPage} / ${totalPages} 页 · 共 ${filtered.length} 条`),
    c('button', { type: 'button', class: 'legado-link-btn', disabled: curPage >= totalPages, onClick: () => { legadoManagePage.value = curPage + 1; } }, '下一页')
  ]) : null;

  return c('div', { class: 'legado-workspace' }, [importCard, filterBar, listNode, pager]);
}

function renderLegadoPreviewModal() {
  const pv = legadoPreview.value;
  if (!pv) return null;
  const chapters = legadoDetailData.value?.chapters || [];
  const hasPrev = typeof pv.index === 'number' && pv.index > 0;
  const hasNext = typeof pv.index === 'number' && pv.index < chapters.length - 1;
  return c('div', {
    class: 'legado-modal-mask',
    onClick: e => { if (e.target === e.currentTarget) legadoPreview.value = null; }
  }, [
    c('div', { class: 'legado-modal legado-preview-modal', role: 'dialog', 'aria-label': '章节试读' }, [
      c('header', { class: 'legado-modal-head' }, [
        c('h3', null, pv.title),
        c('div', { class: 'legado-preview-nav' }, [
          hasPrev ? c('button', { type: 'button', class: 'legado-link-btn', onClick: () => legadoPreviewOneChapter(chapters[pv.index - 1]) }, '上一章') : null,
          hasNext ? c('button', { type: 'button', class: 'legado-link-btn', onClick: () => legadoPreviewOneChapter(chapters[pv.index + 1]) }, '下一章') : null,
          c('button', { type: 'button', class: 'legado-modal-close', 'aria-label': '关闭试读', onClick: () => { legadoPreview.value = null; } }, '×')
        ])
      ]),
      c('div', { class: 'legado-modal-body legado-preview-body' }, [
        pv.loading
          ? c('p', { class: 'legado-hint' }, pv.isComic ? '正在抓取漫画图片…' : '正在抓取章节正文…')
          : pv.error
            ? c('p', { class: 'legado-error' }, pv.error)
            : pv.isComic && pv.comicPages?.length
              ? c('div', { class: 'legado-preview-comic' }, [
                  pv.totalImages > pv.comicPages.length
                    ? c('p', { class: 'legado-hint' }, `预览前 ${pv.comicPages.length} / ${pv.totalImages} 张图，点击「立即在线看漫」可完整阅读。`)
                    : null,
                  ...pv.comicPages.map((src, idx) =>
                    c('img', { key: idx, src, alt: `第 ${idx + 1} 页`, loading: 'lazy' })
                  )
                ])
              : c('div', { class: 'legado-preview-text' }, pv.content.split(/\n+/).filter(Boolean).map((para, idx) =>
                  c('p', { key: idx }, para)
                ))
      ])
    ])
  ]);
}

function renderLegadoRuleInspectModal() {
  const src = legadoInspectSource.value;
  if (!src) return null;
  return c('div', {
    class: 'legado-modal-mask',
    onClick: e => { if (e.target === e.currentTarget) legadoInspectSource.value = null; }
  }, [
    c('div', { class: 'legado-modal', role: 'dialog', 'aria-label': '查看书源规则' }, [
      c('header', { class: 'legado-modal-head' }, [
        c('h3', null, `书源规则详情 · ${src.bookSourceName}`),
        c('div', { style: 'display:flex;align-items:center;gap:6px' }, [
          c('button', {
            type: 'button',
            class: 'legado-link-btn primary-tint',
            onClick: () => legadoExportSourcesList([src], src.bookSourceName || '单源')
          }, '导出单源 JSON'),
          c('button', {
            type: 'button',
            class: 'legado-link-btn',
            onClick: async () => {
              try {
                await navigator.clipboard.writeText(JSON.stringify([src], null, 2));
                F('已复制单源 JSON 到剪贴板');
              } catch {}
            }
          }, '复制 JSON'),
          c('button', { type: 'button', class: 'legado-modal-close', 'aria-label': '关闭', onClick: () => { legadoInspectSource.value = null; } }, '×')
        ])
      ]),
      c('div', { class: 'legado-modal-body' }, [
        c('pre', { class: 'legado-rule-json' }, JSON.stringify(src, null, 2))
      ])
    ])
  ]);
}

function renderLegadoEditSourceModal() {
  const ed = legadoEditSource.value;
  if (!ed) return null;
  const allGroups = legadoGetAllGroups();
  const toggleGroup = g => {
    ed.groups = ed.groups.includes(g) ? ed.groups.filter(x => x !== g) : [...ed.groups, g];
  };
  return c('div', {
    class: 'legado-modal-mask',
    onClick: e => { if (e.target === e.currentTarget) legadoEditSource.value = null; }
  }, [
    c('div', { class: 'legado-modal legado-edit-source-modal', role: 'dialog', 'aria-label': '编辑书源分组与优先级' }, [
      c('header', { class: 'legado-modal-head' }, [
        c('h3', null, `书源分组与排序 · ${ed.bookSourceName}`),
        c('button', { type: 'button', class: 'legado-modal-close', 'aria-label': '关闭', onClick: () => { legadoEditSource.value = null; } }, '×')
      ]),
      c('div', { class: 'legado-modal-body legado-edit-source-body' }, [
        c('label', { class: 'shelf-pin-check' }, [
          c('input', { type: 'checkbox', checked: ed.favorite, onChange: e => { ed.favorite = e.target.checked; } }),
          c('span', null, '★ 收藏此书源（默认搜索与换源时排在最前）')
        ]),
        c('div', { class: 'legado-edit-field' }, [
          c('span', { class: 'legado-edit-label' }, '源类型（若部分异次元 2.0 扁平图源未标注类型，可在此切换为漫画/图源）'),
          c('select', {
            class: 'legado-group-select',
            value: String(ed.bookSourceType),
            onChange: e => { ed.bookSourceType = Number(e.target.value) || 0; }
          }, [
            c('option', { value: '0' }, '小说文本源 (bookSourceType = 0)'),
            c('option', { value: '2' }, '漫画 / 图源 (bookSourceType = 2 / 异次元)')
          ])
        ]),
        c('div', { class: 'legado-edit-field' }, [
          c('span', { class: 'legado-edit-label' }, '自定义优先级序号（数值越小越靠前搜索，0 为默认）'),
          c('input', {
            type: 'number',
            class: 'legado-edit-num',
            value: ed.customOrder,
            onInput: e => { ed.customOrder = Number(e.target.value) || 0; }
          })
        ]),
        c('div', { class: 'legado-edit-field' }, [
          c('span', { class: 'legado-edit-label' }, '所属分组（可多选）'),
          allGroups.length
            ? c('div', { class: 'legado-group-checks' }, allGroups.map(g =>
                c('button', {
                  key: g,
                  type: 'button',
                  class: ue(['legado-group-toggle', { active: ed.groups.includes(g) }]),
                  onClick: () => toggleGroup(g)
                }, (ed.groups.includes(g) ? '✓ ' : '+ ') + g)
              ))
            : c('p', { class: 'legado-hint' }, '暂无已有分组，可在下方直接输入新分组名称。')
        ]),
        c('div', { class: 'legado-edit-field' }, [
          c('span', { class: 'legado-edit-label' }, '新建并加入分组（可选）'),
          c('input', {
            type: 'text',
            class: 'legado-edit-text',
            placeholder: '例如：玄幻精品、备用高速源…',
            value: ed.newGroup,
            onInput: e => { ed.newGroup = e.target.value; },
            onKeydown: e => { if (e.key === 'Enter') legadoSaveEditSource(); }
          })
        ]),
        c('div', { class: 'shelf-edit-actions' }, [
          c('button', { type: 'button', class: 'home-nav-btn primary', onClick: legadoSaveEditSource }, '保存设置'),
          c('button', { type: 'button', class: 'home-nav-btn', onClick: () => { legadoEditSource.value = null; } }, '取消')
        ])
      ])
    ])
  ]);
}

function renderLegadoDebugModal() {
  const dm = legadoDebugModal.value;
  if (!dm) return null;
  const logs = dm.result?.logs || [];
  const authKeys = legadoGetSourceAuthKeys(dm.source);
  return c('div', {
    class: 'legado-modal-mask',
    onClick: e => { if (e.target === e.currentTarget) legadoDebugModal.value = null; }
  }, [
    c('div', { class: 'legado-modal legado-debug-modal', role: 'dialog', 'aria-label': '书源调试与登录 Cookie' }, [
      c('header', { class: 'legado-modal-head' }, [
        c('div', { style: 'display:flex;align-items:center;gap:8px;min-width:0' }, [
          c('h3', null, `书源调试 · ${dm.source.bookSourceName}`),
          c('span', { class: ue(['legado-auth-tag', { 'is-guest': !authKeys.length }]) },
            authKeys.length ? `🔑 已授权 (${authKeys.length} 项 Cookie)` : '未授权')
        ]),
        c('button', { type: 'button', class: 'legado-modal-close', 'aria-label': '关闭', onClick: () => { legadoDebugModal.value = null; } }, '×')
      ]),
      c('div', { class: 'legado-modal-body legado-edit-source-body' }, [
        c('div', { class: 'legado-search-row' }, [
          c('input', {
            type: 'text',
            class: 'legado-search-input',
            placeholder: '输入调试搜索关键词…',
            value: dm.keyword,
            onInput: e => { dm.keyword = e.target.value; },
            onKeydown: e => { if (e.key === 'Enter') legadoRunDebug(); }
          }),
          c('button', {
            type: 'button',
            class: 'home-nav-btn primary',
            disabled: dm.running,
            onClick: legadoRunDebug
          }, dm.running ? '调试中…' : '开始调试'),
          legadoIsComicSource(dm.source) ? c('button', {
            type: 'button',
            class: 'legado-link-btn primary-tint',
            onClick: () => { const s = dm.source; legadoDebugModal.value = null; legadoOpenComicDebug(s); }
          }, '切到图源 4 步调试') : null,
          c('button', {
            type: 'button',
            class: 'legado-link-btn',
            onClick: () => legadoOpenLoginForSource(dm.source)
          }, '打开书源登录窗口'),
          c('button', {
            type: 'button',
            class: 'legado-link-btn primary-tint',
            disabled: dm.syncing,
            onClick: legadoSyncLoginCookiesForDebug
          }, dm.syncing ? '同步中…' : '同步登录 Cookie'),
          authKeys.length ? c('button', {
            type: 'button',
            class: 'legado-link-btn danger',
            onClick: () => legadoClearAuthForSource(dm.source)
          }, '清除授权') : null
        ]),
        c('div', { class: 'legado-edit-field' }, [
          c('span', { class: 'legado-edit-label' }, '当前书源 Cookie（登录窗口关闭后自动同步，也可手动粘贴保存）'),
          c('div', { class: 'legado-search-row' }, [
            c('input', {
              type: 'text',
              class: 'legado-edit-text',
              style: 'flex:1',
              placeholder: '例如：__cn_v=xxx; cf_clearance=yyy',
              value: dm.cookieText,
              onInput: e => { dm.cookieText = e.target.value; }
            }),
            c('button', { type: 'button', class: 'legado-link-btn', onClick: legadoSaveManualCookieForDebug }, '保存 Cookie')
          ])
        ]),
        dm.result ? c('div', { class: 'legado-debug-status-row' }, [
          c('span', { class: ue(['legado-test-tag', dm.result.ok ? 'is-ok' : 'is-fail']) },
            dm.result.ok ? `调试成功 · 命中 ${dm.result.count} 条 · ${dm.result.elapsedMs}ms` : `未命中结果 · ${dm.result.elapsedMs}ms`),
          c('button', {
            type: 'button',
            class: 'legado-link-btn',
            onClick: async () => {
              try {
                await navigator.clipboard.writeText(logs.join('\n'));
                F('已复制完整调试日志');
              } catch {}
            }
          }, '复制诊断日志')
        ]) : null,
        c('pre', { class: 'legado-rule-json legado-debug-log' },
          dm.running ? '正在发送请求并执行规则调试…' : (logs.length ? logs.join('\n') : '点击「开始调试」查看完整请求与规则解析日志。'))
      ])
    ])
  ]);
}

function renderLegadoComicDebugModal() {
  const cm = legadoComicDebugModal.value;
  if (!cm) return null;
  const res = cm.result;
  const logs = res?.logs || [];
  const authKeys = legadoGetSourceAuthKeys(cm.source);
  const stages = res ? [
    { label: '① 搜索 / 发现', data: res.stage1Search },
    { label: '② 详情与目录', data: res.stage2Toc },
    { label: '③ 章节图集提取', data: res.stage3Images },
    { label: '④ 首图防盗链拉图实测', data: res.stage4Preview }
  ] : [];

  return c('div', {
    class: 'legado-modal-mask',
    onClick: e => { if (e.target === e.currentTarget) legadoComicDebugModal.value = null; }
  }, [
    c('div', { class: 'legado-modal legado-comic-debug-modal', role: 'dialog', 'aria-label': '漫画图源全链路独立调试台' }, [
      c('header', { class: 'legado-modal-head' }, [
        c('div', { style: 'display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap' }, [
          c('h3', null, `漫画图源独立调试台 · ${cm.source.bookSourceName}`),
          c('span', { class: 'legado-type-tag is-comic' }, '4 步全链路'),
          c('span', { class: ue(['legado-auth-tag', { 'is-guest': !authKeys.length }]) },
            authKeys.length ? `🔑 已授权 (${authKeys.length})` : '未授权')
        ]),
        c('button', { type: 'button', class: 'legado-modal-close', 'aria-label': '关闭', onClick: () => { legadoComicDebugModal.value = null; } }, '×')
      ]),
      c('div', { class: 'legado-modal-body legado-edit-source-body' }, [
        c('div', { class: 'legado-search-row' }, [
          c('input', {
            type: 'text',
            class: 'legado-search-input',
            placeholder: '输入搜索关键词（留空则自动用发现列表测试）…',
            value: cm.keyword,
            onInput: e => { cm.keyword = e.target.value; },
            onKeydown: e => { if (e.key === 'Enter') legadoRunComicDebug(); }
          }),
          c('button', {
            type: 'button',
            class: 'home-nav-btn primary',
            disabled: cm.running,
            onClick: legadoRunComicDebug
          }, cm.running ? '全链路测试中…' : '开始 4 步实测'),
          c('button', {
            type: 'button',
            class: 'legado-link-btn',
            onClick: () => legadoOpenLoginForSource(cm.source)
          }, '登录窗口'),
          c('button', {
            type: 'button',
            class: 'legado-link-btn primary-tint',
            disabled: cm.syncing,
            onClick: () => legadoSyncLoginCookiesForModal(legadoComicDebugModal)
          }, cm.syncing ? '同步中…' : '同步 Cookie'),
          authKeys.length ? c('button', {
            type: 'button',
            class: 'legado-link-btn danger',
            onClick: () => legadoClearAuthForSource(cm.source)
          }, '清除授权') : null
        ]),
        c('div', { class: 'legado-edit-field' }, [
          c('div', { class: 'legado-search-row' }, [
            c('input', {
              type: 'text',
              class: 'legado-edit-text',
              style: 'flex:1',
              placeholder: '当前图源 Cookie（可选手动填写保存）',
              value: cm.cookieText,
              onInput: e => { cm.cookieText = e.target.value; }
            }),
            c('button', { type: 'button', class: 'legado-link-btn', onClick: () => legadoSaveManualCookieForModal(legadoComicDebugModal) }, '保存 Cookie')
          ])
        ]),
        stages.length ? c('div', { class: 'legado-comic-stages' }, stages.map((st, idx) =>
          c('div', { key: idx, class: ue(['legado-comic-stage-card', st.data?.ok ? 'is-ok' : 'is-fail']) }, [
            c('div', { class: 'legado-comic-stage-head' }, [
              c('strong', null, st.label),
              c('span', { class: ue(['legado-test-tag', st.data?.ok ? 'is-ok' : 'is-fail']) },
                (st.data?.ok ? '✓ 通过' : '✕ 失败') + (st.data?.elapsedMs ? ` · ${st.data.elapsedMs}ms` : ''))
            ]),
            c('div', null, st.data?.summary || ''),
            st.data?.detail ? c('div', { class: 'legado-comic-stage-detail', title: st.data.detail }, st.data.detail) : null
          ])
        )) : null,
        res?.previewUrl ? c('div', { class: 'legado-comic-preview-box' }, [
          c('img', { class: 'legado-comic-preview-thumb', src: res.previewUrl, alt: '首图实测预览' }),
          c('div', { class: 'legado-comic-preview-meta' }, [
            c('strong', null, `✓ 首图防盗链拉图实测成功 · 《${res.sampleBookTitle || '示例漫画'}》`),
            c('span', null, `测试章节：${res.sampleChapterTitle || '首话'} · 共提取 ${res.imageCount || 0} 张图片`),
            res.headerDetected ? c('span', null, '✓ 检测到 @Header / headers 自定义防盗链请求头并已自动应用') : null,
            c('span', null, `全链路总耗时：${res.elapsedMs}ms`)
          ])
        ]) : null,
        res ? c('div', { class: 'legado-debug-status-row' }, [
          c('span', { class: ue(['legado-test-tag', res.ok ? 'is-ok' : 'is-fail']) },
            res.ok ? `全链路 4 步全部通过 · ${res.elapsedMs}ms` : `部分阶段未通过 · ${res.elapsedMs}ms`),
          c('button', {
            type: 'button',
            class: 'legado-link-btn',
            onClick: async () => {
              try {
                await navigator.clipboard.writeText(logs.join('\n'));
                F('已复制完整图源调试日志');
              } catch {}
            }
          }, '复制完整诊断日志')
        ]) : null,
        c('pre', { class: 'legado-rule-json legado-debug-log' },
          cm.running ? '正在依次执行：① 搜索/发现 → ② 目录解析 → ③ 图集提取 → ④ 首图拉图实测…' : (logs.length ? logs.join('\n') : '点击「开始 4 步实测」验证漫画图源完整可用性。'))
      ])
    ])
  ]);
}

function renderLegadoImportPickerModal() {
  const pk = legadoImportPicker.value;
  if (!pk) return null;
  const existingSet = new Set(legadoSources.value.map(s => s.bookSourceUrl));
  const all = pk.sources || [];
  const q = (pk.query || '').trim().toLowerCase();
  const mode = pk.filter || 'all';
  const grp = pk.group || '';
  const groupSet = new Set();
  for (const s of all) {
    for (const g of legadoSplitGroups(s.bookSourceGroup)) groupSet.add(g);
  }
  const allGroups = [...groupSet].sort((a, b) => a.localeCompare(b, 'zh-CN'));

  const filtered = all.filter(src => {
    const isExist = existingSet.has(src.bookSourceUrl);
    if (mode === 'novel' && src.bookSourceType !== 0) return false;
    if (mode === 'comic' && src.bookSourceType !== 2) return false;
    if (mode === 'native' && src.usesJs) return false;
    if (mode === 'js' && !src.usesJs) return false;
    if (mode === 'new' && isExist) return false;
    if (mode === 'existing' && !isExist) return false;
    if (grp && !legadoSplitGroups(src.bookSourceGroup).includes(grp)) return false;
    if (q) {
      const hay = `${src.bookSourceName} ${src.bookSourceGroup || ''} ${src.bookSourceUrl}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const pageSize = 60;
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const curPage = Math.max(1, Math.min(totalPages, pk.page || 1));
  const pageItems = filtered.slice((curPage - 1) * pageSize, curPage * pageSize);

  const selectedTotal = all.reduce((acc, s) => acc + (pk.selectedMap[s.bookSourceUrl] ? 1 : 0), 0);
  const newCount = all.reduce((acc, s) => acc + (existingSet.has(s.bookSourceUrl) ? 0 : 1), 0);
  const existCount = all.length - newCount;
  const novelCount = all.filter(s => s.bookSourceType === 0).length;

  const patchPicker = patch => {
    legadoImportPicker.value = { ...legadoImportPicker.value, ...patch };
  };
  const toggleOne = url => {
    const next = { ...pk.selectedMap };
    if (next[url]) delete next[url];
    else next[url] = true;
    patchPicker({ selectedMap: next });
  };
  const selectFiltered = flag => {
    const next = { ...pk.selectedMap };
    for (const s of filtered) {
      if (flag) next[s.bookSourceUrl] = true;
      else delete next[s.bookSourceUrl];
    }
    patchPicker({ selectedMap: next });
  };
  const invertFiltered = () => {
    const next = { ...pk.selectedMap };
    for (const s of filtered) {
      if (next[s.bookSourceUrl]) delete next[s.bookSourceUrl];
      else next[s.bookSourceUrl] = true;
    }
    patchPicker({ selectedMap: next });
  };

  return c('div', {
    class: 'legado-modal-mask',
    onClick: e => { if (e.target === e.currentTarget && !pk.committing) legadoImportPicker.value = null; }
  }, [
    c('div', { class: 'legado-modal legado-import-picker-modal', role: 'dialog', 'aria-label': '选择要导入的书源' }, [
      c('header', { class: 'legado-modal-head' }, [
        c('div', { class: 'legado-picker-title-wrap' }, [
          c('h3', null, `选择要导入的书源合集（共解析 ${all.length} 源）`),
          c('span', { class: 'legado-hint' },
            `小说 ${novelCount} · 漫画 ${pk.comicCount} · 原生 ${pk.nativeCount} · 含 JS ${pk.jsCount} · 新增 ${newCount} / 已存在 ${existCount}` +
            (pk.skipped ? ` · 跳过无效 ${pk.skipped}` : ''))
        ]),
        c('button', {
          type: 'button',
          class: 'legado-modal-close',
          disabled: pk.committing,
          'aria-label': '取消导入',
          onClick: () => { legadoImportPicker.value = null; }
        }, '×')
      ]),
      c('div', { class: 'legado-modal-body legado-picker-body' }, [
        c('div', { class: 'legado-picker-controls' }, [
          c('div', { class: 'legado-filter-pills' }, [
            ['all', `全部 (${all.length})`],
            ['new', `仅新增 (${newCount})`],
            ['existing', `已存在 (${existCount})`],
            ['novel', `小说 (${novelCount})`],
            ...(pk.comicCount ? [['comic', `漫画 (${pk.comicCount})`]] : []),
            ['native', `原生 (${pk.nativeCount})`],
            ['js', `含 JS (${pk.jsCount})`]
          ].map(([id, label]) =>
            c('button', {
              key: id,
              type: 'button',
              class: ue(['legado-filter-pill', { active: mode === id }]),
              onClick: () => patchPicker({ filter: id, page: 1 })
            }, label)
          )),
          c('div', { class: 'legado-picker-toolbar' }, [
            c('input', {
              type: 'search',
              class: 'legado-toc-filter',
              placeholder: '筛选合集中的书源名 / 分组 / 网址…',
              value: pk.query,
              onInput: e => patchPicker({ query: e.target.value, page: 1 })
            }),
            allGroups.length ? c('select', {
              class: 'legado-group-select',
              value: grp,
              onChange: e => patchPicker({ group: e.target.value, page: 1 })
            }, [
              c('option', { value: '' }, '全部分组'),
              ...allGroups.map(g => c('option', { key: g, value: g }, g))
            ]) : null,
            c('button', { type: 'button', class: 'legado-link-btn', onClick: () => selectFiltered(true) }, `全选当前 (${filtered.length})`),
            c('button', { type: 'button', class: 'legado-link-btn', onClick: () => selectFiltered(false) }, '取消当前'),
            c('button', { type: 'button', class: 'legado-link-btn', onClick: invertFiltered }, '反选')
          ])
        ]),
        pageItems.length
          ? c('ul', { class: 'legado-picker-list' }, pageItems.map(src => {
              const checked = !!pk.selectedMap[src.bookSourceUrl];
              const isExist = existingSet.has(src.bookSourceUrl);
              return c('li', {
                key: src.bookSourceUrl,
                class: ue(['legado-picker-item', { selected: checked }]),
                onClick: () => toggleOne(src.bookSourceUrl)
              }, [
                c('input', {
                  type: 'checkbox',
                  checked,
                  'aria-label': '选择导入 ' + src.bookSourceName,
                  onClick: e => e.stopPropagation(),
                  onChange: () => toggleOne(src.bookSourceUrl)
                }),
                c('span', { class: 'legado-picker-name', title: src.bookSourceName }, src.bookSourceName),
                src.bookSourceType === 2 ? c('span', { class: 'legado-type-tag is-comic' }, '漫画') : null,
                c('span', { class: ue(['legado-engine-tag', src.usesJs ? 'is-js' : 'is-native']) }, src.usesJs ? 'JS' : '原生'),
                c('span', { class: ue(['legado-picker-status', isExist ? 'is-update' : 'is-new']) }, isExist ? '更新' : '新增'),
                src.bookSourceGroup ? c('span', { class: 'legado-source-group' }, src.bookSourceGroup) : null,
                c('span', { class: 'legado-source-url', title: src.bookSourceUrl }, src.bookSourceUrl)
              ]);
            }))
          : c('p', { class: 'legado-hint' }, '当前筛选条件下没有匹配的书源。'),
        totalPages > 1 ? c('div', { class: 'legado-pager' }, [
          c('button', { type: 'button', class: 'legado-link-btn', disabled: curPage <= 1, onClick: () => patchPicker({ page: curPage - 1 }) }, '上一页'),
          c('span', { class: 'legado-hint' }, `第 ${curPage} / ${totalPages} 页 · 当前筛选 ${filtered.length} 条`),
          c('button', { type: 'button', class: 'legado-link-btn', disabled: curPage >= totalPages, onClick: () => patchPicker({ page: curPage + 1 }) }, '下一页')
        ]) : null
      ]),
      c('footer', { class: 'legado-picker-footer' }, [
        c('span', { class: 'legado-picker-count' }, `已勾选 ${selectedTotal} / ${all.length} 个书源`),
        c('div', { class: 'legado-picker-actions' }, [
          c('button', {
            type: 'button',
            class: 'home-nav-btn',
            disabled: pk.committing,
            onClick: () => { legadoImportPicker.value = null; }
          }, '取消'),
          c('button', {
            type: 'button',
            class: 'home-nav-btn primary',
            disabled: pk.committing || !selectedTotal,
            onClick: legadoConfirmSelectedImport
          }, pk.committing ? '导入中…' : `确认导入已选 (${selectedTotal})`)
        ])
      ])
    ])
  ]);
}
