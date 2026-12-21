function bookCacheRows(entries) {
  const known=Ui();
  const titles=new Map(known.map(book=>[book.filepath,book]));
  const rows=new Map();
  function add(key,filename,format) {
    const row={key,filename,format,history:titles.has(key),bytes:0,entries:[]};
    rows.set(key,row);
    return row;
  }
  for (const book of known) {
    const format=bookCacheFormat(book.filename,book.format);
    if (format!=='other') add(book.filepath,book.filename,format);
  }
  for (const entry of entries) {
    const path=entry.key.slice(ebookLayoutPrefix.length);
    const section=/^(xiyue-ebook:[a-f0-9]{64}):section:\d+$/.exec(path);
    const key=section?.[1]||path.replace(/^(?:txt:|ordinary-toc:)/,'');
    let row=rows.get(key);
    if (!row) {
      const file=titles.get(key);
      const basename=ebookLocalPath(key)?'缓存书籍 '+key.slice(-8):key.split(/[\\/]/).pop();
      const name=entry.filename||file?.filename||basename||'缓存书籍';
      row=add(key,name,bookCacheFormat(name,entry.format||file?.format||(section?'epub':path.startsWith('txt:')?'txt':'')));
    }
    row.entries.push(entry.key);
    row.bytes+=entry.bytes;
  }
  return [...rows.values()].sort((a,b)=>b.bytes-a.bytes||a.filename.localeCompare(b.filename,'zh'));
}

async function readBookCacheInventory() {
  const {entries}=await ebookFileStore('cache-entries',ebookLayoutRange());
  return bookCacheRows(entries);
}

function clearBookCacheSelection(matches) {
  return whileClearingBookCache(async()=>{
    const rows=await readBookCacheInventory();
    const keys=rows.filter(matches).flatMap(row=>row.entries);
    return ebookFileStore('delete-keys',keys);
  });
}

const cacheFormatName=format=>format==='other'?'其他':'.'+format;

function confirmCacheHistoryRemoval(manager,book) {
  const dialog=document.createElement('dialog');
  dialog.className='book-cache-dialog book-cache-confirm';
  dialog.setAttribute('aria-label','移除阅读记录');
  dialog.innerHTML=`<form method="dialog">
    <header><h2>移除阅读记录</h2></header>
    <div class="book-cache-controls"><p data-book></p><p>书架和最近阅读中的这条记录将被移除。阅读进度、标注、电子书副本和解析缓存会保留。</p><p data-current hidden>当前阅读将返回首页。</p></div>
    <footer><button value="cancel" autofocus>取消</button> <button value="remove">移除记录</button></footer>
  </form>`;
  dialog.querySelector('[data-book]').textContent=book.filename;
  dialog.querySelector('[data-current]').hidden=s.value?.filepath!==book.key;
  manager.append(dialog);
  return new Promise(resolve=>{
    dialog.onclose=()=>{
      dialog.remove();
      resolve(dialog.returnValue==='remove');
    };
    dialog.showModal();
  });
}

function removeBookCacheHistory(key) {
  if (s.value?.filepath===key) Vi();
  if (Ef()?.filepath===key) bn();
  A.value=Tf(key);
}

