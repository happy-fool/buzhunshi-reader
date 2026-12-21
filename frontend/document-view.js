const documentView = Ye(()=>disguiseDecoyActive.value || (!!s.value && !(typeof isMediaReaderBook==='function' && isMediaReaderBook(s.value)) && t.value.documentView===true));
let documentLayoutPending=false;

// Independent Disguise Mode formatting state (never mutates normal mode xiyue_settings)
const docFormatStorageKey = 'xiyue_doc_format_v1';
const docFormatDefaults = {
  skin: 'word', // 'word' | 'feishu'
  fontFamily: 'builtin:yahei',
  fontSize: 17,
  lineHeight: 1.85,
  textAlign: 'left',
  textIndent: 2,
  pageSideMargin: 42,
  pageWidth: 820,
  bold: false,
  italic: false,
  underline: false,
  inkIndex: 0,
  zoom: 100,
  activeStyle: 'normal',
  pageTurnEffect: ''
};
function loadDocFormat() {
  try {
    const raw = JSON.parse(localStorage.getItem(docFormatStorageKey) || '{}');
    const merged = { ...docFormatDefaults, ...(raw && typeof raw === 'object' ? raw : {}) };
    if (merged.skin !== 'word' && merged.skin !== 'feishu') merged.skin = 'word';
    return merged;
  } catch {
    return { ...docFormatDefaults };
  }
}
const docFormat = _(loadDocFormat());
function docPatchFormat(patch) {
  docFormat.value = { ...docFormat.value, ...patch };
  try { localStorage.setItem(docFormatStorageKey, JSON.stringify(docFormat.value)); } catch {}
  previousScreen = null;
  Pt(() => { docApplyInlineFormatVars(); if (typeof v11ScheduleEdges === 'function') v11ScheduleEdges(); });
}

// ============================================================================
// One-Click Disguise (Decoy Work Content) State & Templates
// ============================================================================
const disguiseDecoyStorageKey = 'xiyue_disguise_decoy_v1';
const disguiseDecoyTemplates = [
  {
    id: 'q4-review',
    label: '季度业务复盘',
    title: '2026 Q4 业务复盘与下阶段重点规划',
    meta: '产品与运营协作组 · 已同步至团队知识库 · 内部审阅稿',
    text: `## 一、核心指标达成情况

本季度整体目标达成率 104.2%，核心留存与交付周期均优于既定基线。其中重点项目交付准时率提升至 96.5%，跨部门需求平均响应时长由 2.4 天缩短至 1.1 天。

- 用户侧核心链路转化率环比提升 6.8%，客诉工单量下降 21%；
- 自动化巡检与回归覆盖率提升至 88%，线上 P1/P2 事故保持零记录；
- 数据看板与周报模板完成标准化改造，团队信息同步成本明显降低。

## 二、当前存在的问题与风险

1. 上下游接口契约变更仍存在口头同步现象，导致联调阶段出现返工；
2. 部分历史配置项分散在多个文档中，新成员上手周期偏长；
3. 高峰期报表导出任务存在排队抖动，需在下一迭代引入异步队列分流。

## 三、下阶段行动项（Action Items）

- 【本周五前】完成接口契约基线归档，并接入自动校验流水线（负责人：研发一组）；
- 【下周三前】输出核心业务流程图与异常排查手册 v2.0（负责人：产品与 QA）；
- 【月底前】完成异步任务池压测与灰度发布，确保导出 P99 耗时低于 1.5s。

## 四、补充会议纪要

与会各方对 Q1 优先级排序达成一致：优先保障核心稳定性与交付效率，其次推进数据自助分析模块。如各小组有额外资源协调需求，请于周四 18:00 前在表格中补充标注。`
  },
  {
    id: 'arch-review',
    label: '技术架构评审',
    title: '核心服务高可用架构改造评审纪要',
    meta: '基础架构组 · 技术方案 v1.4 · 已归档',
    text: `## 一、背景与改造目标

随着日均请求峰值持续增长，现有单活部署模式在跨机房链路抖动时存在短暂超时风险。本次改造旨在实现读写分离、热点缓存多级降级及无感切流，将核心接口可用性稳定在 99.99% 以上。

## 二、关键设计决策

1. **流量接入层**：引入基于健康度评分的自适应熔断策略，失败率超过 2% 自动触发局部降级；
2. **数据访问层**：热点元数据采用本地 LRU + 分布式缓存双层保护，避免缓存击穿导致数据库瞬时抖动；
3. **异步削峰**：非核心审计日志与统计汇总统一迁入消息队列，保障主链路耗时稳定在 35ms 以内。

## 三、容量评估与压测计划

- 基准压测：模拟 3 倍日常峰值流量持续 30 分钟，监控 CPU、GC 停顿与连接池水位；
- 故障演练：验证单节点宕机与从库延迟场景下的自动摘除与自愈时长（目标 < 15 秒）；
- 回滚预案：保留配置中心一键切回开关，灰度比例按 5% -> 20% -> 50% -> 100% 阶梯推进。`
  },
  {
    id: 'weekly-report',
    label: '研发项目周报',
    title: '研发周报 · 第 48 周项目进度同步',
    meta: '项目交付中心 · 每周五 17:00 例行同步',
    text: `## 本周已完成（Done）

- 完成客户端本地索引引擎性能优化，大文件冷启动耗时降低 42%；
- 修复跨平台编码探测边界问题，补充 18 条自动化回归用例并全部通过；
- 完成新版配置导入导出联调，已提交预发环境等待验收。

## 进行中（In Progress）

- 多端数据同步冲突合并策略细化（当前进度 75%，预计下周二提测）；
- 权限审计日志查询面板前端交互打磨（当前进度 60%）。

## 下周计划（Next）

- 推进灰度版本内部体验收集，整理高频反馈并安排修复排期；
- 与设计团队对齐下一阶段组件库规范，减少重复样式维护成本。`
  }
];

function loadDisguiseDecoyConfig() {
  const def = disguiseDecoyTemplates[0];
  try {
    const raw = JSON.parse(localStorage.getItem(disguiseDecoyStorageKey) || '{}');
    if (raw && typeof raw === 'object') {
      return {
        title: typeof raw.title === 'string' && raw.title.trim() ? raw.title : def.title,
        meta: typeof raw.meta === 'string' ? raw.meta : def.meta,
        text: typeof raw.text === 'string' && raw.text.trim() ? raw.text : def.text,
        templateId: typeof raw.templateId === 'string' ? raw.templateId : def.id
      };
    }
  } catch {}
  return { title: def.title, meta: def.meta, text: def.text, templateId: def.id };
}
const disguiseDecoyConfig = _(loadDisguiseDecoyConfig());
const disguiseDecoyActive = _(false);
const disguiseEditorOpen = _(false);
let disguisePrevSnapshot = null;

function saveDisguiseDecoyConfig(patch) {
  disguiseDecoyConfig.value = { ...disguiseDecoyConfig.value, ...patch };
  try { localStorage.setItem(disguiseDecoyStorageKey, JSON.stringify(disguiseDecoyConfig.value)); } catch {}
}

function setDisguiseSkin(skin) {
  const target = skin === 'feishu' ? 'feishu' : 'word';
  docPatchFormat({ skin: target });
  F('已切换至「' + (target === 'feishu' ? '飞书文档' : 'Word 文档') + '」伪装皮肤');
}

function toggleDisguiseDecoy(forceState) {
  const next = typeof forceState === 'boolean' ? forceState : !disguiseDecoyActive.value;
  if (next === disguiseDecoyActive.value) return;
  if (next) {
    disguisePrevSnapshot = {
      documentView: t.value.documentView === true,
      bookPageMode: t.value.bookPageMode === true,
      scrollTop: b.value ? b.value.scrollTop : 0,
      toolbarHidden: H.value,
      sidebarOpen: o.value,
      settingsOpen: p.value
    };
    if (p.value) p.value = false;
    if (o.value) o.value = false;
    if (t.value.bookPageMode === true) Yi({ bookPageMode: false });
    disguiseDecoyActive.value = true;
    // Scroll decoy sheet to top on entry
    Pt(() => {
      const sheet = document.querySelector('.disguise-decoy-sheet');
      if (sheet) sheet.scrollTop = 0;
      if (b.value) b.value.scrollTop = 0;
    });
  } else {
    const snap = disguisePrevSnapshot;
    disguisePrevSnapshot = null;
    disguiseDecoyActive.value = false;
    if (snap) {
      if (snap.bookPageMode && !t.value.bookPageMode) Yi({ bookPageMode: true });
      Pt(() => {
        if (b.value && typeof snap.scrollTop === 'number') {
          b.value.scrollTop = snap.scrollTop;
        }
      });
    }
  }
}

