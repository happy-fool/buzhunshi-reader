function readerTextLineRects(node,top,bottom) {
  const rects=[];
  const range=document.createRange();
  const walker=document.createTreeWalker(node,NodeFilter.SHOW_TEXT,{
    acceptNode(textNode) {
      if (!textNode.nodeValue || !textNode.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
      const parent=textNode.parentElement;
      if (parent && parent.closest('img,svg,picture,table,figure figcaption')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    }
  });
  let current;
  while (current=walker.nextNode()) {
    range.selectNodeContents(current);
    for (const rect of range.getClientRects()) {
      if (rect.width>0 && rect.height>=4 && rect.bottom>=top && rect.top<=bottom) {
        rects.push({top:rect.top,bottom:rect.bottom});
      }
    }
  }
  return rects;
}

function readerCrossingArtworks(box,edgeY) {
  const hits=[];
  const nodes=box.querySelectorAll('.md-body img,.md-body table,.md-body svg,.md-body figure');
  for (const node of nodes) {
    if (node.closest('.ebook-note-reference')) continue;
    const rect=node.getBoundingClientRect();
    // Ignore tiny inline icons/ornaments (< 36px tall); protect real illustrations, figures and tables.
    if (rect.width<24 || rect.height<36) continue;
    if (rect.top<edgeY-1 && rect.bottom>edgeY+1) hits.push(rect);
  }
  return hits;
}

function readerPageLines(box,top,bottom) {
  const fragments=[];
  for (const paragraph of readerPageTurnParagraphs(box,top,bottom)) {
    const bounds=paragraph.getBoundingClientRect();
    if (bounds.bottom<top || bounds.top>bottom) continue;
    for (const rect of readerTextLineRects(paragraph,top,bottom)) {
      fragments.push(rect);
    }
  }
  fragments.sort((a,b)=>a.top-b.top || a.bottom-b.bottom);
  const lines=[];
  for (const fragment of fragments) {
    const last=lines.at(-1);
    // A visual line can contain several inline elements, including ruby and emphasis.
    if (last && fragment.top<(last.top+last.bottom)/2 &&
        Math.min(last.bottom,fragment.bottom)-fragment.top>=Math.min(last.bottom-last.top,fragment.bottom-fragment.top)/2) {
      last.bottom=Math.max(last.bottom,fragment.bottom);
    } else lines.push(fragment);
  }
  return lines;
}

let previousScreen=null;
let v11Shadow=null, v11ShadowAnim=null, v11IncomingAnim=null;
const readerPageTailProperty='--reader-page-tail';
function clearReaderPageTail(box=b.value) {
  box?.style.removeProperty(readerPageTailProperty);
}

function cleanupTurnVisuals() {
  if (v11ShadowAnim) { try { v11ShadowAnim.cancel(); } catch {} v11ShadowAnim=null; }
  if (v11Shadow) { v11Shadow.remove(); v11Shadow=null; }
  if (v11IncomingAnim) { try { v11IncomingAnim.cancel(); } catch {} v11IncomingAnim=null; }
  document.querySelector('.app')?.classList.remove('is-turning');
}

function readerScreenTarget(box,direction,start,bounds) {
  let maximum=Math.max(0,box.scrollHeight-box.clientHeight);
  const height=box.clientHeight;
  const desired=start+direction*Math.max(1,height);
  const optimized=t.value.pageTurnOptimization!==false;
  if (!optimized) {
    previousScreen=null;
    return Math.max(0,Math.min(maximum,start+direction*Math.max(80,height-64)));
  }
  const layout=[infEpoch,box.clientWidth,height,t.value,document.fonts?.status];
  const prior=previousScreen;
  if (prior?.book===s.value && prior.direction===-direction && Math.abs(prior.end-start)<=1 &&
      layout.every((value,index)=>value===prior.layout[index])) {
    previousScreen={...prior,start,end:prior.start,direction};
    return prior.start;
  }

  const measureTop=direction>0?bounds.bottom-height/2:bounds.top-height-48;
  const measureBottom=direction>0?bounds.bottom+48:bounds.top+48;
  const lines=readerPageLines(box,measureTop,measureBottom);
  let target=desired;
  if (direction>0) {
    const artworks=readerCrossingArtworks(box,bounds.bottom);
    if (artworks.length) {
      // Pick the outermost crossing illustration/table so we never slice it in half or get stuck.
      const art=artworks.reduce((best,rect)=>rect.top<best.top?rect:best,artworks[0]);
      if (art.height<=height-16 && art.top>bounds.top+12) {
        // Illustration fits on one screen: start next page cleanly right above the image.
        target=Math.floor(start+art.top-bounds.top-8);
      } else {
        // Oversized illustration or already anchored at top: advance smoothly without losing strips.
        target=start+Math.max(80,Math.floor(height*0.92));
      }
    } else {
      const next=lines.find(line=>line.bottom>bounds.bottom+.5 && line.top>bounds.top+2);
      if (next) {
        target=Math.floor(start+next.top-bounds.top);
        if (target>maximum && (!infEnabled.value || infEnd.value===i.value.length) &&
            !box.style.getPropertyValue(readerPageTailProperty)) {
          // A short final screen still starts at the first unread line.
          box.style.setProperty(readerPageTailProperty,(Math.ceil(target-maximum)+1)+'px');
          maximum=Math.max(0,box.scrollHeight-height);
        }
      }
    }
  } else {
    const artworks=readerCrossingArtworks(box,bounds.top);
    if (artworks.length) {
      const art=artworks.reduce((best,rect)=>rect.bottom>best.bottom?rect:best,artworks[0]);
      if (art.height<=height-16 && art.bottom<bounds.bottom-12) {
        // Show the crossed illustration completely inside the previous screen.
        target=Math.floor(start+art.bottom-bounds.bottom+8);
        if (target>=start-4) target=start-Math.max(80,Math.floor(height*0.92));
      } else {
        target=start-Math.max(80,Math.floor(height*0.92));
      }
    } else {
      const first=lines.find(line=>line.top>=bounds.top-.5);
      const cutoff=first?.bottom??bounds.top;
      const next=lines.find(line=>line.top>=bounds.top-height-1 && line.top<bounds.top-2 &&
        line.top+height<cutoff-.5);
      if (next) target=Math.floor(start+next.top-bounds.top);
    }
  }
  target=Math.max(0,Math.min(maximum,target));
  previousScreen={book:s.value,start,end:target,direction,layout};
  return target;
}

function captureReaderScreen(box,bounds,start) {
  const overlay=box.cloneNode(true);
  overlay.classList.add('v11-page-overlay');
  overlay.inert=true;
  overlay.setAttribute('aria-hidden','true');
  Object.assign(overlay.style,{position:'fixed',pointerEvents:'none',zIndex:'90',overflow:'hidden',
    boxSizing:'border-box',margin:'0',left:bounds.left+'px',top:bounds.top+'px',
    width:bounds.width+'px',height:bounds.height+'px'});
  const source=box.querySelector('.reader-content');
  const paper=overlay.querySelector('.reader-content');
  if (source&&paper) {
    const style=getComputedStyle(source);
    for (const property of ['width','max-width','padding-top','padding-right','padding-bottom','padding-left']) {
      paper.style.setProperty(property,style.getPropertyValue(property),'important');
    }
  }
  box.closest('.app').append(overlay);
  backgroundPaintFor(overlay,box);
  if (overlay.style.backgroundColor==='rgba(0, 0, 0, 0)' || !overlay.style.backgroundColor) {
    overlay.style.backgroundColor=activeReaderTheme().bg;
  }
  overlay.scrollTop=start;
  return overlay;
}

function createTurnShadow(app,bounds,background) {
  const shadow=document.createElement('div');
  shadow.className='v11-page-shadow';
  shadow.setAttribute('aria-hidden','true');
  Object.assign(shadow.style,{
    left:bounds.left+'px',
    top:bounds.top+'px',
    width:bounds.width+'px',
    height:bounds.height+'px',
    background
  });
  app.append(shadow);
  return shadow;
}

function v10Turn(direction) {
  if (typeof bookPageMode !== 'undefined' && bookPageMode.value) {
    bookPageStep(direction);
    return;
  }
  const box=b.value;
  if (!box || !s.value) return;
  if (documentLayoutPending) {
    const book=s.value;
    Pt(()=>{if (!documentLayoutPending&&b.value===box&&s.value===book) v10Turn(direction)});
    return;
  }
  v10CancelTurn();
  if (typeof v11EnterPageTurnReading === 'function') v11EnterPageTurnReading();
  m=true;
  if (!infEnabled.value) {
    if (direction>0 && box.scrollTop>=box.scrollHeight-box.clientHeight-2) {Jn();return}
    if (direction<0 && box.scrollTop<=2) {
      const previous=l.value;
      Qi();
      if (l.value!==previous) Pt(Uo);
      return;
    }
  }
  const start=box.scrollTop, bounds=box.getBoundingClientRect();
  const target=readerScreenTarget(box,direction,start,bounds);
  if (Math.abs(target-start)<1) return;
  const effect=(documentView.value && docFormat.value.pageTurnEffect) ? docFormat.value.pageTurnEffect : (t.value.pageTurnEffect||'none');
  const duration=Math.max(120,Math.min(700,Number(t.value.pageTurnDuration)||300));
  const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  infBusy=t.value.pageTurnOptimization!==false;
  const finish=()=>{
    v10Frame=0;
    cleanupTurnVisuals();
    box.scrollTop=target;
    const tail=parseFloat(box.style.getPropertyValue(readerPageTailProperty))||0;
    if (tail && target<=box.scrollHeight-box.clientHeight-tail) clearReaderPageTail(box);
    infBusy=false;
    infUpdate();
    Pt(()=>{Zn();No();if(typeof v11ScheduleEdges==='function')v11ScheduleEdges()});
  };
  if (effect==='none'||reduced) {finish();return}
  if (effect==='smooth') {
    const began=performance.now();
    function step(now) {
      const progress=Math.min(1,(now-began)/duration);
      const eased=1-Math.pow(1-progress,4);
      box.scrollTop=start+(target-start)*eased;
      if (progress<1) v10Frame=requestAnimationFrame(step);
      else finish();
    }
    v10Frame=requestAnimationFrame(step);
    return;
  }
  const app=box.closest('.app');
  app?.classList.add('is-turning');
  const old=captureReaderScreen(box,bounds,start);
  v11Overlay=old;
  box.scrollTop=target;
  const easing='cubic-bezier(0.22, 1, 0.36, 1)';
  let frames;
  if (effect==='fade') {
    frames=[{opacity:1},{opacity:0}];
  } else if (effect==='cover') {
    const forward=direction>0;
    old.style.boxShadow=forward
      ?'18px 0 38px -8px rgba(0,0,0,0.30)'
      :'-18px 0 38px -8px rgba(0,0,0,0.30)';
    frames=[
      {transform:'translateX(0)',opacity:1},
      {transform:forward?'translateX(-100%)':'translateX(100%)',opacity:0.98}
    ];
    if (app) {
      v11Shadow=createTurnShadow(app,bounds,'rgba(0,0,0,0.14)');
      v11ShadowAnim=v11Shadow.animate([{opacity:0.9},{opacity:0}],{duration,easing});
    }
  } else if (effect==='curl') {
    const forward=direction>0;
    old.style.transformOrigin=forward?'left center':'right center';
    old.style.boxShadow=forward
      ?'14px 0 34px -6px rgba(0,0,0,0.32)'
      :'-14px 0 34px -6px rgba(0,0,0,0.32)';
    frames=[
      {transform:'perspective(1800px) rotateY(0deg)',opacity:1,filter:'brightness(1)'},
      {transform:'perspective(1800px) rotateY('+(forward?'-46deg':'46deg')+')',opacity:0.96,filter:'brightness(0.91)',offset:0.55},
      {transform:'perspective(1800px) rotateY('+(forward?'-90deg':'90deg')+')',opacity:0.25,filter:'brightness(0.82)'}
    ];
    if (app) {
      v11Shadow=createTurnShadow(app,bounds,forward
        ?'linear-gradient(90deg, rgba(0,0,0,0.22) 0%, rgba(0,0,0,0.06) 40%, transparent 100%)'
        :'linear-gradient(270deg, rgba(0,0,0,0.22) 0%, rgba(0,0,0,0.06) 40%, transparent 100%)');
      v11ShadowAnim=v11Shadow.animate([{opacity:1},{opacity:0.45,offset:0.55},{opacity:0}],{duration,easing});
    }
  } else if (effect==='scale') {
    old.style.transformOrigin='center center';
    frames=[
      {transform:'scale(1)',opacity:1},
      {transform:'scale(0.962)',opacity:0}
    ];
    const incoming=box.querySelector('.reader-content');
    if (incoming) {
      v11IncomingAnim=incoming.animate([
        {transform:'scale(1.018)',opacity:0.78},
        {transform:'scale(1)',opacity:1}
      ],{duration,easing});
    }
  } else if (effect==='horizontal'||effect==='horizontal-reverse') {
    const forward=(direction>0)!==(effect==='horizontal-reverse');
    frames=[{clipPath:'inset(0 0 0 0)'},{clipPath:forward?'inset(0 0 0 100%)':'inset(0 100% 0 0)'}];
  } else if (effect==='ripple') {
    frames=[{clipPath:'circle(150% at 50% 50%)',opacity:1},{clipPath:'circle(0% at 50% 50%)',opacity:0.84}];
  } else if (effect==='slide') {
    const forward=direction>0;
    old.style.boxShadow=forward
      ?'12px 0 28px -8px rgba(0,0,0,0.22)'
      :'-12px 0 28px -8px rgba(0,0,0,0.22)';
    frames=[
      {transform:'translateX(0)',opacity:1},
      {transform:'translateX('+(forward?'-26%':'26%')+')',opacity:0}
    ];
    const incoming=box.querySelector('.reader-content');
    if (incoming) {
      v11IncomingAnim=incoming.animate([
        {transform:'translateX('+(forward?'18px':'-18px')+')',opacity:0.82},
        {transform:'translateX(0)',opacity:1}
      ],{duration,easing});
    }
  } else {
    frames=[{clipPath:'inset(0 0 0 0)'},{clipPath:direction>0?'inset(100% 0 0 0)':'inset(0 0 100% 0)'}];
  }
  const animation=old.animate(frames,{duration,easing});
  v11Animation=animation;
  animation.finished.then(()=>{
    old.remove();
    if (v11Overlay!==old) return;
    v11Overlay=null;
    v11Animation=null;
    finish();
  }).catch(()=>{
    old.remove();
    if (v11Overlay===old) cleanupTurnVisuals();
  });
}
