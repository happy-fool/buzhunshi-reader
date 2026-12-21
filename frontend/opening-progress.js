const lastBookOpeningKey='xiyue_last_book_opening';
let bookOpening=null,bookOpeningCard=null,bookOpeningClock=0,bookOpeningHide=0;

function showBookOpeningProgress() {
  return t.value.openingProgress!==false && !!bookOpening && !bookOpening.finished;
}

function openingDuration(milliseconds) {
  return milliseconds<1000?Math.round(milliseconds)+' 毫秒':(milliseconds/1000).toFixed(2)+' 秒';
}

function removeBookOpeningCard(card,immediate=false) {
  if (!card) return;
  if (immediate || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    card.remove();
    return;
  }
  card.setAttribute('data-leaving','true');
  setTimeout(()=>card.remove(),210);
}

function clearBookOpening(opening=bookOpening,immediate=false) {
  if (!opening || opening!==bookOpening) return;
  clearInterval(bookOpeningClock);
  clearTimeout(bookOpeningHide);
  const card=bookOpeningCard;
  bookOpeningCard=null;
  bookOpening=null;
  removeBookOpeningCard(card,immediate);
}

function dismissBookOpeningCard(opening) {
  if (opening!==bookOpening) return;
  if (opening.finished) {clearBookOpening(opening,false);return}
  clearInterval(bookOpeningClock);
  const card=bookOpeningCard;
  bookOpeningCard=null;
  removeBookOpeningCard(card,false);
}

function updateBookOpeningCard(opening) {
  if (!bookOpeningCard || opening!==bookOpening) return;
  const {name,stage,progress,unit,elapsed,started,finished}=opening;
  bookOpeningCard.querySelector('[data-opening-title]').textContent=finished?'打开完成':'正在打开';
  bookOpeningCard.querySelector('[data-opening-name]').textContent=name||'';
  bookOpeningCard.querySelector('[data-opening-clock]').textContent=openingDuration(elapsed??(performance.now()-started));
  const meter=bookOpeningCard.querySelector('progress');
  if (progress===null) meter.removeAttribute('value');
  else meter.value=progress;
  const status=bookOpeningCard.querySelector('[data-opening-stage]');
  status.textContent=progress!==null&&!finished?stage+' · '+unit+' '+Math.round(progress)+'%':stage;
  bookOpeningCard.toggleAttribute('data-finished',finished);
}

function beginBookOpening(stage,name='',includesChooser=false) {
  clearBookOpening(bookOpening,true);
  if (t.value.openingProgress===false) return null;
  const started=performance.now();
  const root=document.querySelector('.app');
  if (!root) return null;
  const opening={started,stageStarted:started,stage,name,includesChooser,progress:null,unit:'',
    accepted:false,finished:false,phases:[]};
  bookOpening=opening;
  const card=document.createElement('aside');
  card.className='book-opening-card';
  card.setAttribute('aria-label','开书进度与耗时');
  card.innerHTML=`<div class="book-opening-heading"><strong data-opening-title></strong><span data-opening-clock aria-hidden="true"></span>
    <button type="button" data-close-opening aria-label="关闭速度统计" title="关闭本次提示">×</button></div>
    <div data-opening-name class="book-opening-name"></div>
    <progress max="100" aria-label="开书进度"></progress>
    <div data-opening-stage role="status" class="book-opening-stage"></div>`;
  root.append(card);
  bookOpeningCard=card;
  card.querySelector('[data-close-opening]').onclick=()=>dismissBookOpeningCard(opening);
  updateBookOpeningCard(opening);
  const clock=card.querySelector('[data-opening-clock]');
  bookOpeningClock=setInterval(()=>{clock.textContent=openingDuration(performance.now()-started)},100);
  return opening;
}

function closeOpeningPhase(opening,now) {
  opening.phases.push({label:opening.stage,ms:Math.max(0,now-opening.stageStarted)});
}

function bookOpeningStage(opening,stage,progress=null,unit='进度') {
  if (!opening||opening!==bookOpening||opening.finished) return;
  if (opening.stage!==stage) {
    const now=performance.now();
    closeOpeningPhase(opening,now);
    opening.stage=stage;
    opening.stageStarted=now;
  }
  opening.progress=progress;
  opening.unit=unit;
  updateBookOpeningCard(opening);
}

function nameBookOpening(opening,name) {
  if (!opening||opening!==bookOpening||!name) return;
  opening.name=name;
  updateBookOpeningCard(opening);
}

function acceptBookOpening(opening,book) {
  if (!opening||opening!==bookOpening) return;
  opening.accepted=true;
  nameBookOpening(opening,book.filename);
  bookOpeningStage(opening,Array.isArray(book.chapters)&&book.chapters.length?'排版首屏':'准备分章');
}

function finishBookOpening(opening) {
  if (!opening||opening!==bookOpening) return;
  bookOpeningStage(opening,'排版首屏');
  Pt(()=>{
    if (opening!==bookOpening) return;
    if (!infCurrent()) {clearBookOpening(opening);return}
    const now=performance.now();
    closeOpeningPhase(opening,now);
    opening.finished=true;
    opening.elapsed=now-opening.started;
    opening.stage=opening.includesChooser?'首屏已就绪 · 含系统选书时间':'首屏已就绪';
    opening.progress=100;
    clearInterval(bookOpeningClock);
    updateBookOpeningCard(opening);
    try {
      const {name,elapsed,includesChooser,phases}=opening;
      localStorage.setItem(lastBookOpeningKey,JSON.stringify({name,elapsed,includesChooser,phases}));
    } catch {}
    if (bookOpeningCard) bookOpeningHide=setTimeout(()=>clearBookOpening(opening),9000);
    else clearBookOpening(opening);
  });
}

function finishBookOpeningInput(opening) {
  if (opening&&!opening.accepted) clearBookOpening(opening);
}

xn(()=>t.value.openingProgress,enabled=>{if (enabled===false) clearBookOpening()});

function appendBookOpeningSettings(host) {
  const group=document.createElement('section');
  group.className='book-opening-settings';
  group.innerHTML=`<label class="interaction-toggle"><input type="checkbox" role="switch" aria-label="开书进度与耗时"> 开书进度与耗时</label>
    <p class="preference-intro">显示打开阶段和首屏耗时，便于对比开书速度。</p>`;
  const toggle=group.querySelector('input');
  toggle.checked=t.value.openingProgress!==false;
  toggle.onchange=()=>Yi({openingProgress:toggle.checked});
  let last;
  try {last=JSON.parse(localStorage.getItem(lastBookOpeningKey))} catch {}
  if (last && Number.isFinite(last.elapsed)) {
    const heading=document.createElement('p');
    heading.className='book-opening-last';
    heading.textContent='上次打开 '+last.name+' · '+openingDuration(last.elapsed)+(last.includesChooser?'（含系统选书时间）':'');
    group.append(heading);
    if (last.phases?.length) {
      const phases=document.createElement('ul');
      phases.className='book-opening-phases';
      for (const phase of last.phases) {
        const row=document.createElement('li');
        row.textContent=phase.label+' · '+openingDuration(phase.ms);
        phases.append(row);
      }
      group.append(phases);
    }
  }
  host.append(group);
}
