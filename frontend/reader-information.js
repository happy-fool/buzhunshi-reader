const readerInformationOptions = [
  ['none','留空'],['book','书名'],['chapter','章节名'],['clock','时间'],
  ['date','日期'],['chapterProgress','本章进度'],['bookProgress','全书进度'],
  ['chapterNumber','目录位置'],['encoding','编码']
];
const readerInformationModes = [['off','关闭'],['always','始终显示'],['immersive','隐藏工具栏时显示']];
const readerInformationSides = ['左','中','右'];
const readerInformationDefaults = {
  header:{mode:'off',slots:['book','chapter','clock']},
  footer:{mode:'off',slots:['chapterProgress','none','bookProgress']}
};
const readerProgress = _({chapter:0,book:0});
let readerProgressExact = {chapter:0,book:0};
const readerClock = _(new Date());
const readerTimeFormat = new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const readerDateFormat = new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric',weekday:'short'});

function validateReaderInformation(value) {
  return Object.fromEntries(Object.entries(readerInformationDefaults).map(([row,defaults])=>{
    const input=value?.[row];
    const mode=readerInformationModes.some(([id])=>id===input?.mode) ? input.mode : defaults.mode;
    const slots=defaults.slots.map((fallback,index)=>{
      const id=Array.isArray(input?.slots) && input.slots[index];
      return readerInformationOptions.some(([option])=>option===id) ? id : fallback;
    });
    return [row,{mode,slots}];
  }));
}
const readerInformation = Ye(()=>validateReaderInformation(t.value.readerInformation));

function readerInformationVisible(row) {
  return row.slots.some(id=>id!=='none') && (row.mode==='always' || (row.mode==='immersive' && H.value));
}

xn(()=>!!s.value && Object.values(readerInformation.value).some(row=>
  readerInformationVisible(row) && row.slots.some(id=>id==='clock'||id==='date')
),(enabled,previous,cleanup)=>{
  if (!enabled) return;
  let timer;
  function tick() {
    const now=new Date();
    readerClock.value=now;
    timer=setTimeout(tick,60000-now.getTime()%60000+25);
  }
  tick();
  cleanup(()=>clearTimeout(timer));
},{immediate:true});

function updateReaderProgress() {
  const chapter=infCurrent(),viewport=b.value;
  if (!chapter || !viewport) {
    if (readerProgress.value.chapter || readerProgress.value.book) readerProgress.value={chapter:0,book:0};
    U.value=0;
    return;
  }
  const span=Math.max(1,chapter.offsetHeight-(infEnabled.value?3:viewport.clientHeight));
  const fraction=Math.max(0,Math.min(1,(viewport.scrollTop-infTop(chapter))/span));
  const atBottom=viewport.scrollTop>=viewport.scrollHeight-viewport.clientHeight-2;
  const bookFinished=atBottom && (infEnabled.value ? infEnd.value===i.value.length : l.value===i.value.length-1);
  const chapterFinished=atBottom && (!infEnabled.value || l.value===i.value.length-1);
  const chapterPercent=chapterFinished ? 100 : fraction*100;
  const bookPercent=bookFinished ? 100 : (l.value+chapterPercent/100)/Math.max(1,i.value.length)*100;
  readerProgressExact={chapter:chapterPercent,book:bookPercent};
  const formattedChapter=Math.round(chapterPercent), formattedBook=Math.round(bookPercent);
  if (readerProgress.value.chapter!==formattedChapter || readerProgress.value.book!==formattedBook) {
    readerProgress.value={chapter:formattedChapter,book:formattedBook};
  }
  U.value=infBook.value ? bookPercent : chapterPercent;
}

function currentWholeBookPercent() {
  if (typeof isMediaReaderBook==='function' && isMediaReaderBook(s.value) && typeof mediaWholeBookPercent==='function') {
    return mediaWholeBookPercent();
  }
  if (typeof bookPageMode!=='undefined' && bookPageMode.value) {
    const chCount=Math.max(1,i.value.length);
    const total=Math.max(1,bookPageTotal.value);
    const idx=Math.max(0,Math.min(total-1,bookPageIndex.value));
    if (l.value>=chCount-1 && idx>=total-1) return 100;
    const chFrac=total<=1 ? 0 : idx/(total-1);
    return Math.min(100,Math.max(0,((l.value+chFrac)/chCount)*100));
  }
  return Math.min(100,Math.max(0,Number(readerProgressExact.book)||0));
}

