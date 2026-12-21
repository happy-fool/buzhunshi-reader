const ebookTocActive=_(null);
const ebookTocGroups=Ye(()=>{
  const byChapter=new Map();
  for (const row of s.value?.ebook?.toc || []) {
    if (!byChapter.has(row.index)) byChapter.set(row.index,[]);
    byChapter.get(row.index).push(row);
  }
  return byChapter;
});
const ebookCurrentTocEntry=Ye(()=>ebookTocGroups.value.get(l.value)?.find(row=>row.id===ebookTocActive.value));
const ebookMountedAnchors=new WeakMap();
let ebookNoteDialog=null;
let ebookImportId=0;

let ebookDatabase;
function openEbookDatabase() {
  ebookDatabase??=new Promise((resolve,reject)=>{
    const opening=indexedDB.open('xiyue_ebook_files_v18',1);
    opening.onupgradeneeded=()=>opening.result.createObjectStore('books');
    opening.onerror=()=>{ebookDatabase=null;reject(opening.error)};
    opening.onsuccess=()=>{
      const db=opening.result;
      db.onversionchange=()=>{ebookDatabase=null;db.close()};
      db.onclose=()=>{ebookDatabase=null};
      resolve(db);
    };
  });
  return ebookDatabase;
}

async function ebookFileStore(action,key,file) {
  const db=await openEbookDatabase();
  return new Promise((resolve,reject)=>{
    const readOnly=action==='get'||action==='size-range'||action==='cache-entries';
    const transaction=db.transaction('books',readOnly?'readonly':'readwrite');
    const books=transaction.objectStore('books');
    let request,stats;
    if (action==='get') request=books.get(key);
    else if (action==='put') request=books.put(file,key);
    else if (action==='size-range'||action==='cache-entries') {
      stats={count:0,bytes:0};
      if (action==='cache-entries') stats.entries=[];
      const encoder=new TextEncoder();
      request=books.openCursor(key);
      request.onsuccess=()=>{
        const cursor=request.result;
        if (!cursor) return;
        try {
          const bytes=encoder.encode(cursor.key).byteLength+
            encoder.encode(JSON.stringify(cursor.value)).byteLength;
          stats.bytes+=bytes;
          stats.count++;
          if (stats.entries) {
            const record=cursor.value;
            stats.entries.push({key:cursor.key,bytes,
              filename:record?.filename||record?.book?.filename,format:record?.format||record?.book?.format});
          }
          cursor.continue();
        } catch {transaction.abort()}
      };
    }
    else if (action==='delete-range') {
      request=books.count(key);
      books.delete(key);
    } else if (action==='delete-keys') {
      stats=key.length;
      for (const entry of key) request=books.delete(entry);
    }
    else request=books.delete(key);
    transaction.oncomplete=()=>resolve(stats??request.result);
    transaction.onabort=()=>reject(transaction.error);
  });
}

function openEbookPicker(mode='native') {
  if (typeof openEbookPickerNative === 'function') { openEbookPickerNative(mode); return; }
  const picker=document.getElementById('ebook-file-picker');
  if (picker && !de.value) {picker.dataset.mode=mode==='ordinary'?'ordinary':'native';picker.click()}
}

async function ebookFileDigest(file,opening) {
  const buffer=opening&&opening===bookOpening?await new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onprogress=event=>{
      if (event.lengthComputable&&event.total) {
        bookOpeningStage(opening,'读取电子书文件',event.loaded/event.total*100,'读取');
      }
    };
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(reader.error);
    reader.onabort=()=>reject(new Error('文件读取已取消。'));
    reader.readAsArrayBuffer(file);
  }):await file.arrayBuffer();
  bookOpeningStage(opening,'校验文件与读取书内结构');
  const digest=await crypto.subtle.digest('SHA-256',buffer);
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}

