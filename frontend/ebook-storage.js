const ebookFolderPreference='settings:copy-folder';
let ebookFolderGrant=null;

async function needEbookFolderAccess(directory) {
  if (await directory.queryPermission({mode:'read'})==='granted') return;
  if (ebookFolderGrant) throw Error('请先完成电子书文件夹授权。');
  const root=document.querySelector('.app');
  if (!root) throw Error('电子书副本文件夹需要重新授权。');
  const dialog=document.createElement('dialog');
  dialog.className='ebook-note-dialog ebook-folder-dialog';
  dialog.setAttribute('aria-label','电子书文件夹授权');
  dialog.innerHTML='<header><h2>电子书文件夹授权</h2></header><div class="ebook-note-content"><p></p><div class="preference-actions"><button type="button" data-cancel>取消</button><button type="button" data-grant>授权并继续</button></div></div>';
  dialog.querySelector('p').textContent='请允许读取「'+directory.name+'」，以打开这个本地电子书副本。';
  ebookFolderGrant=dialog;
  root.append(dialog);
  const granted=await new Promise(resolve=>{
    let allowed=false;
    dialog.onclose=()=>{dialog.remove();ebookFolderGrant=null;resolve(allowed)};
    dialog.querySelector('[data-cancel]').onclick=()=>dialog.close();
    const button=dialog.querySelector('[data-grant]');
    button.onclick=async()=>{
      button.disabled=true;
      try {allowed=await directory.requestPermission({mode:'read'})==='granted'} catch {}
      if (dialog.open) dialog.close();
    };
    dialog.showModal();
  });
  if (!granted) throw Error('电子书副本文件夹尚未授权。');
}

async function saveEbookCopy(key,file,digest) {
  const folder=await ebookFileStore('get',ebookFolderPreference);
  if (!folder) {
    await ebookFileStore('put',key,file);
    return;
  }
  if (await folder.queryPermission({mode:'readwrite'})!=='granted') {
    throw Error('副本文件夹需要写入授权，请在「设置 → 电子书」重新授权。');
  }
  const directory=await folder.getDirectoryHandle('喜阅电子书副本',{create:true});
  const extension=ebookFormat(file.name);
  const base=file.name.replace(/\.[^.]+$/,'').replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').replace(/[. ]+$/,'').slice(0,48)||'电子书';
  const name=base+'-'+digest+'.'+extension;
  const handle=await directory.getFileHandle(name,{create:true});
  const writable=await handle.createWritable();
  try {await writable.write(file);await writable.close()}
  catch(error) {
    await writable.abort().catch(()=>{});
    throw error;
  }
  // Change the database pointer only after the complete copy is on disk.
  await ebookFileStore('put',key,{kind:'external',directory,name,originalName:file.name,lastModified:file.lastModified});
}

async function loadEbookCopy(record) {
  if (!record || record instanceof File) return record;
  if (record.kind!=='external') throw Error('电子书副本记录无效。');
  await needEbookFolderAccess(record.directory);
  const handle=await record.directory.getFileHandle(record.name);
  const file=await handle.getFile();
  return new File([file],record.originalName,{type:file.type,lastModified:record.lastModified});
}

