const kindlePosition=/^kindle:pos:fid:[\da-v]+:off:[\da-v]+$/i;
const kindleAnchor=position=>'k'+position.fid.toString(36)+'_'+position.off.toString(36);
const kindleNodeAnchor=node=>epubAnchor(node?.getAttribute('id')||node?.getAttribute('name')||node?.getAttribute('aid'));

async function openKindleSections(file,filepath,opened) {
  const {book,close}=opened||await openEbookParser(file,'azw3');
  let retained=false;
  async function dispose() {book.destroy?.();await close?.()}
  try {
    const legacy=typeof book.getIndexByFID!=='function';
    const reading=book.sections.flatMap((section,physical)=>typeof section.createDocument==='function'?[physical]:[]);
    if (!reading.length) return null;
    const indices=new Map(reading.map((physical,index)=>[physical,index]));
    const titles=new Map(),toc=[],destinations=new Map(),addresses=new Map();

    function target(href) {
      if (!(legacy?/^filepos:\d+$/i:kindlePosition).test(href||'')) return null;
      if (addresses.has(href)) return addresses.get(href);
      try {
        const [physical,position]=book.splitTOCHref(href);
        const index=indices.get(physical);
        const address=index===undefined?null:{href,index,anchor:legacy?epubAnchor(position):kindleAnchor(position)};
        addresses.set(href,address);
        return address;
      } catch {return null}
    }
    function walk(entries,depth=0) {
      if (depth>40) return;
      for (const entry of entries||[]) {
        const title=ebookWords(entry.label);
        const destination=target(entry.href);
        if (title&&(destination||entry.subitems?.length)) {
          const {index=-1,anchor=''}=destination||{};
          toc.push({title,depth,index,anchor,id:'t'+toc.length,serial:toc.length+1});
          if (destination) {
            if (!titles.has(index)) titles.set(index,title);
            if (!destinations.has(index)) destinations.set(index,[]);
            destinations.get(index).push(destination);
          }
        }
        if (entry.subitems?.length) walk(entry.subitems,depth+1);
      }
    }
    walk(book.toc);
    if (!destinations.size&&book.landmarks?.some(entry=>entry.type?.includes('toc'))) return null;
    const hasToc=!!destinations.size;
    const chapters=reading.map((physical,index)=>({title:titles.get(index)||'第 '+(index+1)+' 节',content:''}));
    const layout={filename:file.name,filepath,size:file.size,format:ebookFormat(file.name)==='mobi'?'mobi':'azw3',encoding:'UTF-8',chapters,
      ebook:{links:[],plain:chapters.map(()=>[]),nativeToc:hasToc,
        toc:hasToc?toc:chapters.map((chapter,index)=>({title:chapter.title,index,depth:0,id:'t'+index,serial:index+1,anchor:''}))}};

    async function readRecord(index) {
      const section=book.sections[reading[index]];
      if (!section) return null;
      if (section.size>24*1024*1024) throw Error('本节展开后的文本过大。');
      const doc=await section.createDocument();
      const body=doc?.body||doc?.getElementsByTagName('body')[0];
      return body?{doc,body,section,index}:null;
    }
    async function locate(href,origin,getRecord) {
      if (href?.startsWith('#')&&origin) {
        const id=ebookDecode(href.slice(1));
        const node=origin.doc.getElementById(id)||origin.body.querySelector('[name="'+CSS.escape(id)+'"]');
        return node?{record:origin,node}:null;
      }
      const destination=target(href);
      if (!destination) return null;
      const record=await getRecord(destination.index);
      if (!record) return null;
      try {
        const resolved=await book.resolveHref(href);
        const node=resolved?.anchor(record.doc);
        return {record,node:node||record.body};
      } catch {return {record,node:record.body}}
    }

    async function parse(index) {
      const record=await readRecord(index);
      if (!record) return {title:chapters[index].title,html:'<p>本节没有可读取的正文。</p>',
        plain:['本节没有可读取的正文。'],positions:{},links:[]};
      const anchors=new WeakMap(),pictures=new WeakMap(),sourceLinks=new WeakMap(),noteBodies=new WeakSet();
      const aliases={},linkList=[],rendering={anchors,pictures,sourceLinks,noteBodies,linkList};
      for (const node of record.body.querySelectorAll('[id],[name],[aid]')) {
        anchors.set(node,kindleNodeAnchor(node));
      }
      for (const entry of destinations.get(index)||[]) {
        const location=await locate(entry.href,record,()=>record);
        aliases[entry.anchor]=location?.node===record.body?'':kindleNodeAnchor(location?.node);
      }
      identifyEbookImages(record.body,record,'azw3',pictures);
      const references=[...record.body.querySelectorAll('a[href],a[filepos]')];
      references.forEach((link,ordinal)=>{
        const href=ebookLinkRef(link);
        const destination=target(href);
        const sameDocument=href?.startsWith('#');
        if (!sameDocument&&!destination) return;
        const label=ebookWords(link.textContent);
        const noteReference=/noteref|note-ref|footnote|endnote/.test(ebookNoteToken(link))||
          /^[\[\(【〔]?[\d一二三四五六七八九十*†‡]{1,4}[\]\)】〕]?$/.test(label)||
          !label&&!!link.querySelector('img,svg,image');
        sourceLinks.set(link,linkList.length);
        linkList.push({from:index,ordinal,href,index:destination?.index??index,anchor:destination?.anchor||'',
          note:'',noteReference});
      });
      const heading=record.body.querySelector('h1,h2,h3,h4');
      const {paragraphs,positions}=ebookPlainSection(record.body,anchors);
      return {title:titles.get(index)||ebookWords(heading?.textContent)||chapters[index].title,
        html:ebookMarkup(record.body,rendering),plain:paragraphs,positions,aliases,links:linkList};
    }

    async function resolveLink(link) {
      const records=new Map();
      function getRecord(index) {
        if (!records.has(index)) records.set(index,readRecord(index));
        return records.get(index);
      }
      const origin=link.noteReference||link.href.startsWith('#')?await getRecord(link.from):null;
      const find=(href,source)=>locate(href,source,getRecord);
      const destination=await find(link.href,origin);
      if (!destination) return link;
      const anchor=destination.node===destination.record.body?'':kindleNodeAnchor(destination.node);
      const reference=origin?.body.querySelectorAll('a[href],a[filepos]')[link.ordinal];
      const note=reference&&link.noteReference?await ebookGetNote(reference,destination,origin,find):null;
      if (!note) return {...link,anchor};
      const pictures=new WeakMap();
      identifyEbookImages(note,destination.record,'azw3',pictures);
      return {...link,anchor,note:ebookMarkup(note,{pictures,sourceLinks:new WeakMap(),anchors:new WeakMap(),
        noteBodies:new WeakSet(),linkList:[]},true)};
    }

    retained=true;
    async function readImage(path) {
      if (/^\d+$/.test(path)) return new Blob([await book.mobi.loadResource(Number(path)-1)]);
      return (await book.loadResourceBlob(path))[0];
    }
    return createCachedBookSections(layout,parse,dispose,resolveLink,readImage);
  } finally {if (!retained&&!opened) await dispose()}
}
