let suiteFontRecords=[];
let suiteToolbar;try{suiteToolbar=JSON.parse(localStorage.getItem('xiyue_toolbar_v9'))||{}}catch{suiteToolbar={}}const suiteHidden=['书签与标注','文本处理','连续滚动','点击功能','点击区域设置','翻页优化'];let suitePanel=null,suiteHost=null,suiteEmbedded=null;
const suiteToolbarStyle = document.createElement('style');
document.head.append(suiteToolbarStyle);
function suiteToolbarApply() {
  suiteToolbarStyle.textContent=toolbarItems.map(id=>{
    const preference=suiteToolbar[id];
    const hidden=id!=='阅读设置' && (preference?.hidden ?? suiteHidden.includes(id));
    const order=Number.isInteger(preference?.order) ? preference.order : 0;
    return '.toolbar-right > [data-suite-id="'+CSS.escape(id)+'"]{order:'+order+';'+(hidden?'display:none!important;':'')+'}';
  }).join('');
}
function suiteSaveToolbar() {
  suiteToolbar=migrateToolbarLabels(suiteToolbar);
  localStorage.setItem('xiyue_toolbar_v9',JSON.stringify(suiteToolbar));
  suiteToolbarApply();
}
async function suiteFontGroup(panel){const grid=panel.querySelector('.font-grid');if(!grid||panel.querySelector('.suite-fonts'))return;const box=document.createElement('div');box.className='suite-fonts';box.style.cssText='margin-top:12px;padding:12px;border:1px solid #8884;border-radius:10px';box.innerHTML='<label style="display:block">字体库（含导入字体）<select aria-label="统一字体选择" style="display:block;width:100%;margin:8px 0;padding:8px"></select></label><label>导入字体文件 <input type="file" accept=".ttf,.otf,.woff,.woff2" aria-label="导入外部字体"></label><button data-remove>移除选中的外部字体</button><p role="status"></p>';grid.after(box);const select=box.querySelector('select'),status=box.querySelector('[role=status]');async function draw(){const records=await extFontStore('getAll');suiteFontRecords=records;select.replaceChildren();for(const [id,font] of Object.entries(yi)){const option=document.createElement('option');option.value='builtin:'+id;option.textContent=font.name;select.append(option)}for(const record of records){const option=document.createElement('option');option.value='external:'+record.id;option.textContent='导入 · '+record.name;select.append(option)}const active=localStorage.getItem('xiyue_active_external_font');select.value=active?'external:'+active:'builtin:'+t.value.fontFamily;box.dataset.active=select.value;return records}select.onchange=async()=>{try{if(select.value.startsWith('builtin:')){await extFontApply(null);Yi({fontFamily:select.value.slice(8)})}else{const records=await extFontStore('getAll'),record=records.find(r=>r.id===select.value.slice(9));if(record)await extFontApply(record)}await draw();status.textContent='已应用'}catch(e){status.textContent=e.message}};box.querySelector('input').onchange=async event=>{try{const file=event.target.files[0];if(!file)return;if(!/\.(ttf|otf|woff2?)$/i.test(file.name)||file.size>50*1024*1024)throw Error('请选择小于50MB的支持字体');const record={id:crypto.randomUUID().replace(/-/g,''),name:file.name,bytes:await file.arrayBuffer()};const face=new FontFace('XiyueExternal_'+record.id,record.bytes);await face.load();await extFontStore('put',record);await extFontApply(record);await draw();status.textContent='已导入并选用 '+file.name}catch(e){status.textContent='导入失败：'+e.message}};box.querySelector('[data-remove]').onclick=async()=>{try{if(!select.value.startsWith('external:'))return;const id=select.value.slice(9);if(localStorage.getItem('xiyue_active_external_font')===id){await extFontApply(null);Yi({fontFamily:'yahei'})}await extFontStore('delete',id);await draw()}catch(e){status.textContent=e.message}};try{await draw()}catch(e){status.textContent=e.message}}
function suiteRefreshFont(){const box=document.querySelector('.suite-fonts');if(!box)return;const active=localStorage.getItem('xiyue_active_external_font'),value=active?'external:'+active:'builtin:'+t.value.fontFamily;const select=box.querySelector('select');if([...select.options].some(o=>o.value===value))select.value=value;box.dataset.active=select.value;const status=box.querySelector('[role=status]'),text='当前字体：'+(select.selectedOptions[0]?.textContent||'自定义');if(status.textContent!==text)status.textContent=text;const installed=document.querySelector('.settings-panel .custom-font-select');if(installed){for(const record of suiteFontRecords){const family='XiyueExternal_'+record.id;if(![...installed.options].some(o=>o.value===family)){const opt=document.createElement('option');opt.value=family;opt.textContent='导入 · '+record.name;installed.append(opt)}}if(t.value.customFont?.startsWith('XiyueExternal_'))installed.value=t.value.customFont;if(!installed.dataset.suite){installed.dataset.suite='1';installed.addEventListener('change',async event=>{if(installed.value.startsWith('XiyueExternal_')){event.stopImmediatePropagation();const record=suiteFontRecords.find(r=>'XiyueExternal_'+r.id===installed.value);if(record)await extFontApply(record);suiteRefreshFont();v12SyncOptimization()}},true)}}}
function suiteCloseEmbedded(){
  const dialog=suiteEmbedded;
  suiteEmbedded=null;
  if(!dialog)return;
  const cleanup=dialog.onclose;
  dialog.onclose=null;
  dialog.removeAttribute('open');
  if(cleanup)cleanup.call(dialog);
}
function suiteTab(name){
  endShortcutCapture();
  if(!suitePanel?.isConnected)return;
  suiteCloseEmbedded();
  suiteHost.replaceChildren();
  suiteHost.dataset.page=name;
  suiteHost.scrollTop=0;
  for(const body of suitePanel.querySelectorAll(':scope > .panel-body'))body.style.display='none';
  suiteHost.hidden=false;
  animateReaderSettingsPage(suiteHost);
  for(const button of suitePanel.querySelectorAll('.panel-tabs button'))button.classList.remove('active');
  suitePanel.querySelector('[data-suite-tab="'+name+'"]')?.classList.add('active');
if(name==='toolbar'){showToolbarSettings(suiteHost);return}
if(name==='interaction'){const title=document.createElement('h3');title.textContent='阅读交互';suiteHost.append(title);for(const [label,ref,key] of [['连续滚动',infEnabled,'xiyue_infinite_enabled'],['页面点击功能',infClicks,'xiyue_clicks_enabled']]){const row=document.createElement('label');row.className='interaction-toggle';const input=document.createElement('input');input.type='checkbox';input.checked=ref.value;input.setAttribute('aria-label',label);input.onchange=()=>{if(ref===infEnabled)infToggle();else infToggleClicks()};row.append(input,document.createTextNode(' '+label));suiteHost.append(row)}{const row=document.createElement('label');row.className='interaction-toggle';const input=document.createElement('input');input.type='checkbox';input.checked=t.value.topProgressBar!==false;input.setAttribute('aria-label','显示顶部进度条');input.onchange=()=>Yi({topProgressBar:input.checked});row.append(input,document.createTextNode(' 显示顶部阅读进度条'));suiteHost.append(row)}{const row=document.createElement('label');row.className='interaction-toggle';const input=document.createElement('input');input.type='checkbox';input.checked=t.value.closeToTray===true;input.setAttribute('aria-label','关闭按钮最小化到托盘');const textWrap=document.createElement('span');const mainText=document.createElement('span');mainText.textContent='关闭按钮最小化到托盘';const subText=document.createElement('small');subText.style.cssText='display:block;font-size:12px;opacity:.72;margin-top:2px';const syncHint=()=>{subText.textContent=input.checked?'开启：点击右上角关闭按钮将隐藏到系统托盘（右键托盘选择「退出不准时阅读」彻底退出）':'关闭：点击右上角关闭按钮将直接退出阅读器'};syncHint();input.onchange=()=>{Yi({closeToTray:input.checked});syncHint()};textWrap.append(mainText,subText);row.append(input,textWrap);suiteHost.append(row)}appendDocumentViewSettings(suiteHost);appendBookPageSettings(suiteHost);if(typeof appendHomeDisplaySettings==='function')appendHomeDisplaySettings(suiteHost);if(typeof appendWindowSizeSettings==='function')appendWindowSizeSettings(suiteHost);appendBookOpeningSettings(suiteHost);appendReaderInformationSettings(suiteHost);const grid=document.createElement('div');grid.className='interaction-zones';infZones.value.forEach((action,index)=>{const label=document.createElement('label');label.textContent=['左上','上中','右上','左中','正中','右中','左下','下中','右下'][index];const select=document.createElement('select');select.style.cssText='display:block;width:100%;margin-top:8px';for(const [value,name] of infActions){const opt=document.createElement('option');opt.value=value;opt.textContent=name;select.append(opt)}select.value=action;select.onchange=e=>infSetZone(index,e);label.append(select);grid.append(label)});suiteHost.append(grid);appendSidebarSettings(suiteHost);return}
if(name==='theme'){showThemeSettings(suiteHost);return}
if(name==='profiles'){showProfileSettings(suiteHost);return}
if(name==='shortcuts'){showShortcutSettings(suiteHost);return}
if(name==='ebooks'){showEbookStorageSettings(suiteHost);return}
if(name==='lansync'){if(typeof showLanSyncSettingsTab==='function')showLanSyncSettingsTab(suiteHost);return}
if(name==='updates'){showUpdaterSettings(suiteHost);return}
if(name==='processing')advOpen(suiteHost);else if(name==='annotations')annOpen(suiteHost);
suiteEmbedded=suiteHost.querySelector('.suite-embedded');
if(!suiteEmbedded)suiteHost.textContent=name==='processing'?'打开 TXT 或在线书籍后可以调整文本处理与净化规则。':'打开书籍后可以查看本书标注。';
}
const suiteStyle=document.createElement('style');suiteStyle.textContent='.settings-panel.suite-panel{width:min(1100px,96vw)!important;max-width:96vw!important}.suite-panel .panel-tabs{flex-wrap:wrap;gap:4px}.suite-panel .panel-tabs button{font:inherit;color:inherit;cursor:pointer;background:transparent;border:0;padding:9px 12px;border-radius:9px}.suite-panel .panel-tabs button.active{background:#8882;font-weight:700}.suite-panel .panel-tabs button:hover{background:#8881}.suite-host{padding:20px;overflow:auto;flex:1;min-height:0}.suite-host[hidden]{display:none}.suite-toolbar-row{display:flex;gap:8px;align-items:center;padding:12px;border-bottom:1px solid #8883}.suite-toolbar-row label{flex:1}.suite-host button,.suite-host select,.suite-fonts select,.suite-fonts button{font:inherit;background:transparent;color:inherit;border:1px solid #8885;border-radius:7px;padding:7px}.suite-host .adv-head,.suite-host .ann-editor{margin-top:0}.suite-embedded{box-shadow:none!important}';document.head.append(suiteStyle);
function suiteObserve(){refreshReaderIcons();const panel=document.querySelector('.settings-panel');if(!panel){if(suitePanel){suiteCloseEmbedded();suitePanel=null;suiteHost=null}return}if(!panel.dataset.suite){suiteCloseEmbedded();panel.dataset.suite='1';panel.classList.add('suite-panel');suitePanel=panel;suiteHost=document.createElement('div');suiteHost.className='suite-host';suiteHost.hidden=true;panel.insertBefore(suiteHost,panel.querySelector(':scope > .panel-footer'));const tabs=panel.querySelector('.panel-tabs');for(const original of tabs.children){original.addEventListener('click',()=>{endShortcutCapture();suiteCloseEmbedded();original.classList.add('active');suiteHost.hidden=true;for(const body of panel.querySelectorAll(':scope > .panel-body'))body.style.display='';for(const b of tabs.querySelectorAll('[data-suite-tab]'))b.classList.remove('active')})}for(const [id,label] of [['processing','文本处理'],['annotations','标注管理'],['interaction','阅读交互'],['toolbar','工具栏'],['theme','主题'],['profiles','配置'],['shortcuts','快捷键'],['ebooks','电子书'],['lansync','局域网同步'],['updates','检查更新']]){const button=document.createElement('button');button.className='ptab';button.dataset.suiteTab=id;button.textContent=label;button.onclick=()=>suiteTab(id);tabs.append(button)}decorateSettings(panel);
const customTheme=document.createElement('button');
customTheme.className='theme-edit-link';
customTheme.textContent='自定义配色…';
customTheme.onclick=()=>tabs.querySelector('[data-suite-tab=theme]').click();
function attachThemeEntry(){
  const grid=panel.querySelector('.theme-grid');
  if(grid&&!customTheme.isConnected)grid.after(customTheme);
}
for(const original of tabs.children){
  if(!original.dataset.suiteTab)original.addEventListener('click',()=>Pt(()=>{
    attachThemeEntry();
    const body=panel.querySelector(':scope > .panel-body');
    if(body)animateReaderSettingsPage(body);
  }));
}
attachThemeEntry();
panel.dataset.ready='true';
}suiteFontGroup(panel);suiteRefreshFont();v12SyncOptimization()}
let suitePending=false;const suiteObserver=new MutationObserver(()=>{if(suitePending)return;suitePending=true;setTimeout(()=>{suitePending=false;suiteObserve()},50)});suiteObserver.observe(document.body,{childList:true,subtree:true});xn(()=>[t.value.fontFamily,t.value.customFont],suiteRefreshFont);setTimeout(suiteObserve,100);
