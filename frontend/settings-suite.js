let suiteFontRecords = [];
let suiteToolbar;
try { suiteToolbar = JSON.parse(localStorage.getItem('xiyue_toolbar_v9')) || {}; } catch { suiteToolbar = {}; }
const suiteHidden = ['书签与标注', '文本处理', '连续滚动', '点击功能', '点击区域设置', '翻页优化'];
let suitePanel = null, suiteHost = null, suiteEmbedded = null;
let suiteActiveGroupId = 'appearance';
let suiteActiveNavId = 'native:read';
const suiteCollapsedGroups = new Set();

const suiteToolbarStyle = document.createElement('style');
document.head.append(suiteToolbarStyle);
function suiteToolbarApply() {
  suiteToolbarStyle.textContent = toolbarItems.map(id => {
    const preference = suiteToolbar[id];
    const hidden = id !== '阅读设置' && (preference?.hidden ?? suiteHidden.includes(id));
    const order = Number.isInteger(preference?.order) ? preference.order : 0;
    return '.toolbar-right > [data-suite-id="' + CSS.escape(id) + '"]{order:' + order + ';' + (hidden ? 'display:none!important;' : '') + '}';
  }).join('');
}
function suiteSaveToolbar() {
  suiteToolbar = migrateToolbarLabels(suiteToolbar);
  localStorage.setItem('xiyue_toolbar_v9', JSON.stringify(suiteToolbar));
  suiteToolbarApply();
}

// Categorized Settings Navigation Schema (文本处理置顶 + 可折叠大分组 + 移动端两级导航)
const SUITE_NAV_GROUPS = [
  {
    id: 'textproc',
    label: '文本处理',
    items: [
      { id: 'native:chapter', label: '分章规则', nativeIdx: 1, keywords: '分章 正则 目录 章节 文本处理' },
      { id: 'processing', label: '文本处理', keywords: '净化 清洗 替换 分段 繁简 文本处理' },
      { id: 'annotations', label: '标注管理', keywords: '书签 高亮 笔记 批注 导出' },
      { id: 'native:encoding', label: '文本编码', nativeIdx: 2, keywords: 'utf-8 gbk gb18030 乱码 编码 文本编码' }
    ]
  },
  {
    id: 'appearance',
    label: '外观排版',
    items: [
      { id: 'native:read', label: '阅读与排版', nativeIdx: 0, keywords: '主题 字体 字号 行距 字距 段落 页宽 翻页 优化 滚动 动画' },
      { id: 'theme', label: '自定义主题', keywords: '配色 背景 图片 颜色 调色盘 主题库' },
      { id: 'modes', label: '精排与伪装', keywords: '实体书 精排 双页 伪装 飞书 word 页眉 页脚 信息栏' }
    ]
  },
  {
    id: 'interaction',
    label: '交互操作',
    items: [
      { id: 'interaction', label: '翻页与点击', keywords: '连续滚动 点击 九宫格 进度条 侧栏 目录 加载' },
      { id: 'toolbar', label: '工具栏定制', keywords: '按钮 隐藏 排序 工具栏' },
      { id: 'shortcuts', label: '快捷键', desktopOnly: true, keywords: '快捷键 老板键 键盘 按键' }
    ]
  },
  {
    id: 'shelf',
    label: '书架窗口',
    items: [
      { id: 'shelfwin', label: '首页与窗口', keywords: '首页 卡片 橱窗 历史 最近阅读 窗口 尺寸 托盘 关闭 最小化' },
      { id: 'ebooks', label: '电子书存储', keywords: 'epub mobi azw3 缓存 磁盘 直读 空间' }
    ]
  },
  {
    id: 'system',
    label: '同步系统',
    items: [
      { id: 'lansync', label: '局域网同步', keywords: '局域网 同步 手机 安卓 windows 二维码 配对 书源 防火墙' },
      { id: 'profiles', label: '配置与备份', keywords: '导入 导出 备份 方案 配置 恢复' },
      { id: 'updates', label: '关于与更新', keywords: '版本 检查更新 自动更新 github' }
    ]
  }
];

function suiteVisibleGroups() {
  const isAndroid = !!window.__buzhunshiIsAndroid;
  return SUITE_NAV_GROUPS.map(g => ({
    ...g,
    items: g.items.filter(item => !(isAndroid && item.desktopOnly))
  })).filter(g => g.items.length > 0);
}

function suiteFindGroupForItem(itemId) {
  for (const g of SUITE_NAV_GROUPS) {
    if (g.items.some(it => it.id === itemId)) return g.id;
  }
  return 'appearance';
}

