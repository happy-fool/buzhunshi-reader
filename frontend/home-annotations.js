/* ==========================================================================
   Home Annotations & Highlights Hub (首页批注、高亮与书签集中管理中心)
   ========================================================================== */

const haSelectedBook = _('all'); // 'all' | filepath
const haTypeFilter = _('all');   // 'all' | 'highlight' | 'note' | 'bookmark'
const haColorFilter = _('all');  // 'all' | 'yellow' | 'green' | 'blue' | 'pink'
const haSearchQuery = _('');
const haEditingKey = _(null);    // `${filepath}::${id}`
const haEditNote = _('');
const haEditColor = _('yellow');

const HA_PREFIX = 'xiyue_annotations_v5_';
const HA_COLOR_LABELS = { yellow: '黄色', green: '绿色', blue: '蓝色', pink: '粉色' };
const HA_TYPE_LABELS = { highlight: '高亮', note: '批注', bookmark: '书签' };

function haBookBaseName(filepath) {
  if (!filepath) return '未知书籍';
  const clean = String(filepath).replace(/^legado-book:/, '');
  const seg = clean.split(/[\\/]/).pop() || clean;
  return seg.replace(/\.(txt|epub|mobi|azw3|awz3|md|markdown|fb2|html?|rtf|docx)$/i, '') || seg;
}

