let annPopup=null,annPopupTimer=null;
let annPointerDown=false,annPointerInReader=false;
let annPopupKey='',annDismissedKey='';

function annPopupClose(markDismissed=false){
  if(markDismissed && annPopupKey) annDismissedKey=annPopupKey;
  if(annPopup){annPopup.remove();annPopup=null}
  annPopupKey='';
}

function annCurrentSelectionInfo(){
  if(!s.value?.filepath||annDialog||p.value||v.value||w.value||document.querySelector('dialog[open],.reader-about,.settings-panel,.confirm-mask'))return null;
  const sel=getSelection();
  if(!sel||sel.isCollapsed||!sel.rangeCount)return null;
  const range=sel.getRangeAt(0);
  const start=range.startContainer.nodeType===1?range.startContainer:range.startContainer.parentElement;
  const end=range.endContainer.nodeType===1?range.endContainer:range.endContainer.parentElement;
  const section=start?.closest('[data-inf-chapter]');
  if(!section||section!==end?.closest('[data-inf-chapter]')||!b.value?.contains(section)||start.closest('h2'))return null;
  annCapture();
  const picked=annSelection?.filepath===s.value?.filepath?{...annSelection}:null;
  if(!picked||!picked.quote?.trim())return null;
  const key=picked.filepath+'|'+picked.chapterIndex+'|'+picked.start+'|'+picked.quote;
  return {range,picked,key};
}