function disguiseDecoyWordCount() {
  return (disguiseDecoyConfig.value.text || '').replace(/\s+/g, '').length;
}

function disguiseDecoyKeyLabel() {
  if (typeof shortcutBindings !== 'function') return 'F8';
  const keys = shortcutBindings(t.value)?.disguiseDecoy || [];
  return keys.length ? keys[0] : '未设键';
}

function openDisguiseEditor() {
  disguiseEditorOpen.value = true;
}

const docRibbonTab = _('home');
const docRibbonCollapsed = _(false);
const docShowRuler = _(true);
const docStealthName = _(false);
const docAutoSave = _(true);
const docSavePulse = _(false);
const docHighlightColor = _('yellow');

const docInkPalette = [
  { name: '商务深灰', color: '#263240' },
  { name: '碳素纯黑', color: '#1b1f24' },
  { name: '松墨护眼', color: '#394a36' },
  { name: '暖褐典雅', color: '#4c3f34' }
];

const docStylePresets = [
  { id: 'normal', label: '正文', sample: 'AaBbCc', desc: '微软雅黑 17', patch: { fontFamily: 'builtin:yahei', fontSize: 17, lineHeight: 1.85, textAlign: 'left', pageWidth: 820, textIndent: 2 } },
  { id: 'official', label: '公文标准', sample: '公文体', desc: '宋体 18', patch: { fontFamily: 'builtin:song', fontSize: 18, lineHeight: 2.0, textAlign: 'justify', pageWidth: 820, textIndent: 2 } },
  { id: 'compact', label: '紧凑草稿', sample: '紧凑排', desc: '雅黑 15', patch: { fontFamily: 'builtin:yahei', fontSize: 15, lineHeight: 1.65, textAlign: 'left', pageWidth: 920, textIndent: 2 } },
  { id: 'review', label: '大字审阅', sample: '审阅稿', desc: '楷体 20', patch: { fontFamily: 'builtin:kai', fontSize: 20, lineHeight: 2.1, textAlign: 'left', pageWidth: 860, textIndent: 2 } }
];

const docFontSizes = [12, 13, 14, 15, 16, 17, 18, 20, 22, 24, 26, 28, 32];

function toggleDocumentView() {
  if (disguiseDecoyActive.value) {
    toggleDisguiseDecoy(false);
    return;
  }
  const next = t.value.documentView !== true;
  const patch = { documentView: next };
  if (next && t.value.bookPageMode === true) patch.bookPageMode = false;
  Yi(patch);
}

async function docEnsureExternalFont(id) {
  if (typeof extFontFaces !== 'undefined' && extFontFaces.has(id)) return 'XiyueExternal_' + id;
  if (typeof extFontStore !== 'function') return null;
  try {
    const records = await extFontStore('getAll');
    const record = records.find(r => r.id === id);
    if (!record) return null;
    const face = new FontFace('XiyueExternal_' + record.id, record.bytes);
    await face.load();
    document.fonts.add(face);
    if (typeof extFontFaces !== 'undefined') extFontFaces.set(record.id, face);
    return face.family;
  } catch {
    return null;
  }
}

function docResolvedFontStack(spec) {
  if (typeof spec === 'string' && spec.startsWith('external:')) {
    const id = spec.slice(9);
    docEnsureExternalFont(id).then(family => {
      if (family && docFormat.value.fontFamily === spec) {
        document.querySelector('.app')?.style.setProperty('--doc-font-family', `"${family}", sans-serif`);
      }
    });
    return `"XiyueExternal_${id}", sans-serif`;
  }
  const key = typeof spec === 'string' && spec.startsWith('builtin:') ? spec.slice(8) : (spec || 'yahei');
  return yi[key]?.stack || yi.yahei.stack;
}

function docApplyInlineFormatVars() {
  const app = document.querySelector('.app');
  if (!app) return;
  const f = docFormat.value;
  const ink = docInkPalette[(Number(f.inkIndex) || 0) % docInkPalette.length];
  const zoomRatio = Math.max(0.8, Math.min(1.5, (Number(f.zoom) || 100) / 100));
  const scaledSize = Math.round((Number(f.fontSize) || 17) * zoomRatio * 10) / 10;
  const pw = Number(f.pageWidth) || 820;
  const margin = Math.max(12, Math.min(120, Number(f.pageSideMargin) || 42));
  app.style.setProperty('--doc-ink-live', ink.color);
  app.style.setProperty('--doc-font-family', docResolvedFontStack(f.fontFamily));
  app.style.setProperty('--doc-font-size', scaledSize + 'px');
  app.style.setProperty('--doc-line-height', String(Number(f.lineHeight) || 1.85));
  app.style.setProperty('--doc-text-align', f.textAlign || 'left');
  app.style.setProperty('--doc-text-indent', (Number(f.textIndent) || 0) + 'em');
  app.style.setProperty('--doc-side-margin', margin + 'px');
  app.style.setProperty('--doc-font-weight', f.bold ? '600' : '400');
  app.style.setProperty('--doc-font-style', f.italic ? 'italic' : 'normal');
  app.style.setProperty('--doc-text-decoration', f.underline ? 'underline' : 'none');
  app.style.setProperty('--doc-paper-width', Math.max(480, Math.min(1400, Math.round(pw * zoomRatio))) + 'px');
}

xn(() => [documentView.value, disguiseDecoyActive.value, docFormat.value], () => Pt(docApplyInlineFormatVars));
window.addEventListener('resize', docApplyInlineFormatVars);
Pt(docApplyInlineFormatVars);

function docPulseSave() {
  try { Ge(); } catch {}
  docSavePulse.value = true;
  F(docFormat.value.skin === 'feishu' ? '已同步至飞书云端' : '文档进度已保存');
  setTimeout(() => { docSavePulse.value = false; }, 1100);
}

function docHighlightSelection() {
  if (disguiseDecoyActive.value) { F('当前处于一键伪装工作稿状态'); return; }
  if (!s.value?.filepath) { F('文档正在初始化，请稍后'); return; }
  annCapture();
  const picked = annSelection && annSelection.filepath === s.value.filepath ? { ...annSelection } : null;
  if (!picked || !picked.quote?.trim()) {
    F('请先在正文中划选文字，再点击荧光笔高亮');
    return;
  }
  const current = infNodes().find(el => Number(el.dataset.infChapter) === picked.chapterIndex);
  const existing = typeof annExisting === 'function' ? annExisting(picked) : null;
  try {
    const all = annRead();
    annUpsert(all, {
      ...(existing || picked),
      id: crypto.randomUUID(),
      type: 'highlight',
      color: docHighlightColor.value,
      note: existing?.note || '',
      scrollTop: current && b.value ? Math.max(0, b.value.scrollTop - infTop(current)) : 0,
      createdAt: new Date().toISOString()
    });
    annWrite(all);
    getSelection()?.removeAllRanges();
    if (typeof annPopupClose === 'function') annPopupClose();
    F('已添加文档荧光高亮');
  } catch (err) {
    F('高亮失败：' + (err?.message || err));
  }
}

function docCopySelection() {
  const text = window.getSelection()?.toString()?.trim();
  if (!text) { F('请先划选需要复制的正文'); return; }
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(() => F('已复制选中内容')).catch(() => F('复制失败'));
  } else {
    F('已复制选中内容');
  }
}

function docOpenFind() {
  if (disguiseDecoyActive.value) { F('已定位到工作文档大纲'); return; }
  o.value = true;
  a.value = 'toc';
  Pt(() => setTimeout(() => document.querySelector('.sidebar .search-input')?.focus(), 80));
}

function docSetFont(val) {
  docPatchFormat({ fontFamily: val, activeStyle: '' });
}

function docCurrentFontValue() {
  return docFormat.value.fontFamily || 'builtin:yahei';
}

