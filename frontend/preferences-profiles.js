const profileStorageKey = 'xiyue_reader_profiles_v14';
const profileActiveKey = 'xiyue_reader_profile_last_v14';

function validateProfileSettings(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('配置缺少阅读设置。');
  const settings = {...vi};
  const numbers = {
    fontSize:[10,96],lineHeight:[1,4],letterSpacing:[0,20],paragraphGap:[0,100],
    textIndent:[0,12],autoScrollSpeed:[1,5000],pageSideMargin:[0,150],pageTurnDuration:[120,700]
  };
  for (const [key,[min,max]] of Object.entries(numbers)) {
    if (typeof input[key]==='number' && Number.isFinite(input[key])) settings[key]=Math.max(min,Math.min(max,input[key]));
  }
  for (const key of ['autoHideToolbar','resumeLastRead','pageTurnOptimization','documentView']) {
    if (typeof input[key]==='boolean') settings[key]=input[key];
  }
  if (Object.hasOwn(cs,input.theme)) settings.theme=input.theme;
  if (Object.hasOwn(yi,input.fontFamily)) settings.fontFamily=input.fontFamily;
  if (typeof input.customFont==='string' && input.customFont.length<=180) settings.customFont=input.customFont;
  if (hexColor(input.textColor)) settings.textColor=input.textColor;
  if (['left','justify'].includes(input.textAlign)) settings.textAlign=input.textAlign;
  if (['scroll','page'].includes(input.mode)) settings.mode=input.mode;
  if (input.pageWidth==='auto' || (Number.isFinite(input.pageWidth) && input.pageWidth>=320 && input.pageWidth<=5000)) settings.pageWidth=input.pageWidth;
  if (Hl.some(encoding=>encoding.value===input.defaultEncoding)) settings.defaultEncoding=input.defaultEncoding;
  if (['none','smooth','fade','waterfall','horizontal','horizontal-reverse','ripple','slide'].includes(input.pageTurnEffect)) settings.pageTurnEffect=input.pageTurnEffect;
  if (input.customTheme) {
    settings.customTheme=validPalette(input.customTheme);
    if (!settings.customTheme) throw Error('自定义主题含有无效色值。');
  }
  const background=validateReaderBackground(input.readerBackground);
  if (background) settings.readerBackground=background;
  if (Array.isArray(input.sidebarTabs)) settings.sidebarTabs=sidebarVisibleTabs(input.sidebarTabs).map(([id])=>id);
  if (input.readerInformation) settings.readerInformation=validateReaderInformation(input.readerInformation);
  if (input.bossKey==='off' || shortcutKeyPattern.test(normalizedBossKey(input.bossKey))) settings.bossKey=input.bossKey;
  settings.shortcuts={};
  for (const [id] of shortcutActions) {
    const keys=input.shortcuts?.[id];
    if (Array.isArray(keys) && keys.length<=3 && keys.every(key=>typeof key==='string' && shortcutKeyPattern.test(key))) {
      settings.shortcuts[id]=[...new Set(keys)];
    }
  }
  const reserved=new Set([normalizedBossKey(settings.bossKey)]);
  for (const [id,keys] of Object.entries(shortcutBindings(settings))) {
    for (const key of keys) {
      if (reserved.has(key)) throw Error('快捷键 '+key+' 在配置中重复。');
      reserved.add(key);
    }
  }
  return settings;
}

