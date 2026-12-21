const ebookLayoutPrefix='v21-layout:';
const ebookLayoutKey=key=>ebookLayoutPrefix+key;
const ebookLayoutVersion=2;
let ebookLayoutGeneration=0;
let ebookImageWatch;

function ebookLayoutRange() {
  return IDBKeyRange.bound(ebookLayoutPrefix,ebookLayoutPrefix+'\uffff');
}

function clearEbookLayoutCache() {
  return whileClearingBookCache(()=>ebookFileStore('delete-range',ebookLayoutRange()));
}

function formatEbookCacheSize(bytes) {
  if (bytes<1024) return bytes+' B';
  if (bytes<1024**2) return (bytes/1024).toFixed(1)+' KB';
  return (bytes/1024**2).toFixed(2)+' MB';
}

function readEbookLayout(key,filename) {
  return canUseBookCache(key,filename)?ebookFileStore('get',ebookLayoutKey(key)).catch(()=>null):Promise.resolve(null);
}

async function prepareStoredEbook(file,key,stamp='',layout=readEbookLayout(key,file.name)) {
  const generation=ebookLayoutGeneration;
  const cached=await layout;
  const saved=reusableEbookLayout(file,key,stamp,cached);
  if (saved) return saved;
  const book=await prepareEbook(file,key);
  cacheEbookLayout(book,stamp,generation);
  return book;
}

function reusableEbookLayout(file,key,stamp,cached) {
  return canUseBookCache(key,file.name)&&cached?.version===ebookLayoutVersion&&cached.stamp===stamp&&
    cached.book?.filename===file.name&&cached.book.size===file.size?cached.book:null;
}

async function prepareSectionReading(file,key,opening,cached) {
  const resumed=cachedSectionSource(cached,file,key);
  if (resumed) {
    bookOpeningStage(opening,'读取已缓存的目录');
    return {sections:resumed};
  }
  const epub=ebookFormat(file.name)==='epub';
  if (epub) return {sections:await openEpubSections(file,key)};
  const saved=reusableEbookLayout(file,key,'',cached);
  if (saved) return {book:saved};
  bookOpeningStage(opening,'读取 Kindle 目录与定位索引');
  const opened=await openEbookParser(file,'azw3');
  let sections;
  try {sections=await openKindleSections(file,key,opened)}
  catch(error) {opened.book.destroy?.();await opened.close?.();throw error}
  if (sections) return {sections};
  const generation=ebookLayoutGeneration;
  bookOpeningStage(opening,'解析整本 Kindle 正文');
  const book=await prepareEbook(file,key,opened);
  if (key) cacheEbookLayout(book,'',generation);
  return {book};
}

function cacheEbookLayout(book,stamp,generation) {
  if (generation!==ebookLayoutGeneration||!canUseBookCache(book.filepath,book.filename,book.format)) return;
  const size=book.chapters.reduce((sum,chapter)=>sum+chapter.content.length,0)+
    book.ebook.plain.reduce((sum,lines)=>sum+lines.reduce((total,line)=>total+line.length,0),0)+
    book.ebook.links.reduce((sum,link)=>sum+link.note.length,0);
  if (size<=12*1024*1024) {
    ebookFileStore('put',ebookLayoutKey(book.filepath),{version:ebookLayoutVersion,stamp,book}).catch(()=>{});
  }
}

async function prepareImportedEbook(file,opening) {
  const digestTask=ebookFileDigest(file,opening);
  const previouslyOpened=knownEbookImport(file);
  if (previouslyOpened) {
    const digest=await digestTask;
    bookOpeningStage(opening,'读取解析缓存与正文');
    const key='xiyue-ebook:'+digest;
    return {digest,...await prepareSectionReading(file,key,opening,await readEbookLayout(key,file.name))};
  }
  const generation=ebookLayoutGeneration;
  const preparing=prepareSectionReading(file,'',opening,null);
  let digest,prepared;
  try {[digest,prepared]=await Promise.all([digestTask,preparing])}
  catch(error) {preparing.then(result=>result.sections?.close()).catch(()=>{});throw error}
  const key='xiyue-ebook:'+digest;
  if (prepared.sections) prepared.sections.layout.filepath=key;
  else {
    prepared.book.filepath=key;
    cacheEbookLayout(prepared.book,'',generation);
  }
  return {digest,...prepared};
}

