const themeLibraryKey = 'xiyue_theme_library_v15';
const readerImageValue = _(null);
const imageFormats = new Set(['image/png','image/jpeg','image/webp','image/bmp']);
const validEmbeddedReaderImage = data => typeof data==='string' && data.length<=1500000 &&
  /^data:image\/(?:webp|png);base64,[a-z\d+/]+=*$/i.test(data);

function validateReaderBackground(value) {
  if (!value || typeof value.id!=='string' || !/^[a-f\d-]{36}$/i.test(value.id)) return null;
  return {
    id:value.id,name:typeof value.name==='string' ? value.name.slice(0,180) : '背景图片',
    opacity:Number.isFinite(value.opacity) ? Math.max(0,Math.min(100,Math.round(value.opacity))) : 30,
    fit:['cover','contain','stretch'].includes(value.fit) ? value.fit : 'cover'
  };
}

function readerImageStore(action,value) {
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('xiyue_theme_images',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('images');
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const db=request.result, writing=action==='put';
      const tx=db.transaction('images',writing?'readwrite':'readonly');
      const store=tx.objectStore('images');
      const access=writing ? store.put(value.data,value.id) : store.get(value);
      tx.oncomplete=()=>{db.close();resolve(access.result)};
      tx.onabort=()=>{db.close();reject(tx.error || access.error)};
    };
  });
}

async function readReaderImage(file) {
  if (!imageFormats.has(file.type) || file.size>20*1024*1024) throw Error('请选择小于 20 MB 的 JPG、PNG、WebP 或 BMP 图片。');
  const image=await createImageBitmap(file);
  try {
    const scale=Math.min(1,1440/Math.max(image.width,image.height));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(image.width*scale));
    canvas.height=Math.max(1,Math.round(image.height*scale));
    const context=canvas.getContext('2d');
    let result;
    for (const quality of [.84,.68,.48]) {
      context.drawImage(image,0,0,canvas.width,canvas.height);
      result=canvas.toDataURL('image/webp',quality);
      if (validEmbeddedReaderImage(result)) return result;
      canvas.width=Math.max(1,Math.round(canvas.width*.72));
      canvas.height=Math.max(1,Math.round(canvas.height*.72));
    }
    throw Error('图片处理后仍过大，请选择较小的图片。');
  } finally {image.close()}
}

function readerImageStyles(data,background,color) {
  if (!data || !background) return {};
  return {
    '--reader-image':'url("'+data+'")',
    '--reader-wash':'color-mix(in srgb,'+color+' '+(100-background.opacity)+'%,transparent)',
    '--reader-fit':background.fit==='stretch' ? '100% 100%' : background.fit
  };
}

xn(()=>t.value.readerBackground?.id,async id=>{
  readerImageValue.value=null;
  if (!id) return;
  try {
    const data=await readerImageStore('get',id);
    if (t.value.readerBackground?.id===id && validEmbeddedReaderImage(data)) readerImageValue.value=data;
  } catch {}
},{immediate:true});
xn(()=>[readerImageValue.value,t.value.readerBackground,t.value.customTheme],()=>Pt(v11ScheduleEdges));

function backgroundPaintFor(element,source) {
  const style=getComputedStyle(source);
  for (const property of ['backgroundColor','backgroundImage','backgroundSize','backgroundRepeat','backgroundPosition']) {
    element.style[property]=style[property];
  }
}

function themeLibraryEntries() {
  try {
    const entries=JSON.parse(localStorage.getItem(themeLibraryKey));
    if (Array.isArray(entries)) return entries.filter(entry=>entry.id&&typeof entry.name==='string'&&Object.hasOwn(cs,entry.base)&&validPalette(entry.palette));
  } catch {}
  return [];
}

function attachThemeLibrary(host,editor) {
  const library=host.querySelector('.theme-library');
  const selection=library.querySelector('select');
  const name=library.querySelector('[data-theme-name]');
  const status=host.querySelector('.theme-library-status');
  let entries=themeLibraryEntries();
  function draw(id='') {
    selection.replaceChildren(new Option(entries.length?'选择已保存的主题':'暂无保存的主题',''));
    for (const entry of entries) selection.add(new Option(entry.name,entry.id));
    selection.value=id;
    update();
  }
  const current=()=>entries.find(entry=>entry.id===selection.value);
  function update() {
    library.querySelector('[data-load-theme]').disabled=!current();
    library.querySelector('[data-update-theme]').disabled=!current() || !editor.getDraft();
    library.querySelector('[data-remove-theme]').disabled=!current();
  }
  selection.onchange=update;
  function persist(next) {
    localStorage.setItem(themeLibraryKey,JSON.stringify(next));
    entries=next;
  }
  library.querySelector('[data-save-theme]').onclick=()=>{
    const title=name.value.trim(), draft=editor.getDraft();
    if (!title || !draft) {status.textContent='请填写主题名称并检查配色。';return}
    if (entries.some(entry=>entry.name===title)) {status.textContent='同名主题已存在，请换一个名称。';return}
    const entry={...draft,id:crypto.randomUUID(),name:title};
    try {
      persist([...entries,entry]);
      draw(entry.id);
      status.textContent='已添加主题「'+title+'」。';
    } catch (error) {status.textContent='无法保存主题 · '+error.message}
  };
  library.querySelector('[data-load-theme]').onclick=async()=>{
    const entry=current();
    if (!entry) return;
    try {
      if (!(await editor.load(entry))) return;
      status.textContent='已应用主题「'+entry.name+'」。';
      name.value=entry.name;
    } catch (error) {status.textContent=error.message}
  };
  library.querySelector('[data-update-theme]').onclick=()=>{
    const entry=current(),draft=editor.getDraft();
    if (!entry || !draft) return;
    const title=name.value.trim() || entry.name;
    if (entries.some(item=>item.id!==entry.id&&item.name===title)) {status.textContent='同名主题已存在，请换一个名称。';return}
    try {
      persist(entries.map(item=>item.id===entry.id?{...item,...draft,name:title}:item));
      draw(entry.id);
      status.textContent='已更新主题「'+title+'」。';
    } catch (error) {status.textContent=error.message}
  };
  library.querySelector('[data-remove-theme]').onclick=async()=>{
    const entry=current();
    if (!entry || !(await x('删除已保存的主题「'+entry.name+'」？','删除主题'))) return;
    try {
      persist(entries.filter(item=>item.id!==entry.id));
      draw();
      status.textContent='已删除「'+entry.name+'」。';
    } catch (error) {status.textContent=error.message}
  };
  draw(t.value.customThemeId);
}