async function importEbookFile(event) {
  const input=event.currentTarget;
  const file=input.files?.[0];
  const mode=input.dataset.mode==='ordinary'?'ordinary':'native';
  input.value='';
  if (!file) return;
  const opening=beginBookOpening('读取电子书文件',file.name);
  const ticket=++ebookImportId;
  de.value=true;
  try {
    if (!file.size || file.size>ebookFileLimit) throw Error('请选择不超过 160 MB 的电子书。');
    if (ebookFormat(file.name)==='epub'&&!knownEbookImport(file)) {
      await importNewEpub(file,mode,ticket,opening);
      return;
    }
    const {digest,sections,book}=await prepareImportedEbook(file,opening);
    if (ticket!==ebookImportId) {
      await sections?.close();
      return;
    }
    const key='xiyue-ebook:'+digest;
    if (sections) await openReaderSections(sections,file,mode,ticket,opening);
    else openImportedEbook(book,file,mode,opening);
    if (ticket!==ebookImportId) return;
    de.value=false;
    try {await saveEbookCopy(key,file,digest)}
    catch(error) {if(ticket===ebookImportId&&s.value?.filepath===key)F('书已打开，副本保存失败：'+error.message,4600)}
  } catch(error) {
    if (ticket===ebookImportId) F('原生打开失败：'+(error.message||'文件无法读取'),4600);
  } finally {
    if (ticket===ebookImportId) de.value=false;
    finishBookOpeningInput(opening);
  }
}

async function importNewEpub(file,mode,ticket,opening) {
  const generation=ebookLayoutGeneration;
  let digest,hashError,source,pair;
  // Only the confirmed hash may name the durable book, progress and annotations.
  const identity=ebookFileDigest(file).then(value=>{digest=value},error=>{hashError=error});
  try {
    bookOpeningStage(opening,'读取 EPUB 目录');
    source=await openEpubSections(file,'');
    if (ticket!==ebookImportId) return;
    bookOpeningStage(opening,'加载当前节');
    const first=digest?null:await source.load(0);
    if (ticket!==ebookImportId) return;
    if (hashError) throw hashError;
    if (!digest) {
      pair=await openReaderSections(source,file,mode,ticket,opening,first);
      if (!pair) return;
      de.value=false;
    }
    await identity;
    if (ticket!==ebookImportId) return;
    if (hashError) throw hashError;
    const key='xiyue-ebook:'+digest;
    if (!pair) {
      source.layout.filepath=key;
      pair=await openReaderSections(source,file,mode,ticket,opening,first);
      if (!pair) return;
      de.value=false;
    }
    await saveEbookCopy(key,file,digest);
    if (!pair.key&&ticket===ebookImportId) await finishEpubImport(pair,key,ticket,generation);
  } catch(error) {
    if (!pair) throw error;
    if (ticket===ebookImportId) F('正文已打开，电子书未保存：'+(error.message||'文件无法读取'),4600);
  } finally {
    if (!pair) await source?.close().catch(()=>{});
  }
}

async function restoreEbookFile(key,opening=beginBookOpening('读取书架副本')) {
  const ticket=++ebookImportId;
  de.value=true;
  try {
    const recent=Ui().find(book=>book.filepath===key);
    nameBookOpening(opening,recent?.filename);
    bookOpeningStage(opening,'读取书架副本');
    const [file,layout]=await Promise.all([
      ebookFileStore('get',key).then(loadEbookCopy),
      readEbookLayout(key,recent?.filename)
    ]);
    if (!file) throw Error('找不到本地电子书副本，请重新原生打开。');
    const mode=recent?.ebookMode||'native';
    bookOpeningStage(opening,'读取目录与解析缓存');
    const prepared=await prepareSectionReading(file,key,opening,layout);
    if (prepared.sections) await openReaderSections(prepared.sections,file,mode,ticket,opening);
    else if (ticket===ebookImportId) openImportedEbook(prepared.book,file,mode,opening);
  } catch(error) {
    if (ticket===ebookImportId) F('打开失败：'+(error.message||'文件无法读取'),4600);
  } finally {
    if (ticket===ebookImportId) de.value=false;
    finishBookOpeningInput(opening);
  }
}

function currentReaderChapterTitle() {
  return ebookCurrentTocEntry.value?.title || i.value[l.value]?.title || '';
}