function knownEbookImport(file) {
  return Ui().some(item=>ebookLocalPath(item.filepath)&&item.filename===file.name&&item.size===file.size);
}

function deleteStoredEbook(key) {
  ebookFileStore('delete',key).catch(()=>{});
  ebookFileStore('delete',ebookLayoutKey(key)).catch(()=>{});
  const prefix=ebookLayoutKey(key)+':section:';
  ebookFileStore('delete-range',IDBKeyRange.bound(prefix,prefix+'\uffff')).catch(()=>{});
}

function ebookInlineImage(source) {
  const comma=source.indexOf(',');
  if (comma<0 || source.length>ebookImageLimit*3) return null;
  const header=source.slice(5,comma).toLowerCase();
  const payload=source.slice(comma+1);
  const content=header.endsWith(';base64')?Uint8Array.from(atob(payload),char=>char.charCodeAt(0)):decodeURIComponent(payload);
  return new Blob([content],{type:header.split(';',1)[0]});
}

const ebookSvgTags=new Set('svg g path rect circle ellipse line polyline polygon defs linearGradient radialGradient stop clipPath mask pattern title desc text tspan use image symbol'.split(' '));
const ebookSvgAttrs=new Set('id xmlns xmlns:xlink viewBox width height preserveAspectRatio x y x1 x2 y1 y2 dx dy cx cy r rx ry fx fy fr d points transform opacity fill fill-opacity fill-rule stroke stroke-width stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity gradientUnits gradientTransform spreadMethod offset stop-color stop-opacity clip-path clip-rule clipPathUnits mask maskUnits maskContentUnits patternUnits patternContentUnits patternTransform text-anchor dominant-baseline font-size font-family font-weight href xlink:href'.split(' '));

