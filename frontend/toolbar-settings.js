const toolbarItems = [
  '编码','自动滚动','滚动速度','返回主页','书签与标注','翻页优化','文本处理',
  '点击功能','连续滚动','点击区域设置','书页模式','文档视图','打开文件','原生电子书','阅读设置','关于'
];

function migrateToolbarLabels(prefs) {
  const aliases = [
    ['编码',key=>key.startsWith('编码（')||key.includes('自带编码声明')],
    ['自动滚动',key=>/^(自动滚动|暂停自动滚动)（/.test(key)],
    ['连续滚动',key=>key.startsWith('连续滚动：')],
    ['点击功能',key=>key.startsWith('点击功能：')]
  ];
  for (const [id,matches] of aliases) {
    const keys=Object.keys(prefs).filter(matches);
    if (!Object.hasOwn(prefs,id)&&keys.length) prefs[id]=prefs[keys[0]];
    for (const key of keys) delete prefs[key];
  }
  return prefs;
}

suiteToolbar=migrateToolbarLabels(suiteToolbar);
suiteToolbarApply();

const toolbarDisplayNames = { '文档视图': '伪装模式' };
const toolbarLabel = id => toolbarDisplayNames[id] || id;
function showToolbarSettings(host) {
  host.innerHTML = `<p class="preference-intro">拖动左侧手柄调整顺序，勾选要显示的按钮。</p>
    <div class="toolbar-order-list"></div>
    <div class="preference-actions"><button data-restore>恢复默认工具栏</button></div>
    <p class="preference-status" role="status"></p>`;
  const rows = host.querySelector('.toolbar-order-list');
  const status = host.querySelector('[role=status]');
  const current = id => suiteToolbar[id] || {hidden:suiteHidden.includes(id),order:0};
  let order = [...toolbarItems].sort((a,b)=>(current(a).order ?? 0)-(current(b).order ?? 0));
  let dragged = null;
  function move(id,target,after) {
    if (id===target) return;
    const animate=!matchMedia('(prefers-reduced-motion: reduce)').matches;
    const origins=animate ? new Map([...rows.children].map(row=>[row.dataset.toolbarItem,row.getBoundingClientRect().top])) : null;
    order=order.filter(item=>item!==id);
    order.splice(order.indexOf(target)+Number(after),0,id);
    for (const [index,item] of order.entries()) suiteToolbar[item]={...current(item),order:index};
    suiteSaveToolbar();
    draw();
    if (origins) {
      for (const row of rows.children) {
        const offset=origins.get(row.dataset.toolbarItem)-row.getBoundingClientRect().top;
        if (!offset) continue;
        row.animate([{transform:'translateY('+offset+'px)'},{transform:'translateY(0)'}],
          {duration:185,easing:'cubic-bezier(.2,.7,.3,1)'});
      }
    }
    status.textContent='已调整「'+toolbarLabel(id)+'」的位置。';
  }
  function draw() {
    rows.replaceChildren();
    order.forEach((id,index)=>{
      const row=document.createElement('div');
      row.className='suite-toolbar-row';
      row.dataset.toolbarItem=id;
      const handle=document.createElement('span');
      handle.className='toolbar-drag-handle';
      handle.draggable=true;
      const disp=toolbarLabel(id);
      handle.title='拖动'+disp;
      handle.setAttribute('aria-label','拖动'+disp);
      handle.textContent='⠿';
      handle.ondragstart=event=>{
        dragged=id;
        event.dataTransfer.effectAllowed='move';
        event.dataTransfer.setData('application/x-xiyue-toolbar',id);
        event.dataTransfer.setDragImage(row,16,16);
        row.classList.add('dragging');
      };
      handle.ondragend=()=>{
        dragged=null;
        row.classList.remove('dragging');
        for (const item of rows.children) delete item.dataset.dropEdge;
      };
      const afterMiddle=event=>event.clientY>row.getBoundingClientRect().top+row.clientHeight/2;
      row.ondragover=event=>{
        if (!dragged || dragged===id) return;
        event.preventDefault();
        event.dataTransfer.dropEffect='move';
        row.dataset.dropEdge=afterMiddle(event)?'after':'before';
      };
      row.ondragleave=event=>{if (!row.contains(event.relatedTarget)) delete row.dataset.dropEdge};
      row.ondrop=event=>{
        if (!dragged) return;
        event.preventDefault();
        const moved=dragged;
        dragged=null;
        if (moved!==id) move(moved,id,afterMiddle(event));
      };
      const label=document.createElement('label');
      const toggle=document.createElement('input');
      toggle.type='checkbox';
      toggle.checked=id==='阅读设置' || !current(id).hidden;
      toggle.disabled=id==='阅读设置';
      toggle.setAttribute('aria-label','显示'+disp);
      toggle.onchange=()=>{suiteToolbar[id]={...current(id),hidden:!toggle.checked};suiteSaveToolbar()};
      label.append(toggle,disp);
      row.append(handle,label);
      for (const [delta,arrow,word] of [[-1,'↑','上移'],[1,'↓','下移']]) {
        const button=document.createElement('button');
        button.textContent=arrow;
        button.title=word;
        button.setAttribute('aria-label',word+id);
        button.disabled=!order[index+delta];
        button.onclick=()=>{
          move(id,order[index+delta],delta>0);
          const next=[...rows.querySelectorAll('button')].find(item=>item.getAttribute('aria-label')===word+id && !item.disabled);
          next?.focus();
        };
        row.append(button);
      }
      rows.append(row);
    });
  }
  host.querySelector('[data-restore]').onclick=()=>{suiteToolbar={};suiteSaveToolbar();showToolbarSettings(host)};
  draw();
}