function openBookCacheManager(onClose) {
  const root=document.querySelector('.app');
  if (!root||root.querySelector('.book-cache-dialog')) return;
  const dialog=document.createElement('dialog');
  dialog.className='book-cache-dialog';
  dialog.setAttribute('aria-label','缓存管理');
  dialog.innerHTML=`<header><h2>缓存管理</h2><button type="button" data-close aria-label="关闭缓存管理" autofocus>×</button></header>
    <div class="book-cache-controls">
      <label class="book-cache-switch"><input type="checkbox" role="switch" data-cache-global> 使用并保存解析缓存</label>
      <p class="book-cache-hint">关闭后重新开书时跳过解析缓存。已保存的缓存可在这里单独清除。</p>
      <div class="book-cache-filter">
        <label>文件后缀 <select aria-label="文件后缀"><option value="">全部</option>${[...cacheFormats,'other'].map(format=>'<option value="'+format+'">'+cacheFormatName(format)+'</option>').join('')}</select></label>
        <label class="book-cache-switch" data-format-control hidden><input type="checkbox" role="switch" data-cache-format> 此后缀使用缓存</label>
        <button type="button" data-clear-group>清除全部缓存</button>
      </div>
      <p data-total class="book-cache-total"></p>
    </div>
    <div data-books class="book-cache-books"></div>
    <footer role="status"></footer>`;
  const global=dialog.querySelector('[data-cache-global]'),formatToggle=dialog.querySelector('[data-cache-format]');
  const formats=dialog.querySelector('select'),clearGroup=dialog.querySelector('[data-clear-group]');
  const list=dialog.querySelector('[data-books]'),total=dialog.querySelector('[data-total]'),status=dialog.querySelector('footer');
  let rows=[],busy=true,loaded=false;

  async function scan() {
    rows=await readBookCacheInventory();
    loaded=true;
  }

  async function run(work,message) {
    if (busy) return;
    busy=true;
    status.textContent=message;
    render();
    try {
      await work();
    } catch {
      status.textContent='缓存操作失败，请重试。';
    } finally {busy=false;render()}
  }

  function change(group,key,checkbox) {
    try {setBookCachePolicy(group,key,checkbox.checked)}
    catch {status.textContent='无法保存缓存设置。'}
    render();
  }

  function render() {
    const format=formats.value;
    const selected=rows.filter(book=>!format||book.format===format);
    const bytes=selected.reduce((sum,row)=>sum+row.bytes,0);
    const entries=selected.reduce((sum,row)=>sum+row.entries.length,0);
    global.checked=cachePolicy.enabled;
    global.disabled=busy;
    formats.disabled=busy;
    formatToggle.parentElement.hidden=!format||format==='other';
    formatToggle.checked=cachePolicy.enabled&&!cachePolicy.formats.includes(format);
    formatToggle.disabled=busy||!cachePolicy.enabled;
    clearGroup.textContent=format?'清除此后缀缓存':'清除全部缓存';
    clearGroup.disabled=busy||!entries;
    total.textContent=selected.length+' 本 · '+entries+' 条缓存 · 约 '+formatEbookCacheSize(bytes);
    list.replaceChildren();
    if (!selected.length) {
      const row=document.createElement('p');
      row.className='book-cache-empty';
      row.textContent=loaded?'此处暂无书籍记录。':busy?'正在统计书籍缓存…':'无法读取缓存统计。';
      list.append(row);
      return;
    }
    for (const book of selected) {
      const row=document.createElement('article');
      row.className='book-cache-row';
      const description=document.createElement('div');
      const name=document.createElement('strong');
      name.textContent=book.filename;
      name.title=book.filename;
      const meta=document.createElement('small');
      meta.textContent=cacheFormatName(book.format)+' · '+book.entries.length+' 条 · '+formatEbookCacheSize(book.bytes)+
        (book.history?'':' · 无阅读记录');
      meta.title=ebookLocalPath(book.key)?'从电子书入口导入的书架副本':book.key;
      description.append(name,meta);
      const switchLabel=document.createElement('label');
      switchLabel.className='book-cache-switch';
      const checkbox=document.createElement('input');
      checkbox.type='checkbox';
      checkbox.setAttribute('role','switch');
      checkbox.setAttribute('aria-label','使用缓存 '+book.filename);
      checkbox.checked=canUseBookCache(book.key,book.filename,book.format);
      checkbox.disabled=busy||!cachePolicy.enabled||cachePolicy.formats.includes(book.format);
      checkbox.onchange=()=>change('books',book.key,checkbox);
      switchLabel.append(checkbox,' 缓存');
      const clear=document.createElement('button');
      clear.type='button';
      clear.textContent='清除';
      clear.setAttribute('aria-label','清除缓存 '+book.filename);
      clear.disabled=busy||!book.entries.length;
      clear.onclick=()=>run(async()=>{
        const count=await clearBookCacheSelection(row=>row.key===book.key);
        await scan();
        status.textContent='已清除 '+count+' 条缓存。';
      },'正在清除书籍缓存…');
      const actions=document.createElement('div');
      actions.className='book-cache-row-actions';
      actions.append(clear);
      if (book.history) {
        const remove=document.createElement('button');
        remove.type='button';
        remove.textContent='移除记录';
        remove.setAttribute('aria-label','移除阅读记录 '+book.filename);
        remove.disabled=busy;
        remove.onclick=async()=>{
          if (!await confirmCacheHistoryRemoval(dialog,book)) return;
          await run(async()=>{
            removeBookCacheHistory(book.key);
            await scan();
            status.textContent='已移除阅读记录。';
          },'正在移除阅读记录…');
        };
        actions.append(remove);
      }
      row.append(description,switchLabel,actions);
      list.append(row);
    }
  }

  global.onchange=()=>change('enabled',null,global);
  formatToggle.onchange=()=>change('formats',formats.value,formatToggle);
  formats.onchange=render;
  clearGroup.onclick=()=>run(async()=>{
    const format=formats.value;
    const count=format?await clearBookCacheSelection(row=>row.format===format):await clearEbookLayoutCache();
    await scan();
    status.textContent='已清除 '+count+' 条缓存。';
  },'正在清除缓存…');
  dialog.querySelector('[data-close]').onclick=()=>dialog.close();
  dialog.onclose=()=>{dialog.remove();onClose?.()};
  root.append(dialog);
  dialog.showModal();
  render();
  scan().catch(()=>{status.textContent='暂时无法读取缓存统计。'})
    .finally(()=>{busy=false;render()});
}