function docStepFontSize(delta) {
  const next = Math.max(12, Math.min(36, (Number(docFormat.value.fontSize) || 17) + delta));
  docPatchFormat({ fontSize: next, activeStyle: '' });
}

function docCycleLineHeight() {
  const presets = [1.6, 1.85, 2.1, 2.35];
  const cur = Number(docFormat.value.lineHeight) || 1.85;
  const next = presets.find(v => v > cur + 0.05) ?? presets[0];
  docPatchFormat({ lineHeight: next, activeStyle: '' });
  F('文档行距已设为 ' + next + ' 倍');
}

function docToggleIndent() {
  const next = (docFormat.value.textIndent ?? 2) > 0 ? 0 : 2;
  docPatchFormat({ textIndent: next, activeStyle: '' });
  F(next ? '已开启首行缩进' : '已取消首行缩进');
}

function docApplyStylePreset(preset) {
  docPatchFormat({ ...preset.patch, activeStyle: preset.id });
  F('已应用「' + preset.label + '」样式');
}

function docResetFormat() {
  docPatchFormat({ ...docFormatDefaults, skin: docFormat.value.skin });
  F('已重置伪装模式默认排版');
}

function docStepZoom(delta) {
  docPatchFormat({ zoom: Math.max(80, Math.min(150, (Number(docFormat.value.zoom) || 100) + delta)) });
}

function docChapterCharCount() {
  if (disguiseDecoyActive.value) return disguiseDecoyWordCount();
  const ch = i.value?.[l.value];
  if (!ch) return 0;
  if (typeof ch.content === 'string') return ch.content.replace(/\s+/g, '').length;
  if (typeof ch.endChar === 'number' && typeof ch.startChar === 'number') return Math.max(0, ch.endChar - ch.startChar);
  return 0;
}

function docDisplayFilename() {
  const isFeishu = docFormat.value.skin === 'feishu';
  if (disguiseDecoyActive.value) {
    const tName = (disguiseDecoyConfig.value.title || '工作复盘报告').trim();
    return isFeishu ? tName : (tName.endsWith('.docx') ? tName : tName + '.docx');
  }
  if (docStealthName.value) {
    return isFeishu ? (disguiseDecoyConfig.value.title || '2026年度工作复盘报告') : '2026年度工作复盘报告_终稿.docx';
  }
  const base = s.value ? Ce(tn)(s.value.filename) : readerAppName;
  const clean = base.replace(/\.[^.]+$/, '');
  return isFeishu ? clean : clean + '.docx';
}

function isDisguiseActive() {
  return documentView.value || disguiseDecoyActive.value;
}

function renderDocumentViewButton() {
  if (!s.value) return ce('',true);
  const label=documentView.value?'退出伪装模式':'开启伪装模式（Word / 飞书文档）';
  return (R(),O('button',{class:'btn icon-btn',type:'button','data-suite-id':'文档视图',
    title:label,'aria-label':label,'aria-pressed':String(documentView.value),
    onClick:toggleDocumentView},[
    c('svg',{width:18,height:18,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','aria-hidden':'true'},[
      c('path',{d:readerToolbarIcons['文档视图'],'stroke-width':1.65,'stroke-linejoin':'round','stroke-linecap':'round'})
    ])
  ],-2));
}

function renderFeishuTitlebarExtras() {
  return (R(), O('div', { class: 'doc-titlebar-chrome feishu-titlebar-chrome', 'data-tauri-drag-region': '' }, [
    c('div', { class: 'feishu-tb-left', 'data-tauri-drag-region': 'false' }, [
      c('span', { class: 'feishu-doc-badge', 'aria-hidden': 'true' }, [
        c('svg', { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none' }, [
          c('path', { d: 'M5 3.5A2.5 2.5 0 0 1 7.5 1h7.2L20 6.3V20.5a2.5 2.5 0 0 1-2.5 2.5h-10A2.5 2.5 0 0 1 5 20.5v-17Z', fill: '#3370ff' }),
          c('path', { d: 'M14.5 1v5.5H20L14.5 1Z', fill: '#82b1ff' }),
          c('path', { d: 'M8.5 11.5h7M8.5 15.2h5.2', stroke: '#ffffff', 'stroke-width': 1.8, 'stroke-linecap': 'round' })
        ])
      ]),
      c('span', { class: 'feishu-breadcrumb-parent' }, '我的空间'),
      c('span', { class: 'feishu-breadcrumb-sep' }, '/'),
      c('button', {
        type: 'button',
        class: 'feishu-title-btn',
        title: '点击切换伪装标题 / 真实书名',
        onClick: () => { docStealthName.value = !docStealthName.value; }
      }, docDisplayFilename()),
      c('button', {
        type: 'button',
        class: ue(['feishu-cloud-pill', { saved: docSavePulse.value }]),
        title: '立即保存进度',
        onClick: docPulseSave
      }, [
        c('svg', { width: 13, height: 13, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
          c('path', { d: docSavePulse.value ? 'M5 13l4 4L19 7' : 'M17.5 19H7a4 4 0 0 1-.5-7.97A5.5 5.5 0 0 1 17.3 9.2 3.5 3.5 0 0 1 17.5 19Z' })
        ]),
        c('span', null, docSavePulse.value ? '刚刚已保存' : '已保存到云端')
      ])
    ]),
    c('div', { class: 'feishu-tb-right', 'data-tauri-drag-region': 'false' }, [
      c('div', { class: 'feishu-avatars', title: '协作空间成员在线' }, [
        c('span', { class: 'feishu-avatar av-1' }, '陈'),
        c('span', { class: 'feishu-avatar av-2' }, '林'),
        c('span', { class: 'feishu-avatar av-3' }, '我')
      ]),
      c('button', {
        type: 'button',
        class: 'feishu-share-btn',
        title: '文档与伪装偏好设置',
        onClick: Eo
      }, '分享')
    ])
  ], -2));
}

function renderDocumentTitlebarExtras() {
  if (!isDisguiseActive()) return ce('', true);
  if (docFormat.value.skin === 'feishu') return renderFeishuTitlebarExtras();
  return (R(), O('div', { class: 'doc-titlebar-chrome', 'data-tauri-drag-region': '' }, [
    c('div', { class: 'doc-qat', 'data-tauri-drag-region': 'false' }, [
      c('span', { class: 'doc-w-badge', 'aria-hidden': 'true' }, 'W'),
      c('button', {
        type: 'button',
        class: ue(['doc-autosave', { on: docAutoSave.value }]),
        title: '自动保存阅读位置',
        onClick: () => { docAutoSave.value = !docAutoSave.value; }
      }, [
        c('span', { class: 'doc-autosave-label' }, '自动保存'),
        c('span', { class: 'doc-autosave-pill' }, [c('i', null)])
      ]),
      c('button', {
        type: 'button',
        class: ue(['doc-qat-btn', { saved: docSavePulse.value }]),
        title: '保存当前文档位置',
        'aria-label': '保存文档位置',
        onClick: docPulseSave
      }, [
        c('svg', { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
          c('path', { d: docSavePulse.value ? 'M5 13l4 4L19 7' : 'M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z M17 21v-8H7v8 M7 3v5h8' })
        ])
      ]),
      c('button', {
        type: 'button', class: 'doc-qat-btn', title: '上一节 (撤销视图)', 'aria-label': '上一节',
        onClick: () => { if (!disguiseDecoyActive.value) Qi(); }
      }, [
        c('svg', { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
          c('path', { d: 'M9 14 4 9l5-5 M4 9h10.5a5.5 5.5 0 0 1 0 11H11' })
        ])
      ]),
      c('button', {
        type: 'button', class: 'doc-qat-btn', title: '下一节 (恢复视图)', 'aria-label': '下一节',
        onClick: () => { if (!disguiseDecoyActive.value) Jn(); }
      }, [
        c('svg', { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
          c('path', { d: 'm15 14 5-5-5-5 M20 9H9.5a5.5 5.5 0 0 0 0 11H13' })
        ])
      ])
    ]),
    c('button', {
      type: 'button',
      class: 'doc-title-filename',
      'data-tauri-drag-region': 'false',
      title: '点击切换伪装文件名 / 真实书名',
      onClick: () => { docStealthName.value = !docStealthName.value; }
    }, [
      c('span', { class: 'doc-title-main' }, docDisplayFilename()),
      c('span', { class: 'doc-title-state' }, docSavePulse.value ? '· 刚刚已保存' : '· 已保存')
    ]),
    c('button', {
      type: 'button',
      class: 'doc-title-search',
      'data-tauri-drag-region': 'false',
      title: '搜索文档章节与目录',
      onClick: docOpenFind
    }, [
      c('svg', { width: 13, height: 13, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2 }, [
        c('path', { d: 'M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0z M14.5 14.5l5 5' })
      ]),
      c('span', null, '搜索')
    ])
  ], -2));
}

