function epubLocation(href,origin) {
  if (!href) return null;
  try {
    const resolved=origin?origin.section.resolveHref(href):href;
    if (!resolved || /^[a-z][\w+.-]*:/i.test(resolved) || resolved.startsWith('//')) return null;
    const hash=resolved.indexOf('#');
    return {
      path:ebookDecode(hash<0?resolved:resolved.slice(0,hash)),
      id:hash<0?'':ebookDecode(resolved.slice(hash+1))
    };
  } catch {return null}
}

const epubAnchor=id=>id?'r'+Array.from(id,char=>char.codePointAt(0).toString(36)).join('_'):'';

async function openEpubSections(file,filepath) {
  const {book,close,readImage,readText}=await openEbookParser(file,'epub');
  const cssCache=new Map();
  try {
    const outline=[],titles=new Map(),targets=new Set();
    function walk(nodes,depth=0) {
      if (depth>40) return;
      for (const entry of nodes||[]) {
        const title=ebookWords(entry.label);
        const target=epubLocation(entry.href);
        if (title && (target||entry.subitems?.length)) {
          outline.push({title,depth,target});
          if (target) targets.add(target.path);
        }
        if (entry.subitems?.length) walk(entry.subitems,depth+1);
      }
    }
    walk(book.toc);
    const sectionsByPath=new Map(book.sections.map(section=>[ebookDecode(section.id),section]));
    let reading=book.sections.filter(section=>section.linear!=='no'||targets.has(ebookDecode(section.id)));
    if (!reading.length) reading=book.sections;
    if (!reading.length) throw Error('书内没有可读取的正文。');
    const indices=new Map(reading.map((section,index)=>[ebookDecode(section.id),index]));
    const nativeToc=outline.map(({title,depth,target},serial)=>{
      const index=indices.get(target?.path)??-1;
      if (index>=0 && !titles.has(index)) titles.set(index,title);
      return {title,depth,index,serial:serial+1,id:'t'+serial,anchor:epubAnchor(target?.id)};
    });
    const hasToc=nativeToc.some(row=>row.index>=0);
    const chapters=reading.map((section,index)=>({title:titles.get(index)||'第 '+(index+1)+' 节',content:''}));
    const toc=hasToc?nativeToc:chapters.map((chapter,index)=>({
      title:chapter.title,index,depth:0,serial:index+1,id:'t'+index,anchor:''
    }));
    const layout={filename:file.name,filepath,size:file.size,format:'epub',encoding:'UTF-8',chapters,
      ebook:{links:[],toc,nativeToc:hasToc,plain:chapters.map(()=>[])}};

    function documentLookup() {
      const docs=new Map();
      async function getRecord(path) {
        if (!docs.has(path)) docs.set(path,(async()=>{
          let section=sectionsByPath.get(path),doc;
          if (section) doc=await section.createDocument();
          else {
            const item=book.resources.getItemByHref(path);
            if (!item || !['application/xhtml+xml','text/html'].includes(item.mediaType)) return null;
            doc=await book.loadDocument(item);
            section={resolveHref:href=>{
              const url=new URL(href,new URL(item.href,'https://book.invalid/'));
              return url.origin==='https://book.invalid'?url.pathname.slice(1)+url.hash:null;
            }};
          }
          const body=doc?.body||doc?.getElementsByTagName('body')[0];
          return body?{path,body,doc,section}:null;
        })());
        return docs.get(path);
      }
      async function locate(href,origin) {
        const target=epubLocation(href,origin);
        if (!target) return null;
        try {
          const record=await getRecord(target.path);
          const node=target.id?record?.doc.getElementById(target.id)||
            record?.body.querySelector('[name="'+CSS.escape(target.id)+'"]'):record?.body;
          return node?{record,node}:null;
        } catch {return null}
      }
      return {getRecord,locate};
    }
    async function parse(index) {
      const {getRecord,locate}=documentLookup();
      const record=await getRecord(ebookDecode(reading[index].id));
      if (!record) return {title:chapters[index].title,html:'<p>本节没有可读取的正文。</p>',
        plain:['本节没有可读取的正文。'],positions:{},links:[]};
      const anchors=new WeakMap(),pictures=new WeakMap(),sourceLinks=new WeakMap(),noteBodies=new WeakSet();
      const linkList=[],noteCache=new WeakMap();
      const rendering={anchors,pictures,sourceLinks,noteBodies,linkList};
      for (const node of record.body.querySelectorAll('[id],[name]')) {
        const token=epubAnchor(node.getAttribute('id')||node.getAttribute('name'));
        if (token) anchors.set(node,token);
      }
      identifyEbookImages(record.body,record,'epub',pictures);
      for (const [ordinal,link] of [...record.body.querySelectorAll('a[href]')].entries()) {
        const href=ebookLinkRef(link);
        const target=epubLocation(href,record);
        if (!target) continue;
        const targetIndex=indices.get(target.path)??-1;
        const label=ebookWords(link.textContent);
        const type=ebookNoteToken(link);
        const noteMarker=!/backlink|backref/.test(type)&&(/noteref|note-ref|footnote|endnote/.test(type)||
          /^[\[\(【〔]?[\d一二三四五六七八九十*†‡]{1,4}[\]\)】〕]?$/.test(label)||
          !label&&link.querySelector('img,svg,image')||/^(?:fn[-_:]?\d|foot[-_]?note|end[-_]?note|note[-_]?\d)/i.test(target.id));
        const isPossibleNote=target.id&&(target.path===record.path||targetIndex<0||noteMarker);
        if (target.id&&noteMarker&&target.path!==record.path) {
          sourceLinks.set(link,linkList.length);
          linkList.push({from:index,ordinal,href,index:targetIndex,anchor:epubAnchor(target.id),
            note:'',noteReference:true});
          continue;
        }
        let note=null;
        if (isPossibleNote) {
          const destination=await locate(href,record);
          if (destination) note=await ebookGetNote(link,destination,record,locate);
          if (note&&!noteCache.has(note)) {
            identifyEbookImages(note,destination.record,'epub',pictures);
            noteCache.set(note,ebookMarkup(note,rendering,true));
            if (destination.record===record) noteBodies.add(note);
          }
        }
        if (!note && targetIndex<0) continue;
        sourceLinks.set(link,linkList.length);
        linkList.push({index:targetIndex,anchor:epubAnchor(target.id),note:note?noteCache.get(note):''});
      }
      const {paragraphs,positions}=ebookPlainSection(record.body,anchors);
      const heading=record.body.querySelector('h1,h2,h3,h4');
      const css=await ebookExtractSectionCss(record.doc,record,readText,cssCache);
      return {title:titles.get(index)||ebookWords(heading?.textContent)||chapters[index].title,
        html:ebookMarkup(record.body,rendering),css,plain:paragraphs,positions,links:linkList};
    }

    async function resolveLink(link) {
      const {getRecord,locate}=documentLookup();
      const origin=await getRecord(ebookDecode(reading[link.from].id));
      const reference=origin?.body.querySelectorAll('a[href]')[link.ordinal];
      const destination=reference&&await locate(link.href,origin);
      const note=destination&&await ebookGetNote(reference,destination,origin,locate);
      if (!note) {
        if (link.index<0) throw Error('无法定位此注释。');
        return link;
      }
      const pictures=new WeakMap();
      identifyEbookImages(note,destination.record,'epub',pictures);
      return {...link,note:ebookMarkup(note,{pictures,sourceLinks:new WeakMap(),anchors:new WeakMap()},true)};
    }
    return createCachedBookSections(layout,parse,async()=>{
      book.destroy?.();
      await close?.();
    },resolveLink,readImage);
  } catch(error) {book.destroy?.();await close?.();throw error}
}
