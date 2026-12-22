const homeSearch = _('');
const homeRightMode = _(localStorage.getItem('xiyue_home_right_mode') || 'history'); // 'history' | 'showcase'
const homeSlideIndex = _(0);
const homeShowcaseIds = _((() => {
  try {
    const arr = JSON.parse(localStorage.getItem('xiyue_home_showcase_ids') || '[]');
    return Array.isArray(arr) ? arr.filter(Boolean) : [];
  } catch { return []; }
})());
const homeShowcasePickerOpen = _(false);
const homeClearConfirmOpen = _(false);

function homeGetHistoryCount() {
  const v = Number(t.value?.homeHistoryCount);
  return Number.isFinite(v) && v >= 1 ? Math.min(20, Math.round(v)) : 5;
}

function homeGetShowcaseCount() {
  const v = Number(t.value?.homeShowcaseCount);
  return Number.isFinite(v) && v >= 1 ? Math.min(12, Math.round(v)) : 4;
}

function homeSetRightMode(mode) {
  const next = mode === 'showcase' ? 'showcase' : 'history';
  homeRightMode.value = next;
  homeSlideIndex.value = 0;
  try { localStorage.setItem('xiyue_home_right_mode', next); } catch {}
}

function homeToggleShowcasePin(filepath) {
  if (!filepath) return;
  const cur = homeShowcaseIds.value || [];
  const exists = cur.includes(filepath);
  const next = exists ? cur.filter(x => x !== filepath) : [filepath, ...cur];
  homeShowcaseIds.value = next;
  try { localStorage.setItem('xiyue_home_showcase_ids', JSON.stringify(next)); } catch {}
  F(exists ? '已移出右侧橱窗' : '已钉入右侧橱窗展示');
}

function homeIsComicBook(book) {
  if (!book) return false;
  return book.format === 'comic' || book.format === 'cbz' || book.mediaType === 'comic' || book.mediaType === 'online-comic' || /\.cbz$/i.test(book.filepath || '');
}

function homeIsOnlineBook(book) {
  if (!book) return false;
  const m = typeof shelfGetBookMeta === 'function' ? shelfGetBookMeta(book.filepath) : {};
  return !!m.isOnline || (typeof isOnlineLegadoPath === 'function' && isOnlineLegadoPath(book.filepath));
}

function homeIsNovelBook(book) {
  if (!book) return false;
  return !homeIsComicBook(book) && book.format !== 'pdf' && book.mediaType !== 'pdf' && !/\.pdf$/i.test(book.filepath || '');
}