function showEbookStorageSettings(host) {
  host.innerHTML=`<section class="ebook-storage-panel">
    <h3>电子书副本</h3>
    <p class="preference-intro">只更改以后导入的电子书副本位置。旧副本仍可在原位置打开，进度和标注由应用数据目录管理。</p>
    <p data-location class="ebook-storage-location">正在读取保存位置…</p>
    <div class="preference-actions">
      <button type="button" data-folder>选择副本文件夹</button>
      <button type="button" data-authorize>重新授权写入</button>
      <button type="button" data-default>使用应用数据目录</button>
    </div>
    <p role="status" class="preference-status"></p>
  </section>
  <section class="ebook-storage-panel ebook-layout-panel">
    <h3>正文排版</h3>
    <label class="ebook-layout-toggle">
      <span><strong>统一排版</strong><small>用阅读设置中的字号、行距、段距和首行缩进排版，保留原书目录、图片和脚注。</small></span>
      <input type="checkbox" role="switch" data-uniform-layout aria-label="统一排版">
    </label>
  </section>
  <section class="ebook-storage-panel ebook-source-panel">
    <h3>普通打开 · 原书读取</h3>
    <p class="preference-intro">普通打开时自动检查可复用的原生副本，也可以授权常用书籍文件夹，让阅读器直接读取其中的原书目录和注释。</p>
    <p data-source-location class="ebook-storage-location">正在读取原书文件夹…</p>
    <div class="preference-actions">
      <button type="button" data-source-choose>授权原书文件夹</button>
      <button type="button" data-source-reauthorize>重新授权读取</button>
      <button type="button" data-source-reset>停用原书文件夹</button>
    </div>
    <p role="status" class="preference-status"></p>
  </section>
  <section class="ebook-storage-panel ebook-cache-panel">
    <h3>解析缓存</h3>
    <p class="preference-intro">清除电子书解析结果和 TXT 分章索引。下次打开会重新生成，电子书副本、阅读进度和标注都会保留。</p>
    <p data-cache-size class="ebook-storage-location" aria-live="polite">正在统计缓存…</p>
    <div class="preference-actions">
      <button type="button" data-manage-cache>缓存管理</button>
      <button type="button" data-clear-cache>清除缓存</button>
    </div>
    <p role="status" class="preference-status"></p>
  </section>`;
  const panel=host.firstElementChild;
  const layout=host.querySelector('[data-uniform-layout]');
  layout.checked=t.value.ebookUniformLayout===true;
  layout.onchange=()=>Yi({ebookUniformLayout:layout.checked});
  const label=panel.querySelector('[data-location]'),status=panel.querySelector('[role=status]');
  const choose=panel.querySelector('[data-folder]'),authorize=panel.querySelector('[data-authorize]');
  const reset=panel.querySelector('[data-default]');
  let directory=null,busy=false;
  function update() {
    label.textContent=directory?'已选位置　'+directory.name+' / 喜阅电子书副本':'应用数据目录 · WebView2 IndexedDB';
    choose.disabled=busy || typeof showDirectoryPicker!=='function';
    authorize.disabled=reset.disabled=busy || !directory;
  }
  function run(work) {
    return async()=>{
      if (busy) return;
      busy=true;
      update();
      try {await work()} catch(error) {if(error.name!=='AbortError')status.textContent=error.message}
      finally {busy=false;update()}
    };
  }
  choose.onclick=run(async()=>{
    const selected=await showDirectoryPicker({id:'xiyue-ebook-copies',mode:'readwrite'});
    await selected.getDirectoryHandle('喜阅电子书副本',{create:true});
    await ebookFileStore('put',ebookFolderPreference,selected);
    directory=selected;
    status.textContent='以后导入的副本会保存到此处。';
  });
  authorize.onclick=run(async()=>{
    const granted=await directory.requestPermission({mode:'readwrite'})==='granted';
    status.textContent=granted?'已恢复写入权限。':'尚未授权写入。';
  });
  reset.onclick=run(async()=>{
    await ebookFileStore('delete',ebookFolderPreference);
    directory=null;
    status.textContent='以后导入的副本会保存在应用数据目录。';
  });
  busy=true;
  update();
  ebookFileStore('get',ebookFolderPreference).then(saved=>{
    directory=saved || null;
    if (typeof showDirectoryPicker!=='function') status.textContent='此 WebView2 版本不支持选择文件夹。';
  }).catch(error=>{status.textContent=error.message}).finally(()=>{busy=false;update()});

  const sourcePanel=host.querySelector('.ebook-source-panel');
  const sourceLabel=sourcePanel.querySelector('[data-source-location]');
  const sourceStatus=sourcePanel.querySelector('[role=status]');
  const sourceChoose=sourcePanel.querySelector('[data-source-choose]');
  const sourceReauthorize=sourcePanel.querySelector('[data-source-reauthorize]');
  const sourceReset=sourcePanel.querySelector('[data-source-reset]');
  let source=null,sourceBusy=false;
  function updateSource() {
    sourceLabel.textContent=source?'已选原书文件夹　'+source.name:'未选择原书文件夹';
    sourceChoose.disabled=sourceBusy||typeof showDirectoryPicker!=='function';
    sourceReauthorize.disabled=sourceReset.disabled=sourceBusy||!source;
  }
  function sourceAction(work) {
    return async()=>{
      if (sourceBusy) return;
      sourceBusy=true;
      updateSource();
      try {await work()} catch(error) {if (error.name!=='AbortError') sourceStatus.textContent=error.message}
      finally {sourceBusy=false;updateSource()}
    };
  }
  sourceChoose.onclick=sourceAction(async()=>{
    const selected=await showDirectoryPicker({id:'xiyue-ebook-sources',mode:'read'});
    await ebookFileStore('put',ebookSourceFolderKey,selected);
    source=selected;
    ebookRepairNeedsPicker='';
    sourceStatus.textContent='普通打开时，会尝试读取该文件夹及其子目录里的原书。';
  });
  sourceReauthorize.onclick=sourceAction(async()=>{
    const granted=await source.requestPermission({mode:'read'})==='granted';
    if (granted) ebookRepairNeedsPicker='';
    sourceStatus.textContent=granted?'已恢复读取权限。':'尚未授予读取权限。';
  });
  sourceReset.onclick=sourceAction(async()=>{
    await ebookFileStore('delete',ebookSourceFolderKey);
    source=null;
    sourceStatus.textContent='已停用此原书文件夹。';
  });
  sourceBusy=true;
  updateSource();
  ebookFileStore('get',ebookSourceFolderKey).then(saved=>{source=saved||null})
    .catch(error=>{sourceStatus.textContent=error.message}).finally(()=>{sourceBusy=false;updateSource()});

  const cachePanel=host.querySelector('.ebook-cache-panel');
  const clearCache=cachePanel.querySelector('[data-clear-cache]');
  const cacheSummary=cachePanel.querySelector('[data-cache-size]');
  const cacheStatus=cachePanel.querySelector('[role=status]');
  cachePanel.querySelector('[data-manage-cache]').onclick=()=>openBookCacheManager(refreshCacheStats);
  async function refreshCacheStats() {
    try {
      const {count,bytes}=await ebookFileStore('size-range',ebookLayoutRange());
      cacheSummary.textContent=count+' 条解析缓存 · '+(count?'约 ':'')+formatEbookCacheSize(bytes);
    } catch {cacheSummary.textContent='暂时无法统计缓存大小。'}
  }
  clearCache.disabled=true;
  refreshCacheStats().finally(()=>{clearCache.disabled=false});
  clearCache.onclick=async()=>{
    clearCache.disabled=true;
    cacheStatus.textContent='正在清除解析缓存…';
    try {
      const count=await clearEbookLayoutCache();
      cacheStatus.textContent=count?'已清除 '+count+' 条解析缓存。':'解析缓存已清空。';
      await refreshCacheStats();
    } catch {
      cacheStatus.textContent='清除缓存失败，请重试。';
    } finally {clearCache.disabled=false}
  };
}
