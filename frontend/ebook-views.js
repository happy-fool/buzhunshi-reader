let ebookViewPair=null,ebookPickerIntent=null;
const ebookModeBusy=_(false);
const ebookModeLabel=mode=>mode==='native'?'原生正文':'普通正文';

function forgetEbookPair() {
  ++ebookImportId;
  replaceEbookPair(null);
  ebookModeBusy.value=false;
  ebookNoteDialog?.close();
}

function ebookResumeMode(book) {
  if (!ebookFormat(book.filename)) return null;
  return Ui().find(item=>item.filepath===book.filepath)?.ebookMode;
}

function ebookShelfLabel(book) {
  if (!ebookFormat(book.filename)) return '';
  const mode=book.ebookMode||(ebookLocalPath(book.filepath)?'native':'ordinary');
  return ebookModeLabel(mode)+(book.ebookNativeToc?' · 原书目录':'');
}

function nativePlainBook(native) {
  const {ebook,...book}=native;
  return {...book,chapters:book.chapters.map((chapter,index)=>({
    title:chapter.title,content:ebook.plain[index].join('\n'),sectionReady:chapter.sectionReady
  }))};
}

function mapOrdinaryEbookToc(original,native) {
  if (!native.ebook.nativeToc) return null;
  const rows=native.ebook.toc;
  const direct=ebookLocalPath(original.filepath) || !!original.directDiskEbook || original===native;
  const exact=new Map(),prefixes=new Map(),chapterTitles=new Map(),paragraphs=[],legacyChapters=new Map();
  function add(map,key,value) {
    if (!map.has(key)) map.set(key,[]);
    map.get(key).push(value);
  }
  if (!direct) original.chapters.forEach((chapter,index)=>{
    add(chapterTitles,normalizeEbookExcerpt(chapter.title||''),index);
    const lines=Yh(chapter.content).map(normalizeEbookExcerpt);
    paragraphs.push(lines);
    lines.forEach((line,paragraph)=>{
      if (!line) return;
      const point={index,paragraph};
      add(exact,line,point);
      if (line.length>=24) add(prefixes,line.slice(0,24),point);
    });
  });
  native.ebook.legacyMap?.forEach((chapter,index)=>{if(chapter.index>=0)add(legacyChapters,chapter.index,index)});
  let mapped=0;
  const toc=rows.map(row=>{
    if (row.index<0) return row;
    const text=native.ebook.plain[row.index]||[];
    let point=direct&&text.length?{index:row.index,paragraph:Math.min(row.paragraph,text.length-1)}:null;
    if (!direct) {
      const target=legacyChapters.get(row.index)||[];
      for (let offset=0;!point && offset<4;offset++) {
        const line=normalizeEbookExcerpt(text[row.paragraph+offset]||'');
        if (line.length<3) continue;
        const heading=chapterTitles.get(line);
        if (!offset && heading?.length===1) {point={index:heading[0],paragraph:0};break}
        const candidates=exact.get(line)||prefixes.get(line.slice(0,24))||[];
        const preferred=candidates.filter(candidate=>target.includes(candidate.index));
        const matches=preferred.length?preferred:candidates;
        if (matches.length===1) point=matches[0];
        else if (matches.length>1) {
          const next=normalizeEbookExcerpt(text[row.paragraph+offset+1]||'');
          const matchingNext=next.length>=3?matches.filter(candidate=>
            paragraphs[candidate.index][candidate.paragraph+1]?.startsWith(next.slice(0,24))):[];
          if (matchingNext.length===1) point=matchingNext[0];
        }
      }
      const titles=chapterTitles.get(normalizeEbookExcerpt(row.title));
      if (!point && titles?.length===1) point={index:titles[0],paragraph:0};
    }
    if (!point) return {...row,index:-1,anchor:''};
    mapped++;
    return {...row,index:point.index,anchor:'p'+point.paragraph};
  });
  return mapped?{nativeToc:true,toc,links:[]}:null;
}

function makeEbookPair(original) {
  return {key:original.filepath,original,native:null,ordinaryToc:null,file:null,pending:null};
}

function activeEbookPair(pair) {
  return pair && ebookViewPair===pair && s.value?.filepath===pair.key;
}

