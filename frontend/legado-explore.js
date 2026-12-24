// ============================================================================
// Legado & YiCiYuan Discovery ("发现") Workspace (v3.13.0+)
// Supports book sources + comic sources, dynamic <js> exploreUrl & pagination
// ============================================================================
const legadoExploreTypeFilter = _('all'); // 'all' | 'novel' | 'comic'
const legadoExploreSourceQuery = _('');
const legadoExploreActiveSourceUrl = _('');
const legadoExploreCategories = _([]);
const legadoExploreCatLoading = _(false);
const legadoExploreCatError = _('');
const legadoExploreActiveCat = _(null); // { title, url }
const legadoExplorePage = _(1);
const legadoExploreItems = _([]);
const legadoExploreLoading = _(false);
const legadoExploreError = _('');
const legadoExploreCatCache = new Map();
let legadoExploreCatReqId = 0;
let legadoExploreFetchReqId = 0;
let legadoDetailReturnTab = '';

function legadoExploreEligibleSources() {
  const list = (typeof legadoSources !== 'undefined' ? legadoSources.value : []) || [];
  return list.filter(src =>
    src && src.enabled && src.enabledExplore !== false &&
    (src.bookSourceType === 0 || src.bookSourceType === 2) &&
    typeof src.exploreUrl === 'string' && src.exploreUrl.trim().length > 0
  );
}

function legadoExploreCount() {
  return legadoExploreEligibleSources().length;
}

async function legadoExploreSelectSource(src, forceReload = false) {
  if (!src) return;
  legadoExploreActiveSourceUrl.value = src.bookSourceUrl;
  legadoExploreCatError.value = '';
  legadoExploreError.value = '';
  legadoExploreItems.value = [];
  legadoExploreActiveCat.value = null;
  legadoExplorePage.value = 1;

  if (!forceReload && legadoExploreCatCache.has(src.bookSourceUrl)) {
    const cached = legadoExploreCatCache.get(src.bookSourceUrl);
    legadoExploreCategories.value = cached;
    const firstClickable = cached.find(c => !c.isHeader && c.url);
    if (firstClickable) legadoExploreSelectCategory(firstClickable, 1);
    return;
  }

  const reqId = ++legadoExploreCatReqId;
  legadoExploreCatLoading.value = true;
  legadoExploreCategories.value = [];
  try {
    const cats = await C('legado_explore_categories', { source: src });
    if (reqId !== legadoExploreCatReqId) return;
    const list = Array.isArray(cats) ? cats : [];
    legadoExploreCatCache.set(src.bookSourceUrl, list);
    legadoExploreCategories.value = list;
    const firstClickable = list.find(c => !c.isHeader && c.url);
    if (firstClickable) {
      await legadoExploreSelectCategory(firstClickable, 1);
    } else {
      legadoExploreCatError.value = '该书源的发现分类中暂无可点击链接。';
    }
  } catch (err) {
    if (reqId !== legadoExploreCatReqId) return;
    legadoExploreCatError.value = '解析发现分类失败：' + (err?.message || err);
  } finally {
    if (reqId === legadoExploreCatReqId) legadoExploreCatLoading.value = false;
  }
}