function updateEbookTocPosition() {
  const current=infCurrent();
  const entries=ebookTocGroups.value.get(l.value);
  if (!current || !entries?.length || !b.value) {ebookTocActive.value=null;return}
  let cached=ebookMountedAnchors.get(current);
  if (cached?.entries!==entries) {
    const nodes=new Map([...current.querySelectorAll('[data-ebook-anchor]')].map(node=>[node.dataset.ebookAnchor,node]));
    const sorted=entries.map(row=>({row,node:nodes.get(mountedSectionAnchor(row.index,row.anchor))||current}));
    sorted.sort((a,b)=>a.node===b.node ? 0 : (a.node.compareDocumentPosition(b.node)&Node.DOCUMENT_POSITION_FOLLOWING)?-1:1);
    cached={entries,sorted};
    ebookMountedAnchors.set(current,cached);
  }
  const paged=typeof bookPageMode!=='undefined'&&bookPageMode.value;
  const edge=paged?b.value.getBoundingClientRect().right-20:b.value.getBoundingClientRect().top+14;
  let low=0, high=cached.sorted.length;
  while (low<high) {
    const middle=(low+high)>>>1;
    const rect=cached.sorted[middle].node.getBoundingClientRect();
    if ((paged?rect.left:rect.top)<=edge) low=middle+1;
    else high=middle;
  }
  ebookTocActive.value=cached.sorted[Math.max(0,low-1)].row.id;
}

function goToEbookLocation(index,token,passage='') {
  if (index<0 || index>=i.value.length) return;
  if (deferReaderSectionJump(index,()=>goToEbookLocation(index,token,passage))) return;
  token=mountedSectionAnchor(index,token);
  const book=s.value;
  m=true;
  v10CancelTurn();
  infJump(index);
  if (!token && passage.length<8) return;
  Pt(()=>{
    if (s.value!==book || l.value!==index || !b.value) return;
    const chapter=infCurrent();
    let target=token?chapter?.querySelector('[data-ebook-anchor="'+token+'"]'):null;
    if (chapter && passage.length>=8) {
      const matches=[...chapter.querySelectorAll('p')].filter(node=>normalizeEbookExcerpt(node.textContent).startsWith(passage));
      if (matches.length===1) target=matches[0];
    }
    if (!target) return;
    if (typeof bookPageMode!=='undefined'&&bookPageMode.value&&typeof bookPageFocusElement==='function') {
      requestAnimationFrame(()=>bookPageFocusElement(target));
      return;
    }
    b.value.scrollTop=Math.max(0,infTop(chapter),infTop(target)-8);
    Zn();
    No();
  });
}

function stepEbookChapter(direction) {
  const ebook=s.value?.ebook;
  const current=ebookCurrentTocEntry.value;
  if (!ebook?.nativeToc || !current) return false;
  const entries=ebook.toc;
  for (let index=entries.indexOf(current)+direction;index>=0&&index<entries.length;index+=direction) {
    const entry=entries[index];
    if (entry.index<0 || entry.index===current.index && entry.anchor===current.anchor) continue;
    goToEbookLocation(entry.index,entry.anchor);
    return true;
  }
  return false;
}

let ebookNoteRef=null;
function closeEbookNotePopover() {
  if (ebookNoteDialog) {
    const el=ebookNoteDialog;
    ebookNoteDialog=null;
    ebookNoteRef=null;
    el.remove();
  }
}

