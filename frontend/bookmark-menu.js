let activeBookmarkMenu=null;
let bookmarkTitleEditor=null;

function bookmarkTitle(mark) {
  return (typeof mark.title==='string' && mark.title.trim()) || mark.chapterTitle || '未命名书签';
}

function closeBookmarkMenu(restoreFocus=false) {
  if (!activeBookmarkMenu) return;
  const {menu,anchor,events}=activeBookmarkMenu;
  activeBookmarkMenu=null;
  events.abort();
  menu.remove();
  if (restoreFocus && anchor.isConnected) anchor.focus({preventScroll:true});
}

function openBookmarkMenu(event,mark) {
  event.preventDefault();
  event.stopPropagation();
  closeBookmarkMenu();
  annPopupClose();
  const root=document.querySelector('.app');
  const filepath=s.value?.filepath;
  if (!root || !filepath) return;
  const anchor=event.currentTarget.closest('button') || event.currentTarget.querySelector('.sidebar-bookmark-jump');
  if (!anchor) return;
  const menu=document.createElement('div');
  menu.className='bookmark-menu';
  menu.setAttribute('role','menu');
  menu.setAttribute('aria-label','书签操作');
  const events=new AbortController();
  const options={signal:events.signal};
  const actions=[
    ['修改标题',()=>renameReaderBookmark(mark)],
    ['打开书签管理',()=>annOpen()],
    ['删除书签',async()=>{
      if (!(await x('删除书签「'+bookmarkTitle(mark)+'」？','删除书签'))) return;
      if (s.value?.filepath!==filepath) return;
      const all=annRead();
      const remaining=all.filter(item=>item.type!=='bookmark'||item.id!==mark.id);
      if (remaining.length===all.length) return;
      try {annWrite(remaining);F('书签已删除')}
      catch {F('书签删除失败')}
    }]
  ];
  const items=actions.map(([title,action])=>{
    const item=document.createElement('button');
    item.type='button';
    item.setAttribute('role','menuitem');
    item.tabIndex=-1;
    item.textContent=title;
    if (title==='删除书签') item.className='bookmark-menu-delete';
    item.onclick=()=>{closeBookmarkMenu(true);if(s.value?.filepath===filepath) action()};
    menu.append(item);
    return item;
  });
  root.append(menu);
  activeBookmarkMenu={menu,anchor,events};
  const bounds=anchor.getBoundingClientRect();
  const atCursor=event.type==='contextmenu' && (event.clientX || event.clientY);
  const xPosition=atCursor ? event.clientX : bounds.right-menu.offsetWidth;
  const yPosition=atCursor ? event.clientY : bounds.bottom+4;
  menu.style.left=Math.max(6,Math.min(xPosition,innerWidth-menu.offsetWidth-6))+'px';
  menu.style.top=Math.max(6,Math.min(yPosition,innerHeight-menu.offsetHeight-6))+'px';
  items[0].focus({preventScroll:true});
  menu.addEventListener('keydown',event=>{
    const index=items.indexOf(document.activeElement);
    if (event.key==='Tab') {closeBookmarkMenu(true);return}
    if (!['Escape','ArrowDown','ArrowUp','Home','End'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key==='Escape') {closeBookmarkMenu(true);return}
    const next=event.key==='Home'?0:event.key==='End'?items.length-1:
      (index+(event.key==='ArrowDown'?1:-1)+items.length)%items.length;
    items[next].focus({preventScroll:true});
  },options);
  document.addEventListener('pointerdown',event=>{
    if (!menu.contains(event.target)) closeBookmarkMenu();
  },{...options,capture:true});
  document.addEventListener('scroll',event=>{
    if (event.target instanceof Element && event.target.contains(anchor)) closeBookmarkMenu();
  },{...options,capture:true});
  window.addEventListener('resize',()=>closeBookmarkMenu(),options);
}

xn(()=>[s.value?.filepath,a.value,o.value,p.value],()=>closeBookmarkMenu());

function renameReaderBookmark(mark,onSaved) {
  if (bookmarkTitleEditor) return;
  const root=document.querySelector('.app');
  const filepath=s.value?.filepath;
  if (!root || !filepath) return;
  const dialog=document.createElement('dialog');
  dialog.className='bookmark-title-editor';
  dialog.setAttribute('aria-label','修改书签标题');
  dialog.innerHTML=`<form>
    <h2>修改书签标题</h2>
    <label>标题<input aria-label="书签标题" type="text" maxlength="80" autofocus></label>
    <p>留空时显示原章节名。</p>
    <p class="bookmark-title-status" role="status"></p>
    <div><button type="button" data-cancel>取消</button><button type="submit" class="bookmark-title-save">保存标题</button></div>
  </form>`;
  const input=dialog.querySelector('input');
  input.value=bookmarkTitle(mark).slice(0,80);
  input.placeholder=mark.chapterTitle || '未命名书签';
  dialog.querySelector('[data-cancel]').onclick=()=>dialog.close();
  dialog.onclose=()=>{dialog.remove();bookmarkTitleEditor=null};
  dialog.querySelector('form').onsubmit=event=>{
    event.preventDefault();
    const all=annRead();
    const index=all.findIndex(item=>item.id===mark.id&&item.type==='bookmark');
    const status=dialog.querySelector('[role=status]');
    if (s.value?.filepath!==filepath||index<0) {
      status.textContent='这条书签已无法编辑。';
      return;
    }
    const title=input.value.trim();
    const updated={...all[index]};
    if (title && title!==updated.chapterTitle) updated.title=title;
    else delete updated.title;
    all[index]=updated;
    try {annWrite(all)}
    catch {status.textContent='书签标题保存失败。';return}
    dialog.close();
    onSaved?.();
    F('书签标题已保存');
  };
  bookmarkTitleEditor=dialog;
  root.append(dialog);
  dialog.showModal();
  input.select();
}
