const ebookRepairKey=filepath=>'repair:'+filepath;
const ebookSourceFolderKey='settings:source-folder';
const canRepairEbook=book=>!!(book?.ebookMode==='ordinary'&&!ebookViewPair?.native&&!book.ebook);

let ebookRepairNeedsPicker='';

function pickEbookForPair(pair,mode) {
  if (!activeEbookPair(pair)) return;
  ebookPickerIntent={pair,mode};
  document.getElementById('ebook-repair-picker')?.click();
}

function openEbookRepairPicker() {
  if (canRepairEbook(s.value) && !ebookModeBusy.value) pickEbookForPair(ebookViewPair,'ordinary');
}

function normalizeEbookExcerpt(text) {
  return text.replace(/[\s\p{P}\p{S}]/gu,'').toLowerCase();
}

async function matchOrdinaryOutline(file,original,copyKey) {
  const includesCache=copyKey&&canUseBookCache(original.filepath,original.filename);
  let source=includesCache&&cachedSectionSource(await readEbookLayout(copyKey,file.name),file,copyKey);
  if (!source&&ebookFormat(file.name)==='epub') source=await openEpubSections(file,'');
  if (!source) return null;
  try {
    const {toc,nativeToc}=source.layout.ebook;
    if (!nativeToc) return null;
    const titles=new Map();
    original.chapters.forEach((chapter,index)=>{
      const title=normalizeEbookExcerpt(chapter.title);
      titles.set(title,titles.has(title)?-1:index);
    });
    let last=-1,matchedText=false;
    const rows=[];
    for (const row of toc) {
      if (row.index<0) {rows.push(row);continue}
      const index=titles.get(normalizeEbookExcerpt(row.title));
      if (index===undefined||index<=last) return null;
      rows.push({...row,index,anchor:'p0'});
      last=index;
    }
    // File names and chapter titles alone cannot identify an edition. Confirm a
    // passage against the independently decoded Windows text before attaching.
    for (const [ordinal,row] of toc.entries()) {
      if (row.index<0) continue;
      const text=normalizeEbookExcerpt(original.chapters[rows[ordinal].index].content.slice(0,4000));
      if (text.length<32) continue;
      const chapter=source.restored?await source.load(row.index):await source.parse(row.index);
      matchedText=chapter.plain.some(line=>{
        const probe=normalizeEbookExcerpt(line).slice(0,90);
        return probe.length>=32&&text.includes(probe);
      });
      break;
    }
    return matchedText?{file,copyKey,ordinaryToc:{nativeToc:true,toc:rows,links:[]}}:null;
  } finally {await source.close()}
}

async function prepareRepairedEbook(file,original,verifyContent=false,copyKey='',outlineOnly=false) {
  if (file.size!==original.size || file.name.toLowerCase()!==original.filename.toLowerCase()) {
    throw Error('请选择这本书原来的文件，文件名和大小需要一致。');
  }
  if (outlineOnly) {
    const result=await matchOrdinaryOutline(file,original,copyKey).catch(()=>null);
    if (result) return result;
  }
  let stored;
  if (canUseBookCache(original.filepath,original.filename)) {
    if (copyKey) stored=reusableEbookLayout(file,copyKey,'',await readEbookLayout(copyKey,file.name));
    stored??=await prepareStoredEbook(file,original.filepath,copyKey||String(file.lastModified));
  } else stored=await prepareEbook(file,original.filepath);
  const repaired={...stored,filepath:original.filepath,ebook:{...stored.ebook}};
  const starts=repaired.ebook.plain.map(lines=>normalizeEbookExcerpt(lines.slice(0,12).join(' ').slice(0,850)));
  let contentMatches=0;
  repaired.ebook.legacyMap=original.chapters.map((chapter,index)=>{
    const prefix=normalizeEbookExcerpt((chapter.content||'').slice(0,220)).slice(0,95);
    const matches=prefix.length>=18?starts.flatMap((start,position)=>start.includes(prefix)?[position]:[]):[];
    if (matches.length===1) contentMatches++;
    const target=matches.length===1?matches[0]:starts.length===original.chapters.length?index:-1;
    return {title:chapter.title,index:target};
  });
  if (verifyContent&&!contentMatches) {
    const probe=new Set(repaired.ebook.plain.flat().map(line=>normalizeEbookExcerpt(line).slice(0,90)).filter(line=>line.length>=24));
    if (!original.chapters.some(chapter=>Yh(chapter.content).some(line=>probe.has(normalizeEbookExcerpt(line).slice(0,90))))) return null;
  }
  return {book:repaired,file};
}