function validateReaderProfile(input) {
  if (input?.format!=='xiyue-reader-profile' || input.version!==1) throw Error('请选择阅读器导出的配置 JSON。');
  const name=typeof input.name==='string' ? input.name.trim().slice(0,48) : '';
  if (!name) throw Error('配置缺少名称。');
  const settings=validateProfileSettings(input.settings);
  const toolbar=Object.fromEntries(Object.entries(input.toolbar || {}).filter(([id,pref])=>
    id.length<=100 && pref && typeof pref.hidden==='boolean' && (pref.order===undefined || Number.isInteger(pref.order))
  ).map(([id,pref])=>[id,{hidden:pref.hidden,order:Math.max(0,Math.min(100,pref.order ?? 0))}]));
  const source=input.interaction;
  const zones=source?.zones;
  const interaction={
    continuous:source?.continuous!==false,
    clicks:source?.clicks!==false,
    bookProgress:source?.bookProgress!==false,
    zones:Array.isArray(zones) && zones.length===9 && zones.every(zone=>infActions.some(([id])=>id===zone))
      ? [...zones] : ['up','up','up','up','toolbar','down','down','down','down']
  };
  const externalFont=typeof input.externalFont==='string' ? input.externalFont.slice(0,255) : '';
  return {format:input.format,version:1,name,settings,toolbar,interaction,externalFont};
}

async function captureReaderProfile(name) {
  const settings={...t.value};
  let externalFont='';
  if (settings.fontFamily==='custom' && settings.customFont.startsWith('XiyueExternal_')) {
    const records=await extFontStore('getAll');
    externalFont=records.find(record=>'XiyueExternal_'+record.id===settings.customFont)?.name || '';
  }
  return validateReaderProfile({
    format:'xiyue-reader-profile',version:1,name,settings,toolbar:suiteToolbar,externalFont,
    interaction:{continuous:infEnabled.value,clicks:infClicks.value,bookProgress:infBook.value,zones:infZones.value}
  });
}

async function exportReaderProfile(profile) {
  const {id,...data}=profile;
  const background=data.settings.readerBackground;
  if (background) {
    const image=await readerImageStore('get',background.id);
    if (validEmbeddedReaderImage(image)) data.backgroundImage=image;
  }
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  const link=document.createElement('a');
  link.href=url;
  link.download=data.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_')+'.xiyue.json';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),5000);
}

async function applyReaderProfile(profile) {
  const settings={...profile.settings};
  let fontFallback=false;
  const external=settings.fontFamily==='custom' && /^XiyueExternal_[\w]+$/.test(settings.customFont);
  if (external) {
    try {
      const records=await extFontStore('getAll');
      const matchingNames=records.filter(record=>record.name===profile.externalFont);
      const found=records.find(record=>'XiyueExternal_'+record.id===settings.customFont) ||
        (matchingNames.length===1 ? matchingNames[0] : null);
      if (!found) throw Error('Missing font');
      await extFontApply(found);
      settings.customFont='XiyueExternal_'+found.id;
    } catch {
      fontFallback=true;
      settings.fontFamily=vi.fontFamily;
      settings.customFont='';
      await extFontApply(null);
    }
  } else await extFontApply(null);
  v10CancelTurn();
  t.value=settings;
  ts(t.value);
  suiteToolbar={...profile.toolbar};
  suiteSaveToolbar();
  const interaction=profile.interaction;
  if (infEnabled.value!==interaction.continuous) infToggle();
  if (infClicks.value!==interaction.clicks) infToggleClicks();
  if (infBook.value!==interaction.bookProgress) infScope();
  infZones.value=[...interaction.zones];
  localStorage.setItem('xiyue_click_zones',JSON.stringify(infZones.value));
  localStorage.setItem(profileActiveKey,profile.id);
  return fontFallback;
}

