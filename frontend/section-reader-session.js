function readerSectionPair() {
  const pair=ebookViewPair;
  return pair?.sections && activeEbookPair(pair)?pair:null;
}

function replaceEbookPair(next) {
  if (ebookViewPair?.sections) ebookViewPair.sections.close().catch(()=>{});
  ebookViewPair=next;
}

function applyReaderSection(pair,index,chapter) {
  const active=activeEbookPair(pair);
  const anchor=active && index<l.value?infCurrent():null;
  const previousTop=anchor?.getBoundingClientRect().top;
  const position=b.value?.scrollTop;
  pair.ready.set(index,chapter);
  Object.assign(pair.native.chapters[index],{title:chapter.title,content:chapter.html,css:chapter.css||'',sectionReady:true});
  pair.native.ebook.plain[index]=chapter.plain;
  if (pair.original!==pair.native) {
    Object.assign(pair.original.chapters[index],{title:chapter.title,content:chapter.plain.join('\n'),sectionReady:true});
  }
  if (!pair.native.ebook.nativeToc) {
    const toc=active?s.value.ebook.toc:pair.native.ebook.toc;
    toc[index].title=chapter.title;
  }
  if (!active || !i.value[index]) return;
  const chapters=s.value.ebookMode==='native'?pair.native.chapters:pair.original.chapters;
  Object.assign(i.value[index],chapters[index],{sectionFailed:false});
  if (anchor) Pt(()=>{
    if (!activeEbookPair(pair)||!anchor.isConnected||!b.value||Math.abs(b.value.scrollTop-position)>1) return;
    b.value.scrollTop+=anchor.getBoundingClientRect().top-previousTop;
    Zn();
  });
  if (index===l.value) Pt(()=>{
    const current=infCurrent();
    if (current) ebookMountedAnchors.delete(current);
    Zn();
  });
}

async function loadReaderSection(pair,index) {
  if (pair.ready.has(index)) return;
  const chapter=await pair.sections.load(index);
  if (activeEbookPair(pair)&&!pair.ready.has(index)) applyReaderSection(pair,index,chapter);
}

function trimReaderSectionMemory(pair) {
  if (pair.ready.size<=24) return;
  for (const index of pair.ready.keys()) {
    if (pair.ready.size<=24) break;
    if (index>=infStart.value-2&&index<infEnd.value+2) continue;
    pair.ready.delete(index);
    pair.native.ebook.plain[index]=[];
    for (const chapters of [pair.native.chapters,pair.original.chapters,i.value]) {
      Object.assign(chapters[index],{content:'',sectionReady:false});
    }
  }
}

async function openReaderSections(source,file,mode,ticket,opening,initialChapter) {
  let opened=false;
  try {
    const {layout,length}=source;
    const saved=layout.filepath?kf(Wl(layout.filepath,layout.size)):{chapterIndex:0};
    const index=Math.max(0,Math.min(length-1,Math.trunc(Number(saved.chapterIndex))||0));
    bookOpeningStage(opening,'加载当前节');
    const generation=ebookLayoutGeneration;
    const first=index===0&&initialChapter?initialChapter:await source.load(index);
    if (ticket!==ebookImportId) return;
    if (!source.restored&&generation===ebookLayoutGeneration) saveSectionOutline(layout);
    if (first===initialChapter) saveEbookSection(layout,index,first,generation);
    Ge();
    const pair=makeEbookPair(layout);
    pair.sections=source;
    pair.ready=new Map();
    pair.jump=0;
    pair.native=layout;
    pair.file=file;
    pair.ordinaryToc={nativeToc:layout.ebook.nativeToc,toc:layout.ebook.toc,links:[]};
    applyReaderSection(pair,index,first);
    replaceEbookPair(pair);
    opened=true;
    ebookModeBusy.value=!layout.filepath;
    advBaseZn(ebookViewBook(pair,mode),opening);
    requestAnimationFrame(()=>requestAnimationFrame(prefetchReaderSections));
    return pair;
  } finally {
    if (!opened) source.close().catch(()=>{});
  }
}