function ebookViewBook(pair,mode) {
  if (mode==='ordinary' && pair.original===pair.native) pair.original=nativePlainBook(pair.native);
  const result=mode==='native'?pair.native:pair.original;
  return {...result,ebook:mode==='native'?result.ebook:pair.ordinaryToc,ebookMode:mode};
}

function attachNativeEbook(pair,{book,file}) {
  pair.native=book;
  pair.file=file;
  if (!pair.ordinaryToc) {
    pair.ordinaryToc=mapOrdinaryEbookToc(pair.original,book);
    if (pair.ordinaryToc&&!ebookLocalPath(pair.key)&&!pair.directDisk) cacheOrdinaryToc(pair).catch(()=>{});
  }
  publishOrdinaryToc(pair);
}

function publishOrdinaryToc(pair) {
  if (!activeEbookPair(pair) || s.value.ebookMode!=='ordinary' || !pair.ordinaryToc) return;
  s.value.ebook=pair.ordinaryToc;
  A.value=A.value.map(recent=>recent.filepath===pair.key?{...recent,ebookNativeToc:true}:recent);
  localStorage.setItem(Oe.RECENTS,JSON.stringify(A.value));
  Pt(Zn);
}

async function ordinaryTextDigest(book) {
  // Include chapter boundaries as well as text: ordinary-mode anchors refer to paragraph indices.
  const text=JSON.stringify(book.chapters.map(({title,content})=>[title,content]));
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('');
}

async function cacheOrdinaryToc(pair) {
  const {original,key}=pair;
  if (!canUseBookCache(key,original.filename)) return;
  const generation=ebookLayoutGeneration;
  const signature=await ordinaryTextDigest(original);
  if (generation!==ebookLayoutGeneration||!canUseBookCache(key,original.filename)) return;
  await ebookFileStore('put',ebookLayoutKey('ordinary-toc:'+key),{version:1,filename:original.filename,
    format:original.format,size:original.size,signature,toc:pair.ordinaryToc});
}

async function restoreOrdinaryToc(pair) {
  const {original,key}=pair;
  if (!canUseBookCache(key,original.filename)) return false;
  const cached=await ebookFileStore('get',ebookLayoutKey('ordinary-toc:'+key));
  if (cached?.version!==1||cached.size!==original.size||!cached.toc?.toc?.length||
      cached.signature!==await ordinaryTextDigest(original)||!canUseBookCache(key,original.filename)) return false;
  if (activeEbookPair(pair)&&!pair.native) {
    pair.ordinaryToc=cached.toc;
    publishOrdinaryToc(pair);
  }
  return true;
}

async function startEbookLookup(pair,outlineOnly=false) {
  if (pair.pending) {
    const pending=await pair.pending;
    if (outlineOnly||!pending?.ordinaryToc||!activeEbookPair(pair)) return pending;
  }
  if (pair.native) return;
  const work=pair.outlineSource?prepareRepairedEbook(pair.outlineSource.file,pair.original,false,pair.outlineSource.copyKey):
    restoreRepairedEbook(pair.original,outlineOnly);
  pair.pending=work.then(result=>{
    if (!result||!activeEbookPair(pair)) return result;
    if (result.ordinaryToc) {
      pair.outlineSource=result;
      pair.ordinaryToc=result.ordinaryToc;
      publishOrdinaryToc(pair);
      cacheOrdinaryToc(pair).catch(()=>{});
    } else attachNativeEbook(pair,result);
    return result;
  }).finally(()=>{pair.pending=null});
  return pair.pending;
}

async function openOrdinaryEbook(book,resumeMode,opening) {
  const ticket=++ebookImportId;
  const pair=makeEbookPair(book);
  if (resumeMode==='native') {
    nameBookOpening(opening,book.filename);
    bookOpeningStage(opening,'读取原书目录与正文');
  }
  const resumed=resumeMode==='native'?await restoreRepairedEbook(book):null;
  if (ticket!==ebookImportId) return;
  ebookModeBusy.value=false;
  Ge();
  if (resumed) attachNativeEbook(pair,resumed);
  replaceEbookPair(pair);
  if (resumed) {advBaseZn(ebookViewBook(pair,'native'),opening);return}
  advBaseZn(ebookViewBook(pair,'ordinary'),opening);
  if (resumeMode!=='native') restoreOrdinaryToc(pair).catch(()=>false).then(found=>{
    if (!found&&activeEbookPair(pair)&&!pair.native) startEbookLookup(pair,true).catch(()=>{});
  });
}