function appendHomeDisplaySettings(host) {
  const card = document.createElement('fieldset');
  card.className = 'reader-info-card';
  card.innerHTML = '<legend>首页双卡片与书架展示</legend>';

  const modeLabel = document.createElement('label');
  modeLabel.textContent = '右侧卡片默认展示模式';
  const modeSel = document.createElement('select');
  for (const [val, txt] of [['history', '历史阅读（滑动展示多本历史书籍）'], ['showcase', '我的橱窗（展示或钉住固定数目书籍）']]) {
    const opt = document.createElement('option');
    opt.value = val; opt.textContent = txt;
    modeSel.append(opt);
  }
  modeSel.value = homeRightMode.value;
  modeSel.onchange = () => homeSetRightMode(modeSel.value);
  modeLabel.append(modeSel);
  card.append(modeLabel);

  const countRow = document.createElement('div');
  countRow.style.cssText = 'display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px';

  const histLabel = document.createElement('label');
  histLabel.textContent = '历史滑块展示数量（1–20 本）';
  const histInput = document.createElement('input');
  histInput.type = 'number'; histInput.min = '1'; histInput.max = '20';
  histInput.value = String(homeGetHistoryCount());
  histInput.onchange = () => {
    const n = Math.max(1, Math.min(20, Math.round(Number(histInput.value) || 5)));
    histInput.value = String(n);
    Yi({ homeHistoryCount: n });
  };
  histLabel.append(histInput);

  const showLabel = document.createElement('label');
  showLabel.textContent = '橱窗固定展示数量（1–12 本）';
  const showInput = document.createElement('input');
  showInput.type = 'number'; showInput.min = '1'; showInput.max = '12';
  showInput.value = String(homeGetShowcaseCount());
  showInput.onchange = () => {
    const n = Math.max(1, Math.min(12, Math.round(Number(showInput.value) || 4)));
    showInput.value = String(n);
    Yi({ homeShowcaseCount: n });
  };
  showLabel.append(showInput);

  countRow.append(histLabel, showLabel);
  card.append(countRow);

  const hideRow = document.createElement('label');
  hideRow.className = 'interaction-toggle';
  hideRow.style.margin = '0';
  const hideChk = document.createElement('input');
  hideChk.type = 'checkbox';
  hideChk.checked = t.value.hideHomeRecents === true;
  hideChk.onchange = () => Yi({ hideHomeRecents: hideChk.checked });
  const hideTxt = document.createElement('span');
  hideTxt.textContent = '首页隐藏下方「最近阅读」列表（仅保留上方双卡片）';
  hideRow.append(hideChk, hideTxt);
  card.append(hideRow);

  host.append(card);
}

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
    // Left Hero Card: keep ONLY "打开文件" CTA
    const intro = c('div', { class: 'home-intro' }, [
      themedBrand('home-brand'),
      c('h1', null, readerAppName),
      c('p', null, '打开本地书籍，或将文件拖入窗口。'),
      c('div', { class: 'home-intro-actions' }, [
        c('button', { class: 'home-primary', onClick: Be }, [documentIcon, '打开文件'])
      ])
    ]);

    // Right Hero Card: switchable History slider vs Pinned Showcase slider
    const mode = homeRightMode.value === 'showcase' ? 'showcase' : 'history';
    const histCap = homeGetHistoryCount();
    const showCap = homeGetShowcaseCount();
    let deckBooks = [];
    if (mode === 'showcase') {
      const byPath = new Map(allRecents.map(b => [b.filepath, b]));
      const manual = (homeShowcaseIds.value || []).map(fp => byPath.get(fp)).filter(Boolean);
      if (manual.length) {
        deckBooks = manual.slice(0, showCap);
      } else {
        const shelfPinned = allRecents.filter(b => shelfGetBookMeta(b.filepath).pinned);
        const fallback = shelfPinned.length ? shelfPinned : allRecents;
        deckBooks = fallback.slice(0, showCap);
      }
    } else {
      deckBooks = allRecents.slice(0, histCap);
    }

    const totalSlides = deckBooks.length;
    const safeIdx = totalSlides ? ((homeSlideIndex.value % totalSlides) + totalSlides) % totalSlides : 0;
    const activeBook = totalSlides ? deckBooks[safeIdx] : null;
    const progress = activeBook ? homeBookProgress(activeBook) : null;
    const stepSlide = delta => {
      if (totalSlides <= 1) return;
      homeSlideIndex.value = (safeIdx + delta + totalSlides) % totalSlides;
    };
    let wheelCool = 0;
    const onDeckWheel = e => {
      if (totalSlides <= 1) return;
      const dx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : (e.shiftKey ? e.deltaY : 0);
      if (Math.abs(dx) < 12) return;
      e.preventDefault();
      const now = Date.now();
      if (now - wheelCool < 240) return;
      wheelCool = now;
      stepSlide(dx > 0 ? 1 : -1);
    };

    const resume = allRecents.length ? c('article', {
      class: 'home-resume home-resume-deck',
      onWheel: onDeckWheel
    }, [
      c('div', { class: 'home-deck-bar' }, [
        c('div', { class: 'home-deck-modes', role: 'tablist', 'aria-label': '右侧卡片展示模式' }, [
          c('button', {
            type: 'button',
            role: 'tab',
            'aria-selected': String(mode === 'history'),
            class: ue(['home-deck-mode-btn', { active: mode === 'history' }]),
            onClick: () => homeSetRightMode('history')
          }, `历史 (${Math.min(allRecents.length, histCap)})`),
          c('button', {
            type: 'button',
            role: 'tab',
            'aria-selected': String(mode === 'showcase'),
            class: ue(['home-deck-mode-btn', { active: mode === 'showcase' }]),
            onClick: () => homeSetRightMode('showcase')
          }, `橱窗 (${Math.min(totalSlides || showCap, showCap)})`)
        ]),
        c('div', { class: 'home-deck-nav' }, [
          mode === 'showcase' ? c('button', {
            type: 'button',
            class: 'home-deck-pin-manage',
            title: '选择要钉在橱窗中的书籍',
            onClick: () => { homeShowcasePickerOpen.value = true; }
          }, '📌 选书') : null,
          totalSlides > 1 ? c('button', {
            type: 'button', class: 'home-deck-arrow', 'aria-label': '上一本',
            onClick: () => stepSlide(-1)
          }, '‹') : null,
          totalSlides > 1 ? c('span', { class: 'home-deck-counter' }, `${safeIdx + 1}/${totalSlides}`) : null,
          totalSlides > 1 ? c('button', {
            type: 'button', class: 'home-deck-arrow', 'aria-label': '下一本',
            onClick: () => stepSlide(1)
          }, '›') : null
        ])
      ]),
      activeBook ? c('div', { key: activeBook.filepath + '|' + mode, class: 'home-deck-slide' }, [
        coverNode(activeBook, 'is-resume'),
        c('div', { class: 'home-resume-copy' }, [
          c('span', { class: 'home-caption' },
            mode === 'showcase'
              ? ((homeShowcaseIds.value || []).includes(activeBook.filepath) ? '📌 橱窗精选' : '橱窗展示')
              : (safeIdx === 0 ? '上次阅读' : `历史记录 · 第 ${safeIdx + 1} 本`)),
          c('h2', { title: shelfDisplayTitle(activeBook) }, shelfDisplayTitle(activeBook)),
          c('p', null, bookMeta(activeBook)),
          progress === null ? null : c('div', { class: 'home-progress' }, [
            c('progress', { value: progress, max: 100, 'aria-label': '阅读进度' }),
            c('span', null, progress + '%')
          ]),
          c('div', { class: 'home-resume-actions' }, [
            c('button', {
              type: 'button',
              class: 'home-resume-accent-btn',
              onClick: () => ot(activeBook.filepath)
            }, '继续阅读 ↗'),
            c('button', {
              type: 'button',
              class: ue(['home-deck-pin-btn', { active: (homeShowcaseIds.value || []).includes(activeBook.filepath) }]),
              title: (homeShowcaseIds.value || []).includes(activeBook.filepath) ? '移出橱窗' : '钉入橱窗展示',
              onClick: () => homeToggleShowcasePin(activeBook.filepath)
            }, (homeShowcaseIds.value || []).includes(activeBook.filepath) ? '📌 已钉橱窗' : '📌 钉入橱窗')
          ])
        ])
      ]) : null,
      totalSlides > 1 ? c('div', { class: 'home-deck-dots', role: 'tablist', 'aria-label': '切换书籍' }, deckBooks.map((bk, idx) =>
        c('button', {
          key: bk.filepath,
          type: 'button',
          class: ue(['home-deck-dot', { active: idx === safeIdx }]),
          title: shelfDisplayTitle(bk),
          'aria-label': `切换到 ${shelfDisplayTitle(bk)}`,
          'aria-selected': String(idx === safeIdx),
          onClick: () => { homeSlideIndex.value = idx; }
        })
      )) : null
    ]) : null;
    const hero = c('section', { class: 'home-hero' + (resume ? '' : ' home-hero-empty') }, [intro, resume]);

    // Filter & sort shelf with builtin Online/Local + Novel/Comic + custom groups + pinning
    const grp = shelfActiveGroup.value;
    const filteredBooks = allRecents.filter(book => {
      const m = shelfGetBookMeta(book.filepath);
      const title = (m.title || W(book)).toLowerCase();
      const author = (m.author || '').toLowerCase();
      if (query && !title.includes(query) && !author.includes(query)) return false;
      const pct = homeBookProgress(book) ?? 0;
      if (grp === 'reading') return pct > 0 && pct < 98;
      if (grp === 'finished') return pct >= 98;
      if (grp === 'local') return !homeIsOnlineBook(book);
      if (grp === 'online') return homeIsOnlineBook(book);
      if (grp === 'novel') return homeIsNovelBook(book);
      if (grp === 'comic') return homeIsComicBook(book);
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
      ['local', '本地'],
      ['online', '在线'],
      ['novel', '小说'],
      ['comic', '漫画'],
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
      const isOnline = homeIsOnlineBook(book);
      const isComic = homeIsComicBook(book);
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
              isComic ? c('span', { class: 'legado-type-tag is-comic' }, '漫画') : null,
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

    const doConfirmedClearAll = () => {
      A.value.forEach(book => {
        if (typeof ebookLocalPath === 'function' && ebookLocalPath(book.filepath) && book.filepath !== s.value?.filepath) {
          deleteStoredEbook(book.filepath);
        }
      });
      A.value = [];
      localStorage.removeItem('xiyue_recents');
      Af();
      bn();
      homeClearConfirmOpen.value = false;
      if (typeof shelfCleanupUnusedCovers === 'function') shelfCleanupUnusedCovers();
      F('已清空全部阅读记录');
    };

    const hideRecents = t.value?.hideHomeRecents === true;
    const recent = allRecents.length && !hideRecents ? c('section', { class: 'home-recents' }, [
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
        typeof openLanSyncModal === 'function'
          ? c('button', {
              type: 'button',
              class: ue(['legado-link-btn', { active: typeof lanSyncPendingEnvelopes !== 'undefined' && lanSyncPendingEnvelopes.value.length > 0 }]),
              onClick: openLanSyncModal
            }, (typeof lanSyncPendingEnvelopes !== 'undefined' && lanSyncPendingEnvelopes.value.length > 0)
              ? `局域网同步 (${lanSyncPendingEnvelopes.value.length})`
              : '局域网同步')
          : null,
        homeClearConfirmOpen.value
          ? c('span', { class: 'legado-delete-confirm-group' }, [
              c('button', { type: 'button', class: 'legado-link-btn danger-solid', onClick: doConfirmedClearAll }, `确认清空 (${allRecents.length} 本)`),
              c('button', { type: 'button', class: 'legado-link-btn', onClick: () => { homeClearConfirmOpen.value = false; } }, '取消')
            ])
          : c('button', { class: 'home-clear', onClick: () => { homeClearConfirmOpen.value = true; } }, '清空记录')
      ]),
      groupBar,
      batchBar,
      filteredBooks.length
        ? c('ul', { class: 'home-books shelf-rich-list ' + (D.value === 'grid' ? 'home-grid' : 'home-list') }, filteredBooks.map(bookRow))
        : c('p', { class: 'home-empty' }, '该分组下暂无匹配的书籍')
    ]) : null;

    const showcaseModal = homeShowcasePickerOpen.value ? c('div', {
      class: 'legado-modal-mask',
      onClick: e => { if (e.target === e.currentTarget) homeShowcasePickerOpen.value = false; }
    }, [
      c('div', { class: 'legado-modal', role: 'dialog', 'aria-label': '管理右侧橱窗书籍' }, [
        c('header', { class: 'legado-modal-head' }, [
          c('h3', null, `管理右侧橱窗（最多展示 ${showCap} 本，可在设置修改数量）`),
          c('button', { type: 'button', class: 'legado-modal-close', 'aria-label': '关闭', onClick: () => { homeShowcasePickerOpen.value = false; } }, '×')
        ]),
        c('div', { class: 'legado-modal-body' }, [
          c('p', { class: 'legado-hint', style: 'margin-top:0' }, '勾选要钉在右侧橱窗的书籍；若全部取消勾选，将自动展示书架置顶或最近阅读的书籍。'),
          c('ul', { class: 'legado-picker-list' }, allRecents.map(bk => {
            const pinned = (homeShowcaseIds.value || []).includes(bk.filepath);
            return c('li', {
              key: bk.filepath,
              class: ue(['legado-picker-item', { selected: pinned }]),
              onClick: () => homeToggleShowcasePin(bk.filepath)
            }, [
              c('input', { type: 'checkbox', checked: pinned, onChange: () => {} }),
              c('span', { class: 'legado-picker-name', title: shelfDisplayTitle(bk) }, shelfDisplayTitle(bk)),
              c('span', { class: 'legado-source-url' }, bookMeta(bk))
            ]);
          }))
        ])
      ])
    ]) : null;

    contentNodes = [hero, recent, showcaseModal];
  }

  return (R(), O('div', { class: 'welcome reader-home', key: 0 }, [
    c('main', { class: 'home-shell' }, [
      ...contentNodes,
      typeof renderLegadoPreviewModal === 'function' ? renderLegadoPreviewModal() : null,
      typeof renderLegadoRuleInspectModal === 'function' ? renderLegadoRuleInspectModal() : null,
      typeof renderLegadoEditSourceModal === 'function' ? renderLegadoEditSourceModal() : null,
      typeof renderLegadoDebugModal === 'function' ? renderLegadoDebugModal() : null,
      typeof renderLegadoComicDebugModal === 'function' ? renderLegadoComicDebugModal() : null,
      typeof renderLegadoImportPickerModal === 'function' ? renderLegadoImportPickerModal() : null,
      typeof renderShelfEditModal === 'function' ? renderShelfEditModal() : null,
      typeof renderLanSyncModal === 'function' ? renderLanSyncModal() : null
    ])
  ], -2));
}
