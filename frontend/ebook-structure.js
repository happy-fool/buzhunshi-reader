const ebookFormat = name => /\.(epub|azw3|awz3|mobi)$/i.exec(name)?.[1]?.toLowerCase();
const ebookLocalPath = path => /^xiyue-ebook:[a-f0-9]{64}$/.test(path);
const ebookFileLimit = 160*1024*1024;
const ebookMarkupLimit = 80*1024*1024;
const ebookImageLimit = 12*1024*1024;
const ebookTags = new Set('a abbr aside b blockquote br caption cite code dd del details div dl dt em figcaption figure h1 h2 h3 h4 h5 h6 hr i img li mark ol p pre q rp rt ruby s section small span strong sub summary sup table tbody td th thead tr u ul'.split(' '));
const ebookOmit = new Set('script style iframe frame object embed base link meta template form input select textarea button audio video canvas svg math'.split(' '));
const ebookWords = text => (text || '').replace(/\s+/g,' ').trim();
const ebookDecode = text => {try {return decodeURIComponent(text)} catch {return text}};

async function openEpubArchive(file) {
  const parser=ReaderEbookParsers;
  parser.configure({useWebWorkers:false});
  const reader=file?.isNativeDiskFile&&typeof createNativeZipReader==='function'?createNativeZipReader(file):new parser.BlobReader(file);
  const zip=new parser.ZipReader(reader);
  try {
    const entries=new Map((await zip.getEntries()).map(entry=>[entry.filename,entry]));
    const counted=new Set();
    let loaded=0;
    const entryFor=name=>entries.get(name)||entries.get(ebookDecode(name));
    function loadText(name) {
      const entry=entryFor(name);
      if (!entry) return null;
      if (!counted.has(entry.filename)) {
        loaded+=entry.uncompressedSize;
        counted.add(entry.filename);
      }
      if (loaded>ebookMarkupLimit || entry.uncompressedSize>24*1024*1024) throw Error('电子书展开后的文本过大。');
      return entry.getData(new parser.TextWriter());
    }
    function loadBlob(name,type) {
      const entry=entryFor(name)||entryFor(name.split(/[?#]/,1)[0]);
      if (!entry || entry.uncompressedSize>ebookImageLimit) return null;
      return entry.getData(new parser.BlobWriter(type));
    }
    return {loadText,loadBlob,getSize:name=>entryFor(name)?.uncompressedSize||0,close:()=>zip.close()};
  } catch(error) {await zip.close();throw error}
}

const ebookSafeStyleProps = new Set([
  'color','background','background-color','background-image','opacity',
  'border','border-top','border-right','border-bottom','border-left',
  'border-width','border-style','border-color','border-radius','box-shadow',
  'margin','margin-top','margin-right','margin-bottom','margin-left',
  'padding','padding-top','padding-right','padding-bottom','padding-left',
  'width','max-width','min-width','height','max-height','box-sizing',
  'font-size','font-weight','font-style','font-variant','line-height',
  'letter-spacing','text-align','text-indent','text-decoration','text-transform',
  'vertical-align','white-space','word-break','overflow-wrap','list-style','list-style-type',
  'display','float','clear','align-items','justify-content','gap'
]);

function ebookSanitizeStyle(raw, forBody=false) {
  if (!raw || typeof raw !== 'string') return '';
  const out = [];
  for (const part of raw.split(';')) {
    const colon = part.indexOf(':');
    if (colon < 1) continue;
    const prop = part.slice(0, colon).trim().toLowerCase();
    let val = part.slice(colon + 1).trim();
    if (!val || !ebookSafeStyleProps.has(prop)) continue;
    if (forBody && (prop === 'width' || prop === 'height' || prop === 'margin' || prop === 'padding' || prop === 'background' || prop === 'background-color' || prop === 'color')) continue;
    const low = val.toLowerCase();
    if (/url\s*\(|expression\s*\(|javascript:|@import|-moz-binding|behavior:|100v[hw]|!important/i.test(low)) continue;
    if (prop === 'background-image' && !/^(?:none|linear-gradient|radial-gradient)\b/i.test(low)) continue;
    if (prop === 'display' && !/^(?:block|inline|inline-block|flex|inline-flex|table|table-row|table-cell|list-item|none)$/i.test(low)) continue;
    if (prop === 'float' && !/^(?:left|right|none)$/i.test(low)) continue;
    out.push(prop + ':' + val);
  }
  return out.join(';');
}

function ebookSanitizeClasses(raw) {
  if (!raw || typeof raw !== 'string') return [];
  const res = [];
  for (const token of raw.trim().split(/\s+/)) {
    if (/^[a-zA-Z_-][a-zA-Z0-9_-]{0,48}$/.test(token)) res.push('ep-' + token);
  }
  return res;
}

function ebookScopeCss(rawCss) {
  if (!rawCss || typeof rawCss !== 'string') return '';
  let css = rawCss.replace(/\/\*[\s\S]*?\*\//g, '');
  css = css.replace(/@(?:import|charset|namespace)\b[^;]*;/gi, '');
  const scope = '.ebook-content.ebook-rich-css';
  const out = [];
  let idx = 0, len = css.length;
  function readBlock(start) {
    let depth = 1, p = start;
    while (p < len && depth > 0) {
      if (css[p] === '{') depth++;
      else if (css[p] === '}') depth--;
      p++;
    }
    return [css.slice(start, Math.max(start, p - 1)), p];
  }
  function process(src) {
    let i = 0, n = src.length;
    while (i < n && out.length < 400) {
      const open = src.indexOf('{', i);
      if (open < 0) break;
      const head = src.slice(i, open).trim();
      let depth = 1, p = open + 1;
      while (p < n && depth > 0) {
        if (src[p] === '{') depth++;
        else if (src[p] === '}') depth--;
        p++;
      }
      const body = src.slice(open + 1, Math.max(open + 1, p - 1));
      i = p;
      if (!head) continue;
      if (head.startsWith('@')) {
        if (/^@media\b/i.test(head)) {
          const inner = [];
          const prevLen = out.length;
          process(body);
          if (out.length > prevLen) {
            inner.push(...out.splice(prevLen));
            out.push(head + '{' + inner.join('') + '}');
          }
        }
        continue;
      }
      const isRootOnly = /^(?:html|body)$/i.test(head);
      const safeDecls = ebookSanitizeStyle(body, isRootOnly);
      if (!safeDecls) continue;
      const scopedSelectors = head.split(',').map(sel => {
        let s = sel.trim();
        if (!s || /::?(?:before|after)/i.test(s) && /content\s*:/i.test(body)) return '';
        s = s.replace(/\.([a-zA-Z_-][a-zA-Z0-9_-]*)/g, '.ep-$1');
        if (/^(?:html|body)$/i.test(s)) return scope;
        s = s.replace(/^(?:html|body)\s+/i, '');
        return scope + ' ' + s;
      }).filter(Boolean);
      if (scopedSelectors.length) out.push(scopedSelectors.join(',') + '{' + safeDecls + '}');
    }
  }
  process(css);
  return out.join('\n').slice(0, 65536);
}

async function ebookExtractSectionCss(doc, record, loadText, cssCache) {
  if (!doc) return '';
  const chunks = [];
  if (typeof loadText === 'function' && record?.section?.resolveHref) {
    for (const link of doc.querySelectorAll('link[rel~="stylesheet"][href]')) {
      const href = link.getAttribute('href');
      if (!href) continue;
      let resolved = '';
      try { resolved = ebookDecode(record.section.resolveHref(href).split(/[?#]/, 1)[0]); } catch {}
      if (!resolved) continue;
      if (cssCache && cssCache.has(resolved)) {
        const cached = cssCache.get(resolved);
        if (cached) chunks.push(cached);
        continue;
      }
      try {
        const raw = await loadText(resolved);
        const scoped = raw ? ebookScopeCss(raw) : '';
        cssCache?.set(resolved, scoped);
        if (scoped) chunks.push(scoped);
      } catch {
        cssCache?.set(resolved, '');
      }
    }
  }
  for (const styleEl of doc.querySelectorAll('style')) {
    const scoped = ebookScopeCss(styleEl.textContent || '');
    if (scoped) chunks.push(scoped);
  }
  return chunks.join('\n').slice(0, 65536);
}

async function openEbookParser(file,format) {
  const parser=ReaderEbookParsers;
  if (format==='epub') {
    const archive=await openEpubArchive(file);
    try {
      const book=await new parser.EPUB(archive).init();
      return {book,close:archive.close,readImage:archive.loadBlob,readText:archive.loadText};
    } catch(error) {await archive.close();throw error}
  }
  if (!await parser.isMOBI(file)) throw Error('文件不是有效的 MOBI 或 AZW3 电子书。');
  const kindle=new parser.MOBI({unzlib:parser.unzlibSync});
  return {book:await kindle.open(file)};
}

function ebookNoteToken(node) {
  return [node.getAttribute('epub:type'),node.getAttribute('role'),node.getAttribute('class')].join(' ').toLowerCase();
}

function ebookRasterType(bytes) {
  if (bytes[0]===0xff && bytes[1]===0xd8 && bytes[2]===0xff) return 'image/jpeg';
  if (bytes[0]===0x89 && bytes[1]===0x50 && bytes[2]===0x4e && bytes[3]===0x47) return 'image/png';
  if (String.fromCharCode(...bytes.slice(0,4))==='GIF8') return 'image/gif';
  if (String.fromCharCode(...bytes.slice(8,12))==='WEBP') return 'image/webp';
  if (bytes[0]===0x42 && bytes[1]===0x4d) return 'image/bmp';
  if (String.fromCharCode(...bytes.slice(4,8))==='ftyp' &&
      /avi[fs]/.test(String.fromCharCode(...bytes.slice(8)))) return 'image/avif';
  return '';
}

const ebookPlainBlocks=new Set('address article aside blockquote dd div dl dt figcaption figure h1 h2 h3 h4 h5 h6 li ol p pre section table td th tr ul'.split(' '));

function ebookPlainSection(body,anchors) {
  const paragraphs=[], positions={};
  let text='';
  function flush() {
    const value=ebookWords(text);
    if (value) paragraphs.push(value);
    text='';
  }
  function collect(node) {
    if (node.nodeType===3) {text+=node.nodeValue;return}
    if (node.nodeType!==1 || ebookOmit.has(node.localName)) return;
    const block=ebookPlainBlocks.has(node.localName);
    if (block || node.localName==='br') flush();
    const target=anchors.get(node);
    if (target) positions[target]=paragraphs.length;
    for (const child of node.childNodes) collect(child);
    if (block) flush();
  }
  for (const node of body.childNodes) collect(node);
  flush();
  return {paragraphs,positions};
}

function ebookImageSource(node,record,format) {
  const wrapped=node.localName==='svg'?node.querySelector('image'):null;
  const sourceSet=node.getAttribute('srcset')||node.closest('picture')?.querySelector('source[srcset]')?.getAttribute('srcset');
  const src=(node.getAttribute('src')||node.getAttribute('recindex')||wrapped?.getAttribute('href')||
    wrapped?.getAttribute('xlink:href')||sourceSet?.trim().split(/[\s,]+/,1)[0]||'').trim();
  if (!src && node.localName==='svg') return 'data:image/svg+xml,'+encodeURIComponent(new XMLSerializer().serializeToString(node));
  if (!src) return '';
  if (/^data:image\/(?:png|jpeg|gif|webp|bmp|avif|svg\+xml)(?:;base64)?,/i.test(src)) return src;
  if (format!=='epub') return /^(?:kindle:embed:[\da-v]+(?:\?mime=image\/[a-z0-9.+-]+)?|\d+)$/i.test(src)?src:'';
  try {
    const key=record.section.resolveHref(src);
    return key&&!/^[a-z][\w+.-]*:/i.test(key)&&!key.startsWith('//')?key:'';
  } catch {return ''}
}

function ebookLinkRef(node) {
  const filepos=node.getAttribute('filepos');
  return filepos ? 'filepos:'+filepos : node.getAttribute('href');
}
function ebookNoteBody(node) {
  const container=node.closest('aside,li,dd,[epub\\:type~="footnote"],[role="doc-footnote"],[role="doc-endnote"]');
  if (container) return container;
  if (!ebookWords(node.textContent)) {
    const nested=node.closest('p,blockquote');
    if (nested && ebookWords(nested.textContent)) return nested;
    if (node.nextElementSibling) return node.nextElementSibling;
    if (node.parentElement?.localName==='p' && node.parentElement.nextElementSibling) return node.parentElement.nextElementSibling;
    return null;
  }
  return node;
}
async function ebookGetNote(reference,target,origin,locate) {
  const linkType=ebookNoteToken(reference);
  if (/backlink|backref|doc-backlink/.test(linkType)) return null;
  const candidate=ebookNoteBody(target.node);
  if (!candidate || /^(body|html)$/i.test(candidate.localName)) return null;
  const marker=/\b(?:noteref|note-ref|doc-noteref|footnote-ref|footnote-link|endnote-ref)\b/i.test(linkType);
  const noteTag=ebookNoteToken(candidate)+' '+ebookNoteToken(target.node);
  if (marker || /\b(?:doc-footnote|doc-endnote|footnote|endnote|rearnote|foot-note)\b/i.test(noteTag) ||
    /^(?:fn[-_:]?\d|foot[-_]?note|end[-_]?note|note[-_]?\d)/i.test(target.node.getAttribute('id')||'')) return candidate;
  const label=ebookWords(reference.textContent);
  const iconOnly=!label && reference.querySelector('img,svg,image');
  if (!iconOnly && !/^[\[\(【〔]?[\d一二三四五六七八九十*†‡]{1,4}[\]\)】〕]?$/.test(label)) return null;
  for (const back of candidate.querySelectorAll('a[href],a[filepos]')) {
    const reverse=await locate(ebookLinkRef(back),target.record);
    // MOBI6 may place the byte-offset anchor immediately before the reference's paragraph.
    if (reverse?.record===origin&&reverse.node.nextElementSibling&&/^filepos\d+$/.test(reverse.node.id)&&
        reverse.node.nextElementSibling===reference.closest('p')) return candidate;
    if (reverse?.record===origin && (reverse.node===reference || reverse.node.contains(reference) && reverse.node!==origin.body ||
      reverse.node.nextElementSibling===reference || reverse.node.parentElement?.contains(reference) &&
      /^(p|sup|span)$/i.test(reverse.node.parentElement.localName))) return candidate;
  }
  return null;
}

function identifyEbookImages(container,record,format,pictures) {
  for (const node of container.querySelectorAll('img,svg')) {
    const source=ebookImageSource(node,record,format);
    if (source) pictures.set(node,source);
  }
}


function ebookMarkup(source,{pictures,sourceLinks,anchors,linkList,noteBodies},forNote=false) {
  const container=document.createElement('div');
  function copy(node,parent) {
    if (node.nodeType===3) {parent.append(document.createTextNode(node.nodeValue));return}
    if (node.nodeType!==1) return;
    const tag=node.localName.toLowerCase();
    const image=pictures.get(node);
    if (image) {
      const element=document.createElement('img');
      element.dataset.ebookImage=image;
      element.alt=node.getAttribute('alt')||node.getAttribute('aria-label')||node.querySelector('title')?.textContent||'';
      const token=anchors.get(node);
      if (!forNote && token) element.dataset.ebookAnchor=token;
      for (const name of ['width','height']) {
        const value=node.getAttribute(name);
        if (/^[1-9]\d{0,4}$/.test(value||'')) element.setAttribute(name,value);
      }
      const imgClasses=ebookSanitizeClasses(node.getAttribute('class'));
      if (imgClasses.length) element.classList.add(...imgClasses);
      const imgStyle=ebookSanitizeStyle(node.getAttribute('style'));
      if (imgStyle) element.setAttribute('style',imgStyle);
      parent.append(element);
      return;
    }
    if (ebookOmit.has(tag)) return;
    let element=parent;
    const ref=sourceLinks.get(node), token=anchors.get(node);
    const isNoteRef=tag==='a' && !forNote && ref!==undefined && (linkList[ref].note||linkList[ref].noteReference);
    if (forNote && tag==='a' && (/backlink|backref|doc-backlink/.test(ebookNoteToken(node)) ||
      /^(?:返回|回到正文|back|↩|↵)$/i.test(ebookWords(node.textContent)))) return;
    if (tag==='img') {
      if (node.getAttribute('alt')) parent.append(document.createTextNode(node.getAttribute('alt')));
      return;
    }
    if (ebookTags.has(tag) || token) {
      element=document.createElement(tag==='a' && (forNote || ref===undefined) || !ebookTags.has(tag) ? 'span' : tag);
      if (!forNote && token) element.dataset.ebookAnchor=token;
      if (!forNote && noteBodies.has(node)) element.classList.add('ebook-note-body');
      if (tag==='a' && ref!==undefined && !forNote) {
        element.href='#';
        element.dataset.ebookLink=ref;
        if (isNoteRef) element.classList.add('ebook-note-reference');
      }
      for (const attr of ['colspan','rowspan','start']) {
        const value=node.getAttribute(attr);
        if (/^\d{1,3}$/.test(value||'')) element.setAttribute(attr,value);
      }
      const cls=ebookSanitizeClasses(node.getAttribute('class'));
      if (cls.length) element.classList.add(...cls);
      const inlineStyle=ebookSanitizeStyle(node.getAttribute('style'));
      if (inlineStyle) element.setAttribute('style',inlineStyle);
      parent.append(element);
    }
    for (const child of node.childNodes) copy(child,element);
    if (isNoteRef && !ebookWords(node.textContent)) {
      element.setAttribute('aria-label','查看注释');
      if (!element.querySelector('img') && !ebookWords(element.textContent)) element.textContent='ⓘ';
    }
  }
  for (const node of source.childNodes) copy(node,container);
  return container.innerHTML;
}

async function prepareEbook(file,filepath,opened) {
  const detected=ebookFormat(file.name);
  const format=detected==='awz3'?'azw3':detected;
  if (!format || !file.size || file.size>ebookFileLimit) throw Error('请选择不超过 160 MB 的 EPUB、AZW3 或 MOBI 文件。');
  const {book,close,readText}=opened||await openEbookParser(file,format);
  const cssCache=new Map();
  try {
    const records=[], byPath=new Map(), anchors=new WeakMap(), sourceLinks=new WeakMap(), pictures=new WeakMap();
    const linkList=[], toc=[], noteCache=new WeakMap(), noteBodies=new WeakSet();
    let anchorSequence=0, markupLength=0;
    function anchor(node) {
      if (!node || node.nodeType!==1 || /^(body|html)$/i.test(node.localName)) return '';
      if (!anchors.has(node)) anchors.set(node,'e'+(++anchorSequence));
      return anchors.get(node);
    }
    function createRecord(doc,section) {
      const body=doc?.body || doc?.getElementsByTagName('body')[0];
      if (!body) return null;
      markupLength+=body.textContent.length;
      if (markupLength>ebookMarkupLimit) throw Error('电子书展开后的文本过大。');
      return {body,doc,section,index:-1};
    }
    const concurrency=format==='epub'?6:1;
    for (let first=0;first<book.sections.length;first+=concurrency) {
      const batch=book.sections.slice(first,first+concurrency);
      const documents=await Promise.all(batch.map(section=>section.createDocument()));
      for (const [index,section] of batch.entries()) {
        const record=createRecord(documents[index],section);
        records.push(record);
        if (record && format==='epub') byPath.set(ebookDecode(section.id),record);
      }
    }
    if (!records.some(Boolean)) throw Error('书内没有可读取的正文。');

    async function locate(href,origin=null,strict=true) {
      if (!href) return null;
      try {
        if (format==='epub') {
          const resolved=origin && !origin.absolute ? origin.section.resolveHref(href) : href;
          if (!resolved || /^[a-z][\w+.-]*:/i.test(resolved) || resolved.startsWith('//')) return null;
          const hash=resolved.indexOf('#');
          const path=hash<0?resolved:resolved.slice(0,hash);
          const id=hash<0?'':ebookDecode(resolved.slice(hash+1));
          const key=ebookDecode(path);
          let record=byPath.get(key);
          if (!record) {
            const item=book.resources.getItemByHref(path) || book.resources.getItemByHref(key);
            if (!item || !['application/xhtml+xml','text/html'].includes(item.mediaType)) return null;
            const section={...item,resolveHref:href=>{
              const url=new URL(href,new URL(item.href,'https://book.invalid/'));
              return url.origin==='https://book.invalid' ? url.pathname.slice(1)+url.hash : null;
            }};
            record=createRecord(await book.loadDocument(item),section);
            if (!record) return null;
            byPath.set(key,record);
          }
          const node=id ? record.doc.getElementById(id) || record.body.querySelector('[name="'+CSS.escape(id)+'"]') : record.body;
          if (!node && strict) return null;
          return {record,node:node || record.body};
        }
        if (href.startsWith('#') && origin) {
          const node=origin.doc.getElementById(ebookDecode(href.slice(1)));
          return node ? {record:origin,node}:null;
        }
        if (!/^(?:filepos:\d+|kindle:pos:fid:[\da-v]+:off:[\da-v]+)/i.test(href)) return null;
        const dest=await book.resolveHref(href);
        const record=records[dest?.index];
        if (!record) return null;
        let node;
        try {node=dest.anchor(record.doc)} catch {}
        if (!node && strict) return null;
        return {record,node:node || record.body};
      } catch {return null}
    }

    async function collectToc(nodes,depth=0) {
      if (depth>40) return;
      for (const entry of nodes || []) {
        const label=ebookWords(entry.label);
        const target=await locate(entry.href,null,false);
        if (label && (target || entry.subitems?.length)) toc.push({label,target,depth});
        if (entry.subitems?.length) await collectToc(entry.subitems,depth+1);
      }
    }
    await collectToc(book.toc);
    if (!toc.some(entry=>entry.target) && format==='azw3') {
      const guide=book.landmarks?.find(item=>item.type?.includes('toc'));
      const source=await locate(guide?.href,null,false);
      if (source) {
        const navigation=source.node.closest('nav') || source.record.body.querySelector('nav') || source.record.body;
        const rows=[...navigation.querySelectorAll('a[href]')].map(link=>{
          let depth=0;
          for (let parent=link.parentElement;parent&&parent!==navigation;parent=parent.parentElement) {
            if (parent.localName==='li') depth++;
          }
          return {label:ebookWords(link.textContent),href:link.getAttribute('href'),depth:Math.max(0,depth-1)};
        });
        for (const row of rows) {
          if (!row.label) continue;
          const target=await locate(row.href,source.record,false);
          if (target && target.record!==source.record) toc.push({label:row.label,target,depth:row.depth});
        }
      }
    }
    const routed=new Set(toc.map(entry=>entry.target?.record));
    const reading=records.filter(record=>record&&(record.section.linear!=='no'||routed.has(record)));
    if (!reading.length) reading.push(...records.filter(Boolean));
    reading.forEach((record,index)=>record.index=index);

    const nativeToc=toc.map(({label,target,depth},index)=>({
      id:'t'+index, title:label, depth, serial:index+1,
      index:target?.record.index ?? -1, anchor:anchor(target?.node)
    }));
    const rendering={pictures,sourceLinks,anchors,linkList,noteBodies};
    for (const record of reading) {
      identifyEbookImages(record.body,record,format,pictures);
      for (const link of record.body.querySelectorAll('a[href],a[filepos]')) {
        const target=await locate(ebookLinkRef(link),record);
        if (!target) continue;
        const note=await ebookGetNote(link,target,record,locate);
        if (!note && target.record.index<0) continue;
        if (note) {
          if (!noteBodies.has(note)) identifyEbookImages(note,target.record,format,pictures);
          noteBodies.add(note);
        }
        const index=linkList.length;
        linkList.push({index:target.record.index,anchor:anchor(target.node),note});
        sourceLinks.set(link,index);
      }
    }

    const titles=new Map();
    for (const row of nativeToc) if (!titles.has(row.index)) titles.set(row.index,row.title);
    const chapters=[];
    for (let index=0;index<reading.length;index++) {
      const record=reading[index];
      const heading=record.body.querySelector('h1,h2,h3,h4');
      const title=titles.get(index) || ebookWords(heading?.textContent) || '第 '+(index+1)+' 节';
      const css=format==='epub'?await ebookExtractSectionCss(record.doc,record,readText,cssCache):'';
      chapters.push({title,content:ebookMarkup(record.body,rendering),css});
    }
    const links=linkList.map(({index,anchor:target,note})=>{
      if (note && !noteCache.has(note)) noteCache.set(note,ebookMarkup(note,rendering,true));
      return {index,anchor:target,note:note ? noteCache.get(note) : ''};
    });
    const hasToc=nativeToc.some(entry=>entry.index>=0);
    const plain=reading.map(record=>ebookPlainSection(record.body,anchors));
    for (const row of nativeToc) row.paragraph=plain[row.index]?.positions[row.anchor]??0;
    return {filename:file.name,size:file.size,format,encoding:'UTF-8',filepath,chapters,
      ebook:{links,plain:plain.map(item=>item.paragraphs),nativeToc:hasToc,toc:hasToc?nativeToc:chapters.map((chapter,index)=>({
        title:chapter.title,depth:0,serial:index+1,index,id:'t'+index,anchor:''
      }))}};
  } finally {book.destroy?.();await close?.()}
}