function currentChapterPercent() {
  if (typeof bookPageMode!=='undefined' && bookPageMode.value && typeof bookPageChapterPercent==='function') {
    return bookPageChapterPercent();
  }
  return Math.min(100,Math.max(0,Number(readerProgressExact.chapter)||0));
}

function readerInformationText(id,preview=false) {
  const hasBook=!!s.value;
  const now=preview ? new Date() : readerClock.value;
  switch (id) {
    case 'book': return hasBook ? W(s.value) : '书名示例';
    case 'chapter': return hasBook ? currentReaderChapterTitle() : '第一章 · 开篇';
    case 'clock': return readerTimeFormat.format(now);
    case 'date': return readerDateFormat.format(now);
    case 'chapterProgress': return '本章 '+(hasBook ? readerProgress.value.chapter : 35)+'%';
    case 'bookProgress': return '全书 '+(hasBook ? readerProgress.value.book : 12)+'%';
    case 'chapterNumber': {
      const row=ebookCurrentTocEntry.value;
      if (row && s.value?.ebook) return row.serial+' / '+s.value.ebook.toc.length;
      return hasBook && i.value.length ? (l.value+1)+' / '+i.value.length : '1 / 12';
    }
    case 'encoding': return hasBook ? s.value.encoding || '' : 'UTF-8';
    default: return '';
  }
}

function renderReaderInformation(name) {
  const row=readerInformation.value[name];
  if (!s.value || !readerInformationVisible(row)) return ce('',true);
  return (R(),O('div',{
    key:name,class:'reader-information reader-information-'+name,role:'group',
    'aria-label':name==='header'?'页眉':'页脚'
  },row.slots.map((id,index)=>{
    const text=readerInformationText(id);
    return c('span',{key:index,title:text},text);
  }),-2));
}

xn(()=>[s.value,readerInformationVisible(readerInformation.value.header),readerInformationVisible(readerInformation.value.footer)],
  ()=>Pt(()=>{updateReaderProgress();v11ScheduleEdges()}));

function appendReaderInformationSettings(host) {
  const group=document.createElement('section');
  group.className='reader-information-settings';
  group.innerHTML=`<h3>阅读信息</h3><p>页眉和页脚各有左、中、右三个位置。选择「隐藏工具栏时显示」，可在沉浸阅读时保留这一行信息。</p>`;
  let value=validateReaderInformation(t.value.readerInformation);
  for (const [id,label] of [['header','页眉'],['footer','页脚']]) {
    const card=document.createElement('fieldset');
    card.className='reader-info-card';
    const legend=document.createElement('legend');
    legend.textContent=label;
    card.append(legend);
    function selectControl(name,options,current,change,parent) {
      const row=document.createElement('label');
      const caption=document.createElement('span');
      caption.textContent=name;
      const input=document.createElement('select');
      input.setAttribute('aria-label',label+name);
      for (const [key,title] of options) input.add(new Option(title,key));
      input.value=current;
      input.onchange=()=>{value={...value,[id]:change(input.value)};Yi({readerInformation:value});draw()};
      row.append(caption,input);
      parent.append(row);
    }
    selectControl('显示方式',readerInformationModes,value[id].mode,key=>({...value[id],mode:key}),card);
    const controls=document.createElement('div');
    controls.className='reader-info-slot-controls';
    card.append(controls);
    for (const [index,side] of readerInformationSides.entries()) {
      selectControl(side,readerInformationOptions,value[id].slots[index],key=>{
        const slots=[...value[id].slots];
        slots[index]=key;
        return {...value[id],slots};
      },controls);
    }
    const preview=document.createElement('div');
    preview.className='reader-information reader-information-preview';
    preview.setAttribute('aria-label',label+'预览');
    card.append(preview);
    function draw() {
      preview.dataset.off=String(value[id].mode==='off');
      preview.replaceChildren(...value[id].slots.map(key=>{
        const span=document.createElement('span');
        span.textContent=readerInformationText(key,true);
        span.title=span.textContent;
        return span;
      }));
    }
    draw();
    group.append(card);
  }
  host.append(group);
}
