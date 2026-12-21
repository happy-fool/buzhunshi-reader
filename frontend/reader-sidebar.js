const sidebarTabLabels = [['toc','目录'],['shelf','书架'],['bookmarks','书签']];
const annVersion = _(0);

function sidebarVisibleTabs(value=t.value.sidebarTabs) {
  if (!Array.isArray(value)) return sidebarTabLabels;
  const matches=sidebarTabLabels.filter(([id])=>value.includes(id));
  return matches.length ? matches : [sidebarTabLabels[0]];
}

const sidebarBookmarks = Ye(()=>{
  if (!s.value) return [];
  // Annotation writes invalidate the list alongside book changes.
  annVersion.value;
  return annRead().filter(mark=>mark.type==='bookmark').reverse().map(mark=>({...mark,displayTitle:bookmarkTitle(mark)}));
});

function appendSidebarSettings(host) {
  const group=document.createElement('fieldset');
  group.className='sidebar-tab-settings';
  const legend=document.createElement('legend');
  legend.textContent='目录侧栏标签';
  group.append(legend);
  const status=document.createElement('p');
  status.setAttribute('role','status');
  for (const [id,label] of sidebarTabLabels) {
    const row=document.createElement('label');
    const checkbox=document.createElement('input');
    checkbox.type='checkbox';
    checkbox.checked=sidebarVisibleTabs().some(([tab])=>tab===id);
    row.append(checkbox,label);
    group.append(row);
    checkbox.onchange=()=>{
      const shown=sidebarTabLabels.filter((_,index)=>group.querySelectorAll('input')[index].checked);
      if (!shown.length) {
        checkbox.checked=true;
        status.textContent='至少保留一个标签页。';
        return;
      }
      Yi({sidebarTabs:shown.map(([tab])=>tab)});
      status.textContent='';
    };
  }
  group.append(status);
  host.append(group);
}

function addSidebarBookmark() {
  if (!s.value?.filepath || !i.value[l.value]) return;
  const section=infCurrent();
  const offset=section && b.value ? Math.max(0,b.value.scrollTop-infTop(section)) : 0;
  const all=annRead();
  if (all.some(mark=>mark.type==='bookmark'&&mark.chapterIndex===l.value&&Math.abs(mark.scrollTop-offset)<4&&!mark.quote)) {
    F('当前位置已有书签');
    return;
  }
  annWrite([...all,{
    id:crypto.randomUUID(),type:'bookmark',chapterIndex:l.value,chapterTitle:i.value[l.value].title,
    quote:'',note:'',color:'yellow',start:0,scrollTop:offset,createdAt:new Date().toISOString()
  }]);
  F('书签已添加');
}

function goToReaderAnnotation(mark,index=annLocate(mark)) {
  if (index===null) {F('章节已变化，无法定位这条标注');return}
  if (deferReaderSectionJump(index,()=>goToReaderAnnotation(mark,index))) return;
  const filepath=s.value?.filepath;
  infJump(index,mark.scrollTop || 0);
  if (!mark.quote) return;
  setTimeout(()=>{
    if (s.value?.filepath!==filepath || l.value!==index || !b.value) return;
    const section=infNodes().find(el=>Number(el.dataset.infChapter)===index);
    const text=section?.textContent;
    if (!text) return;
    let start=mark.start;
    if (text.slice(start,start+mark.quote.length)!==mark.quote) {
      start=text.indexOf(mark.quote);
      if (start<0 || text.indexOf(mark.quote,start+1)>=0) return;
    }
    const rect=annRange(section,start,mark.quote.length)?.getBoundingClientRect();
    if (rect) b.value.scrollTop+=rect.top-b.value.getBoundingClientRect().top-40;
    annPaint();
  },150);
}
