const shortcutActions = [
  ['up','上一屏',['Shift+Space','Alt+ArrowUp'],()=>v10Turn(-1),true],
  ['down','下一屏',['Space','Alt+ArrowDown'],()=>v10Turn(1),true],
  ['previous','上一章',['ArrowLeft','PageUp'],()=>{if(typeof bookPageMode!=='undefined'&&bookPageMode.value)bookPageStep(-1);else Qi()},true],
  ['next','下一章',['ArrowRight','PageDown'],()=>{if(typeof bookPageMode!=='undefined'&&bookPageMode.value)bookPageStep(1);else Jn()},true],
  ['open','打开文件',['Ctrl+O'],()=>Be()],
  ['toc','显示或隐藏目录',['F'],()=>P(!o.value)],
  ['theme','切换内置主题',['O'],()=>_o()],
  ['larger','放大字号',['Ctrl+=','Ctrl+Shift+=','Ctrl+Add'],()=>Ji(1)],
  ['smaller','缩小字号',['Ctrl+-'],()=>Ji(-1)],
  ['settings','打开或关闭设置',[],()=>Eo()],
  ['toolbar','显示或隐藏工具栏',[],()=>{H.value=!H.value;if(!H.value&&t.value.autoHideToolbar)Bs()},true],
  ['bookPage','切换书页模式',[],toggleBookPageMode,true],
  ['documentView','切换伪装模式',['Ctrl+Shift+F8'],toggleDocumentView,true],
  ['disguiseDecoy','一键伪装（切工作内容）',['F8'],()=>toggleDisguiseDecoy(),false],
  ['auto','开始或暂停自动滚动',[],()=>Lo(),true]
];
const shortcutKeyPattern = /^(?:Ctrl\+)?(?:Alt\+)?(?:Shift\+)?(?:[A-Z0-9=\-;,./'\x60\[\]\\]|F(?:[1-9]|1[0-9]|2[0-4])|Space|Arrow(?:Left|Right|Up|Down)|PageUp|PageDown|Home|End|Insert|Delete|Add)$/;
let shortcutCapture = null;

function shortcutFromEvent(event) {
  if (event.metaKey || event.isComposing || event.getModifierState('AltGraph')) return '';
  let key = event.key === ' ' ? 'Space' : event.key;
  if (key === '+') key = event.code === 'NumpadAdd' ? 'Add' : '=';
  if (key.length === 1) key = key.toUpperCase();
  const combo = [event.ctrlKey&&'Ctrl',event.altKey&&'Alt',event.shiftKey&&'Shift',key].filter(Boolean).join('+');
  return shortcutKeyPattern.test(combo) ? combo : '';
}

function normalizedBossKey(value) {
  if (typeof value !== 'string' || value === 'off') return '';
  const parts = value.split('+');
  const key = parts.pop();
  return ['Ctrl','Alt','Shift'].filter(mod=>parts.some(part=>part.toLowerCase()===mod.toLowerCase())).concat(key).join('+');
}

function shortcutBindings(settings) {
  const boss = normalizedBossKey(settings.bossKey);
  const assigned=new Set(Object.values(settings.shortcuts || {}).filter(Array.isArray).flat());
  return Object.fromEntries(shortcutActions.map(([id,,defaults])=>[
    id, Array.isArray(settings.shortcuts?.[id]) ? settings.shortcuts[id] : defaults.filter(key=>key!==boss&&!assigned.has(key))
  ]));
}

function runReaderShortcut(event) {
  if (event.defaultPrevented || event.isComposing || event.target?.closest?.('input,select,textarea,[contenteditable=true]')) return false;
  if (document.querySelector('dialog:modal') || te.value) return false;
  if ((event.key===' ' || event.key==='Enter') && event.target?.closest?.('button,summary')) return false;
  const combo = shortcutFromEvent(event);
  const bindings = shortcutBindings(t.value);
  const action = shortcutActions.find(([id])=>bindings[id].includes(combo));
  if (!action || (p.value && action[0]!=='settings') || (action[4] && !s.value)) return false;
  event.preventDefault();
  if (event.repeat && ['open','toc','theme','toolbar','settings','auto','bookPage','documentView','disguiseDecoy'].includes(action[0])) return true;
  if (action[4] && action[0]!=='auto' && k.value) tt();
  action[3]();
  return true;
}

function openShortcutSettings() {
  v.value=false;
  dn('read');
  Pt(()=>suitePanel?.querySelector('[data-suite-tab=shortcuts]')?.click());
}

function endShortcutCapture() {
  if (!shortcutCapture) return;
  shortcutCapture = null;
  Ko(false);
}

function showShortcutSettings(host) {
  host.innerHTML = `<p class="preference-intro">点快捷键框后按下组合键。Esc 用于退出录入或关闭当前面板。</p>
    <h3 class="shortcut-section">翻屏与翻章</h3><div class="shortcut-list" data-screen></div>
    <h3 class="shortcut-section">阅读与窗口</h3><div class="shortcut-list" data-other></div>
    <div class="preference-actions"><button data-reset>恢复默认快捷键</button></div>
    <p role="status" class="preference-status"></p>`;
  const screenList = host.querySelector('[data-screen]');
  const otherList = host.querySelector('[data-other]');
  const status = host.querySelector('[role=status]');
  const bindings = shortcutBindings(t.value);
  function row(id,label,keys) {
    const element = document.createElement('div');
    element.className='shortcut-setting';
    const name = document.createElement('span');
    name.textContent=label;
    const field = document.createElement('input');
    field.readOnly=true;
    field.setAttribute('aria-label',label+'快捷键');
    const off = document.createElement('button');
    off.textContent='清除';
    off.setAttribute('aria-label','清除'+label+'快捷键');
    function update() {field.value=keys.join(' / ') || '未设置';off.disabled=!keys.length}
    function save(nextKeys) {
      keys = nextKeys;
      if (id==='boss') Yi({bossKey:keys[0]?.replace(/^(?:(Ctrl|Alt|Shift)\+)+/, part=>part.toLowerCase()) || 'off'});
      else {bindings[id]=keys;Yi({shortcuts:{...t.value.shortcuts,[id]:keys}})}
      update();
    }
    field.onfocus=()=>{shortcutCapture=field;Ko(true);field.value='按下组合键…'};
    field.onblur=()=>{endShortcutCapture();update()};
    field.onkeydown=event=>{
      if (event.key==='Tab') return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key==='Escape') {field.blur();return}
      const combo=shortcutFromEvent(event);
      if (!combo) return;
      if (id==='boss' && !/^(?:(?:Ctrl|Alt|Shift)\+)+(?:[A-Z0-9]|F\d+)$|^F\d+$/.test(combo)) {
        status.textContent='托盘快捷键可使用 F1–F24，或用 Ctrl、Alt、Shift 搭配字母、数字及功能键。';
        return;
      }
      const conflict=shortcutActions.find(([other])=>other!==id && bindings[other].includes(combo));
      if (conflict || (id!=='boss' && normalizedBossKey(t.value.bossKey)===combo)) {
        status.textContent=combo+' 已用于「'+(conflict?.[1] || '收起或呼出窗口')+'」。';
        return;
      }
      save([combo]);
      field.blur();
      status.textContent='已保存 '+label+' · '+combo;
    };
    off.onclick=()=>{save([]);status.textContent='已清除 '+label};
    update();
    element.append(name,field,off);
    (['up','down','previous','next'].includes(id)?screenList:otherList).append(element);
  }
  for (const [id,label] of shortcutActions) row(id,label,bindings[id]);
  const boss=normalizedBossKey(t.value.bossKey);
  row('boss','收起或呼出窗口',boss ? [boss] : []);
  host.querySelector('[data-reset]').onclick=()=>{
    Yi({shortcuts:{},bossKey:vi.bossKey});
    showShortcutSettings(host);
    host.querySelector('[role=status]').textContent='已恢复默认快捷键。';
  };
}