async function suiteFontGroup(panel) {
  const grid = panel.querySelector('.font-grid');
  if (!grid || panel.querySelector('.suite-fonts')) return;
  const box = document.createElement('div');
  box.className = 'suite-fonts';
  box.style.cssText = 'margin-top:12px;padding:12px;border:1px solid #8884;border-radius:10px';
  box.innerHTML = '<label style="display:block">字体库（含导入字体）<select aria-label="统一字体选择" style="display:block;width:100%;margin:8px 0;padding:8px"></select></label><label>导入字体文件 <input type="file" accept=".ttf,.otf,.woff,.woff2" aria-label="导入外部字体"></label><button data-remove>移除选中的外部字体</button><p role="status"></p>';
  grid.after(box);
  const select = box.querySelector('select'), status = box.querySelector('[role=status]');
  async function draw() {
    const records = await extFontStore('getAll');
    suiteFontRecords = records;
    select.replaceChildren();
    for (const [id, font] of Object.entries(yi)) {
      const option = document.createElement('option');
      option.value = 'builtin:' + id;
      option.textContent = font.name;
      select.append(option);
    }
    for (const record of records) {
      const option = document.createElement('option');
      option.value = 'external:' + record.id;
      option.textContent = '导入 · ' + record.name;
      select.append(option);
    }
    const active = localStorage.getItem('xiyue_active_external_font');
    select.value = active ? 'external:' + active : 'builtin:' + t.value.fontFamily;
    box.dataset.active = select.value;
    return records;
  }
  select.onchange = async () => {
    try {
      if (select.value.startsWith('builtin:')) {
        await extFontApply(null);
        Yi({ fontFamily: select.value.slice(8) });
      } else {
        const records = await extFontStore('getAll');
        const record = records.find(r => r.id === select.value.slice(9));
        if (record) await extFontApply(record);
      }
      await draw();
      status.textContent = '已应用';
    } catch (e) { status.textContent = e.message; }
  };
  box.querySelector('input').onchange = async event => {
    try {
      const file = event.target.files[0];
      if (!file) return;
      if (!/\.(ttf|otf|woff2?)$/i.test(file.name) || file.size > 50 * 1024 * 1024) throw Error('请选择小于50MB的支持字体');
      const record = { id: crypto.randomUUID().replace(/-/g, ''), name: file.name, bytes: await file.arrayBuffer() };
      const face = new FontFace('XiyueExternal_' + record.id, record.bytes);
      await face.load();
      await extFontStore('put', record);
      await extFontApply(record);
      await draw();
      status.textContent = '已导入并选用 ' + file.name;
    } catch (e) { status.textContent = '导入失败：' + e.message; }
  };
  box.querySelector('[data-remove]').onclick = async () => {
    try {
      if (!select.value.startsWith('external:')) return;
      const id = select.value.slice(9);
      if (localStorage.getItem('xiyue_active_external_font') === id) {
        await extFontApply(null);
        Yi({ fontFamily: 'yahei' });
      }
      await extFontStore('delete', id);
      await draw();
    } catch (e) { status.textContent = e.message; }
  };
  try { await draw(); } catch (e) { status.textContent = e.message; }
}

function suiteRefreshFont() {
  const box = document.querySelector('.suite-fonts');
  if (!box) return;
  const active = localStorage.getItem('xiyue_active_external_font'), value = active ? 'external:' + active : 'builtin:' + t.value.fontFamily;
  const select = box.querySelector('select');
  if ([...select.options].some(o => o.value === value)) select.value = value;
  box.dataset.active = select.value;
  const status = box.querySelector('[role=status]'), text = '当前字体：' + (select.selectedOptions[0]?.textContent || '自定义');
  if (status.textContent !== text) status.textContent = text;
  const installed = document.querySelector('.settings-panel .custom-font-select');
  if (installed) {
    for (const record of suiteFontRecords) {
      const family = 'XiyueExternal_' + record.id;
      if (![...installed.options].some(o => o.value === family)) {
        const opt = document.createElement('option');
        opt.value = family;
        opt.textContent = '导入 · ' + record.name;
        installed.append(opt);
      }
    }
    if (t.value.customFont?.startsWith('XiyueExternal_')) installed.value = t.value.customFont;
    if (!installed.dataset.suite) {
      installed.dataset.suite = '1';
      installed.addEventListener('change', async event => {
        if (installed.value.startsWith('XiyueExternal_')) {
          event.stopImmediatePropagation();
          const record = suiteFontRecords.find(r => 'XiyueExternal_' + r.id === installed.value);
          if (record) await extFontApply(record);
          suiteRefreshFont();
          v12SyncOptimization();
        }
      }, true);
    }
  }
}