async function legadoExploreSelectCategory(cat, pageNum = 1, append = false) {
  const src = legadoSources.value.find(s => s.bookSourceUrl === legadoExploreActiveSourceUrl.value);
  if (!src || !cat || !cat.url) return;
  const targetPage = Math.max(1, Number(pageNum) || 1);
  legadoExploreActiveCat.value = cat;
  legadoExplorePage.value = targetPage;
  legadoExploreError.value = '';
  if (!append) legadoExploreItems.value = [];

  const reqId = ++legadoExploreFetchReqId;
  legadoExploreLoading.value = true;
  try {
    const res = await C('legado_explore_fetch', {
      source: src,
      exploreUrl: cat.url,
      page: targetPage
    });
    if (reqId !== legadoExploreFetchReqId) return;
    const incoming = Array.isArray(res) ? res : [];
    if (append) {
      const seen = new Set(legadoExploreItems.value.map(x => x.bookUrl));
      const merged = [...legadoExploreItems.value];
      for (const it of incoming) {
        if (!seen.has(it.bookUrl)) {
          seen.add(it.bookUrl);
          merged.push(it);
        }
      }
      legadoExploreItems.value = merged;
      if (!incoming.length) F('没有更多内容了');
    } else {
      legadoExploreItems.value = incoming;
    }
    if (typeof shelfFetchRemoteCover === 'function') {
      for (const it of incoming.slice(0, 24)) {
        if (it.coverUrl) shelfFetchRemoteCover(it.coverUrl, src.bookSourceUrl);
      }
    }
  } catch (err) {
    if (reqId !== legadoExploreFetchReqId) return;
    legadoExploreError.value = '加载发现列表失败：' + (err?.message || err);
  } finally {
    if (reqId === legadoExploreFetchReqId) legadoExploreLoading.value = false;
  }
}

function legadoExploreOpenBook(item) {
  if (!item) return;
  legadoDetailReturnTab = 'explore';
  legadoHomeTab.value = 'legado';
  const group = {
    key: (typeof legadoNormTitle === 'function' ? legadoNormTitle(item.name) : item.name) + '|' + (item.author || ''),
    name: item.name,
    author: item.author || '',
    kind: item.kind || '',
    intro: item.intro || '',
    coverUrl: item.coverUrl || '',
    coverReferer: item.sourceUrl,
    lastChapter: item.lastChapter || '',
    origins: [item]
  };
  legadoOpenBookDetail(item, group);
}

