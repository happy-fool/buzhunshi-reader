let annDialog=null,annSelection=null,annTimer=null,annObserver=null;const annColors={yellow:'#ffd866',green:'#92d6a5',blue:'#91c9ff',pink:'#f7a6ca'};
function annKey(){return 'xiyue_annotations_v5_'+(s.value?.filepath||'')}
function annRead(){try{const a=JSON.parse(localStorage.getItem(annKey())||'[]');const seen=new Set();return Array.isArray(a)?a.filter(m=>{if(m.type!=='highlight')return true;const key=m.chapterIndex+'|'+m.start+'|'+m.quote;if(seen.has(key))return false;seen.add(key);return true}):[]}catch{return[]}}
function annWrite(a){localStorage.setItem(annKey(),JSON.stringify(a));annVersion.value++;annPaint()}
function annCapture(){const selection=window.getSelection();if(!selection||selection.isCollapsed||!selection.rangeCount)return;const range=selection.getRangeAt(0),start=range.startContainer.nodeType===1?range.startContainer:range.startContainer.parentElement,end=range.endContainer.nodeType===1?range.endContainer:range.endContainer.parentElement;const section=start?.closest('[data-inf-chapter]');if(!section||section!==end?.closest('[data-inf-chapter]')||!b.value?.contains(section))return;const before=document.createRange();before.selectNodeContents(section);before.setEnd(range.startContainer,range.startOffset);annSelection={filepath:s.value?.filepath,chapterIndex:Number(section.dataset.infChapter),chapterTitle:i.value[Number(section.dataset.infChapter)]?.title||'',quote:range.toString(),start:before.toString().length,context:section.textContent.slice(Math.max(0,before.toString().length-30),before.toString().length)} }
function annRange(section,start,length){const walker=document.createTreeWalker(section,NodeFilter.SHOW_TEXT);let node,pos=0,range=document.createRange(),found=false;while(node=walker.nextNode()){const size=node.textContent.length;if(!found&&start<pos+size){range.setStart(node,start-pos);found=true}if(found&&start+length<=pos+size){range.setEnd(node,start+length-pos);return range}pos+=size}return null}
function annLocate(m){let idx=m.chapterIndex;if(i.value[idx]?.title!==m.chapterTitle){
if(readerSectionPair()&&!s.value.ebook.nativeToc&&i.value[idx]&&!i.value[idx].sectionReady)return idx;
const mapped=s.value?.ebook?.legacyMap?.[idx];
if(mapped?.title===m.chapterTitle&&mapped.index>=0)return mapped.index;
const matches=i.value.map((c,j)=>c.title===m.chapterTitle?j:-1).filter(j=>j>=0);if(matches.length===1)idx=matches[0];else return null}return idx}
function annPaint(){if(!window.CSS?.highlights)return;for(const color of Object.keys(annColors))CSS.highlights.delete('reader-'+color);if(!s.value||!b.value)return;const groups={};for(const m of annRead()){if(m.type!=='highlight'||!m.quote)continue;const index=annLocate(m),section=infNodes().find(el=>Number(el.dataset.infChapter)===index);if(!section)continue;const text=section.textContent;const q=typeof zhConvertText==='function'?zhConvertText(m.quote):m.quote;let start=m.start;if(text.slice(start,start+q.length)!==q&&text.slice(start,start+m.quote.length)!==m.quote){start=text.indexOf(q);if(start<0)start=text.indexOf(m.quote);if(start<0||text.indexOf(q,start+1)>=0)continue}const range=annRange(section,start,q.length);if(range)(groups[m.color||'yellow']??=[]).push(range)}for(const [color,ranges] of Object.entries(groups))CSS.highlights.set('reader-'+color,new Highlight(...ranges))}
const annStyle=document.createElement('style');annStyle.textContent=(Object.entries(annColors).map(([name,color])=>'::highlight(reader-'+name+'){background:'+color+';color:#202020}').join(''))+`dialog.ann-dialog{border:1px solid #8883!important;border-radius:18px!important;padding:26px!important;box-shadow:0 24px 80px #0004}dialog.ann-dialog::backdrop{background:#0005;backdrop-filter:blur(3px)}.ann-dialog button{cursor:pointer;transition:background .15s}.ann-dialog button:hover{background:#8882}.ann-dialog .ann-tabs{display:flex;gap:6px;margin:20px 0 12px;padding:5px;background:#8881;border-radius:12px}.ann-tabs button{flex:1;border:0!important;border-radius:9px!important;padding:10px!important}.ann-tabs [aria-selected=true]{background:#8882!important;font-weight:700;box-shadow:0 2px 7px #0001}.ann-dialog .ann-card{padding:16px;border:1px solid #8883;border-radius:12px;margin:10px 0;background:#ffffff08}.ann-dialog .ann-card p{line-height:1.7;font-size:14px}.ann-dialog .ann-empty{text-align:center;opacity:.6;padding:42px 8px}.ann-dialog summary{cursor:pointer;font-size:13px;opacity:.8}.ann-selection-popup{border-radius:14px!important;padding:14px!important;box-shadow:0 12px 40px #0004!important}.ann-selection-popup button{cursor:pointer}.ann-selection-popup .ann-actions{flex-wrap:wrap}.ann-selection-popup .ann-actions button{border:0;background:#8881;border-radius:7px}.ann-selection-popup .ann-actions button:hover{background:#8883}`;document.head.append(annStyle);
document.addEventListener('selectionchange',annCapture);xn(()=>[b.value,s.value,i.value],()=>{if(annObserver)annObserver.disconnect();Pt(()=>{if(!b.value)return;annObserver=new MutationObserver(()=>{clearTimeout(annTimer);annTimer=setTimeout(annPaint,50)});annObserver.observe(b.value,{childList:true,subtree:true,characterData:true});annPaint()})});
function annExport(format) {
  const data={version:1,book:s.value?.filename,filepath:s.value?.filepath,exportedAt:new Date().toISOString(),annotations:annRead()};
  const labels={bookmark:'书签',highlight:'高亮',note:'笔记'};
  const content=format==='json' ? JSON.stringify(data,null,2) : '# '+data.book+'\n\n'+data.annotations.map(mark=>{
    const title=mark.type==='bookmark' ? bookmarkTitle(mark) : mark.chapterTitle;
    const chapter=mark.type==='bookmark' && title!==mark.chapterTitle && mark.chapterTitle ? '章节：'+mark.chapterTitle+'\n\n' : '';
    const quote=mark.quote ? '> '+mark.quote.replace(/\n/g,'\n> ')+'\n\n' : '';
    return '## '+labels[mark.type]+' · '+title+'\n\n'+chapter+quote+(mark.note||'')+'\n\n'+new Date(mark.createdAt).toLocaleString();
  }).join('\n\n');
  const url=URL.createObjectURL(new Blob(['\ufeff',content],{type:format==='json'?'application/json':'text/plain;charset=utf-8'}));
  const link=document.createElement('a');
  link.href=url;
  link.download=(s.value?.filename||'书籍').replace(/[<>:"/\\|?*]/g,'_')+'-标注.'+format;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),10000);
}
function annOpen(host){if(!s.value){F('请先打开书籍');return}annCapture();if(annDialog){annDialog.focus();return}const bookPath=s.value.filepath;const selection=annSelection?.filepath===bookPath?{...annSelection}:null;const d=document.createElement('dialog');annDialog=d;d.setAttribute('aria-label','书签与标注');d.style.cssText='margin:auto;width:min(820px,94vw);max-height:85vh;padding:20px;border:1px solid #888;border-radius:12px;background:'+cs[t.value.theme].bg+';color:'+cs[t.value.theme].text;
d.innerHTML='<style>.ann-toolbar{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.ann-dialog button,.ann-dialog select,.ann-dialog input,.ann-dialog textarea{font:inherit;color:inherit;background:transparent;border:1px solid #8887;border-radius:5px;padding:7px}.ann-dialog textarea{box-sizing:border-box;width:100%;min-height:85px}.ann-card{padding:12px 0;border-bottom:1px solid #8885}.ann-card p{white-space:pre-wrap;overflow-wrap:anywhere}.ann-quote{opacity:.8;font-size:13px;max-height:120px;overflow:auto}.ann-editor{margin:14px 0;padding:12px;border:1px solid #8885;border-radius:8px}.ann-dialog option{background:#f5f0e6;color:#222}</style><div class="ann-toolbar"><strong style="flex:1">书签与标注</strong><button data-a="close">关闭</button></div><details class="ann-editor"><summary>新建标注 / 编辑笔记</summary><p class="ann-quote"></p><label>标注颜色 <select aria-label="标注颜色"><option value="yellow">黄色</option><option value="green">绿色</option><option value="blue">蓝色</option><option value="pink">粉色</option></select></label><p><textarea aria-label="笔记内容" placeholder="输入笔记；也可不选正文，记录当前阅读位置"></textarea></p><div class="ann-toolbar"><button data-a="bookmark">添加当前位置书签</button><button data-a="highlight">高亮选中文字</button><button data-a="note">保存笔记</button></div></details><div class="ann-toolbar"><input aria-label="搜索标注" placeholder="搜索标题、摘录或笔记"><button data-a="json">导出 JSON</button><button data-a="md">导出 Markdown</button><button data-a="txt">导出 TXT</button></div><p role="status"></p><div class="ann-list"></div>';d.className='ann-dialog';mountReaderDialog(d,host);const list=d.querySelector('.ann-list'),status=d.querySelector('[role=status]'),input=d.querySelector('textarea'),color=d.querySelector('select'),search=d.querySelector('input');let editing=null,activeTab='bookmark';const tabs=document.createElement('div');tabs.className='ann-tabs';tabs.setAttribute('role','tablist');for(const [type,label] of [['bookmark','书签'],['highlight','高亮'],['note','笔记']]){const tab=document.createElement('button');tab.dataset.type=type;tab.setAttribute('role','tab');tab.onclick=()=>{activeTab=type;draw()};tab.textContent=label;tabs.append(tab)}list.before(tabs);d.querySelector('.ann-quote').textContent=selection?.quote?'选中：'+selection.quote:'先选中一段正文，再点击工具栏书签图标，即可高亮或摘录。';
function draw() {
  list.replaceChildren();
  const all=annRead(),query=search.value.trim().toLowerCase();
  const labels={bookmark:'书签',highlight:'高亮',note:'笔记'};
  status.textContent='本书共 '+all.length+' 条标注';
  for (const tab of tabs.children) {
    const type=tab.dataset.type;
    tab.setAttribute('aria-selected',String(type===activeTab));
    tab.textContent=labels[type]+' '+all.filter(mark=>mark.type===type).length;
  }
  const tabMarks=all.filter(mark=>mark.type===activeTab);
  const visible=tabMarks.filter(mark=>[mark.title,mark.quote,mark.note,mark.chapterTitle].join(' ').toLowerCase().includes(query));
  if (!visible.length) {
    const empty=document.createElement('p');
    empty.className='ann-empty';
    empty.textContent=tabMarks.length?'没有符合条件的标注':'暂无'+labels[activeTab]+'，阅读时选中文字即可添加';
    list.append(empty);
  }
  for (const mark of visible) {
    const row=document.createElement('article');
    row.className='ann-card';
    const isBookmark=mark.type==='bookmark';
    if (mark.type==='highlight') row.style.borderLeft='4px solid '+(annColors[mark.color]||annColors.yellow);
    const title=document.createElement('strong');
    const displayedTitle=isBookmark?bookmarkTitle(mark):mark.chapterTitle;
    title.textContent=labels[mark.type]+' · '+displayedTitle;
    row.append(title);
    if (isBookmark && mark.chapterTitle && displayedTitle!==mark.chapterTitle) {
      const chapter=document.createElement('span');
      chapter.className='ann-bookmark-chapter';
      chapter.textContent=mark.chapterTitle;
      row.append(chapter);
    }
    const content=document.createElement('p');
    content.textContent=(mark.quote?mark.quote+'\n':'')+(mark.note||'');
    const buttons=document.createElement('div');
    buttons.className='ann-toolbar';
    function button(label,action) {
      const element=document.createElement('button');
      element.textContent=label;
      element.onclick=action;
      buttons.append(element);
    }
    button('跳转',()=>{
      const index=annLocate(mark);
      if (index===null) {
        status.textContent='章节已变化，无法可靠定位；摘录和笔记仍保留。';
        return;
      }
      if (d.classList.contains('suite-embedded')) p.value=false;
      d.close();
      goToReaderAnnotation(mark,index);
    });
    if (isBookmark) button('修改标题',()=>renameReaderBookmark(mark,draw));
    button('编辑笔记',()=>{
      editing=mark.id;
      input.value=mark.note||'';
      color.value=mark.color||'yellow';
      d.querySelector('details').open=true;
      input.focus();
      status.textContent='编辑中，点击“保存笔记”完成';
    });
    button('删除',()=>{annWrite(annRead().filter(item=>item.id!==mark.id));draw()});
    row.append(content,buttons);
    list.append(row);
  }
}
function save(type){try{if(s.value?.filepath!==bookPath)throw Error('书籍已切换，请重新打开标注面板');const all=annRead();if(editing){const existing=all.find(m=>m.id===editing);if(existing){type=existing.type;existing.note=input.value;existing.color=color.value}editing=null}else{if(type==='highlight'&&!selection?.quote)throw Error('请先选择正文，再打开标注面板');if(type==='note'&&!input.value.trim())throw Error('请输入笔记');const current=infCurrent();const base=type!=='bookmark'&&selection?selection:{chapterIndex:l.value,chapterTitle:i.value[l.value]?.title||'',quote:'',start:0};annUpsert(all,{...base,id:crypto.randomUUID(),type,note:input.value,color:color.value,scrollTop:current&&b.value?Math.max(0,b.value.scrollTop-infTop(current)):0,createdAt:new Date().toISOString()})}annWrite(all);activeTab=type;input.value='';draw();status.textContent='已保存'}catch(e){status.textContent=e.message}}
for(const type of ['bookmark','highlight','note'])d.querySelector('[data-a='+type+']').onclick=()=>save(type);for(const format of ['json','md','txt'])d.querySelector('[data-a='+format+']').onclick=()=>{try{annExport(format);status.textContent='已请求导出 '+format.toUpperCase()}catch(e){status.textContent='导出失败：'+e.message}};search.oninput=draw;d.querySelector('[data-a=close]').onclick=()=>d.close();d.onclose=()=>{d.remove();annDialog=null;annPaint()};draw()}