function suiteCloseEmbedded() {
  const dialog = suiteEmbedded;
  suiteEmbedded = null;
  if (!dialog) return;
  const cleanup = dialog.onclose;
  dialog.onclose = null;
  dialog.removeAttribute('open');
  if (cleanup) cleanup.call(dialog);
}

function suiteSyncGroupFold(sec, groupId) {
  const collapsed = suiteCollapsedGroups.has(groupId);
  sec.classList.toggle('is-collapsed', collapsed);
  const toggleBtn = sec.querySelector('.suite-nav-group-toggle');
  if (toggleBtn) toggleBtn.setAttribute('aria-expanded', String(!collapsed));
}

function suiteHighlightNav(activeId) {
  suiteActiveNavId = activeId;
  suiteActiveGroupId = suiteFindGroupForItem(activeId);
  if (!suitePanel) return;
  // Auto-expand the active item's group so the active item is always visible
  suiteCollapsedGroups.delete(suiteActiveGroupId);
  for (const sec of suitePanel.querySelectorAll('.suite-nav-group')) {
    suiteSyncGroupFold(sec, sec.dataset.suiteGroup);
  }
  for (const btn of suitePanel.querySelectorAll('.suite-nav-btn')) {
    const isAct = btn.dataset.suiteTab === activeId;
    btn.classList.toggle('active', isAct);
    if (isAct) {
      const h = suitePanel.querySelector('.suite-header-title');
      if (h) h.textContent = '设置 · ' + btn.textContent;
    }
  }
  infRulePreviewOpen.value = activeId === 'native:chapter';
  for (const btn of suitePanel.querySelectorAll('.suite-mob-cat-btn')) {
    btn.classList.toggle('active', btn.dataset.suiteGroup === suiteActiveGroupId);
  }
  suiteRenderMobileSubStrip();
}

function suiteRenderMobileSubStrip() {
  if (!suitePanel) return;
  const subRow = suitePanel.querySelector('.suite-mob-sub-row');
  if (!subRow) return;
  const groups = suiteVisibleGroups();
  const group = groups.find(g => g.id === suiteActiveGroupId) || groups[0];
  subRow.replaceChildren();
  if (!group) return;
  for (const item of group.items) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'suite-mob-sub-btn' + (item.id === suiteActiveNavId ? ' active' : '');
    b.textContent = item.label;
    b.onclick = () => suiteActivateItem(item);
    subRow.append(b);
  }
}

function suiteActivateItem(item) {
  if (!suitePanel?.isConnected || !item) return;
  if (typeof item.nativeIdx === 'number') {
    endShortcutCapture();
    suiteCloseEmbedded();
    suiteHost.hidden = true;
    for (const body of suitePanel.querySelectorAll(':scope > .panel-body')) body.style.display = '';
    const nativeBtns = suitePanel.querySelectorAll('.panel-tabs > button:not([data-suite-tab])');
    const target = nativeBtns[item.nativeIdx];
    if (target) target.click();
    suiteHighlightNav(item.id);
    Pt(() => {
      const body = suitePanel?.querySelector(':scope > .panel-body');
      if (body) animateReaderSettingsPage(body);
    });
    return;
  }
  suiteTab(item.id);
}

function suiteCreateCard(titleText) {
  const card = document.createElement('section');
  card.className = 'suite-card';
  const head = document.createElement('h4');
  head.className = 'suite-card-title';
  head.textContent = titleText;
  const body = document.createElement('div');
  body.className = 'suite-card-body';
  card.append(head, body);
  return { card, body };
}

function suiteRenderToggleCard(titleText, toggles) {
  const { card, body } = suiteCreateCard(titleText);
  for (const cfg of toggles) {
    const row = document.createElement('label');
    row.className = 'suite-toggle-row';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = !!cfg.checked;
    input.setAttribute('aria-label', cfg.label);
    const wrap = document.createElement('span');
    wrap.className = 'suite-toggle-copy';
    const main = document.createElement('span');
    main.className = 'suite-toggle-main';
    main.textContent = cfg.label;
    wrap.append(main);
    let sub = null;
    if (cfg.hint) {
      sub = document.createElement('small');
      sub.className = 'suite-toggle-hint';
      sub.textContent = typeof cfg.hint === 'function' ? cfg.hint(input.checked) : cfg.hint;
      wrap.append(sub);
    }
    input.onchange = () => {
      cfg.onChange(input.checked);
      if (sub && typeof cfg.hint === 'function') sub.textContent = cfg.hint(input.checked);
    };
    row.append(input, wrap);
    body.append(row);
  }
  return card;
}