function showEbookNote(html,reference) {
  const sameRef=ebookNoteDialog && ebookNoteRef===reference;
  closeEbookNotePopover();
  if (sameRef) return;
  annPopupClose();
  const root=document.querySelector('.app') || document.body;
  const pop=document.createElement('div');
  pop.className='ebook-note-popover';
  pop.setAttribute('role','dialog');
  pop.setAttribute('aria-label','书内注释');
  const labelText=ebookWords(reference?.textContent||'');
  const titleText=labelText ? '注 · '+labelText.slice(0,10) : '注释';
  pop.innerHTML='<div class="ebook-note-popover-arrow" aria-hidden="true"></div><div class="ebook-note-popover-head"><span></span><button type="button" class="ebook-note-popover-close" aria-label="关闭注释">×</button></div><div class="ebook-note-popover-body"></div>';
  pop.querySelector('.ebook-note-popover-head span').textContent=titleText;
  pop.querySelector('.ebook-note-popover-body').innerHTML=html;
  pop.querySelector('.ebook-note-popover-close').onclick=closeEbookNotePopover;
  pop.close=closeEbookNotePopover;
  pop.addEventListener('pointerdown',e=>e.stopPropagation());
  pop.addEventListener('click',e=>e.stopPropagation());
  ebookNoteDialog=pop;
  ebookNoteRef=reference;
  root.append(pop);

  const refRect=reference?.getBoundingClientRect?.() || {left:innerWidth/2,right:innerWidth/2,top:innerHeight/2,bottom:innerHeight/2,width:0,height:0};
  const popRect=pop.getBoundingClientRect();
  const centerX=refRect.left+refRect.width/2;
  const x=Math.max(12,Math.min(innerWidth-popRect.width-12,centerX-popRect.width/2));
  let y=refRect.top-popRect.height-11;
  let below=false;
  if (y<14) {
    y=Math.min(innerHeight-popRect.height-12,refRect.bottom+11);
    below=true;
  }
  pop.classList.toggle('below',below);
  pop.style.left=Math.round(x)+'px';
  pop.style.top=Math.round(Math.max(12,y))+'px';
  const arrow=pop.querySelector('.ebook-note-popover-arrow');
  if (arrow) {
    const arrowLeft=Math.max(16,Math.min(popRect.width-27,centerX-x-5));
    arrow.style.left=Math.round(arrowLeft)+'px';
  }
  syncEbookImageWatch();
  pop.querySelectorAll('img[data-ebook-image]').forEach(node=>ebookImageWatch?.load(node));
}

document.addEventListener('pointerdown',event=>{
  if (!ebookNoteDialog) return;
  if (ebookNoteDialog.contains(event.target) || ebookNoteRef?.contains?.(event.target)) return;
  closeEbookNotePopover();
},true);
document.addEventListener('scroll',event=>{
  if (ebookNoteDialog && !ebookNoteDialog.contains(event.target)) closeEbookNotePopover();
},true);
window.addEventListener('resize',closeEbookNotePopover);

const ebookRichCssStyle=document.createElement('style');
ebookRichCssStyle.id='ebook-rich-css-sheet';
document.head.append(ebookRichCssStyle);
function syncEbookRichCss() {
  if (s.value?.ebookMode!=='native' || t.value.ebookUniformLayout===true || t.value.ebookRichCss===false) {
    if (ebookRichCssStyle.textContent) ebookRichCssStyle.textContent='';
    return;
  }
  const seen=new Set(), parts=[];
  const lo=Math.max(0,infStart.value), hi=Math.min(i.value.length,Math.max(lo+1,infEnd.value));
  for (let idx=lo;idx<hi;idx++) {
    const css=i.value[idx]?.css;
    if (css && !seen.has(css)) { seen.add(css); parts.push(css); }
  }
  const next=parts.join('\n');
  if (ebookRichCssStyle.textContent!==next) {
    ebookRichCssStyle.textContent=next;
    if (typeof bookPageMode!=='undefined'&&bookPageMode.value&&typeof bookPageScheduleMeasure==='function') {
      bookPageScheduleMeasure(true);
    }
  }
}
xn(()=>[
  s.value?.filepath,
  s.value?.ebookMode,
  l.value,
  infStart.value,
  infEnd.value,
  i.value[l.value]?.css,
  t.value.ebookRichCss,
  t.value.ebookUniformLayout
],()=>Pt(syncEbookRichCss));

function handleEbookLink(event) {
  const anchor=event.target.closest?.('[data-ebook-link]');
  if (!anchor) return false;
  event.preventDefault();
  const link=sectionReaderLink(anchor,Number(anchor.dataset.ebookLink));
  if (followDeferredSectionLink(link,anchor)) return true;
  if (link?.note) showEbookNote(link.note,anchor);
  else if (link) goToEbookLocation(link.index,link.anchor);
  return true;
}
