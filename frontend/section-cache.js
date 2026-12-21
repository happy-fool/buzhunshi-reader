const ebookSectionVersion=2;
const ebookSectionKey=(key,index)=>ebookLayoutKey(key)+':section:'+index;

function saveEbookSection(layout,index,chapter,generation) {
  const {filepath,filename,format}=layout;
  if (generation!==ebookLayoutGeneration||!canUseBookCache(filepath,filename,format)) return;
  const size=chapter.html.length+chapter.plain.reduce((sum,text)=>sum+text.length,0)+
    chapter.links.reduce((sum,link)=>sum+link.note.length,0);
  if (size<=3*1024*1024) {
    const record={version:ebookSectionVersion,filename,format,chapter};
    ebookFileStore('put',ebookSectionKey(filepath,index),record).catch(()=>{});
  }
}

function createCachedBookSections(layout,parse,dispose,resolveLink,readImage) {
  const pending=new Map();
  const active=new Set();
  let closed=false;
  let parsing=Promise.resolve();

  function run(work) {
    if (closed) return Promise.reject(Error('此书已关闭。'));
    // Kindle text and embedded resources can share a mutable decompression cursor.
    const task=(layout.format==='epub'?Promise.resolve():parsing).then(work);
    if (layout.format!=='epub') parsing=task.catch(()=>{});
    active.add(task);
    const finished=()=>active.delete(task);
    task.then(finished,finished);
    return task;
  }

  function load(index) {
    if (closed) return Promise.reject(Error('此书已关闭。'));
    if (!pending.has(index)) {
      const generation=ebookLayoutGeneration;
      const filepath=layout.filepath;
      const key=ebookSectionKey(filepath,index);
      const task=(async()=>{
        const available=()=>canUseBookCache(filepath,layout.filename,layout.format);
        const stored=available()?await ebookFileStore('get',key).catch(()=>null):null;
        if (available()&&stored?.version===ebookSectionVersion) return stored.chapter;
        const chapter=await run(()=>{
          if (closed) throw Error('此书已关闭。');
          return parse(index);
        });
        if (!closed&&filepath===layout.filepath) saveEbookSection(layout,index,chapter,generation);
        return chapter;
      })();
      pending.set(index,task.finally(()=>pending.delete(index)));
    }
    return pending.get(index);
  }

  return {
    layout,load,parse,length:layout.chapters.length,
    readImage:path=>run(()=>readImage(path)),
    resolveLink:resolveLink&& (link=>run(()=>{
      if (closed) throw Error('此书已关闭。');
      return resolveLink(link);
    })),
    async close() {
      if (closed) return;
      closed=true;
      await Promise.allSettled([...pending.values(),...active]);
      await dispose();
    }
  };
}

function saveSectionOutline(layout) {
  const {filepath,filename,size,format,chapters,ebook}=layout;
  if (!canUseBookCache(filepath,filename,format)) return;
  const record={outlineVersion:1,filename,size,format,titles:chapters.map(chapter=>chapter.title),
    toc:ebook.toc,nativeToc:ebook.nativeToc};
  ebookFileStore('put',ebookLayoutKey(filepath),record).catch(()=>{});
}

function cachedSectionSource(record,file,key) {
  if (!canUseBookCache(key,file.name)||record?.outlineVersion!==1||record.filename!==file.name||
      record.size!==file.size||!record.titles?.length||!Array.isArray(record.toc)) return null;
  const layout={filename:file.name,filepath:key,size:file.size,format:record.format,encoding:'UTF-8',
    chapters:record.titles.map(title=>({title,content:''})),
    ebook:{links:[],plain:record.titles.map(()=>[]),toc:record.toc,nativeToc:record.nativeToc}};
  let parser;
  function getParser() {
    parser??=(record.format==='epub'?openEpubSections(file,key):openKindleSections(file,key)).then(source=>{
      if (!source) throw Error('无法读取已缓存目录对应的原书。');
      return source;
    }).catch(error=>{parser=null;throw error});
    return parser;
  }
  const source=createCachedBookSections(layout,async index=>(await getParser()).parse(index),
    async()=>{await (await parser)?.close()},async link=>(await getParser()).resolveLink(link),
    async path=>(await getParser()).readImage(path));
  source.restored=true;
  return source;
}