async function ebookSafeSvg(blob) {
  const doc=new DOMParser().parseFromString(await blob.text(),'image/svg+xml');
  const svg=doc.documentElement;
  if (svg.localName!=='svg' || doc.querySelector('parsererror')) return null;
  for (const element of [svg,...svg.querySelectorAll('*')]) {
    if (!ebookSvgTags.has(element.localName)) {element.remove();continue}
    for (const attribute of Array.from(element.attributes)) {
      const {name,value}=attribute;
      const reference=name==='href'||name==='xlink:href';
      const allowedReference=/^#[\w.:-]+$/.test(value) ||
        (element.localName==='image' && /^data:image\/(?:png|jpeg|gif|webp|bmp|avif);base64,[a-z\d+/=\s]+$/i.test(value));
      if (!ebookSvgAttrs.has(name) || (reference&&!allowedReference) ||
          (/url\s*\(/i.test(value)&&!/^url\(\s*#[\w.:-]+\s*\)$/i.test(value))) element.removeAttributeNode(attribute);
    }
  }
  svg.setAttribute('xmlns','http://www.w3.org/2000/svg');
  return new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml'});
}

function createEbookImageWatch(root,file,format,readImage) {
  const budget=32*1024*1024;
  let parser,closed=false,active=0,cachedBytes=0;
  const images=new Map(),queue=[];
  async function read(source) {
    let blob;
    if (/^data:/i.test(source)) blob=ebookInlineImage(source);
    else if (readImage) blob=await readImage(source);
    else {
      parser??=format==='epub'?openEpubArchive(file):openEbookParser(file,format);
      const packageData=await parser;
      if (closed) return '';
      if (format==='epub') blob=await packageData.loadBlob(source);
      else if (/^\d+$/.test(source)) blob=new Blob([await packageData.book.mobi.loadResource(Number(source)-1)]);
      else [blob]=await packageData.book.loadResourceBlob(source);
    }
    if (!blob?.size || blob.size>ebookImageLimit) return '';
    const header=new Uint8Array(await blob.slice(0,48).arrayBuffer());
    const type=ebookRasterType(header);
    if (type) blob=blob.slice(0,blob.size,type);
    else if (blob.type==='image/svg+xml' || new TextDecoder().decode(header).trimStart().startsWith('<')) blob=await ebookSafeSvg(blob);
    else return '';
    if (!blob || closed) return '';
    return new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(reader.result);
      reader.onerror=()=>reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }
  function advance() {
    if (closed) {
      while (queue.length) queue.shift().resolve('');
      return;
    }
    while (active<3 && queue.length) {
      const {source,resolve,entry}=queue.shift();
      active++;
      read(source).catch(()=>'').then(url=>{
        entry.size=url.length;
        cachedBytes+=entry.size;
        for (const [key,cached] of images) {
          if (cachedBytes<=budget) break;
          if (!cached.size || cached===entry) continue;
          cachedBytes-=cached.size;
          images.delete(key);
        }
        resolve(url);
      }).finally(()=>{active--;advance()});
    }
  }
  function load(node) {
    const source=node.dataset.ebookImage;
    if (!source || node.hasAttribute('src') || closed) return;
    let entry=images.get(source);
    if (entry) {
      images.delete(source);
      images.set(source,entry);
    } else {
      entry={size:0};
      entry.promise=new Promise(resolve=>queue.push({source,resolve,entry}));
      images.set(source,entry);
      advance();
    }
    entry.promise.then(url=>{
      if (closed || !node.isConnected) return;
      const failed=()=>{
        if (node.closest('.ebook-note-reference')) {node.replaceWith('ⓘ');return}
        const label=document.createElement('span');
        label.className='ebook-image-fallback';
        label.textContent=node.alt?'图片无法显示 · '+node.alt:'图片无法显示';
        if (node.dataset.ebookAnchor) label.dataset.ebookAnchor=node.dataset.ebookAnchor;
        node.replaceWith(label);
      };
      if (!url) {failed();return}
      node.addEventListener('error',failed,{once:true});
      const rect=node.getBoundingClientRect();
      if (root.contains(node) && rect.bottom<=root.getBoundingClientRect().top) {
        const offset=root.scrollTop;
        node.addEventListener('load',()=>{
          if (node.isConnected && Math.abs(root.scrollTop-offset)<1) {
            root.scrollTop+=node.getBoundingClientRect().height-rect.height;
          }
        },{once:true});
      }
      node.src=url;
    });
  }
  const observer=new IntersectionObserver(entries=>{
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      load(entry.target);
    }
  },{root,rootMargin:'240px 0px'});
  const watched=new Set();
  function scan() {
    for (const node of watched) {
      if (!root.contains(node)) {observer.unobserve(node);watched.delete(node)}
    }
    root.querySelectorAll('img[data-ebook-image]').forEach(node=>{
      if (!watched.has(node)) {watched.add(node);observer.observe(node)}
    });
  }
  const mutations=new MutationObserver(scan);
  mutations.observe(root,{childList:true,subtree:true});
  scan();
  return {
    root,file,load,
    close() {
      closed=true;
      mutations.disconnect();
      observer.disconnect();
      advance();
      const release=()=>parser?.then(({book,close})=>{book?.destroy?.();return close?.()}).catch(()=>{});
      Promise.all([...images.values()].map(entry=>entry.promise)).then(release);
    }
  };
}

function syncEbookImageWatch() {
  const root=b.value;
  const file=s.value?.ebookMode==='native'&&ebookViewPair?.key===s.value.filepath?ebookViewPair.file:null;
  if (ebookImageWatch && (ebookImageWatch.root!==root || ebookImageWatch.file!==file)) {
    ebookImageWatch.close();
    ebookImageWatch=null;
  }
  if (!ebookImageWatch && root && file) ebookImageWatch=createEbookImageWatch(root,file,s.value.format,ebookViewPair.sections?.readImage);
}

xn([s,b],syncEbookImageWatch,{flush:'post'});