async function finishEpubImport(pair,key,ticket,generation) {
  const view=s.value;
  const {layout,length}=pair.sections;
  const progressKey=Wl(key,view.size);
  const hasProgress=localStorage.getItem(Oe.PROGRESS+progressKey)!==null;
  const saved=restoredEbookProgress(view,kf(progressKey));
  const index=Math.max(0,Math.min(length-1,Math.trunc(Number(saved.chapterIndex))||0));
  if (hasProgress&&!pair.ready.has(index)) await loadReaderSection(pair,index);
  if (ticket!==ebookImportId||!activeEbookPair(pair)) return;
  layout.filepath=key;
  pair.original.filepath=key;
  pair.key=key;
  s.value.filepath=key;
  Kt=progressKey;
  rememberReaderBook(s.value);
  ebookModeBusy.value=false;
  if (generation===ebookLayoutGeneration) {
    saveSectionOutline(layout);
    for (const [section,chapter] of pair.ready) saveEbookSection(layout,section,chapter,generation);
  }
  if (hasProgress) {
    l.value=index;
    To({...saved,chapterIndex:index});
  } else No();
  annVersion.value++;
  Pt(annPaint);
}

function prefetchReaderSections() {
  const pair=readerSectionPair();
  if (!pair||pair.prefetching) return;
  trimReaderSectionMemory(pair);
  const next=[];
  for (let distance=0;distance<Math.max(1,infEnd.value-infStart.value);distance++) {
    for (const index of distance?[l.value+distance,l.value-distance]:[l.value]) {
      if (index>=infStart.value&&index<infEnd.value&&!pair.ready.has(index)&&!i.value[index]?.sectionFailed) next.push(index);
    }
  }
  if (!next.length) return;
  pair.prefetching=true;
  const index=next[0];
  setTimeout(()=>{
    if (!activeEbookPair(pair)) return;
    loadReaderSection(pair,index).catch(()=>{
      if (activeEbookPair(pair)&&i.value[index]) i.value[index].sectionFailed=true;
    }).finally(()=>{
      pair.prefetching=false;
      if (activeEbookPair(pair)) prefetchReaderSections();
    });
  },50);
}

xn([l,infStart,infEnd],prefetchReaderSections,{flush:'post'});

function deferReaderSectionJump(index,run) {
  const pair=readerSectionPair();
  if (!pair) return false;
  const ticket=++pair.jump;
  if (index<0||index>=pair.sections.length||pair.ready.has(index)) return false;
  const view=s.value;
  loadReaderSection(pair,index).then(()=>{
    if (activeEbookPair(pair)&&pair.jump===ticket&&s.value===view) run();
  }).catch(()=>{
    if (activeEbookPair(pair)&&pair.jump===ticket) F('这节正文暂时无法读取，请重试。');
  });
  return true;
}

function mountedSectionAnchor(index,token) {
  if (!token) return token;
  const pair=readerSectionPair();
  if (!pair) return token;
  const payload=pair.ready.get(index);
  const anchor=payload?.aliases?.[token]??token;
  if (s.value?.ebookMode!=='ordinary'||!anchor) return anchor;
  const paragraph=payload?.positions[anchor];
  return paragraph===undefined?'':'p'+Math.min(paragraph,Math.max(0,payload.plain.length-1));
}

function followDeferredSectionLink(link,reference) {
  const pair=readerSectionPair();
  if (!link?.href||!pair?.sections.resolveLink) return false;
  const request=++pair.jump;
  const view=s.value;
  pair.sections.resolveLink(link).then(resolved=>{
    if (!activeEbookPair(pair)||pair.jump!==request||s.value!==view) return;
    if (resolved.note) showEbookNote(resolved.note,reference);
    else goToEbookLocation(resolved.index,resolved.anchor);
  }).catch(()=>{
    if (activeEbookPair(pair)&&pair.jump===request&&s.value===view) F('暂时无法读取这个书内链接。');
  });
  return true;
}

function sectionReaderLink(anchor,index) {
  const pair=readerSectionPair();
  if (!pair) return s.value?.ebook?.links[index];
  const chapter=Number(anchor.closest('[data-inf-chapter]')?.dataset.infChapter);
  return pair.ready.get(chapter)?.links[index];
}

function renderSectionPlaceholder(chapter) {
  if (chapter.sectionFailed) return c('button',{type:'button',class:'btn ebook-section-pending',
    onClick:()=>deferReaderSectionJump(chapter.index,()=>infJump(chapter.index))},'重试加载本节');
  return c('p',{class:'ebook-section-pending'},'正在加载本节…');
}