function annPopupShow(){
  if(annPointerDown)return;
  const info=annCurrentSelectionInfo();
  if(!info){annPopupClose();annDismissedKey='';return}
  const {range,picked,key}=info;
  if(key===annDismissedKey)return;
  // Already showing for this exact selection: keep rock-steady without destroying & re-animating!
  if(annPopup && annPopupKey===key)return;
  const existing=annExisting(picked);
  const rect=range.getBoundingClientRect();
  if(rect.width===0 && rect.height===0)return;
  annPopupClose();
  annPopupKey=key;
  const pop=document.createElement('div');
  annPopup=pop;
  pop.className='ann-selection-popup';
  pop.setAttribute('role','dialog');
  pop.setAttribute('aria-label','选文标注');
  pop.style.cssText='position:fixed;z-index:10000;max-width:min(520px,calc(100vw - 16px));box-sizing:border-box;';
  const canClean=typeof advCanQuickClean==='function'&&advCanQuickClean(s.value);
  const isOnlineClean=typeof advIsOnlineBook==='function'&&advIsOnlineBook(s.value);
  pop.innerHTML='<style>.ann-selection-popup button,.ann-selection-popup textarea,.ann-selection-popup input,.ann-selection-popup select{font:inherit;color:inherit;border:1px solid #8887;border-radius:6px;background:transparent;padding:6px;box-sizing:border-box}.ann-selection-popup .ann-actions-bar{display:flex;align-items:flex-start;justify-content:space-between;gap:6px}.ann-selection-popup .ann-actions{display:flex;flex-wrap:wrap;gap:6px;align-items:center;flex:1 1 auto;min-width:0}.ann-selection-popup .ann-actions button{white-space:nowrap}.ann-selection-popup .ann-close-btn{flex:0 0 auto;width:30px;height:30px;padding:0!important;display:inline-flex;align-items:center;justify-content:center;font-size:15px;line-height:1}.ann-selection-popup .ann-colors{display:flex;align-items:center;gap:8px;margin:8px 0 0}.ann-selection-popup .ann-colors button{width:24px;height:24px;border-radius:50%;padding:0}.ann-selection-popup textarea{width:100%;margin:6px 0;min-height:68px;resize:vertical}.ann-selection-popup p{margin:7px 0 0;font-size:12px;opacity:.78}.ann-selection-popup .ann-clean-box{margin-top:8px;padding-top:8px;border-top:1px solid #8884;display:grid;gap:6px;font-size:12.5px}.ann-selection-popup .ann-clean-box[hidden]{display:none!important}.ann-selection-popup .ann-clean-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}.ann-selection-popup .ann-clean-row input{flex:1 1 130px;min-width:0;padding:5px 8px}.ann-selection-popup .ann-clean-row select{padding:5px 8px}</style><div class="ann-actions-bar"><div class="ann-actions"><button data-s="highlight">高亮</button><button data-s="delete" hidden>删除高亮</button><button data-s="copy">复制</button><button data-s="bookmark">书签</button><button data-s="note">笔记</button><button data-s="clean"'+(canClean?'':' hidden')+'>加入清洗</button><button data-s="manage">标注</button></div><button class="ann-close-btn" data-s="close" aria-label="关闭选文操作">×</button></div><div class="ann-colors"></div><div data-editor hidden><textarea aria-label="选文笔记" placeholder="记录这段文字的想法"></textarea><button data-s="save">保存笔记</button></div><div class="ann-clean-box" data-clean-editor hidden><textarea data-clean-pattern aria-label="待清洗文本" placeholder="要清洗去除或替换的文本"></textarea><div class="ann-clean-row"><input type="text" data-clean-replacement aria-label="替换为" placeholder="替换为（留空即删除）">'+(isOnlineClean?'<select data-clean-scope aria-label="清洗范围"><option value="book">仅本书</option><option value="global">全局在线</option></select>':'')+'<button data-s="clean-apply">确认清洗</button></div></div><p role="status">选择颜色后点击“高亮”</p>';
  (document.querySelector('.app')||document.body).append(pop);
  let color=existing?.color||'yellow';
  if(existing){
    pop.querySelector('[data-s=delete]').hidden=false;
    pop.querySelector('[data-s=highlight]').textContent='改色';
  }
  pop.querySelector('[data-s=delete]').onclick=()=>{
    const all=annRead().filter(m=>!annOverlap(m,{...picked,type:'highlight'}));
    annWrite(all);
    getSelection()?.removeAllRanges();
    annPopupClose();
    F('高亮已删除');
  };
  pop.querySelector('[data-s=copy]').onclick=()=>{
    const text=picked.quote||'';
    if(navigator.clipboard?.writeText){
      navigator.clipboard.writeText(text).then(()=>F('已复制选中文字')).catch(()=>F('复制失败'));
    }
    getSelection()?.removeAllRanges();
    annPopupClose();
  };
  const colors=pop.querySelector('.ann-colors'),status=pop.querySelector('[role=status]');
  for(const [name,value] of Object.entries(annColors)){
    const btn=document.createElement('button');
    btn.style.background=value;
    btn.setAttribute('aria-label',({yellow:'黄色',green:'绿色',blue:'蓝色',pink:'粉色'}[name])+'高亮');
    btn.setAttribute('aria-pressed',String(name===color));
    if(name===color)btn.style.outline='2px solid currentColor';
    btn.onmousedown=e=>e.preventDefault();
    btn.onclick=()=>{
      color=name;
      for(const el of colors.children){
        el.style.outline=el===btn?'2px solid currentColor':'';
        el.setAttribute('aria-pressed',String(el===btn));
      }
    };
    colors.append(btn);
  }
  function position(){
    const bounds=pop.getBoundingClientRect();
    const x=Math.max(8,Math.min(innerWidth-bounds.width-8,rect.left+rect.width/2-bounds.width/2));
    let y=rect.top-bounds.height-10;
    if(y<8)y=rect.bottom+10;
    y=Math.max(8,Math.min(innerHeight-bounds.height-8,y));
    pop.style.left=x+'px';
    pop.style.top=y+'px';
  }
  function save(type){
    try{
      if(picked.filepath!==s.value?.filepath)throw Error('书籍已切换，请重新选择正文');
      const note=pop.querySelector('[data-editor] textarea').value;
      if(type==='note'&&!note.trim())throw Error('请输入笔记');
      const current=infNodes().find(el=>Number(el.dataset.infChapter)===picked.chapterIndex);
      const all=annRead();
      annUpsert(all,{...(type==='highlight'&&existing?existing:picked),id:crypto.randomUUID(),type,color,note,scrollTop:current&&b.value?Math.max(0,b.value.scrollTop-infTop(current)):0,createdAt:new Date().toISOString()});
      annWrite(all);
      getSelection()?.removeAllRanges();
      annPopupClose();
      F(type==='bookmark'?'书签已保存':type==='note'?'笔记已保存':'高亮已保存');
    }catch(error){status.textContent=error.message}
  }
  for(const type of ['highlight','bookmark'])pop.querySelector('[data-s='+type+']').onclick=()=>save(type);
  pop.querySelector('[data-s=note]').onclick=()=>{
    pop.querySelector('[data-clean-editor]').hidden=true;
    pop.querySelector('[data-editor]').hidden=false;
    position();
    pop.querySelector('[data-editor] textarea').focus();
  };
  pop.querySelector('[data-s=save]').onclick=()=>save('note');
  const cleanBtn=pop.querySelector('[data-s=clean]');
  const cleanBox=pop.querySelector('[data-clean-editor]');
  const cleanPatternEl=pop.querySelector('[data-clean-pattern]');
  const cleanReplEl=pop.querySelector('[data-clean-replacement]');
  const cleanScopeEl=pop.querySelector('[data-clean-scope]');
  if(cleanBtn&&cleanBox){
    cleanBtn.onclick=()=>{
      pop.querySelector('[data-editor]').hidden=true;
      cleanBox.hidden=!cleanBox.hidden;
      if(!cleanBox.hidden){
        cleanPatternEl.value=picked.quote||'';
        status.textContent='确认后将加入文本清洗规则并立即生效（可在工具栏「文本处理」中管理）';
        position();
        cleanReplEl.focus();
      }else{
        status.textContent='选择颜色后点击“高亮”';
        position();
      }
    };
    pop.querySelector('[data-s=clean-apply]').onclick=async()=>{
      try{
        if(typeof advQuickAddCleanRule!=='function')throw Error('文本清洗模块未就绪');
        const pat=cleanPatternEl.value;
        const rep=cleanReplEl.value||'';
        const scope=cleanScopeEl?cleanScopeEl.value:'book';
        status.textContent='正在应用清洗规则…';
        const res=await advQuickAddCleanRule({pattern:pat,replacement:rep,scope});
        getSelection()?.removeAllRanges();
        annPopupClose();
        F(res?.isOnline
          ? (scope==='global'?'已加入全局在线清洗并实时生效':'已加入本书清洗并实时生效')
          : `已加入清洗规则并生效（命中 ${res?.hits ?? 0} 处）`);
      }catch(err){
        status.textContent=err?.message||String(err);
      }
    };
  }
  pop.querySelector('[data-s=manage]').onclick=()=>{annSelection=picked;annPopupClose(true);annOpen()};
  pop.querySelector('[data-s=close]').onclick=()=>annPopupClose(true);
  pop.addEventListener('mousedown',event=>{
    event.stopPropagation();
    const tag=event.target.tagName;
    if(tag!=='TEXTAREA'&&tag!=='INPUT'&&tag!=='SELECT'&&tag!=='OPTION')event.preventDefault();
  });
  pop.addEventListener('pointerdown',event=>event.stopPropagation());
  pop.addEventListener('click',event=>event.stopPropagation());
  position();
}

