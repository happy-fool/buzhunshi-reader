const homeSearch = _('');

function homeBookProgress(book) {
  const saved = kf(Wl(book.filepath, book.size));
  if (typeof saved.bookPercent === 'number' && Number.isFinite(saved.bookPercent)) {
    return Math.max(0, Math.min(100, Math.round(saved.bookPercent)));
  }
  const chCount = Number(book.chapterCount) || 0;
  const chIdx = typeof saved.chapterIndex === 'number' && saved.chapterIndex >= 0 ? saved.chapterIndex : null;
  if (chCount > 1 && chIdx !== null) {
    const rawPct = typeof saved.percent === 'number' && Number.isFinite(saved.percent) ? saved.percent : 0;
    const minBookPct = (chIdx / chCount) * 100;
    const maxBookPct = ((chIdx + 1) / chCount) * 100;
    // Legacy Book Page Mode or single-chapter scope stored chapter percent in saved.percent.
    if (saved.infinite === false || rawPct < minBookPct - 2 || rawPct > maxBookPct + 2) {
      const chFrac = Math.min(1, Math.max(0, rawPct / 100));
      return Math.max(0, Math.min(100, Math.round(((chIdx + chFrac) / chCount) * 100)));
    }
    return Math.max(0, Math.min(100, Math.round(rawPct)));
  }
  if (typeof saved.percent === 'number' && Number.isFinite(saved.percent)) {
    return Math.max(0, Math.min(100, Math.round(saved.percent)));
  }
  if (chIdx !== null && chIdx > 0 && chCount > 0) {
    return Math.min(100, Math.round(100 * chIdx / chCount));
  }
  return null;
}

// Centered Home workspace switcher mounted directly inside the top .toolbar (only visible on Home!)
function renderHomeToolbarTabs() {
  if (s.value) return ce('', true);
  const activeTab = typeof legadoHomeTab !== 'undefined' ? legadoHomeTab.value : 'bookshelf';
  const totalSources = typeof legadoSources !== 'undefined' ? legadoSources.value.length : 0;
  const enabledNative = typeof legadoSources !== 'undefined'
    ? legadoSources.value.filter(src => src.enabled && (src.bookSourceType === 0 || src.bookSourceType === 2) && !src.usesJs).length
    : 0;
  const enabledAll = typeof legadoSources !== 'undefined'
    ? legadoSources.value.filter(src => src.enabled && (src.bookSourceType === 0 || src.bookSourceType === 2)).length
    : 0;

  const annCount = typeof haTotalBadgeCount === 'function' ? haTotalBadgeCount() : 0;
  const expCount = typeof legadoExploreCount === 'function' ? legadoExploreCount() : 0;
  const tabs = [
    ['bookshelf', '本地书架', A.value.length ? String(A.value.length) : ''],
    ['annotations', '批注高亮', annCount ? String(annCount) : ''],
    ['legado', '书源搜书', enabledAll ? String(enabledNative || enabledAll) : ''],
    ['explore', '发现', expCount ? String(expCount) : ''],
    ['sources', '书源管理', totalSources ? String(totalSources) : '']
  ];

  return (R(), O('nav', { class: 'home-toolbar-center', role: 'tablist', 'aria-label': '主页视图切换' }, tabs.map(([id, label, count]) =>
    c('button', {
      key: id,
      type: 'button',
      role: 'tab',
      'aria-selected': String(activeTab === id),
      class: ue(['home-tb-tab', { active: activeTab === id }]),
      onClick: () => { legadoHomeTab.value = id; }
    }, [
      c('span', null, label),
      count ? c('span', { class: 'home-tb-count' }, count) : null
    ])
  ), -2));
}