function openImportedEbook(book,file,mode,opening) {
  Ge();
  const pair=makeEbookPair(book);
  replaceEbookPair(pair);
  ebookModeBusy.value=false;
  attachNativeEbook(pair,{book,file});
  advBaseZn(ebookViewBook(pair,mode),opening);
}

function visibleEbookParagraph() {
  if (!b.value) return null;
  const paragraphs=infCurrent()?.querySelectorAll('p');
  if (!paragraphs?.length) return null;
  const top=b.value.getBoundingClientRect().top+6;
  let low=0,high=paragraphs.length;
  while (low<high) {
    const middle=(low+high)>>>1;
    if (paragraphs[middle].getBoundingClientRect().bottom<=top) low=middle+1;
    else high=middle;
  }
  return paragraphs[low]||null;
}

function currentEbookPassage() {
  return normalizeEbookExcerpt(visibleEbookParagraph()?.textContent||'').slice(0,54);
}

xn(()=>t.value.ebookUniformLayout,()=>{
  if (s.value?.ebookMode!=='native' || !b.value) return;
  const chapter=infCurrent();
  const row=ebookCurrentTocEntry.value;
  const heading=row?.anchor?chapter?.querySelector('[data-ebook-anchor="'+row.anchor+'"]'):null;
  const viewportTop=b.value.getBoundingClientRect().top;
  const nearHeading=heading && Math.abs(heading.getBoundingClientRect().top-viewportTop)<36;
  const anchor=nearHeading?heading:visibleEbookParagraph()||chapter;
  if (!anchor) return;
  const top=anchor.getBoundingClientRect().top;
  Pt(()=>{
    if (!anchor.isConnected || !b.value) return;
    b.value.scrollTop+=anchor.getBoundingClientRect().top-top;
    Zn();
    No();
  });
});

function setEbookViewMode(pair,mode) {
  if (!activeEbookPair(pair) || mode===s.value.ebookMode || !pair.native) return;
  ebookNoteDialog?.close();
  Zn();
  const oldChapter=l.value;
  const row=ebookCurrentTocEntry.value;
  const passage=currentEbookPassage();
  const next=ebookViewBook(pair,mode);
  const destination=next.ebook?.toc.find(entry=>entry.id===row?.id && entry.index>=0);
  const originalIndex=mode==='native'?pair.native.ebook.legacyMap?.[oldChapter]?.index:
    pair.native.ebook.legacyMap?.findIndex(item=>item.index===oldChapter);
  const index=destination?.index??(originalIndex>=0?originalIndex:oldChapter);
  Ge();
  advBaseZn(next);
  goToEbookLocation(Math.min(index,i.value.length-1),destination?.anchor,passage);
  No();
}

async function toggleEbookViewMode() {
  const pair=ebookViewPair;
  if (!activeEbookPair(pair) || ebookModeBusy.value) return;
  const mode=s.value.ebookMode==='native'?'ordinary':'native';
  if (pair.native) {setEbookViewMode(pair,mode);return}
  if (ebookRepairNeedsPicker===pair.key) {pickEbookForPair(pair,mode);return}
  ebookModeBusy.value=true;
  try {
    await startEbookLookup(pair);
    if (!activeEbookPair(pair)) return;
    if (pair.native) setEbookViewMode(pair,mode);
    else {
      ebookRepairNeedsPicker=pair.key;
      if (navigator.userActivation.isActive) pickEbookForPair(pair,mode);
      else F('请再点一次「普通正文」选择原书，即可切换。');
    }
  } finally {if (activeEbookPair(pair)) ebookModeBusy.value=false}
}

function renderEbookModeToggle() {
  const mode=s.value?.ebookMode;
  if (!mode) return ce('',true);
  const target=ebookModeLabel(mode==='native'?'ordinary':'native');
  return (R(),O('button',{type:'button',class:'btn ebook-mode-toggle',disabled:ebookModeBusy.value,
    title:'切换到'+target,'aria-label':'切换到'+target,onClick:toggleEbookViewMode},
    [c('span',null,ebookModeLabel(mode)),c('span',{'aria-hidden':'true'},'⇄')],-2));
}