function suiteTab(name) {
  endShortcutCapture();
  if (!suitePanel?.isConnected) return;
  suiteCloseEmbedded();
  suiteHost.replaceChildren();
  suiteHost.dataset.page = name;
  suiteHost.scrollTop = 0;
  for (const body of suitePanel.querySelectorAll(':scope > .panel-body')) body.style.display = 'none';
  suiteHost.hidden = false;
  animateReaderSettingsPage(suiteHost);
  suiteHighlightNav(name);

  if (name === 'toolbar') { showToolbarSettings(suiteHost); return; }
  if (name === 'theme') { showThemeSettings(suiteHost); return; }
  if (name === 'profiles') { showProfileSettings(suiteHost); return; }
  if (name === 'shortcuts') { showShortcutSettings(suiteHost); return; }
  if (name === 'ebooks') { showEbookStorageSettings(suiteHost); return; }
  if (name === 'lansync') { if (typeof showLanSyncSettingsTab === 'function') showLanSyncSettingsTab(suiteHost); return; }
  if (name === 'updates') { showUpdaterSettings(suiteHost); return; }

  if (name === 'modes') {
    const title = document.createElement('h3');
    title.className = 'suite-page-title';
    title.textContent = '精排模式、页眉页脚与伪装视图';
    suiteHost.append(title);
    appendBookPageSettings(suiteHost);
    appendReaderInformationSettings(suiteHost);
    if (!window.__buzhunshiIsAndroid) {
      appendDocumentViewSettings(suiteHost);
    }
    return;
  }

  if (name === 'shelfwin') {
    const title = document.createElement('h3');
    title.className = 'suite-page-title';
    title.textContent = window.__buzhunshiIsAndroid ? '首页展示与书架' : '首页展示、窗口记忆与系统托盘';
    suiteHost.append(title);
    if (typeof appendHomeDisplaySettings === 'function') appendHomeDisplaySettings(suiteHost);
    if (!window.__buzhunshiIsAndroid) {
      suiteHost.append(suiteRenderToggleCard('关闭按钮与托盘行为', [{
        label: '关闭按钮最小化到托盘',
        checked: t.value.closeToTray === true,
        hint: on => on
          ? '开启：点击右上角关闭按钮将隐藏到系统托盘（右键托盘选择「退出不准时阅读」彻底退出）'
          : '关闭：点击右上角关闭按钮将直接退出阅读器',
        onChange: on => Yi({ closeToTray: on })
      }]));
      if (typeof appendWindowSizeSettings === 'function') appendWindowSizeSettings(suiteHost);
    }
    return;
  }

  if (name === 'interaction') {
    const title = document.createElement('h3');
    title.className = 'suite-page-title';
    title.textContent = '翻页、滚动与点击交互';
    suiteHost.append(title);
    suiteHost.append(suiteRenderToggleCard('基础阅读交互', [
      {
        label: '连续滚动（章节首尾无缝衔接）',
        checked: infEnabled.value,
        hint: '开启后可连续上下滚动跨章阅读，非常适合手机竖屏滑动看书',
        onChange: () => infToggle()
      },
      {
        label: '页面九宫格点击功能',
        checked: infClicks.value,
        hint: '开启后轻点屏幕不同区域可触发翻页、呼出目录/工具栏等动作',
        onChange: () => infToggleClicks()
      },
      {
        label: '显示顶部细线阅读进度条',
        checked: t.value.topProgressBar !== false,
        onChange: on => Yi({ topProgressBar: on })
      }
    ]));

    const { card: zoneCard, body: zoneBody } = suiteCreateCard('屏幕九宫格点击动作');
    const grid = document.createElement('div');
    grid.className = 'suite-zones-grid';
    infZones.value.forEach((action, index) => {
      const cell = document.createElement('label');
      cell.className = 'suite-zone-cell';
      const lbl = document.createElement('span');
      lbl.className = 'suite-zone-label';
      lbl.textContent = ['左上', '上中', '右上', '左中', '正中', '右中', '左下', '下中', '右下'][index];
      const select = document.createElement('select');
      for (const [value, text] of infActions) {
        const opt = document.createElement('option');
        opt.value = value;
        opt.textContent = text;
        select.append(opt);
      }
      select.value = action;
      select.onchange = e => infSetZone(index, e);
      cell.append(lbl, select);
      grid.append(cell);
    });
    zoneBody.append(grid);
    suiteHost.append(zoneCard);

    appendBookOpeningSettings(suiteHost);
    appendSidebarSettings(suiteHost);
    return;
  }

  if (name === 'processing') advOpen(suiteHost);
  else if (name === 'annotations') annOpen(suiteHost);
  suiteEmbedded = suiteHost.querySelector('.suite-embedded');
  if (!suiteEmbedded) {
    suiteHost.innerHTML = '<p class="preference-intro" style="margin-top:8px">' +
      (name === 'processing' ? '打开 TXT 或在线书籍后，可在此调整本书的文本分章与替换净化规则。' : '打开书籍后，可在此查看或导出本书书签与批注。') +
      '</p>';
  }
}