function showProfileSettings(host) {
  let profiles=[];
  try {const saved=JSON.parse(localStorage.getItem(profileStorageKey)); if (Array.isArray(saved)) profiles=saved} catch {}
  host.innerHTML=`<p class="preference-intro">把当前排版、主题、工具栏、点击区域和快捷键保存为一套配置，可随时切换。</p>
    <div class="profile-block">
      <label class="preference-label">已保存的配置 <select data-profiles aria-label="已保存的配置"></select></label>
      <div class="preference-actions"><button data-switch class="pref-primary">应用所选配置</button><button data-export>导出所选</button><button data-delete>删除所选</button></div>
    </div>
    <div class="profile-block">
      <label class="preference-label">新配置名称 <input data-name maxlength="48" placeholder="例如 夜间阅读" aria-label="新配置名称"></label>
      <div class="preference-actions"><button data-save>保存当前配置</button><button data-export-current>导出当前配置</button><button data-import>导入配置</button></div>
      <input data-file type="file" accept=".json,application/json" hidden aria-label="配置 JSON 文件">
      <p class="preference-intro">导入后可从列表应用。外部字体文件单独存放。</p>
    </div><p class="preference-status" role="status"></p>`;
  const select=host.querySelector('[data-profiles]');
  const name=host.querySelector('[data-name]');
  const fileInput=host.querySelector('[data-file]');
  const status=host.querySelector('[role=status]');
  const selected=()=>profiles.find(profile=>profile.id===select.value);
  const saveList=()=>localStorage.setItem(profileStorageKey,JSON.stringify(profiles));
  let busy=false;
  function draw(id) {
    const active=localStorage.getItem(profileActiveKey);
    select.replaceChildren(new Option(profiles.length?'选择配置':'暂无保存的配置',''));
    for (const profile of profiles) select.add(new Option(profile.name+(profile.id===active?' · 上次应用':''),profile.id));
    select.value=id || '';
    updateButtons();
  }
  function updateButtons() {
    for (const button of host.querySelectorAll('button')) button.disabled=busy;
    for (const button of host.querySelectorAll('[data-switch],[data-export],[data-delete]')) button.disabled=busy || !selected();
  }
  function add(profile) {
    const saved={...profile,id:crypto.randomUUID()};
    profiles=[...profiles,saved];
    saveList();
    draw(saved.id);
    return saved;
  }
  function action(selector, work) {
    host.querySelector(selector).onclick=async()=>{
      if (busy) return;
      try {await work()} catch(error) {status.textContent=error.message}
    };
  }
  select.onchange=updateButtons;
  action('[data-save]',async()=>{
    const profile=add(await captureReaderProfile(name.value));
    status.textContent='已保存 '+profile.name;
    name.value='';
  });
  action('[data-switch]',async()=>{
    const profile=selected();
    if (!profile) return;
    busy=true;
    updateButtons();
    try {
      const fallback=await applyReaderProfile({...validateReaderProfile(profile),id:profile.id});
      draw(profile.id);
      status.textContent='已应用 '+profile.name+(fallback?'。本机字体库缺少配置中的外部字体，已使用默认字体。':'');
    } finally {busy=false;updateButtons()}
  });
  action('[data-delete]',async()=>{
    const profile=selected();
    if (!profile || !(await x('删除配置「'+profile.name+'」？','删除配置'))) return;
    profiles=profiles.filter(item=>item.id!==profile.id);
    saveList();
    if (localStorage.getItem(profileActiveKey)===profile.id) localStorage.removeItem(profileActiveKey);
    draw('');
    status.textContent='已删除 '+profile.name;
  });
  action('[data-export]',()=>exportReaderProfile(validateReaderProfile(selected())));
  action('[data-export-current]',async()=>exportReaderProfile(await captureReaderProfile(name.value.trim() || '当前阅读配置')));
  action('[data-import]',()=>fileInput.click());
  fileInput.onchange=async()=>{
    const file=fileInput.files[0];
    if (!file) return;
    try {
      if (file.size>2*1024*1024) throw Error('配置文件须小于 2 MB。');
      const input=JSON.parse(await file.text());
      const validated=validateReaderProfile(input);
      if (validated.settings.readerBackground && validEmbeddedReaderImage(input.backgroundImage)) {
        const id=crypto.randomUUID();
        await readerImageStore('put',{id,data:input.backgroundImage});
        validated.settings.readerBackground.id=id;
      }
      const profile=add(validated);
      status.textContent='已导入 '+profile.name+'，可点击「应用所选配置」。';
    } catch (error) {
      status.textContent='导入失败 · '+error.message;
    } finally {fileInput.value=''}
  };
  draw(localStorage.getItem(profileActiveKey));
}
