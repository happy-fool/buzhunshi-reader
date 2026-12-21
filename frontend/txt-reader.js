const txtIndexVersion=2;
const txtParagraphViews=new WeakMap();

async function readerChapterIndex(book,text,rules,options={}) {
  if (!Vt(book.format)||!text) return Yl(text,rules,options);
  const available=()=>canUseBookCache(book.filepath,book.filename,book.format);
  if (!available()) {
    bookOpeningStage(options.opening,'扫描分章',0,'分章');
    return Yl(text,rules,options);
  }
  bookOpeningStage(options.opening,'核对分章索引');
  const key=ebookLayoutKey('txt:'+book.filepath);
  const generation=ebookLayoutGeneration;
  const settings=JSON.stringify([book.encoding,rules]);
  let fingerprint;
  try {
    const [cached,hash]=await Promise.all([
      ebookFileStore('get',key).catch(()=>null),
      crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))
    ]);
    fingerprint=Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('');
    if (options.signal?.cancelled) throw Error('cancelled');
    if (available()&&cached?.version===txtIndexVersion&&cached.fingerprint===fingerprint&&cached.settings===settings) {
      options.onProgress?.(100,true);
      return cached.chapters;
    }
  } catch(error) {
    if (options.signal?.cancelled) throw error;
  }
  bookOpeningStage(options.opening,'扫描分章',0,'分章');
  const chapters=await Yl(text,rules,options);
  if (fingerprint&&generation===ebookLayoutGeneration&&available()&&!options.signal?.cancelled) {
    ebookFileStore('put',key,{version:txtIndexVersion,filename:book.filename,format:'txt',fingerprint,settings,chapters}).catch(()=>{});
  }
  return chapters;
}

const txtHtmlEscapes={'&':'&amp;','<':'&lt;','>':'&gt;'};

function renderReaderParagraphs(chapter) {
  const titleLines=chapter.headingLines||0;
  const rawText=titleLines ? (s.value.content||'').slice(chapter.headingEnd,chapter.endChar) : N(chapter);
  const zhMode=typeof zhConvertMode!=='undefined'?zhConvertMode.value:'off';
  const text=zhMode!=='off'&&typeof zhConvertText==='function'?zhConvertText(rawText,zhMode):rawText;
  const isOrdinaryEbook=s.value?.ebookMode==='ordinary';
  const isChunkedText=Vt(s.value?.format)&&text.length>24000;
  let view=txtParagraphViews.get(chapter);
  if (!view||view.rawText!==rawText||view.zhMode!==zhMode||view.chunked!==isChunkedText) {
    const lines=Yh(text);
    let markup='';
    if (isChunkedText&&lines.length>384) {
      const blocks=[];
      for (let start=0;start<lines.length;start+=64) {
        const block=lines.slice(start,start+64);
        const lineCount=block.reduce((count,paragraph)=>count+Math.ceil(paragraph.length/44),0);
        const html=block.map((paragraph,index)=>'<p class="para" data-txt-paragraph="'+(titleLines+start+index)+'">'+
          paragraph.replace(/[&<>]/g,char=>txtHtmlEscapes[char])+'</p>').join('');
        blocks.push('<div class="txt-paragraph-block" style="--txt-lines:'+lineCount+';--txt-count:'+block.length+'">'+html+'</div>');
      }
      markup=blocks.join('');
    }
    view={rawText,zhMode,chunked:isChunkedText,lines:markup?null:lines,markup};
    txtParagraphViews.set(chapter,view);
  }
  if (view.markup) return c('div',{...Op,innerHTML:view.markup});
  return c('div',Op,We(view.lines,(line,index)=>c('p',
    {key:index,class:'para','data-ebook-anchor':isOrdinaryEbook?'p'+index:null},j(line),1)));
}

function readerPageTurnParagraphs(box,top,bottom) {
  const paragraphs=[...box.querySelectorAll('.para:not(.txt-paragraph-block .para),.md-body p,.md-body li,.md-body pre,h1,h2,h3,h4,h5,h6')];
  for (const block of box.querySelectorAll('.txt-paragraph-block')) {
    const rect=block.getBoundingClientRect();
    if (rect.bottom>=top&&rect.top<=bottom) paragraphs.push(...block.children);
  }
  return paragraphs;
}

function visibleTxtParagraph(section,box) {
  const top=box.getBoundingClientRect().top;
  for (const block of section.querySelectorAll('.txt-paragraph-block')) {
    if (block.getBoundingClientRect().bottom<=top) continue;
    for (const paragraph of block.children) {
      if (paragraph.getBoundingClientRect().bottom>top) return paragraph;
    }
  }
  return null;
}

function txtProgressAnchor(section,box) {
  if (!Vt(s.value?.format)) return {};
  const paragraph=visibleTxtParagraph(section,box);
  if (!paragraph) return {};
  return {txtParagraph:Number(paragraph.dataset.txtParagraph),
    txtOffset:box.getBoundingClientRect().top-paragraph.getBoundingClientRect().top};
}

function restoreTxtProgressAnchor(section,progress) {
  if (!Number.isInteger(progress?.txtParagraph)) return null;
  const paragraph=section.querySelector('[data-txt-paragraph="'+progress.txtParagraph+'"]');
  if (!paragraph) return null;
  const block=paragraph.parentElement;
  block.style.contentVisibility='visible';
  const position=Math.max(0,infTop(paragraph)+(progress.txtOffset||0));
  requestAnimationFrame(()=>{block.style.contentVisibility=''});
  return position;
}