const suiteStyle = document.createElement('style');
suiteStyle.textContent = `
.settings-panel.suite-panel{
  width:min(1060px,95vw)!important;
  max-width:95vw!important;
  display:grid!important;
  grid-template-columns:220px minmax(0,1fr);
  grid-template-rows:auto minmax(0,1fr) auto;
  grid-template-areas:"header header" "nav body" "footer footer";
  overflow:hidden!important;
}
.settings-panel.suite-panel > .panel-header{
  grid-area:header;
  display:flex!important;
  align-items:center!important;
  justify-content:flex-start!important;
  gap:12px!important;
  padding:11px 16px!important;
  border-bottom:1px solid var(--border);
  box-sizing:border-box;
}
.settings-panel.suite-panel > .panel-header .panel-tabs,
.settings-panel.suite-panel > .panel-header .preferences-label,
.settings-panel.suite-panel > .panel-header .preferences-heading{
  display:none!important;
}
.suite-header-title{
  flex:0 0 auto;
  font-size:15px;
  font-weight:700;
  white-space:nowrap;
  letter-spacing:0.01em;
}
.settings-panel.suite-panel > .panel-header .suite-search-box{
  flex:0 0 auto!important;
  width:220px!important;
  min-width:140px!important;
  max-width:220px!important;
  height:32px!important;
  margin-left:auto!important;
  padding:0 12px!important;
  border-radius:999px!important;
  border:1px solid var(--btn-border, #8884)!important;
  background:var(--btn-bg, transparent)!important;
  color:inherit!important;
  font:inherit!important;
  font-size:12.5px!important;
  box-sizing:border-box!important;
  outline:none;
}
.settings-panel.suite-panel > .panel-header .suite-search-box:focus{
  border-color:var(--reader-accent, #8b6834)!important;
}
.settings-panel.suite-panel > .panel-header .close-btn{
  flex:0 0 auto!important;
  margin:0!important;
}
.suite-sidebar{
  grid-area:nav;
  border-right:1px solid var(--border);
  padding:10px 10px 16px;
  overflow-y:auto;
  display:flex;
  flex-direction:column;
  gap:6px;
  background:color-mix(in srgb, var(--panel-bg) 92%, var(--reader-accent) 4%);
}
.suite-nav-group{
  display:flex;
  flex-direction:column;
  gap:2px;
}
.suite-nav-group-toggle{
  display:flex;
  align-items:center;
  justify-content:space-between;
  width:100%;
  border:0;
  background:transparent;
  color:var(--panel-text, inherit);
  font:inherit;
  font-size:13.5px;
  font-weight:700;
  padding:7px 10px;
  border-radius:8px;
  cursor:pointer;
  transition:background 140ms ease;
}
.suite-nav-group-toggle:hover{
  background:var(--hover-bg, rgba(128,128,128,0.09));
}
.suite-nav-chevron{
  font-size:11px;
  opacity:.62;
  transition:transform 160ms ease;
}
.suite-nav-group.is-collapsed .suite-nav-chevron{
  transform:rotate(-90deg);
}
.suite-nav-group.is-collapsed .suite-nav-list{
  display:none;
}
.suite-nav-list{
  display:flex;
  flex-direction:column;
  gap:2px;
  padding:2px 0 4px;
}
.suite-nav-btn{
  display:flex;
  align-items:center;
  width:100%;
  text-align:left;
  font:inherit;
  font-size:12.5px;
  color:inherit;
  opacity:.86;
  background:transparent;
  border:0;
  padding:7px 10px 7px 20px;
  border-radius:8px;
  cursor:pointer;
  transition:background 140ms ease, color 140ms ease, opacity 140ms ease;
}
.suite-nav-btn:hover{
  opacity:1;
  background:var(--hover-bg, rgba(128,128,128,0.1));
}
.suite-nav-btn.active{
  opacity:1;
  background:color-mix(in srgb, var(--reader-accent, #8b6834) 16%, transparent);
  color:var(--reader-accent, currentColor);
  font-weight:700;
}
.suite-mobile-cats{
  display:none;
  grid-area:mobile-nav;
  border-bottom:1px solid var(--border);
  padding:8px 10px;
  background:var(--panel-bg);
}
.suite-mob-cat-row{
  display:flex;
  gap:6px;
  overflow-x:auto;
  scrollbar-width:none;
  -webkit-overflow-scrolling:touch;
  margin-bottom:7px;
}
.suite-mob-cat-row::-webkit-scrollbar{display:none}
.suite-mob-cat-btn{
  flex:0 0 auto;
  font:inherit;
  font-size:12.5px;
  font-weight:700;
  color:inherit;
  background:color-mix(in srgb, currentColor 6%, transparent);
  border:1px solid transparent;
  border-radius:9px;
  padding:7px 12px;
  cursor:pointer;
  white-space:nowrap;
}
.suite-mob-cat-btn.active{
  background:var(--reader-accent, #8b6834);
  color:#fff;
}
.suite-mob-sub-row{
  display:flex;
  gap:6px;
  overflow-x:auto;
  scrollbar-width:none;
  -webkit-overflow-scrolling:touch;
}
.suite-mob-sub-row::-webkit-scrollbar{display:none}
.suite-mob-sub-btn{
  flex:0 0 auto;
  font:inherit;
  font-size:12px;
  color:inherit;
  background:transparent;
  border:1px solid var(--border, #8884);
  border-radius:999px;
  padding:5px 12px;
  cursor:pointer;
  white-space:nowrap;
}
.suite-mob-sub-btn.active{
  border-color:var(--reader-accent, #8b6834);
  background:color-mix(in srgb, var(--reader-accent, #8b6834) 14%, transparent);
  color:var(--reader-accent, currentColor);
  font-weight:700;
}
.settings-panel.suite-panel > .panel-body,
.settings-panel.suite-panel > .suite-host{
  grid-area:body;
  padding:18px 22px 24px!important;
  overflow-y:auto!important;
  min-height:0!important;
  flex:none!important;
}
.settings-panel.suite-panel > .panel-footer{
  grid-area:footer;
}
.suite-host[hidden]{display:none!important}
.suite-page-title{
  margin:0 0 14px;
  font-size:16px;
  font-weight:700;
}
/* Clean Modern Settings Cards (replaces quirky fieldset/legend clipping) */
.suite-card{
  margin:0 0 14px;
  padding:14px 16px;
  border:1px solid var(--border);
  border-radius:12px;
  background:var(--rail);
  box-sizing:border-box;
}
.suite-card-title{
  margin:0 0 10px;
  padding-bottom:8px;
  border-bottom:1px solid color-mix(in srgb, var(--border) 75%, transparent);
  font-size:13.5px;
  font-weight:700;
  color:var(--panel-text, inherit);
}
.suite-card-body{
  display:flex;
  flex-direction:column;
}
.suite-toggle-row{
  display:flex;
  align-items:flex-start;
  gap:10px;
  width:100%;
  padding:10px 0;
  border-bottom:1px solid color-mix(in srgb, var(--border) 60%, transparent);
  cursor:pointer;
  box-sizing:border-box;
}
.suite-toggle-row:last-child{
  border-bottom:0;
  padding-bottom:2px;
}
.suite-toggle-row input[type=checkbox]{
  margin-top:3px;
  flex:0 0 auto;
  width:16px;
  height:16px;
  accent-color:var(--reader-accent, #8b6834);
}
.suite-toggle-copy{
  display:flex;
  flex-direction:column;
  gap:3px;
  min-width:0;
  flex:1;
}
.suite-toggle-main{
  font-size:13.5px;
  font-weight:600;
  line-height:1.4;
}
.suite-toggle-hint{
  font-size:12px;
  opacity:.72;
  line-height:1.5;
}
.suite-zones-grid{
  display:grid;
  grid-template-columns:repeat(3,minmax(0,1fr));
  gap:10px;
  padding-top:4px;
}
.suite-zone-cell{
  display:flex;
  flex-direction:column;
  gap:6px;
  padding:10px 11px;
  border-radius:10px;
  border:1px solid color-mix(in srgb, var(--border) 82%, transparent);
  background:var(--panel-bg);
  min-width:0;
  box-sizing:border-box;
}
.suite-zone-label{
  font-size:12.5px;
  font-weight:600;
  opacity:.82;
}
.suite-zone-cell select{
  width:100%;
  min-width:0;
  background:var(--panel-bg);
  border:1px solid var(--btn-border, #8884);
  border-radius:7px;
  padding:6px 8px;
  font-size:12.5px;
}
/* Normalize legacy fieldset.reader-info-card inside suite-host so legends never clip & labels never squish to 235px */
.suite-host .reader-info-card{
  display:block!important;
  padding:14px 16px!important;
  margin:0 0 14px!important;
  border-radius:12px!important;
}
.suite-host .reader-info-card > legend{
  float:left;
  width:100%;
  margin:0 0 10px!important;
  padding:0 0 8px!important;
  border-bottom:1px solid color-mix(in srgb, var(--border) 75%, transparent);
  font-size:13.5px!important;
  font-weight:700!important;
}
.suite-host .reader-info-card > legend + *{
  clear:both;
}
.suite-host .reader-info-card > label{
  max-width:none!important;
  width:100%;
  margin-bottom:10px;
}
.suite-host .reader-info-card > label.interaction-toggle{
  display:flex!important;
  flex-direction:row!important;
  align-items:center!important;
  gap:10px!important;
  padding:8px 0!important;
  border-bottom:0!important;
}
.suite-toolbar-row{display:flex;gap:8px;align-items:center;padding:10px 12px;border-bottom:1px solid #8883}
.suite-toolbar-row label{flex:1}
.suite-host button,.suite-host select,.suite-fonts select,.suite-fonts button{
  font:inherit;background:transparent;color:inherit;border:1px solid #8885;border-radius:8px;padding:7px 10px
}
.suite-host .adv-head,.suite-host .ann-editor{margin-top:0}
.suite-embedded{box-shadow:none!important}
@media (max-width: 760px){
  .settings-panel.suite-panel{
    grid-template-columns:minmax(0,1fr)!important;
    grid-template-rows:auto auto minmax(0,1fr) auto!important;
    grid-template-areas:"header" "mobile-nav" "body" "footer"!important;
  }
  .suite-sidebar{display:none!important}
  .suite-mobile-cats{display:block!important}
  .settings-panel.suite-panel > .panel-header .suite-search-box{
    width:148px!important;
    max-width:148px!important;
    font-size:12px!important;
    height:30px!important;
    padding:0 10px!important;
  }
  .settings-panel.suite-panel > .panel-body,
  .settings-panel.suite-panel > .suite-host{
    padding:14px 12px calc(22px + var(--safe-bottom, 0px))!important;
  }
  .v10-fields{grid-template-columns:1fr!important}
  .suite-zones-grid{grid-template-columns:repeat(3,minmax(0,1fr))!important;gap:6px!important}
  .suite-zone-cell{padding:7px 6px!important}
  .suite-zone-cell select{padding:5px 4px!important;font-size:11.5px!important}
}
`;
document.head.append(suiteStyle);