function annSchedulePopup(delay){
  clearTimeout(annPopupTimer);
  annPopupTimer=setTimeout(annPopupShow,delay);
}

document.addEventListener('pointerdown',event=>{
  if(annPopup?.contains(event.target))return;
  annPointerDown=true;
  annPointerInReader=!!b.value?.contains(event.target);
  clearTimeout(annPopupTimer);
  if(annPopup)annPopupClose();
},true);

document.addEventListener('pointerup',event=>{
  const wasDown=annPointerDown;
  const fromReader=annPointerInReader || !!b.value?.contains(event.target);
  annPointerDown=false;
  annPointerInReader=false;
  if(annPopup?.contains(event.target))return;
  if(!fromReader){
    if(wasDown)clearTimeout(annPopupTimer);
    return;
  }
  annSchedulePopup(24);
},true);

document.addEventListener('pointercancel',()=>{annPointerDown=false;annPointerInReader=false;clearTimeout(annPopupTimer)},true);

document.addEventListener('mouseup',event=>{
  // Fallback for synthetic MouseEvent('mouseup') dispatched without pointerup
  if(annPopup?.contains(event.target))return;
  if(annPointerDown){annPointerDown=false}
  const sel=getSelection();
  if(!sel||sel.isCollapsed)return;
  if(event.target instanceof Node && !b.value?.contains(event.target) && event.target!==document)return;
  annSchedulePopup(24);
});

document.addEventListener('selectionchange',()=>{
  if(annPopup?.contains(document.activeElement))return;
  const sel=getSelection();
  if(!sel||sel.isCollapsed){
    clearTimeout(annPopupTimer);
    annDismissedKey='';
    if(annPopup)annPopupClose();
    return;
  }
  // Never pop while mouse button is still held down during drag-selection!
  if(annPointerDown)return;
  // Only trigger via keyboard selection (mouse selection is handled cleanly on pointerup/mouseup)
  if(document.activeElement && b.value?.contains(document.activeElement)){
    annSchedulePopup(260);
  }
});

document.addEventListener('keydown',event=>{if(event.key==='Escape')annPopupClose(true)});
document.addEventListener('scroll',event=>{if(!annPopup?.contains(event.target))annPopupClose()},true);
window.addEventListener('resize',()=>annPopupClose());
xn(()=>s.value,()=>annPopupClose());