function renderLegadoExploreWorkspace() {
  const allEligible = legadoGetPrioritizedSources(legadoExploreEligibleSources());
  const comicCount = allEligible.filter(s => typeof legadoIsComicSource === 'function' ? legadoIsComicSource(s) : s.bookSourceType === 2).length;
  const novelCount = allEligible.length - comicCount;

  const q = legadoExploreSourceQuery.value.trim().toLowerCase();
  const typeMode = legadoExploreTypeFilter.value;
  const filteredSources = allEligible.filter(src => {
    const isComic = typeof legadoIsComicSource === 'function' ? legadoIsComicSource(src) : src.bookSourceType === 2;
    if (typeMode === 'comic' && !isComic) return false;
    if (typeMode === 'novel' && isComic) return false;
    if (q) {
      const hay = `${src.bookSourceName} ${src.bookSourceGroup || ''} ${src.bookSourceUrl}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const activeSource = allEligible.find(s => s.bookSourceUrl === legadoExploreActiveSourceUrl.value) || null;
  if (!activeSource && filteredSources.length && !legadoExploreCatLoading.value) {
    Pt(() => legadoExploreSelectSource(filteredSources[0]));
  }

  if (!allEligible.length) {
    return c('div', { class: 'legado-workspace legado-explore-empty-wrap' }, [
      c('div', { class: 'legado-empty-state' }, [
        c('h3', { style: 'margin:0 0 8px' }, '暂无可用的「发现」书源 / 图源'),
        c('p', null, '当前已启用的书源中未包含发现频道规则（exploreUrl / ruleFindUrl）。'),
        c('p', { style: 'font-size:12.5px;opacity:.8' }, '提示：如果您是在 v3.13.0 之前导入的旧书源，前往「书源管理」重新导入一次原书源合集即可自动补全全部发现分类（已有的收藏、分组与排序会自动保留）。'),
        c('div', { style: 'display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:8px' }, [
          c('button', {
            type: 'button',
            class: 'home-nav-btn primary',
            onClick: () => { legadoHomeTab.value = 'sources'; }
          }, '前往书源管理导入 / 更新'),
          typeof openLanSyncModal === 'function' ? c('button', {
            type: 'button',
            class: 'home-nav-btn',
            onClick: openLanSyncModal
          }, '从电脑局域网同步书源') : null
        ])
      ])
    ]);
  }

  const activeIsComic = activeSource && (typeof legadoIsComicSource === 'function' ? legadoIsComicSource(activeSource) : activeSource.bookSourceType === 2);

  return c('div', { class: 'legado-workspace legado-explore-layout' }, [
    c('aside', { class: 'legado-explore-rail', 'aria-label': '发现书源列表' }, [
      c('div', { class: 'legado-explore-rail-head' }, [
        c('div', { class: 'legado-explore-type-tabs' }, [
          ['all', `全部 (${allEligible.length})`],
          ['novel', `小说 (${novelCount})`],
          ['comic', `漫画 (${comicCount})`]
        ].map(([id, label]) => c('button', {
          key: id,
          type: 'button',
          class: ue(['legado-filter-pill', { active: typeMode === id }]),
          onClick: () => { legadoExploreTypeFilter.value = id; }
        }, label))),
        c('input', {
          type: 'search',
          class: 'legado-toc-filter',
          placeholder: '筛选发现源…',
          'aria-label': '筛选发现书源',
          value: legadoExploreSourceQuery.value,
          onInput: e => { legadoExploreSourceQuery.value = e.target.value; }
        })
      ]),
      c('ul', { class: 'legado-explore-source-list' }, filteredSources.map(src => {
        const isComic = typeof legadoIsComicSource === 'function' ? legadoIsComicSource(src) : src.bookSourceType === 2;
        const isActive = activeSource?.bookSourceUrl === src.bookSourceUrl;
        return c('li', { key: src.bookSourceUrl }, [
          c('button', {
            type: 'button',
            class: ue(['legado-explore-source-btn', { active: isActive }]),
            onClick: () => legadoExploreSelectSource(src)
          }, [
            c('span', { class: 'legado-explore-source-name' }, (src.favorite ? '★ ' : '') + src.bookSourceName),
            c('span', { class: 'legado-explore-source-badges' }, [
              isComic ? c('span', { class: 'legado-type-tag is-comic' }, '漫') : null,
              src.usesJs ? c('span', { class: 'legado-engine-tag is-js' }, 'JS') : null
            ])
          ])
        ]);
      }))
    ]),

    c('section', { class: 'legado-explore-main' }, [
      activeSource ? c('header', { class: 'legado-explore-head' }, [
        c('div', { class: 'legado-explore-head-title' }, [
          c('strong', null, activeSource.bookSourceName),
          activeIsComic ? c('span', { class: 'legado-type-tag is-comic' }, '漫画图源') : c('span', { class: 'legado-type-tag' }, '小说书源'),
          activeSource.bookSourceGroup ? c('span', { class: 'legado-source-group' }, activeSource.bookSourceGroup) : null
        ]),
        c('div', { class: 'legado-explore-head-actions' }, [
          c('button', {
            type: 'button',
            class: 'legado-link-btn',
            disabled: legadoExploreCatLoading.value,
            onClick: () => legadoExploreSelectSource(activeSource, true)
          }, '刷新分类'),
          activeSource.loginUrl ? c('button', {
            type: 'button',
            class: 'legado-link-btn',
            onClick: () => legadoOpenLogin(activeSource)
          }, '登录 Cookie') : null
        ])
      ]) : null,

      legadoExploreCatLoading.value
        ? c('p', { class: 'legado-hint' }, '正在解析该源的发现频道…')
        : legadoExploreCatError.value
          ? c('p', { class: 'legado-error' }, legadoExploreCatError.value)
          : c('div', { class: 'legado-explore-cats', role: 'tablist', 'aria-label': '发现频道' }, legadoExploreCategories.value.map((cat, idx) =>
              cat.isHeader
                ? c('span', { key: 'hdr-' + idx, class: 'legado-explore-cat-header' }, cat.title)
                : c('button', {
                    key: 'cat-' + idx + '-' + cat.url,
                    type: 'button',
                    role: 'tab',
                    class: ue(['legado-explore-cat-pill', { active: legadoExploreActiveCat.value?.url === cat.url && legadoExploreActiveCat.value?.title === cat.title }]),
                    onClick: () => legadoExploreSelectCategory(cat, 1, false)
                  }, cat.title)
            )),

      legadoExploreError.value ? c('p', { class: 'legado-error' }, legadoExploreError.value) : null,

      legadoExploreLoading.value && !legadoExploreItems.value.length
        ? c('div', { class: 'legado-empty-state' }, [c('p', null, '正在加载发现内容…')])
        : legadoExploreItems.value.length
          ? c('div', { class: 'legado-explore-grid' }, legadoExploreItems.value.map((item, idx) => {
              const coverUri = (item.coverUrl && typeof shelfCoverUris !== 'undefined' && shelfCoverUris.value[item.coverUrl]) || '';
              return c('article', {
                key: item.bookUrl + '-' + idx,
                class: 'legado-book-card legado-explore-card',
                onClick: () => legadoExploreOpenBook(item)
              }, [
                c('div', { class: 'legado-book-card-top' }, [
                  coverUri
                    ? c('img', { class: 'legado-book-cover', src: coverUri, alt: item.name })
                    : c('div', { class: 'legado-book-cover legado-cover-fallback', 'aria-hidden': 'true' }, (item.name || '书').slice(0, 2)),
                  c('div', { class: 'legado-book-info' }, [
                    c('div', { class: 'legado-book-title-row' }, [
                      c('strong', { class: 'legado-book-title', title: item.name }, item.name),
                      activeIsComic ? c('span', { class: 'legado-type-tag is-comic' }, '漫') : null
                    ]),
                    c('p', { class: 'legado-book-meta' }, [item.author || '未知作者', item.kind].filter(Boolean).join(' · ')),
                    item.lastChapter ? c('p', { class: 'legado-book-latest', title: item.lastChapter }, '最新：' + item.lastChapter) : null,
                    item.intro ? c('p', { class: 'legado-book-intro' }, item.intro) : null
                  ])
                ]),
                c('div', { class: 'legado-book-foot' }, [
                  c('span', { class: 'legado-book-origin-hint' }, activeIsComic ? '点击查看章节 / 在线看漫' : '点击查看目录 / 在线阅读'),
                  c('span', { class: 'legado-card-cta' }, '打开 →')
                ])
              ]);
            }))
          : (!legadoExploreCatLoading.value && !legadoExploreCatError.value && !legadoExploreError.value)
            ? c('div', { class: 'legado-empty-state' }, [c('p', null, '该分类当前未返回条目，可尝试切换其他发现频道。')])
            : null,

      legadoExploreActiveCat.value && (legadoExploreItems.value.length > 0 || legadoExplorePage.value > 1) ? c('div', { class: 'legado-pager legado-explore-pager' }, [
        c('button', {
          type: 'button',
          class: 'legado-link-btn',
          disabled: legadoExploreLoading.value || legadoExplorePage.value <= 1,
          onClick: () => legadoExploreSelectCategory(legadoExploreActiveCat.value, legadoExplorePage.value - 1, false)
        }, '上一页'),
        c('span', { class: 'legado-hint' }, `第 ${legadoExplorePage.value} 页 · 当前 ${legadoExploreItems.value.length} 条`),
        c('button', {
          type: 'button',
          class: 'legado-link-btn',
          disabled: legadoExploreLoading.value,
          onClick: () => legadoExploreSelectCategory(legadoExploreActiveCat.value, legadoExplorePage.value + 1, false)
        }, '下一页'),
        c('button', {
          type: 'button',
          class: 'legado-link-btn primary-tint',
          disabled: legadoExploreLoading.value,
          onClick: () => legadoExploreSelectCategory(legadoExploreActiveCat.value, legadoExplorePage.value + 1, true)
        }, legadoExploreLoading.value ? '加载中…' : '追加下一页')
      ]) : null
    ])
  ]);
}