function suiteObserve() {
  refreshReaderIcons();
  const panel = document.querySelector('.settings-panel');
  if (!panel) {
    if (suitePanel) {
      suiteCloseEmbedded();
      suitePanel = null;
      suiteHost = null;
    }
    return;
  }
  if (!panel.dataset.suite) {
    suiteCloseEmbedded();
    panel.dataset.suite = '1';
    panel.classList.add('suite-panel');
    suitePanel = panel;
    suiteHost = document.createElement('div');
    suiteHost.className = 'suite-host';
    suiteHost.hidden = true;
    panel.insertBefore(suiteHost, panel.querySelector(':scope > .panel-footer'));

    const header = panel.querySelector(':scope > .panel-header');
    const tabs = panel.querySelector('.panel-tabs');
    const closeBtn = header?.querySelector('.close-btn');

    // Clean header title + compact right-aligned search box
    if (header && !header.querySelector('.suite-header-title')) {
      const titleEl = document.createElement('span');
      titleEl.className = 'suite-header-title';
      titleEl.textContent = '设置 · 阅读与排版';
      const searchInput = document.createElement('input');
      searchInput.type = 'search';
      searchInput.className = 'suite-search-box';
      searchInput.placeholder = '搜索设置项…';
      searchInput.setAttribute('aria-label', '搜索设置项');
      searchInput.oninput = () => {
        const q = searchInput.value.trim().toLowerCase();
        const groups = suiteVisibleGroups();
        let firstMatch = null;
        for (const sec of panel.querySelectorAll('.suite-nav-group')) {
          if (q) sec.classList.remove('is-collapsed');
          else suiteSyncGroupFold(sec, sec.dataset.suiteGroup);
        }
        for (const btn of panel.querySelectorAll('.suite-nav-btn')) {
          const kw = (btn.dataset.suiteKw || '').toLowerCase();
          const show = !q || kw.includes(q);
          btn.style.display = show ? '' : 'none';
          if (show && !firstMatch) firstMatch = btn.dataset.suiteTab;
        }
        for (const sec of panel.querySelectorAll('.suite-nav-group')) {
          const anyVisible = [...sec.querySelectorAll('.suite-nav-btn')].some(b => b.style.display !== 'none');
          sec.style.display = anyVisible ? '' : 'none';
        }
        if (q && firstMatch && firstMatch !== suiteActiveNavId) {
          for (const g of groups) {
            const found = g.items.find(it => it.id === firstMatch);
            if (found) { suiteActivateItem(found); break; }
          }
        }
      };
      if (closeBtn) {
        header.insertBefore(titleEl, closeBtn);
        header.insertBefore(searchInput, closeBtn);
      } else {
        header.append(titleEl, searchInput);
      }
    }

    // Build Collapsible Desktop Left Sidebar Navigation
    const sidebar = document.createElement('nav');
    sidebar.className = 'suite-sidebar';
    sidebar.setAttribute('aria-label', '设置分类导航');

    // Build Mobile 2-Tier Category + Sub-Item Bar
    const mobBar = document.createElement('div');
    mobBar.className = 'suite-mobile-cats';
    const mobCatRow = document.createElement('div');
    mobCatRow.className = 'suite-mob-cat-row';
    const mobSubRow = document.createElement('div');
    mobSubRow.className = 'suite-mob-sub-row';
    mobBar.append(mobCatRow, mobSubRow);

    const groups = suiteVisibleGroups();
    for (const g of groups) {
      const sec = document.createElement('div');
      sec.className = 'suite-nav-group';
      sec.dataset.suiteGroup = g.id;

      const gToggle = document.createElement('button');
      gToggle.type = 'button';
      gToggle.className = 'suite-nav-group-toggle';
      gToggle.setAttribute('aria-expanded', String(!suiteCollapsedGroups.has(g.id)));
      gToggle.innerHTML = '<span>' + g.label + '</span><span class="suite-nav-chevron" aria-hidden="true">▾</span>';
      gToggle.onclick = () => {
        if (suiteCollapsedGroups.has(g.id)) suiteCollapsedGroups.delete(g.id);
        else suiteCollapsedGroups.add(g.id);
        suiteSyncGroupFold(sec, g.id);
      };

      const list = document.createElement('div');
      list.className = 'suite-nav-list';
      for (const item of g.items) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'suite-nav-btn';
        btn.dataset.suiteTab = item.id;
        btn.dataset.suiteKw = (g.label + ' ' + item.label + ' ' + (item.keywords || '')).toLowerCase();
        btn.textContent = item.label;
        btn.onclick = () => suiteActivateItem(item);
        list.append(btn);
      }
      sec.append(gToggle, list);
      suiteSyncGroupFold(sec, g.id);
      sidebar.append(sec);

      const mobCatBtn = document.createElement('button');
      mobCatBtn.type = 'button';
      mobCatBtn.className = 'suite-mob-cat-btn';
      mobCatBtn.dataset.suiteGroup = g.id;
      mobCatBtn.textContent = g.label;
      mobCatBtn.onclick = () => {
        suiteActiveGroupId = g.id;
        if (g.items[0]) suiteActivateItem(g.items[0]);
      };
      mobCatRow.append(mobCatBtn);
    }

    panel.insertBefore(sidebar, suiteHost);
    panel.insertBefore(mobBar, suiteHost);

    // Keep native Vue tab synchronization intact
    if (tabs) {
      const originals = [...tabs.children];
      originals.forEach((original, idx) => {
        original.addEventListener('click', () => {
          endShortcutCapture();
          suiteCloseEmbedded();
          suiteHost.hidden = true;
          for (const body of panel.querySelectorAll(':scope > .panel-body')) body.style.display = '';
          const mapped = idx === 0 ? 'native:read' : (idx === 1 ? 'native:chapter' : 'native:encoding');
          suiteHighlightNav(mapped);
        });
      });
    }

    decorateSettings(panel);

    const customTheme = document.createElement('button');
    customTheme.className = 'theme-edit-link';
    customTheme.textContent = '自定义配色与主题库…';
    customTheme.onclick = () => panel.querySelector('[data-suite-tab=theme]')?.click();
    function attachThemeEntry() {
      const grid = panel.querySelector('.theme-grid');
      if (grid && !customTheme.isConnected) grid.after(customTheme);
    }
    attachThemeEntry();
    suiteHighlightNav('native:read');
    panel.dataset.ready = 'true';
  }
  suiteFontGroup(panel);
  suiteRefreshFont();
  v12SyncOptimization();
}

let suitePending = false;
const suiteObserver = new MutationObserver(() => {
  if (suitePending) return;
  suitePending = true;
  setTimeout(() => { suitePending = false; suiteObserve(); }, 50);
});
suiteObserver.observe(document.body, { childList: true, subtree: true });
xn(() => [t.value.fontFamily, t.value.customFont], suiteRefreshFont);
setTimeout(suiteObserve, 100);