function renderReaderHome() {
  const allRecents = A.value || [];
  const last = allRecents[0];
  const query = homeSearch.value.trim().toLowerCase();
  const activeTab = typeof legadoHomeTab !== 'undefined' ? legadoHomeTab.value : 'bookshelf';

  function bookMeta(book) {
    const m = typeof shelfGetBookMeta === 'function' ? shelfGetBookMeta(book.filepath) : {};
    const fmt = m.isOnline || isOnlineLegadoPath(book.filepath)
      ? (book.format === 'comic' ? '在线漫画·边看边下' : '在线·边看边下')
      : (book.format === 'pdf' ? 'PDF' : book.format === 'cbz' ? '本地漫画' : as(book.format));
    return [m.author, fmt, ebookShelfLabel(book), Zi(book.lastRead)].filter(Boolean).join(' · ');
  }

  function coverNode(book, variant = '') {
    if (typeof shelfEnsureBookCover === 'function') shelfEnsureBookCover(book);
    const uri = typeof shelfCoverUris !== 'undefined' ? shelfCoverUris.value[book.filepath] : '';
    const title = typeof shelfDisplayTitle === 'function' ? shelfDisplayTitle(book) : W(book);
    if (uri) {
      return c('span', { class: 'home-cover-img-wrap ' + variant }, [
        c('img', { class: 'home-cover-img', src: uri, alt: title })
      ]);
    }
    // Classic monogram cover rendering when a book has no custom/extracted cover image
    return c('span', { class: 'home-cover ' + variant, style: G(book), 'aria-hidden': 'true' }, title.slice(0, 2));
  }

  const documentIcon = c('svg', {
    viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.7',
    'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true'
  }, [c('path', { d: 'M3 17V6a1 1 0 0 1 1-1h5l2 2h8a1 1 0 0 1 1 1v2 M3 19h16l2-8H6z' })]);

  let contentNodes;
  if (activeTab === 'annotations' && typeof renderHomeAnnotationsWorkspace === 'function') {
    contentNodes = [renderHomeAnnotationsWorkspace()];
  } else if (activeTab === 'legado' && typeof renderLegadoSearchWorkspace === 'function') {
    contentNodes = [renderLegadoSearchWorkspace()];
  } else if (activeTab === 'explore' && typeof renderLegadoExploreWorkspace === 'function') {
    contentNodes = [renderLegadoExploreWorkspace()];
  } else if (activeTab === 'sources' && typeof renderLegadoManagerWorkspace === 'function') {
    contentNodes = [renderLegadoManagerWorkspace()];
  } else {
    // Classic beloved Home Hero Card (intro + last-read resume card)
    const intro = c('div', { class: 'home-intro' }, [
      themedBrand('home-brand'),
      c('h1', null, readerAppName),
      c('p', null, '打开本地书籍，或将文件拖入窗口。'),
      c('button', { class: 'home-primary', onClick: Be }, [documentIcon, '打开文件']),
      c('button', { class: 'home-secondary ebook-home-open', onClick: () => openEbookPicker('native') }, '打开 EPUB / AZW3 / MOBI')
    ]);
    const progress = last ? homeBookProgress(last) : null;
    const resume = last ? c('article', { class: 'home-resume' }, [
      coverNode(last, 'is-resume'),
      c('div', { class: 'home-resume-copy' }, [
        c('span', { class: 'home-caption' }, '上次阅读'),
        c('h2', { title: shelfDisplayTitle(last) }, shelfDisplayTitle(last)),
        c('p', null, bookMeta(last)),
        progress === null ? null : c('div', { class: 'home-progress' }, [
          c('progress', { value: progress, max: 100, 'aria-label': '上次阅读进度' }),
          c('span', null, progress + '%')
        ]),
        c('button', { class: 'home-secondary', onClick: () => ot(last.filepath) }, '继续阅读 ↗')
      ])
    ]) : null;
    const hero = c('section', { class: 'home-hero' + (resume ? '' : ' home-hero-empty') }, [intro, resume]);

    // Filter & sort shelf with groups + pinning
    const grp = shelfActiveGroup.value;
    const filteredBooks = allRecents.filter(book => {
      const m = shelfGetBookMeta(book.filepath);
      const title = (m.title || W(book)).toLowerCase();
      const author = (m.author || '').toLowerCase();
      if (query && !title.includes(query) && !author.includes(query)) return false;
      const pct = homeBookProgress(book) ?? 0;
      if (grp === 'reading') return pct > 0 && pct < 98;
      if (grp === 'finished') return pct >= 98;
      if (grp === 'ungrouped') return !m.group;
      if (grp !== 'all') return m.group === grp;
      return true;
    }).sort((a, b) => {
      const ma = shelfGetBookMeta(a.filepath), mb = shelfGetBookMeta(b.filepath);
      if (!!ma.pinned !== !!mb.pinned) return ma.pinned ? -1 : 1;
      if (shelfSortBy.value === 'title') return (ma.title || W(a)).localeCompare(mb.title || W(b), 'zh-CN');
      if (shelfSortBy.value === 'progress') return (homeBookProgress(b) ?? -1) - (homeBookProgress(a) ?? -1);
      return (b.lastRead || 0) - (a.lastRead || 0);
    });

    const builtinGroups = [
      ['all', '全部'],
      ['reading', '在读'],
      ['finished', '已读完'],
      ['ungrouped', '未归类']
    ];
    const groupBar = allRecents.length ? c('div', { class: 'shelf-groups-bar' }, [
      ...builtinGroups.map(([id, label]) =>
        c('button', {
          key: id, type: 'button',
          class: ue(['shelf-group-pill', { active: grp === id }]),
          onClick: () => { shelfActiveGroup.value = id; }
        }, label)
      ),
      ...shelfMeta.value.groups.map(name =>
        c('span', { key: 'g:' + name, class: ue(['shelf-group-custom', { active: grp === name }]) }, [
          c('button', { type: 'button', class: 'shelf-group-custom-btn', onClick: () => { shelfActiveGroup.value = name; } }, name),
          c('button', { type: 'button', class: 'shelf-group-del', title: '删除分组 ' + name, onClick: () => shelfDeleteGroup(name) }, '×')
        ])
      ),
      shelfNewGroupOpen.value
        ? c('span', { class: 'shelf-new-group-form' }, [
            c('input', {
              type: 'text', placeholder: '输入分组名…', maxlength: 18,
              value: shelfNewGroupName.value,
              onInput: e => { shelfNewGroupName.value = e.target.value; },
              onKeydown: e => { if (e.key === 'Enter') shelfAddGroup(); if (e.key === 'Escape') shelfNewGroupOpen.value = false; }
            }),
            c('button', { type: 'button', class: 'legado-link-btn', onClick: shelfAddGroup }, '确定'),
            c('button', { type: 'button', class: 'legado-link-btn', onClick: () => { shelfNewGroupOpen.value = false; } }, '取消')
          ])
        : c('button', { type: 'button', class: 'shelf-group-add', onClick: () => { shelfNewGroupOpen.value = true; } }, '+ 新建分组')
    ]) : null;

    const batchBar = shelfManageMode.value ? c('div', { class: 'shelf-batch-bar' }, [
      c('span', { class: 'shelf-batch-count' }, `已选 ${shelfSelected.value.length} 本`),
      c('button', {
        type: 'button', class: 'legado-link-btn',
        onClick: () => {
          shelfSelected.value = shelfSelected.value.length === filteredBooks.length
            ? []
            : filteredBooks.map(b => b.filepath);
        }
      }, shelfSelected.value.length === filteredBooks.length ? '取消全选' : '全选本组'),
      c('select', {
        class: 'legado-group-select',
        value: shelfBatchGroupTarget.value,
        onChange: e => { shelfBatchGroupTarget.value = e.target.value; }
      }, [
        c('option', { value: '' }, '移至：未归类'),
        ...shelfMeta.value.groups.map(g => c('option', { key: g, value: g }, '移至：' + g))
      ]),
      c('button', {
        type: 'button', class: 'legado-link-btn',
        disabled: !shelfSelected.value.length,
        onClick: () => shelfBatchMoveGroup(shelfBatchGroupTarget.value)
      }, '移动分组'),
      c('button', {
        type: 'button', class: 'legado-link-btn danger',
        disabled: !shelfSelected.value.length,
        onClick: shelfBatchRemove
      }, '批量移除'),
      c('button', {
        type: 'button', class: 'home-nav-btn primary',
        onClick: () => { shelfManageMode.value = false; shelfSelected.value = []; }
      }, '完成')
    ]) : null;

    function bookRow(book) {
      const m = shelfGetBookMeta(book.filepath);
      const title = shelfDisplayTitle(book);
      const pct = homeBookProgress(book);
      const isOnline = !!m.isOnline || isOnlineLegadoPath(book.filepath);
      const checked = shelfSelected.value.includes(book.filepath);
      const excerpt = (m.intro || book.excerpt || '').trim();

      return c('li', {
        key: book.filepath,
        class: ue(['home-book shelf-rich-card', { selected: checked, pinned: !!m.pinned }])
      }, [
        shelfManageMode.value ? c('input', {
          type: 'checkbox',
          class: 'shelf-select-inline',
          checked,
          'aria-label': '选择 ' + title,
          onChange: () => shelfToggleSelect(book.filepath)
        }) : null,
        c('button', {
          type: 'button',
          class: 'home-book-open shelf-rich-open',
          title,
          onClick: () => shelfManageMode.value ? shelfToggleSelect(book.filepath) : ot(book.filepath)
        }, [
          c('div', { class: 'shelf-cover-slot' }, [
            coverNode(book, 'is-shelf-thumb'),
            m.pinned ? c('span', { class: 'shelf-pin-badge' }, '置顶') : null,
            isOnline ? c('span', { class: 'shelf-online-badge' }, '在线') : null
          ]),
          c('div', { class: 'home-book-detail shelf-rich-detail' }, [
            c('div', { class: 'shelf-rich-title-row' }, [
              c('strong', { class: 'shelf-rich-title' }, title),
              m.group ? c('span', { class: 'shelf-book-group-tag' }, m.group) : null
            ]),
            c('span', { class: 'shelf-rich-meta' }, bookMeta(book)),
            excerpt ? c('p', { class: 'shelf-rich-excerpt' }, excerpt) : null,
            pct !== null ? c('div', { class: 'shelf-inline-progress' }, [
              c('progress', { value: pct, max: 100 }),
              c('span', null, pct + '%')
            ]) : null
          ])
        ]),
        !shelfManageMode.value ? c('div', { class: 'shelf-book-actions' }, [
          c('button', {
            type: 'button', class: 'shelf-icon-btn', title: '编辑信息与封面', 'aria-label': '编辑 ' + title,
            onClick: e => { e.stopPropagation(); shelfOpenEditor(book); }
          }, '⋯'),
          c('button', {
            type: 'button', class: 'shelf-icon-btn danger', title: '移出书架', 'aria-label': '移出 ' + title,
            onClick: e => { e.stopPropagation(); Ls(book.filepath); }
          }, '×')
        ]) : null
      ]);
    }

    const recent = allRecents.length ? c('section', { class: 'home-recents' }, [
      c('header', { class: 'home-recents-header' }, [
        c('h2', null, '最近阅读'),
        c('input', {
          class: 'home-search', type: 'search', placeholder: '搜索书名或作者…', 'aria-label': '搜索最近阅读',
          value: homeSearch.value, onInput: event => { homeSearch.value = event.target.value; }
        }),
        c('select', {
          class: 'legado-group-select', 'aria-label': '排序方式',
          value: shelfSortBy.value,
          onChange: e => { shelfSortBy.value = e.target.value; localStorage.setItem('xiyue_shelf_sort', e.target.value); }
        }, [
          c('option', { value: 'recent' }, '按最近阅读'),
          c('option', { value: 'title' }, '按书名'),
          c('option', { value: 'progress' }, '按进度')
        ]),
        c('div', { class: 'home-view' }, [['list', '列表'], ['grid', '卡片']].map(([id, label]) =>
          c('button', { key: id, 'aria-pressed': D.value === id, onClick: () => K(id) }, label)
        )),
        c('button', {
          type: 'button',
          class: ue(['legado-link-btn', { active: shelfManageMode.value }]),
          onClick: () => { shelfManageMode.value = !shelfManageMode.value; shelfSelected.value = []; }
        }, shelfManageMode.value ? '退出管理' : '管理书架'),
        typeof openOnlineCacheModal === 'function'
          ? c('button', { type: 'button', class: 'legado-link-btn', onClick: openOnlineCacheModal }, '缓存清理')
          : null,
        c('button', { class: 'home-clear', onClick: ko }, '清空记录')
      ]),
      groupBar,
      batchBar,
      filteredBooks.length
        ? c('ul', { class: 'home-books shelf-rich-list ' + (D.value === 'grid' ? 'home-grid' : 'home-list') }, filteredBooks.map(bookRow))
        : c('p', { class: 'home-empty' }, '该分组下暂无匹配的书籍')
    ]) : null;

    contentNodes = [hero, recent];
  }

  return (R(), O('div', { class: 'welcome reader-home', key: 0 }, [
    c('main', { class: 'home-shell' }, [
      ...contentNodes,
      typeof renderLegadoPreviewModal === 'function' ? renderLegadoPreviewModal() : null,
      typeof renderLegadoRuleInspectModal === 'function' ? renderLegadoRuleInspectModal() : null,
      typeof renderLegadoEditSourceModal === 'function' ? renderLegadoEditSourceModal() : null,
      typeof renderLegadoDebugModal === 'function' ? renderLegadoDebugModal() : null,
      typeof renderLegadoImportPickerModal === 'function' ? renderLegadoImportPickerModal() : null,
      typeof renderShelfEditModal === 'function' ? renderShelfEditModal() : null
    ])
  ], -2));
}