function haReadBookMarks(filepath) {
  try {
    const raw = JSON.parse(localStorage.getItem(HA_PREFIX + filepath) || '[]');
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    return raw.filter(m => {
      if (!m || !m.id) return false;
      if (m.type !== 'highlight') return true;
      const k = m.chapterIndex + '|' + m.start + '|' + m.quote;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  } catch {
    return [];
  }
}

function haWriteBookMarks(filepath, marks) {
  if (!filepath) return;
  if (!marks.length) {
    localStorage.removeItem(HA_PREFIX + filepath);
  } else {
    localStorage.setItem(HA_PREFIX + filepath, JSON.stringify(marks));
  }
  if (typeof annVersion !== 'undefined') annVersion.value++;
  if (s.value?.filepath === filepath && typeof annPaint === 'function') {
    Pt(() => annPaint());
  }
}

function haCollectAllBooks() {
  // Subscribe to reactive triggers
  if (typeof annVersion !== 'undefined') void annVersion.value;
  const recents = A.value || [];
  const recentsMap = new Map(recents.map(b => [b.filepath, b]));
  const metaBooks = (typeof shelfMeta !== 'undefined' && shelfMeta.value?.books) || {};

  const books = [];
  for (let idx = 0; idx < localStorage.length; idx++) {
    const key = localStorage.key(idx);
    if (!key || !key.startsWith(HA_PREFIX)) continue;
    const filepath = key.slice(HA_PREFIX.length);
    if (!filepath) continue;
    const marks = haReadBookMarks(filepath);
    if (!marks.length) continue;

    const recent = recentsMap.get(filepath);
    const meta = metaBooks[filepath] || {};
    const title = meta.title || (recent && typeof W === 'function' ? W(recent) : '') || haBookBaseName(filepath);
    const author = meta.author || '';
    const isOnline = !!meta.isOnline || (typeof isOnlineLegadoPath === 'function' && isOnlineLegadoPath(filepath));

    let highlightCount = 0;
    let noteCount = 0;
    let bookmarkCount = 0;
    let latestMs = 0;
    for (const m of marks) {
      if (m.type === 'highlight') highlightCount++;
      else if (m.type === 'note') noteCount++;
      else if (m.type === 'bookmark') bookmarkCount++;
      const ts = Date.parse(m.createdAt || '') || 0;
      if (ts > latestMs) latestMs = ts;
    }

    marks.sort((a, b) => (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0));

    books.push({
      filepath,
      title,
      author,
      isOnline,
      recent,
      marks,
      highlightCount,
      noteCount,
      bookmarkCount,
      totalCount: marks.length,
      latestMs
    });
  }

  books.sort((a, b) => b.latestMs - a.latestMs || b.totalCount - a.totalCount);
  return books;
}

function haTotalBadgeCount() {
  if (typeof annVersion !== 'undefined') void annVersion.value;
  let total = 0;
  for (let idx = 0; idx < localStorage.length; idx++) {
    const key = localStorage.key(idx);
    if (!key || !key.startsWith(HA_PREFIX)) continue;
    const fp = key.slice(HA_PREFIX.length);
    if (!fp) continue;
    const marks = haReadBookMarks(fp);
    for (const m of marks) {
      if (m.type === 'highlight' || m.type === 'note') total++;
    }
  }
  return total;
}

function haStartEdit(filepath, mark) {
  haEditingKey.value = filepath + '::' + mark.id;
  haEditNote.value = mark.note || '';
  haEditColor.value = mark.color || 'yellow';
}

function haCancelEdit() {
  haEditingKey.value = null;
  haEditNote.value = '';
}

function haSaveEdit(filepath, markId) {
  const marks = haReadBookMarks(filepath);
  const target = marks.find(m => m.id === markId);
  if (!target) { haCancelEdit(); return; }
  target.note = haEditNote.value;
  if (target.type === 'highlight') target.color = haEditColor.value;
  haWriteBookMarks(filepath, marks);
  haCancelEdit();
  F('批注修改已保存');
}

function haDeleteMark(filepath, markId) {
  const next = haReadBookMarks(filepath).filter(m => m.id !== markId);
  haWriteBookMarks(filepath, next);
  if (haSelectedBook.value === filepath && !next.length) {
    haSelectedBook.value = 'all';
  }
  F('已删除该条标注');
}

async function haCopyMark(mark, bookTitle) {
  const parts = [];
  if (mark.quote) parts.push(`「${mark.quote}」`);
  if (mark.note) parts.push(`批注：${mark.note}`);
  parts.push(`——《${bookTitle}》${mark.chapterTitle ? ' · ' + mark.chapterTitle : ''}`);
  const text = parts.join('\n');
  try {
    await navigator.clipboard.writeText(text);
    F('已复制摘录与批注到剪贴板');
  } catch {
    F('复制失败，请检查系统剪贴板权限');
  }
}

async function haOpenAndJump(filepath, mark) {
  try {
    await ot(filepath, '打开书籍并定位批注');
    // Wait briefly for book chapters to mount, then jump cleanly to annotation
    const attemptJump = (tries = 0) => {
      if (s.value?.filepath === filepath && Array.isArray(i.value) && i.value.length) {
        const idx = typeof annLocate === 'function' ? annLocate(mark) : mark.chapterIndex;
        const safeIdx = typeof idx === 'number' && idx >= 0 ? idx : Math.min(i.value.length - 1, Math.max(0, Number(mark.chapterIndex) || 0));
        if (typeof goToReaderAnnotation === 'function') {
          goToReaderAnnotation(mark, safeIdx);
        } else {
          qt(safeIdx);
        }
        return;
      }
      if (tries < 25) setTimeout(() => attemptJump(tries + 1), 160);
    };
    setTimeout(() => attemptJump(0), 220);
  } catch (err) {
    F('打开书籍失败：' + (err?.message || err));
  }
}

function haExportItems(items, scopeTitle, format) {
  if (!items.length) { F('当前筛选下暂无可导出的批注与高亮'); return; }
  let content;
  if (format === 'json') {
    content = JSON.stringify({
      version: 1,
      scope: scopeTitle,
      exportedAt: new Date().toISOString(),
      count: items.length,
      items: items.map(({ bookTitle, filepath, mark }) => ({
        bookTitle,
        filepath,
        ...mark
      }))
    }, null, 2);
  } else {
    const byBook = new Map();
    for (const row of items) {
      if (!byBook.has(row.filepath)) byBook.set(row.filepath, { title: row.bookTitle, rows: [] });
      byBook.get(row.filepath).rows.push(row.mark);
    }
    const sections = [];
    for (const { title, rows } of byBook.values()) {
      const body = rows.map(m => {
        const lbl = HA_TYPE_LABELS[m.type] || '标注';
        const ch = m.chapterTitle ? ` · ${m.chapterTitle}` : '';
        const quote = m.quote ? `> ${m.quote.replace(/\n/g, '\n> ')}\n\n` : '';
        const note = m.note ? `${m.note}\n\n` : '';
        const ts = m.createdAt ? new Date(m.createdAt).toLocaleString() : '';
        return `### ${lbl}${ch}\n\n${quote}${note}${ts}`;
      }).join('\n\n---\n\n');
      sections.push(`# 《${title}》\n\n${body}`);
    }
    content = sections.join('\n\n');
  }
  const url = URL.createObjectURL(new Blob(['\ufeff', content], {
    type: format === 'json' ? 'application/json;charset=utf-8' : 'text/markdown;charset=utf-8'
  }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${scopeTitle.replace(/[<>:"/\\|?*]/g, '_')}-批注高亮.${format}`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  F(`已导出 ${items.length} 条记录为 ${format.toUpperCase()}`);
}

function haFormatTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function renderHomeAnnotationsWorkspace() {
  const books = haCollectAllBooks();
  const totalHighlights = books.reduce((acc, b) => acc + b.highlightCount, 0);
  const totalNotes = books.reduce((acc, b) => acc + b.noteCount, 0);
  const totalBookmarks = books.reduce((acc, b) => acc + b.bookmarkCount, 0);
  const totalAll = totalHighlights + totalNotes + totalBookmarks;

  const activeBookPath = haSelectedBook.value;
  const activeBookObj = activeBookPath === 'all' ? null : books.find(b => b.filepath === activeBookPath);
  const scopeBooks = activeBookObj ? [activeBookObj] : books;

  const kw = haSearchQuery.value.trim().toLowerCase();
  const typeMode = haTypeFilter.value;
  const colorMode = haColorFilter.value;

  const flattened = [];
  for (const bk of scopeBooks) {
    for (const mark of bk.marks) {
      if (typeMode !== 'all' && mark.type !== typeMode) continue;
      if (colorMode !== 'all') {
        if (mark.type !== 'highlight' || (mark.color || 'yellow') !== colorMode) continue;
      }
      if (kw) {
        const hay = `${bk.title} ${bk.author} ${mark.chapterTitle || ''} ${mark.title || ''} ${mark.quote || ''} ${mark.note || ''}`.toLowerCase();
        if (!hay.includes(kw)) continue;
      }
      flattened.push({ filepath: bk.filepath, bookTitle: bk.title, bookAuthor: bk.author, mark });
    }
  }
  flattened.sort((a, b) => (Date.parse(b.mark.createdAt || '') || 0) - (Date.parse(a.mark.createdAt || '') || 0));

  const scopeTitle = activeBookObj ? activeBookObj.title : '全部书籍';

  const leftRail = c('aside', { class: 'ha-book-rail', 'aria-label': '含批注的书籍列表' }, [
    c('div', { class: 'ha-rail-head' }, [
      c('strong', null, '书籍批注目录'),
      c('span', { class: 'ha-rail-summary' }, `${books.length} 本书 · ${totalAll} 条`)
    ]),
    c('ul', { class: 'ha-book-list' }, [
      c('li', { key: 'all' }, [
        c('button', {
          type: 'button',
          class: ue(['ha-book-btn', { active: !activeBookObj }]),
          onClick: () => { haSelectedBook.value = 'all'; }
        }, [
          c('span', { class: 'ha-book-all-icon', 'aria-hidden': 'true' }, '✦'),
          c('div', { class: 'ha-book-btn-meta' }, [
            c('strong', null, '全部书籍'),
            c('span', null, `高亮 ${totalHighlights} · 批注 ${totalNotes} · 书签 ${totalBookmarks}`)
          ])
        ])
      ]),
      ...books.map(bk => {
        if (bk.recent && typeof shelfEnsureBookCover === 'function') shelfEnsureBookCover(bk.recent);
        const covUri = typeof shelfCoverUris !== 'undefined' ? shelfCoverUris.value[bk.filepath] : '';
        return c('li', { key: bk.filepath }, [
          c('button', {
            type: 'button',
            class: ue(['ha-book-btn', { active: activeBookObj?.filepath === bk.filepath }]),
            onClick: () => { haSelectedBook.value = bk.filepath; }
          }, [
            covUri
              ? c('img', { class: 'ha-book-thumb', src: covUri, alt: bk.title })
              : c('span', { class: 'ha-book-mono', 'aria-hidden': 'true' }, bk.title.slice(0, 2)),
            c('div', { class: 'ha-book-btn-meta' }, [
              c('strong', { title: bk.title }, bk.title),
              c('span', null, [
                bk.highlightCount ? `高亮 ${bk.highlightCount}` : '',
                bk.noteCount ? `批注 ${bk.noteCount}` : '',
                bk.bookmarkCount ? `书签 ${bk.bookmarkCount}` : ''
              ].filter(Boolean).join(' · '))
            ])
          ])
        ]);
      })
    ])
  ]);

  const topToolbar = c('div', { class: 'ha-controls' }, [
    c('div', { class: 'ha-controls-row' }, [
      c('input', {
        type: 'search',
        class: 'ha-search-input',
        placeholder: '搜索摘录原文、批注内容、章节名或书名…',
        'aria-label': '搜索批注与高亮',
        value: haSearchQuery.value,
        onInput: e => { haSearchQuery.value = e.target.value; }
      }),
      c('button', {
        type: 'button',
        class: 'legado-link-btn',
        disabled: !flattened.length,
        onClick: () => haExportItems(flattened, scopeTitle, 'md')
      }, '导出 Markdown'),
      c('button', {
        type: 'button',
        class: 'legado-link-btn',
        disabled: !flattened.length,
        onClick: () => haExportItems(flattened, scopeTitle, 'json')
      }, '导出 JSON')
    ]),
    c('div', { class: 'ha-filter-row' }, [
      c('div', { class: 'ha-type-pills' }, [
        ['all', `全部 (${scopeBooks.reduce((s, b) => s + b.totalCount, 0)})`],
        ['highlight', `高亮 (${scopeBooks.reduce((s, b) => s + b.highlightCount, 0)})`],
        ['note', `批注 (${scopeBooks.reduce((s, b) => s + b.noteCount, 0)})`],
        ['bookmark', `书签 (${scopeBooks.reduce((s, b) => s + b.bookmarkCount, 0)})`]
      ].map(([id, label]) =>
        c('button', {
          key: id,
          type: 'button',
          class: ue(['legado-filter-pill', { active: typeMode === id }]),
          onClick: () => {
            haTypeFilter.value = id;
            if (id !== 'all' && id !== 'highlight') haColorFilter.value = 'all';
          }
        }, label)
      )),
      (typeMode === 'all' || typeMode === 'highlight') ? c('div', { class: 'ha-color-dots', role: 'group', 'aria-label': '按高亮颜色筛选' }, [
        c('button', {
          type: 'button',
          class: ue(['ha-color-all', { active: colorMode === 'all' }]),
          onClick: () => { haColorFilter.value = 'all'; }
        }, '全色'),
        ...Object.entries(annColors).map(([cname, hex]) =>
          c('button', {
            key: cname,
            type: 'button',
            class: ue(['ha-color-dot', { active: colorMode === cname }]),
            title: '仅看' + (HA_COLOR_LABELS[cname] || cname) + '高亮',
            style: { backgroundColor: hex },
            onClick: () => { haColorFilter.value = colorMode === cname ? 'all' : cname; }
          })
        )
      ]) : null
    ])
  ]);

  const cardsArea = flattened.length
    ? c('ul', { class: 'ha-card-list' }, flattened.map(({ filepath, bookTitle, mark }) => {
        const key = filepath + '::' + mark.id;
        const isEditing = haEditingKey.value === key;
        const borderHex = mark.type === 'highlight'
          ? (annColors[mark.color] || annColors.yellow)
          : (mark.type === 'note' ? 'var(--reader-accent)' : 'var(--border)');
        const chLabel = mark.type === 'bookmark' && mark.title ? mark.title : (mark.chapterTitle || '');

        return c('li', {
          key,
          class: ue(['ha-card', 'is-' + mark.type]),
          style: { borderLeftColor: borderHex }
        }, [
          c('header', { class: 'ha-card-head' }, [
            c('span', { class: ue(['ha-type-badge', 'is-' + mark.type]) }, HA_TYPE_LABELS[mark.type] || '标注'),
            c('button', {
              type: 'button',
              class: 'ha-card-book',
              title: '只看《' + bookTitle + '》的批注',
              onClick: () => { haSelectedBook.value = filepath; }
            }, `《${bookTitle}》`),
            chLabel ? c('span', { class: 'ha-card-chapter', title: chLabel }, chLabel) : null,
            mark.createdAt ? c('span', { class: 'ha-card-time' }, haFormatTime(mark.createdAt)) : null
          ]),
          mark.quote ? c('blockquote', { class: 'ha-card-quote' }, mark.quote) : null,
          isEditing
            ? c('div', { class: 'ha-inline-editor' }, [
                mark.type === 'highlight' ? c('div', { class: 'ha-edit-colors' }, [
                  c('span', null, '高亮颜色：'),
                  ...Object.entries(annColors).map(([cname, hex]) =>
                    c('button', {
                      key: cname,
                      type: 'button',
                      class: ue(['ha-color-dot', { active: haEditColor.value === cname }]),
                      style: { backgroundColor: hex },
                      title: HA_COLOR_LABELS[cname],
                      onClick: () => { haEditColor.value = cname; }
                    })
                  )
                ]) : null,
                c('textarea', {
                  class: 'ha-edit-textarea',
                  rows: 3,
                  placeholder: '输入批注或读后感…',
                  value: haEditNote.value,
                  onInput: e => { haEditNote.value = e.target.value; }
                }),
                c('div', { class: 'ha-card-actions' }, [
                  c('button', { type: 'button', class: 'home-nav-btn primary', onClick: () => haSaveEdit(filepath, mark.id) }, '保存批注'),
                  c('button', { type: 'button', class: 'home-nav-btn', onClick: haCancelEdit }, '取消')
                ])
              ])
            : [
                mark.note ? c('p', { class: 'ha-card-note' }, mark.note) : null,
                c('div', { class: 'ha-card-actions' }, [
                  c('button', { type: 'button', class: 'legado-row-btn primary-tint', onClick: () => haOpenAndJump(filepath, mark) }, '打开并定位 ↗'),
                  c('button', { type: 'button', class: 'legado-row-btn', onClick: () => haStartEdit(filepath, mark) }, mark.note ? '编辑批注' : '添加批注'),
                  c('button', { type: 'button', class: 'legado-row-btn', onClick: () => haCopyMark(mark, bookTitle) }, '复制'),
                  c('button', { type: 'button', class: 'legado-row-btn danger', onClick: () => haDeleteMark(filepath, mark.id) }, '删除')
                ])
              ]
        ]);
      }))
    : c('div', { class: 'legado-empty-state ha-empty' }, [
        c('p', null, books.length
          ? '当前筛选条件下没有匹配的批注或高亮。'
          : '还没有任何批注或高亮。阅读任意书籍时选中文字即可一键高亮或写批注，所有书籍的摘录都会自动汇总在这里。')
      ]);

  return c('div', { class: 'ha-workspace' }, [
    leftRail,
    c('section', { class: 'ha-main' }, [topToolbar, cardsArea])
  ]);
}