function renderDocumentLocation() {
  if (!isDisguiseActive()) return ce('',true);
  const words = docChapterCharCount();
  return (R(),O('div',{class:'document-status-left'},[
    c('button',{type:'button',class:'doc-status-chip',title:'切换导航窗格',onClick:()=>{if(!disguiseDecoyActive.value)P(!o.value)}},
      disguiseDecoyActive.value ? '第 1 / 1 页' : '第 ' + readerInformationText('chapterNumber') + ' 节'),
    words > 0 ? c('span',{class:'doc-status-meta'},(disguiseDecoyActive.value ? '全文 ' : '本节 ') + words.toLocaleString() + ' 字') : null,
    c('span',{class:'doc-status-meta doc-status-lang'},docFormat.value.skin === 'feishu' ? '飞书云文档' : '中文(中国)')
  ],-2));
}

function renderDocumentZoomStatus() {
  if (!isDisguiseActive()) return ce('', true);
  return (R(), O('div', { class: 'doc-status-right' }, [
    c('button', {
      type: 'button', class: ue(['doc-status-icon', { active: H.value }]),
      title: H.value ? '显示阅读辅助栏' : '隐藏阅读辅助栏（纯净伪装）',
      'aria-label': '切换阅读辅助栏',
      onClick: () => { H.value = !H.value; if (typeof zo === 'function') zo(); }
    }, [
      c('svg', { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7 }, [
        c('path', { d: 'M3 5h18v14H3z M3 9h18' })
      ])
    ]),
    c('button', {
      type: 'button', class: 'doc-status-icon', title: disguiseDecoyActive.value ? '退出伪装工作稿' : '退出伪装模式 (Esc)', 'aria-label': '退出伪装模式',
      onClick: toggleDocumentView
    }, [
      c('svg', { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7 }, [
        c('path', { d: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4 M16 17l5-5-5-5 M21 12H9' })
      ])
    ]),
    c('div', { class: 'doc-zoom-wrap', title: '文档缩放比例' }, [
      c('button', { type: 'button', class: 'doc-zoom-btn', 'aria-label': '缩小视图', onClick: () => docStepZoom(-10) }, '−'),
      c('input', {
        type: 'range', class: 'doc-zoom-slider', min: 80, max: 150, step: 5,
        value: docFormat.value.zoom, 'aria-label': '文档缩放',
        onInput: e => { docPatchFormat({ zoom: Number(e.target.value) }); }
      }),
      c('button', { type: 'button', class: 'doc-zoom-btn', 'aria-label': '放大视图', onClick: () => docStepZoom(10) }, '+'),
      c('button', {
        type: 'button', class: 'doc-zoom-pct', title: '点击恢复 100%',
        onClick: () => { docPatchFormat({ zoom: 100 }); }
      }, docFormat.value.zoom + '%')
    ])
  ], -2));
}

const documentRibbonIcons={
  paste:'M8 5H6a2 2 0 0 0-2 2v13h16V7a2 2 0 0 0-2-2h-2 M8 3h8v5H8z M8 12h8m-8 4h6',
  copy:'M9 8h11v13H9z M16 8V3H4v13h5',
  format:'M4 5h13v5H4z M17 7h3v6h-8v3m-2 0h4v5h-4z',
  indent:'M10 5h10 M10 12h10 M10 19h10 M4 9l3 3-3 3',
  left:'M4 5h16 M4 10h10 M4 15h16 M4 20h10',
  center:'M4 5h16 M7 10h10 M4 15h16 M7 20h10',
  justify:'M4 5h16 M4 10h16 M4 15h16 M4 20h16',
  lines:'M9 5h11 M9 12h11 M9 19h11 M4 4v16 M2 6l2-2 2 2 M2 18l2 2 2-2',
  search:'M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0z M14.5 14.5l5 5',
  mark:'M4 4h16v13h-7l-4 4v-4H4z M8 8h8 M8 12h5',
  bookmark:'M6 3h12v18l-6-4-6 4z',
  ruler:'M3 8h18v8H3z M7 8v3 M11 8v5 M15 8v3 M19 8v3',
  layout:'M4 4h16v16H4z M9 4v16 M4 10h16',
  export:'M12 3v12 M7 10l5 5 5-5 M4 19h16',
  eye:'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  chevron:'m7 10 5 5 5-5',
  shield:'M12 2l7 3v6c0 5-3 9-7 11-4-2-7-6-7-11V5l7-3z M9.5 12.2l1.8 1.8 3.5-3.8',
  list:'M4 6h16M4 12h16M4 18h10'
};

function renderFeishuToolbar() {
  const icon=(name,size=15)=>c('svg',{width:size,height:size,viewBox:'0 0 24 24',fill:'none',
    stroke:'currentColor','stroke-width':1.7,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'},[
    c('path',{d:documentRibbonIcons[name]})
  ]);
  const f = docFormat.value;
  const currentFont = docCurrentFontValue();
  const currentSize = Number(f.fontSize) || 17;
  const currentInk = docInkPalette[(Number(f.inkIndex) || 0) % docInkPalette.length];
  const currentHiColor = annColors[docHighlightColor.value] || annColors.yellow;
  const fontOptions = [
    ...Object.entries(yi).filter(([id]) => id !== 'custom').map(([id, ft]) => ({ value: 'builtin:' + id, label: ft.name })),
    ...(typeof suiteFontRecords !== 'undefined' ? suiteFontRecords : []).map(r => ({ value: 'external:' + r.id, label: r.name }))
  ];
  const fbtn = (opts, children) => c('button', { type: 'button', ...opts, class: ue(['feishu-tool-btn', opts.class]) }, children);

  return (R(), O('div', {
    class: 'document-ribbon feishu-toolbar',
    role: 'region',
    'aria-label': '飞书文档格式工具栏'
  }, [
    c('div', { class: 'feishu-toolbar-inner' }, [
      fbtn({ title: '目录大纲', onClick: () => { if (!disguiseDecoyActive.value) P(!o.value); } }, [icon('list', 15)]),
      c('span', { class: 'feishu-sep' }),
      c('select', {
        class: 'feishu-select feishu-style-select',
        'aria-label': '文档样式',
        value: f.activeStyle || 'normal',
        onChange: e => {
          const preset = docStylePresets.find(p => p.id === e.target.value);
          if (preset) docApplyStylePreset(preset);
        }
      }, docStylePresets.map(p => c('option', { key: p.id, value: p.id }, p.label))),
      c('select', {
        class: 'feishu-select feishu-font-select',
        'aria-label': '文档字体',
        value: currentFont,
        onChange: e => docSetFont(e.target.value)
      }, fontOptions.map(opt => c('option', { key: opt.value, value: opt.value }, opt.label))),
      c('select', {
        class: 'feishu-select feishu-size-select',
        'aria-label': '文档字号',
        value: String(docFontSizes.includes(currentSize) ? currentSize : docFontSizes.reduce((a, b) => Math.abs(b - currentSize) < Math.abs(a - currentSize) ? b : a)),
        onChange: e => docPatchFormat({ fontSize: Number(e.target.value), activeStyle: '' })
      }, docFontSizes.map(sz => c('option', { key: sz, value: String(sz) }, String(sz)))),
      c('span', { class: 'feishu-sep' }),
      fbtn({ class: { on: !!f.bold }, title: '加粗', onClick: () => docPatchFormat({ bold: !f.bold }) }, [c('b', null, 'B')]),
      fbtn({ class: { on: !!f.italic }, title: '斜体', onClick: () => docPatchFormat({ italic: !f.italic }) }, [c('i', null, 'I')]),
      fbtn({ class: { on: !!f.underline }, title: '下划线', onClick: () => docPatchFormat({ underline: !f.underline }) }, [c('u', null, 'U')]),
      fbtn({
        class: 'ribbon-ink',
        title: '文字颜色（当前：' + currentInk.name + '）',
        style: { '--ribbon-ink-color': currentInk.color },
        onClick: () => {
          const next = ((Number(f.inkIndex) || 0) + 1) % docInkPalette.length;
          docPatchFormat({ inkIndex: next });
        }
      }, 'A'),
      fbtn({
        class: 'ribbon-marker',
        title: '高亮选中文字',
        style: { '--ribbon-hi-color': currentHiColor },
        onMousedown: e => { annCapture(); e.preventDefault(); },
        onClick: docHighlightSelection
      }, 'ab'),
      c('span', { class: 'feishu-sep' }),
      fbtn({ class: { on: (f.textAlign || 'left') === 'left' }, title: '左对齐', onClick: () => docPatchFormat({ textAlign: 'left', activeStyle: '' }) }, [icon('left', 14)]),
      fbtn({ class: { on: f.textAlign === 'justify' }, title: '两端对齐', onClick: () => docPatchFormat({ textAlign: 'justify', activeStyle: '' }) }, [icon('justify', 14)]),
      fbtn({ title: '切换行距', onClick: docCycleLineHeight }, [icon('lines', 14)]),
      fbtn({ title: '插入书签', onClick: () => { if (!disguiseDecoyActive.value) addSidebarBookmark(); } }, [icon('bookmark', 14)]),
      fbtn({ title: '批注', onMousedown: e => { annCapture(); e.preventDefault(); }, onClick: () => { if (!disguiseDecoyActive.value) annOpen(); } }, [icon('mark', 14)]),
      c('div', { class: 'feishu-toolbar-spacer' }),
      fbtn({ title: '更多设置', onClick: Eo }, [icon('layout', 14)]),
      fbtn({ title: '退出伪装模式', onClick: toggleDocumentView }, [icon('eye', 14)])
    ])
  ], -2));
}

function renderDocumentRibbon() {
  if (!isDisguiseActive()) return ce('', true);
  if (docFormat.value.skin === 'feishu') return renderFeishuToolbar();
  const icon=(name,size=15)=>c('svg',{width:size,height:size,viewBox:'0 0 24 24',fill:'none',
    stroke:'currentColor','stroke-width':1.65,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'},[
    c('path',{d:documentRibbonIcons[name]})
  ]);
  const btn=(opts,children)=>c('button',{type:'button',...opts,class:ue(['ribbon-tool',opts.class])},children);
  const row=(children)=>c('div',{class:'ribbon-row'},children);
  const group=(id,label,children)=>c('div',{class:'ribbon-group ribbon-group-'+id},[
    c('div',{class:'ribbon-group-body'},children),
    c('span',{class:'ribbon-group-label'},label)
  ]);

  const tabs = [
    ['home', '开始'],
    ['insert', '插入'],
    ['layout', '版面'],
    ['review', '审阅'],
    ['view', '视图']
  ];

  const fontOptions = [
    ...Object.entries(yi).filter(([id]) => id !== 'custom').map(([id, f]) => ({ value: 'builtin:' + id, label: f.name })),
    ...(typeof suiteFontRecords !== 'undefined' ? suiteFontRecords : []).map(r => ({ value: 'external:' + r.id, label: r.name }))
  ];
  const f = docFormat.value;
  const currentFont = docCurrentFontValue();
  const currentSize = Number(f.fontSize) || 17;
  const currentInk = docInkPalette[(Number(f.inkIndex) || 0) % docInkPalette.length];
  const currentHiColor = annColors[docHighlightColor.value] || annColors.yellow;

  let panelGroups;
  if (docRibbonTab.value === 'home') {
    panelGroups = [
      group('clipboard', '剪贴板', [
        c('button', {
          type: 'button', class: 'ribbon-big-btn', title: '复制当前选中文字',
          onMousedown: e => e.preventDefault(),
          onClick: docCopySelection
        }, [icon('copy', 20), c('span', null, '复制')]),
        c('div', { class: 'ribbon-stack' }, [
          c('button', {
            type: 'button', class: 'ribbon-mini-btn', title: '重置为标准文档排版',
            onClick: docResetFormat
          }, [icon('format', 14), c('span', null, '重置格式')]),
          c('button', {
            type: 'button', class: 'ribbon-mini-btn', title: '添加当前位置书签',
            onClick: () => { if (!disguiseDecoyActive.value) addSidebarBookmark(); }
          }, [icon('bookmark', 14), c('span', null, '插书签')])
        ])
      ]),
      group('font', '字体', [
        row([
          c('select', {
            class: 'ribbon-select ribbon-font-select',
            'aria-label': '文档字体',
            value: currentFont,
            onChange: e => docSetFont(e.target.value)
          }, fontOptions.map(opt => c('option', { key: opt.value, value: opt.value }, opt.label))),
          c('select', {
            class: 'ribbon-select ribbon-size-select',
            'aria-label': '文档字号',
            value: String(docFontSizes.includes(currentSize) ? currentSize : docFontSizes.reduce((a, b) => Math.abs(b - currentSize) < Math.abs(a - currentSize) ? b : a)),
            onChange: e => docPatchFormat({ fontSize: Number(e.target.value), activeStyle: '' })
          }, docFontSizes.map(sz => c('option', { key: sz, value: String(sz) }, String(sz)))),
          btn({ title: '增大字号', 'aria-label': '增大字号', onClick: () => docStepFontSize(1) }, 'A↑'),
          btn({ title: '减小字号', 'aria-label': '减小字号', onClick: () => docStepFontSize(-1) }, 'A↓')
        ]),
        row([
          btn({ class: { 'ribbon-tool-on': !!f.bold }, title: '加粗正文', 'aria-pressed': String(!!f.bold), onClick: () => docPatchFormat({ bold: !f.bold }) }, [c('b', null, 'B')]),
          btn({ class: { 'ribbon-tool-on': !!f.italic }, title: '斜体正文', 'aria-pressed': String(!!f.italic), onClick: () => docPatchFormat({ italic: !f.italic }) }, [c('i', null, 'I')]),
          btn({ class: { 'ribbon-tool-on': !!f.underline }, title: '下划线', 'aria-pressed': String(!!f.underline), onClick: () => docPatchFormat({ underline: !f.underline }) }, [c('u', null, 'U')]),
          btn({
            class: 'ribbon-ink', title: '切换文档墨色（当前：' + currentInk.name + '）',
            style: { '--ribbon-ink-color': currentInk.color },
            onClick: () => {
              const next = ((Number(f.inkIndex) || 0) + 1) % docInkPalette.length;
              docPatchFormat({ inkIndex: next });
              F('文档墨色：' + docInkPalette[next].name);
            }
          }, 'A'),
          btn({
            class: 'ribbon-marker', title: '荧光笔高亮选中文字',
            'aria-label': '荧光高亮',
            style: { '--ribbon-hi-color': currentHiColor },
            onMousedown: e => { annCapture(); e.preventDefault(); },
            onClick: docHighlightSelection
          }, 'ab'),
          c('div', { class: 'ribbon-hi-dots', role: 'group', 'aria-label': '荧光笔颜色' },
            Object.entries(annColors).map(([cname, hex]) => c('button', {
              key: cname, type: 'button',
              class: ue(['ribbon-hi-dot', { active: docHighlightColor.value === cname }]),
              style: { background: hex },
              title: ({ yellow: '黄色', green: '绿色', blue: '蓝色', pink: '粉色' }[cname]) + '荧光笔',
              'aria-label': cname + '荧光笔',
              onMousedown: e => e.preventDefault(),
              onClick: () => { docHighlightColor.value = cname; }
            }))
          )
        ])
      ]),
      group('paragraph', '段落', [
        row([
          btn({ class: { 'ribbon-tool-on': (f.textAlign || 'left') === 'left' }, title: '左对齐', onClick: () => docPatchFormat({ textAlign: 'left', activeStyle: '' }) }, [icon('left')]),
          btn({ class: { 'ribbon-tool-on': f.textAlign === 'center' }, title: '居中对齐', onClick: () => docPatchFormat({ textAlign: 'center', activeStyle: '' }) }, [icon('center')]),
          btn({ class: { 'ribbon-tool-on': f.textAlign === 'justify' }, title: '两端对齐', onClick: () => docPatchFormat({ textAlign: 'justify', activeStyle: '' }) }, [icon('justify')]),
          btn({ class: { 'ribbon-tool-on': (f.textIndent ?? 2) > 0 }, title: '切换首行缩进', onClick: docToggleIndent }, [icon('indent')]),
          btn({ title: '切换行距（当前 ' + (f.lineHeight || 1.85) + '）', onClick: docCycleLineHeight }, [icon('lines')])
        ]),
        row([
          c('span', { class: 'ribbon-para-meta' }, '行距 ' + (f.lineHeight || 1.85) + ' · 字号 ' + currentSize + 'px')
        ])
      ]),
      group('styles', '样式', [
        c('div', { class: 'ribbon-styles' }, docStylePresets.map(preset =>
          c('button', {
            key: preset.id, type: 'button',
            class: ue(['ribbon-style', 'ribbon-style-' + preset.id, { 'ribbon-style-current': f.activeStyle === preset.id }]),
            title: '应用「' + preset.label + '」排版（' + preset.desc + '）',
            onClick: () => docApplyStylePreset(preset)
          }, [
            c('span', { class: 'ribbon-style-sample' }, preset.sample),
            c('span', { class: 'ribbon-style-name' }, preset.label)
          ])
        ))
      ]),
      group('review', '编辑', [
        c('div', { class: 'ribbon-stack ribbon-review' }, [
          c('button', { type: 'button', class: 'ribbon-mini-btn', title: '打开导航窗格查找章节', onClick: docOpenFind }, [icon('search', 14), c('span', null, '查找')]),
          c('button', {
            type: 'button', class: 'ribbon-mini-btn', title: '打开全部高亮与笔记批注',
            onMousedown: e => { annCapture(); e.preventDefault(); },
            onClick: () => { if (!disguiseDecoyActive.value) annOpen(); }
          }, [icon('mark', 14), c('span', null, '批注')])
        ])
      ])
    ];
  } else if (docRibbonTab.value === 'insert') {
    panelGroups = [
      group('insert-marks', '书签与批注', [
        c('button', { type: 'button', class: 'ribbon-big-btn', onClick: () => { if (!disguiseDecoyActive.value) addSidebarBookmark(); } }, [icon('bookmark', 20), c('span', null, '插入书签')]),
        c('button', {
          type: 'button', class: 'ribbon-big-btn',
          onMousedown: e => { annCapture(); e.preventDefault(); },
          onClick: () => { if (!disguiseDecoyActive.value) annOpen(); }
        }, [icon('mark', 20), c('span', null, '新建批注')])
      ]),
      group('insert-nav', '快速定位', [
        c('div', { class: 'ribbon-stack' }, [
          c('button', { type: 'button', class: 'ribbon-mini-btn', onClick: () => { if (!disguiseDecoyActive.value) { o.value = true; a.value = 'bookmarks'; } } }, [icon('bookmark', 14), c('span', null, '查看书签列表')]),
          c('button', { type: 'button', class: 'ribbon-mini-btn', onClick: docOpenFind }, [icon('search', 14), c('span', null, '目录大纲导航')])
        ])
      ])
    ];
  } else if (docRibbonTab.value === 'layout') {
    const curMargin = Number(f.pageSideMargin ?? 42);
    const curWidth = Number(f.pageWidth) || 820;
    const curEff = f.pageTurnEffect || (t.value.pageTurnEffect || 'none');
    panelGroups = [
      group('layout-margin', '页边距', [
        row([
          c('button', { type: 'button', class: ue(['ribbon-chip', { active: curMargin <= 24 }]), onClick: () => docPatchFormat({ pageSideMargin: 18 }) }, '窄边距'),
          c('button', { type: 'button', class: ue(['ribbon-chip', { active: curMargin > 24 && curMargin <= 56 }]), onClick: () => docPatchFormat({ pageSideMargin: 42 }) }, '标准边距'),
          c('button', { type: 'button', class: ue(['ribbon-chip', { active: curMargin > 56 }]), onClick: () => docPatchFormat({ pageSideMargin: 72 }) }, '宽边距')
        ])
      ]),
      group('layout-width', '纸张宽度', [
        row([
          c('button', { type: 'button', class: ue(['ribbon-chip', { active: curWidth <= 740 }]), onClick: () => docPatchFormat({ pageWidth: 700, activeStyle: '' }) }, '紧凑 700'),
          c('button', { type: 'button', class: ue(['ribbon-chip', { active: curWidth > 740 && curWidth <= 880 }]), onClick: () => docPatchFormat({ pageWidth: 820, activeStyle: '' }) }, 'A4 820'),
          c('button', { type: 'button', class: ue(['ribbon-chip', { active: curWidth > 880 }]), onClick: () => docPatchFormat({ pageWidth: 980, activeStyle: '' }) }, '宽幅 980')
        ])
      ]),
      group('layout-turn', '翻页过渡', [
        row([
          c('button', { type: 'button', class: ue(['ribbon-chip', { active: curEff === 'cover' }]), onClick: () => docPatchFormat({ pageTurnEffect: 'cover' }) }, '书页覆盖'),
          c('button', { type: 'button', class: ue(['ribbon-chip', { active: curEff === 'smooth' }]), onClick: () => docPatchFormat({ pageTurnEffect: 'smooth' }) }, '平滑滚动'),
          c('button', { type: 'button', class: ue(['ribbon-chip', { active: curEff === 'curl' }]), onClick: () => docPatchFormat({ pageTurnEffect: 'curl' }) }, '3D 折页'),
          c('button', { type: 'button', class: ue(['ribbon-chip', { active: curEff === 'none' }]), onClick: () => docPatchFormat({ pageTurnEffect: 'none' }) }, '无动画')
        ])
      ])
    ];
  } else if (docRibbonTab.value === 'review') {
    panelGroups = [
      group('review-hi', '荧光审阅', [
        c('button', {
          type: 'button', class: 'ribbon-big-btn',
          onMousedown: e => { annCapture(); e.preventDefault(); },
          onClick: docHighlightSelection
        }, [c('span', { class: 'ribbon-marker-lg', style: { '--ribbon-hi-color': currentHiColor } }, 'ab'), c('span', null, '高亮选文')]),
        c('div', { class: 'ribbon-hi-dots', style: 'padding-inline:4px' },
          Object.entries(annColors).map(([cname, hex]) => c('button', {
            key: cname, type: 'button',
            class: ue(['ribbon-hi-dot', { active: docHighlightColor.value === cname }]),
            style: { background: hex },
            onMousedown: e => e.preventDefault(),
            onClick: () => { docHighlightColor.value = cname; }
          }))
        )
      ]),
      group('review-notes', '批注管理', [
        c('button', { type: 'button', class: 'ribbon-big-btn', onClick: () => { if (!disguiseDecoyActive.value) annOpen(); } }, [icon('mark', 20), c('span', null, '全部批注')])
      ]),
      group('review-export', '导出批注', [
        c('div', { class: 'ribbon-stack' }, [
          c('button', { type: 'button', class: 'ribbon-mini-btn', onClick: () => annExport('md') }, [icon('export', 14), c('span', null, '导出 Markdown')]),
          c('button', { type: 'button', class: 'ribbon-mini-btn', onClick: () => annExport('txt') }, [icon('export', 14), c('span', null, '导出 TXT')])
        ])
      ])
    ];
  } else {
    panelGroups = [
      group('view-show', '显示窗格', [
        c('label', { class: 'ribbon-check' }, [
          c('input', { type: 'checkbox', checked: o.value, onChange: () => { if (!disguiseDecoyActive.value) P(!o.value); } }),
          '导航窗格'
        ]),
        c('label', { class: 'ribbon-check' }, [
          c('input', { type: 'checkbox', checked: docShowRuler.value, onChange: () => { docShowRuler.value = !docShowRuler.value; } }),
          '标尺'
        ])
      ]),
      group('view-stealth', '界面选项', [
        c('label', { class: 'ribbon-check' }, [
          c('input', { type: 'checkbox', checked: !H.value, onChange: () => { H.value = !H.value; if (typeof zo === 'function') zo(); } }),
          '显示原阅读栏'
        ]),
        c('label', { class: 'ribbon-check' }, [
          c('input', { type: 'checkbox', checked: docStealthName.value, onChange: () => { docStealthName.value = !docStealthName.value; } }),
          '隐藏真实书名'
        ])
      ]),
      group('view-exit', '视图控制', [
        c('button', { type: 'button', class: 'ribbon-big-btn', onClick: Eo }, [icon('layout', 20), c('span', null, '更多设置')]),
        c('button', { type: 'button', class: 'ribbon-big-btn ribbon-exit-btn', onClick: toggleDocumentView }, [icon('eye', 20), c('span', null, '退出视图')])
      ])
    ];
  }

  const rulerTicks = [];
  for (let n = 1; n <= 34; n++) {
    rulerTicks.push(c('span', { key: n, class: n % 2 === 0 ? 'ruler-major' : 'ruler-minor' }, n % 2 === 0 ? String(n / 2) : ''));
  }

  return (R(), O('div', {
    class: ue(['document-ribbon', { 'ribbon-collapsed': docRibbonCollapsed.value }]),
    role: 'region',
    'aria-label': '伪装文档工具栏'
  }, [
    c('div', { class: 'ribbon-tabs', role: 'tablist' }, [
      c('button', {
        type: 'button', class: 'ribbon-file-tab', title: '打开偏好设置',
        onClick: Eo
      }, '文件'),
      ...tabs.map(([id, label]) => c('button', {
        key: id,
        type: 'button',
        role: 'tab',
        'aria-selected': String(docRibbonTab.value === id),
        class: ue(['ribbon-tab-btn', { 'ribbon-tab-current': docRibbonTab.value === id }]),
        onClick: () => {
          if (docRibbonTab.value === id && docRibbonCollapsed.value) docRibbonCollapsed.value = false;
          else docRibbonTab.value = id;
        },
        onDblclick: () => { docRibbonCollapsed.value = !docRibbonCollapsed.value; }
      }, label)),
      c('button', {
        type: 'button',
        class: 'ribbon-collapse-btn',
        title: docRibbonCollapsed.value ? '展开功能区' : '折叠功能区',
        'aria-label': docRibbonCollapsed.value ? '展开功能区' : '折叠功能区',
        onClick: () => { docRibbonCollapsed.value = !docRibbonCollapsed.value; }
      }, docRibbonCollapsed.value ? '⌄' : '⌃')
    ]),
    c('div', { class: 'ribbon-body-wrap' }, [
      c('div', { class: 'ribbon-panel', key: docRibbonTab.value }, panelGroups)
    ]),
    docShowRuler.value ? c('div', { class: 'document-ruler', 'aria-hidden': 'true' }, [
      c('div', { class: 'document-ruler-page' }, [
        c('span', { class: 'ruler-marker-left' }, '▾'),
        c('div', { class: 'ruler-ticks' }, rulerTicks),
        c('span', { class: 'ruler-marker-right' }, '▴')
      ])
    ]) : null
  ], -2));
}

function renderDisguiseDecoyBlocks(rawText) {
  const lines = String(rawText || '').replace(/\r\n?/g, '\n').split('\n');
  const nodes = [];
  let listBuf = [];
  const flushList = () => {
    if (!listBuf.length) return;
    nodes.push(c('ul', { key: 'ul-' + nodes.length, class: 'decoy-list' }, listBuf.map((item, idx) => c('li', { key: idx }, item))));
    listBuf = [];
  };
  for (let idx = 0; idx < lines.length; idx++) {
    const trimmed = lines[idx].trim();
    if (!trimmed) { flushList(); continue; }
    if (trimmed.startsWith('### ')) {
      flushList();
      nodes.push(c('h3', { key: 'h3-' + idx, class: 'decoy-h3' }, trimmed.slice(4)));
    } else if (trimmed.startsWith('## ')) {
      flushList();
      nodes.push(c('h2', { key: 'h2-' + idx, class: 'decoy-h2' }, trimmed.slice(3)));
    } else if (trimmed.startsWith('# ')) {
      flushList();
      nodes.push(c('h1', { key: 'h1-' + idx, class: 'decoy-h1' }, trimmed.slice(2)));
    } else if (/^[-*•]\s+/.test(trimmed)) {
      listBuf.push(trimmed.replace(/^[-*•]\s+/, ''));
    } else {
      flushList();
      nodes.push(c('p', { key: 'p-' + idx, class: 'decoy-para' }, trimmed));
    }
  }
  flushList();
  return nodes;
}

function renderDisguiseDecoySheet() {
  if (!disguiseDecoyActive.value) return ce('', true);
  const cfg = disguiseDecoyConfig.value;
  const isFeishu = docFormat.value.skin === 'feishu';
  return (R(), O('div', { class: ue(['disguise-decoy-sheet', { 'is-feishu': isFeishu }]) }, [
    c('article', { class: 'disguise-decoy-paper' }, [
      isFeishu ? c('div', { class: 'feishu-doc-header' }, [
        c('div', { class: 'feishu-doc-badges' }, [
          c('span', { class: 'feishu-doc-tag' }, '云文档'),
          c('span', { class: 'feishu-doc-meta-inline' }, cfg.meta || '产品与研发协作组 · 已同步')
        ]),
        c('h1', { class: 'decoy-doc-title' }, cfg.title || '工作复盘报告')
      ]) : c('header', { class: 'word-doc-header' }, [
        c('h1', { class: 'decoy-doc-title' }, cfg.title || '工作复盘报告'),
        cfg.meta ? c('p', { class: 'word-doc-meta' }, cfg.meta) : null
      ]),
      c('div', { class: 'decoy-doc-body' }, renderDisguiseDecoyBlocks(cfg.text))
    ])
  ], -2));
}

function renderDisguiseEditorModal() {
  if (!disguiseEditorOpen.value) return ce('', true);
  const cfg = disguiseDecoyConfig.value;
  const keyLabel = disguiseDecoyKeyLabel();
  return (R(), O('div', {
    class: 'legado-modal-mask disguise-editor-mask',
    onClick: e => { if (e.target === e.currentTarget) disguiseEditorOpen.value = false; }
  }, [
    c('div', { class: 'legado-modal-card disguise-editor-card', role: 'dialog', 'aria-label': '伪装模式与工作文本配置' }, [
      c('div', { class: 'legado-modal-head' }, [
        c('strong', null, '伪装模式 · 一键伪装工作文本设置'),
        c('button', { type: 'button', class: 'legado-btn ghost', onClick: () => { disguiseEditorOpen.value = false; } }, '关闭')
      ]),
      c('div', { class: 'disguise-editor-body' }, [
        c('div', { class: 'disguise-editor-row' }, [
          c('span', { class: 'disguise-editor-label' }, '伪装皮肤'),
          c('div', { class: 'disguise-skin-pills' }, [
            c('button', {
              type: 'button',
              class: ue(['legado-btn', docFormat.value.skin !== 'feishu' ? 'primary' : 'ghost']),
              onClick: () => setDisguiseSkin('word')
            }, 'Word 文档'),
            c('button', {
              type: 'button',
              class: ue(['legado-btn', docFormat.value.skin === 'feishu' ? 'primary' : 'ghost']),
              onClick: () => setDisguiseSkin('feishu')
            }, '飞书文档')
          ]),
          c('button', {
            type: 'button',
            class: 'legado-btn ghost',
            style: 'margin-left:auto',
            onClick: () => {
              disguiseEditorOpen.value = false;
              if (typeof openShortcutSettings === 'function') openShortcutSettings();
            }
          }, `修改伪装键（当前：${keyLabel}）`)
        ]),
        c('div', { class: 'disguise-editor-row' }, [
          c('span', { class: 'disguise-editor-label' }, '快速模板'),
          c('div', { class: 'disguise-skin-pills' }, disguiseDecoyTemplates.map(tpl => c('button', {
            key: tpl.id,
            type: 'button',
            class: ue(['legado-btn', cfg.templateId === tpl.id ? 'primary' : 'ghost']),
            onClick: () => {
              saveDisguiseDecoyConfig({ title: tpl.title, meta: tpl.meta, text: tpl.text, templateId: tpl.id });
              F('已套用模板「' + tpl.label + '」');
            }
          }, tpl.label)))
        ]),
        c('label', { class: 'disguise-field' }, [
          c('span', null, '伪装文档标题'),
          c('input', {
            type: 'text',
            class: 'legado-input',
            value: cfg.title,
            placeholder: '例如：2026 Q4 业务复盘与下阶段重点规划',
            onInput: e => saveDisguiseDecoyConfig({ title: e.target.value, templateId: 'custom' })
          })
        ]),
        c('label', { class: 'disguise-field' }, [
          c('span', null, '副标题 / 部门元信息'),
          c('input', {
            type: 'text',
            class: 'legado-input',
            value: cfg.meta,
            placeholder: '例如：产品研发部 · 更新于 刚刚',
            onInput: e => saveDisguiseDecoyConfig({ meta: e.target.value, templateId: 'custom' })
          })
        ]),
        c('label', { class: 'disguise-field' }, [
          c('span', null, '工作文本正文（支持 ## 标题 与 - 列表项）'),
          c('textarea', {
            class: 'disguise-textarea',
            rows: 10,
            value: cfg.text,
            placeholder: '粘贴你的周报、评审纪要或业务方案，按一键伪装键瞬间切换展示…',
            onInput: e => saveDisguiseDecoyConfig({ text: e.target.value, templateId: 'custom' })
          })
        ])
      ]),
      c('div', { class: 'disguise-editor-foot' }, [
        c('span', { class: 'disguise-editor-hint' }, `提示：随时按下「${keyLabel}」可瞬间切换工作文本，再按一次无损恢复原阅读位置。`),
        c('div', { class: 'disguise-skin-pills' }, [
          c('button', {
            type: 'button',
            class: 'legado-btn ghost',
            onClick: () => {
              disguiseEditorOpen.value = false;
              toggleDisguiseDecoy(true);
            }
          }, '立即预览伪装效果'),
          c('button', {
            type: 'button',
            class: 'legado-btn primary',
            onClick: () => { disguiseEditorOpen.value = false; F('伪装工作文本已保存'); }
          }, '保存并关闭')
        ])
      ])
    ])
  ], -2));
}

function appendDocumentViewSettings(host) {
  const card=document.createElement('section');
  card.className='document-view-settings';
  const curSkin = docFormat.value.skin === 'feishu' ? 'feishu' : 'word';
  const bindings = typeof shortcutBindings === 'function' ? shortcutBindings(t.value) : {};
  const docKeys = bindings.documentView || [];
  const decoyKeys = bindings.disguiseDecoy || [];
  card.innerHTML=`<div class="disguise-settings-head">
      <label class="interaction-toggle"><input type="checkbox" role="switch" data-doc-toggle aria-label="伪装模式"> 伪装模式（高仿真办公文档）</label>
      <div class="disguise-skin-switch" role="group" aria-label="伪装皮肤">
        <button type="button" data-skin="word" class="${curSkin==='word'?'active':''}">Word 文档</button>
        <button type="button" data-skin="feishu" class="${curSkin==='feishu'?'active':''}">飞书文档</button>
      </div>
    </div>
    <p class="preference-intro">将阅读器伪装为 Word 或飞书云文档界面；支持「一键伪装」瞬间切换为自定义工作文本，再按一次毫秒级恢复原阅读位置。</p>
    <div class="disguise-decoy-row">
      <label class="disguise-key-box">一键伪装快捷键
        <input type="text" readonly data-decoy-key aria-label="一键伪装快捷键" value="${decoyKeys.join(' / ') || '未设置'}">
      </label>
      <button type="button" data-clear-decoy>清除</button>
      <button type="button" data-edit-decoy>编辑伪装工作文本…</button>
      <button type="button" data-try-decoy>${disguiseDecoyActive.value ? '恢复阅读' : '立即试看伪装'}</button>
    </div>
    <p class="document-view-key"></p>`;
  const input=card.querySelector('[data-doc-toggle]');
  input.checked=t.value.documentView===true;
  input.onchange=()=>Yi({documentView:input.checked});
  const skinBtns=[...card.querySelectorAll('[data-skin]')];
  for (const btn of skinBtns) {
    btn.onclick=()=>{
      setDisguiseSkin(btn.dataset.skin);
      for (const b of skinBtns) b.classList.toggle('active', b.dataset.skin===docFormat.value.skin);
    };
  }
  const keyInput=card.querySelector('[data-decoy-key]');
  const statusEl=card.querySelector('.document-view-key');
  const syncKeyHint=()=>{
    const dKeys = (typeof shortcutBindings==='function' ? shortcutBindings(t.value).documentView : docKeys) || [];
    const decKeys = (typeof shortcutBindings==='function' ? shortcutBindings(t.value).disguiseDecoy : decoyKeys) || [];
    keyInput.value = decKeys.join(' / ') || '未设置';
    statusEl.textContent = `切换伪装模式：${dKeys.join(' / ') || '未设置'}（Esc 退出） · 一键伪装工作文本：${decKeys.join(' / ') || '未设置'}`;
  };
  syncKeyHint();
  keyInput.onfocus=()=>{ if (typeof shortcutCapture!=='undefined') shortcutCapture=keyInput; Ko(true); keyInput.value='按下组合键…'; };
  keyInput.onblur=()=>{ if (typeof endShortcutCapture==='function') endShortcutCapture(); syncKeyHint(); };
  keyInput.onkeydown=event=>{
    if (event.key==='Tab') return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key==='Escape') { keyInput.blur(); return; }
    const combo = typeof shortcutFromEvent==='function' ? shortcutFromEvent(event) : '';
    if (!combo) return;
    const allB = shortcutBindings(t.value);
    const conflict = shortcutActions.find(([other])=>other!=='disguiseDecoy' && allB[other].includes(combo));
    if (conflict || normalizedBossKey(t.value.bossKey)===combo) {
      statusEl.textContent = combo + ' 已被「' + (conflict?.[1] || '收起或呼出窗口') + '」占用';
      return;
    }
    Yi({ shortcuts: { ...t.value.shortcuts, disguiseDecoy: [combo] } });
    keyInput.blur();
    syncKeyHint();
    F('已将一键伪装快捷键设为 ' + combo);
  };
  card.querySelector('[data-clear-decoy]').onclick=()=>{
    Yi({ shortcuts: { ...t.value.shortcuts, disguiseDecoy: [] } });
    syncKeyHint();
  };
  card.querySelector('[data-edit-decoy]').onclick=()=>{ p.value=false; openDisguiseEditor(); };
  card.querySelector('[data-try-decoy]').onclick=()=>{ p.value=false; toggleDisguiseDecoy(); };
  host.append(card);
}

// Capture before Vue applies the new page width and restore against the same paragraph.
xn(()=>t.value.documentView===true,()=>{
  const box=b.value, book=s.value, section=infCurrent();
  if (!box || !section || disguiseDecoyActive.value) return;
  v10CancelTurn();
  previousScreen=null;
  documentLayoutPending=true;
  const top=box.getBoundingClientRect().top;
  const candidates=readerPageTurnParagraphs(section,top,top+box.clientHeight);
  candidates.push(...section.querySelectorAll('h1,h3,h4,li,pre,img'));
  let anchor=section, bounds=null;
  for (const node of candidates) {
    const rect=node.getBoundingClientRect();
    if (rect.height<=0 || rect.bottom<=top+1 || rect.top>=top+box.clientHeight) continue;
    if (bounds && Math.max(rect.top,top)>=Math.max(bounds.top,top)) continue;
    anchor=node;
    bounds=rect;
  }
  bounds??=section.getBoundingClientRect();
  const fraction=(top-bounds.top)/Math.max(1,bounds.height);
  const epoch=++infEpoch;
  infBusy=true;
  Pt(()=>{
    documentLayoutPending=false;
    if (epoch!==infEpoch || s.value!==book || b.value!==box || !anchor.isConnected) {
      if (epoch===infEpoch) infRelease();
      return;
    }
    clearReaderPageTail(box);
    const next=anchor.getBoundingClientRect();
    const offset=fraction<0?top-bounds.top:next.height*Math.min(1,fraction);
    box.scrollTop=infTop(anchor)+offset;
    Zn();
    infRelease();
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      if (epoch===infEpoch && s.value===book) No();
    }));
    v11ScheduleEdges();
  });
});