async function fileFromEbookSourceFolder(book) {
  const folder=await ebookFileStore('get',ebookSourceFolderKey);
  if (!folder || await folder.queryPermission({mode:'read'})!=='granted') return null;
  const path=book.filepath.split(/[\\/]/).filter(Boolean);
  const name=path.pop();
  if (!name || name.toLowerCase()!==book.filename.toLowerCase()) return null;
  for (let index=path.length-1;index>=0;index--) {
    if (path[index].toLowerCase()!==folder.name.toLowerCase()) continue;
    try {
      let directory=folder;
      for (const part of path.slice(index+1)) {
        if (part==='.'||part==='..') return null;
        directory=await directory.getDirectoryHandle(part);
      }
      return await (await directory.getFileHandle(name)).getFile();
    } catch(error) {
      if (error.name!=='NotFoundError' && error.name!=='TypeMismatchError') throw error;
    }
  }
  return null;
}

async function findReusableEbook(book,outlineOnly) {
  const source=await fileFromEbookSourceFolder(book).catch(()=>null);
  if (source) {
    const repaired=await prepareRepairedEbook(source,book,true,'',outlineOnly).catch(()=>null);
    if (repaired) return repaired;
  }
  const recents=Ui();
  if (!Array.isArray(recents)) return null;
  for (const recent of recents) {
    if (!recent || !ebookLocalPath(recent.filepath)||recent.size!==book.size||recent.filename?.toLowerCase()!==book.filename.toLowerCase()) continue;
    try {
      const record=await ebookFileStore('get',recent.filepath);
      if (record?.kind==='external' && await record.directory.queryPermission({mode:'read'})!=='granted') continue;
      const file=await loadEbookCopy(record);
      if (!file) continue;
      const repaired=await prepareRepairedEbook(file,book,true,recent.filepath,outlineOnly);
      if (repaired) return repaired;
    } catch {}
  }
  return null;
}

async function repairEbookFile(event) {
  const input=event.currentTarget,file=input.files?.[0];
  const intent=ebookPickerIntent;
  ebookPickerIntent=null;
  input.value='';
  if (!file || !activeEbookPair(intent?.pair)) return;
  const {pair,mode}=intent;
  ebookModeBusy.value=true;
  try {
    const repaired=await prepareRepairedEbook(file,pair.original);
    if (!activeEbookPair(pair)) return;
    attachNativeEbook(pair,repaired);
    if (mode==='native') setEbookViewMode(pair,mode);
    const digest=await ebookFileDigest(file);
    try {await saveEbookCopy(ebookRepairKey(pair.key),file,digest)}
    catch(error) {if (activeEbookPair(pair)) F('本次可切换正文，副本保存失败：'+error.message,4600)}
    if (activeEbookPair(pair) && mode==='ordinary') {
      F(pair.ordinaryToc?'已接回原书目录。':'原书目录无法定位到普通正文。');
    }
  } catch(error) {
    if (activeEbookPair(pair)) F('原书读取失败：'+error.message,4600);
  } finally {if (activeEbookPair(pair)) ebookModeBusy.value=false}
}

async function restoreRepairedEbook(book,outlineOnly=false) {
  try {
    if (book?.filepath && !ebookLocalPath(book.filepath) && typeof NativeDiskFile==='function') {
      const stat=await C('stat_file',{path:book.filepath});
      if (stat?.exists && stat.size===book.size) {
        const file=new NativeDiskFile(stat);
        return await prepareRepairedEbook(file,book,false,'',outlineOnly);
      }
    }
  } catch {}
  try {
    const record=await ebookFileStore('get',ebookRepairKey(book.filepath));
    if (record && (record.kind!=='external'||await record.directory.queryPermission({mode:'read'})==='granted')) {
      const file=await loadEbookCopy(record);
      return await prepareRepairedEbook(file,book,false,'',outlineOnly);
    }
  } catch {}
  return findReusableEbook(book,outlineOnly).catch(()=>null);
}

function restoredEbookProgress(book,progress) {
  if (!book.ebookMode || (book.ebookMode==='native')===!!progress.ebook) return progress;
  const position=book.ebookMode==='native'?book.ebook?.legacyMap?.[progress.chapterIndex]?.index:
    ebookViewPair?.native?.ebook.legacyMap?.findIndex(item=>item.index===progress.chapterIndex);
  return {...progress,chapterIndex:position>=0?position:progress.chapterIndex,scrollTop:0,percent:0};
}
