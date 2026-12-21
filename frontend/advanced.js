const advKey='xiyue_text_processing_v4';
const advGlobalOnlineKey='__global_online__';
let advStore;try{advStore=JSON.parse(localStorage.getItem(advKey))||{}}catch{advStore={}}
let advModal=null,advTicket=0;

function advDefault(){
  return{tocEnabled:true,segmentEnabled:true,rules:n.value.map(r=>({...r})),replaces:[],segment:'keep',maxParagraph:300,splitLong:false,maxChapter:30000,clean:true};
}
function advIsOnlineBook(book){
  return Boolean(book && typeof isOnlineLegadoPath==='function' && isOnlineLegadoPath(book.filepath) && !(typeof isMediaReaderBook==='function' && isMediaReaderBook(book)));
}
function advConfig(scopeKey){
  const key = scopeKey || s.value?.filepath;
  return (key && advStore[key]) ? advStore[key] : advDefault();
}
function advValidate(cfg, isOnline=false){
  if(!Array.isArray(cfg.rules)||!Array.isArray(cfg.replaces))throw Error('规则必须是数组');
  if(!isOnline){
    for(const r of cfg.rules)if(cfg.tocEnabled!==false&&r.enable){if(!r.rule)throw Error('分章正则不能为空');new RegExp(r.rule)}
    if(!(cfg.maxChapter>=1000&&cfg.maxChapter<=200000))throw Error('单章上限应在 1000 至 200000 字之间');
  }
  for(const r of cfg.replaces)if(cfg.clean&&r.isEnabled!==false){if(!r.pattern)throw Error('替换查找内容不能为空');if(r.isRegex)new RegExp(r.pattern,'gm')}
  if(!['keep','lines','merge','sentences','smart'].includes(cfg.segment))throw Error('未知分段模式');
  if(!(cfg.maxParagraph>=50&&cfg.maxParagraph<=3000))throw Error('段落上限应在 50 至 3000 字之间');
}
function advReplace(text,target,cfg,filename){
  let out=String(text||''),hits=0;
  for(const rule of cfg.replaces||[]){
    if(rule.isEnabled===false||(!rule.scopeTitle&&target==='title')||(rule.scopeContent===false&&target==='body')||(rule.scope&&!String(filename||'').includes(rule.scope)))continue;
    if(!rule.pattern)continue;
    if(rule.isRegex){
      try{
        const re=new RegExp(rule.pattern,'gm');
        out.replace(re,()=>{hits++;return ''});
        out=out.replace(new RegExp(rule.pattern,'gm'),String(rule.replacement||''));
      }catch{}
    }else{
      const parts=out.split(rule.pattern);
      hits+=parts.length-1;
      out=parts.join(rule.replacement||'');
    }
  }
  return{out,hits};
}
function advSegments(text,cfg){
  if(cfg.segmentEnabled===false||cfg.segment==='keep')return text;
  const lines=String(text||'').replace(/\r/g,'').split('\n').map(x=>x.trim()).filter(Boolean);
  if(cfg.segment==='lines')return lines.join('\n\n');
  let paragraphs=[];
  if(cfg.segment==='merge'){
    let acc='';
    for(const line of lines){
      acc+=line;
      if(/[。！？!?…」』”’]$/.test(line)){paragraphs.push(acc);acc=''}
    }
    if(acc)paragraphs.push(acc);
  }else{
    const source=lines.join('');
    const units=source.match(/[^。！？!?]*[。！？!?]+[”’」』]?|[^。！？!?]+$/g)||[];
    if(cfg.segment==='sentences')paragraphs=units;
    else{
      let acc='';
      for(const unit of units){
        if(acc&&acc.length+unit.length>cfg.maxParagraph){paragraphs.push(acc);acc=''}
        acc+=unit;
      }
      if(acc)paragraphs.push(acc);
    }
  }
  return paragraphs.flatMap(p=>{
    const chunks=[];
    while(p.length>cfg.maxParagraph){chunks.push(p.slice(0,cfg.maxParagraph));p=p.slice(cfg.maxParagraph)}
    if(p)chunks.push(p);
    return chunks;
  }).join('\n\n');
}

function advApplyOnlineText(rawText,target,filepath,bookName){
  let text=String(rawText||'');
  const globalCfg=advStore[advGlobalOnlineKey];
  const bookCfg=filepath?advStore[filepath]:null;
  for(const cfg of [globalCfg,bookCfg]){
    if(!cfg)continue;
    if(cfg.clean!==false && Array.isArray(cfg.replaces) && cfg.replaces.length){
      text=advReplace(text,target,cfg,bookName||'').out;
    }
    if(target==='body' && cfg.segmentEnabled!==false && cfg.segment && cfg.segment!=='keep'){
      text=advSegments(text,cfg);
    }
  }
  return text;
}

function advRefreshOnlineChaptersLive(filepath,bookName){
  if(!Array.isArray(i.value))return;
  let updated=0;
  for(const ch of i.value){
    if(!ch)continue;
    if(ch.__onlineLoaded){
      if(typeof ch.__rawOnlineText!=='string') ch.__rawOnlineText=ch.content||'';
      ch.content=advApplyOnlineText(ch.__rawOnlineText,'body',filepath,bookName);
      updated++;
    }
    if(typeof ch.__rawOnlineTitle!=='string') ch.__rawOnlineTitle=ch.title||'';
    ch.title=advApplyOnlineText(ch.__rawOnlineTitle,'title',filepath,bookName)||ch.__rawOnlineTitle;
  }
  if(typeof bookPageMode!=='undefined'&&bookPageMode.value&&typeof bookPageScheduleMeasure==='function'){
    Pt(()=>bookPageScheduleMeasure(true));
  }
  return updated;
}

function advCanQuickClean(book){
  if(!book||!book.filepath)return false;
  if(advIsOnlineBook(book))return true;
  if(typeof isMediaReaderBook==='function'&&isMediaReaderBook(book))return false;
  if(typeof ebookFormat==='function'&&ebookFormat(book.filename))return false;
  return Boolean(Vt(book.format)&&(book.__advRaw||!Array.isArray(book.chapters)||typeof book.content==='string'));
}

async function advQuickAddCleanRule({pattern,replacement='',scope='book',isRegex=false}={}){
  const book=s.value;
  const pat=String(pattern||'');
  if(!book||!book.filepath)throw Error('当前未打开可清洗的书籍');
  if(!pat.trim())throw Error('待清洗内容不能为空');
  if(isRegex)new RegExp(pat,'gm');
  const isOnline=advIsOnlineBook(book);
  if(!isOnline&&!advCanQuickClean(book))throw Error('当前书籍格式暂不支持文本清洗（支持 TXT 与在线小说）');
  const storeKey=isOnline&&scope==='global'?advGlobalOnlineKey:book.filepath;
  const cfg=JSON.parse(JSON.stringify(advConfig(storeKey)));
  cfg.clean=true;
  if(!Array.isArray(cfg.replaces))cfg.replaces=[];
  const label='选文清洗：'+pat.trim().replace(/\s+/g,' ').slice(0,16);
  const existing=cfg.replaces.find(r=>r&&!r.isRegex===!isRegex&&r.pattern===pat&&r.scopeContent!==false);
  if(existing){
    existing.replacement=String(replacement??'');
    existing.isEnabled=true;
    existing.scopeContent=true;
  }else{
    cfg.replaces.push({
      name:label,
      pattern:pat,
      replacement:String(replacement??''),
      isRegex:!!isRegex,
      isEnabled:true,
      scopeTitle:false,
      scopeContent:true,
      scope:''
    });
  }
  advStore[storeKey]=cfg;
  localStorage.setItem(advKey,JSON.stringify(advStore));
  if(isOnline){
    const count=advRefreshOnlineChaptersLive(book.filepath,book.filename||'')||0;
    return{mode:scope==='global'?'global':'book',updatedChapters:count,isOnline:true};
  }
  const raw=advOriginal(book);
  const result=await advBuild(raw,cfg);
  Ge();
  advBaseZn({...raw,__advRaw:result.raw,chapters:result.chapters});
  return{mode:'book',hits:result.hits,isOnline:false};
}

async function advBuild(book,cfg,signal={cancelled:false}){
  advValidate(cfg,false);
  let raw=(book.__advRaw??book.content??'').replace(/\r\n?/g,'\n');
  if(Array.isArray(book.chapters)||!Vt(book.format))throw Error('文本处理目前支持 TXT 与在线阅读书籍');
  const base=cfg.tocEnabled===false?[{title:'全文',startChar:0,endChar:raw.length}]:await Yl(raw,cfg.rules,{signal});
  let chapters=[],hits=0;
  for(let idx=0;idx<base.length;idx++){
    if(signal.cancelled)throw Error('cancelled');
    const ch=base[idx];
    let body=raw.slice(ch.headingEnd||ch.startChar,ch.endChar);
    if(!body.trim()&&!ch.headingEnd)continue;
    let title=ch.title;
    if(cfg.clean){
      const bt=advReplace(body,'body',cfg,book.filename||'');body=bt.out;hits+=bt.hits;
      const tt=advReplace(title,'title',cfg,book.filename||'');title=tt.out;hits+=tt.hits;
    }
    body=advSegments(body,cfg);
    let parts=[];
    if(cfg.tocEnabled!==false&&cfg.splitLong){
      while(body.length>cfg.maxChapter){
        let cut=body.lastIndexOf('\n',cfg.maxChapter);
        if(cut<cfg.maxChapter*.6)cut=cfg.maxChapter;
        parts.push(body.slice(0,cut));body=body.slice(cut);
      }
    }
    parts.push(body);
    parts.forEach((content,j)=>chapters.push({index:chapters.length,title:parts.length>1?title+'（'+(j+1)+'）':title,content,level:ch.level,parentTitle:ch.parentTitle}));
    if(idx%20===0)await new Promise(r=>setTimeout(r,0));
  }
  if(!chapters.length)chapters=[{index:0,title:'全文',content:''}];
  return{chapters,hits,raw};
}

function advOriginal(book){return{...book,content:book.__advRaw??book.content,__advRaw:undefined,chapters:undefined}}

async function zn(book,resumeMode,opening) {
  if (ebookFormat(book.filename)&&book.chapters?.length) return openOrdinaryEbook(book,resumeMode,opening);
  forgetEbookPair();
  const cfg=advStore[book.filepath];
  if (!cfg||!Vt(book.format)||Array.isArray(book.chapters)) {advBaseZn(book,opening);return}
  nameBookOpening(opening,book.filename);
  bookOpeningStage(opening,'应用分章与文本处理');
  try {
    const result=await advBuild(book,cfg);
    advBaseZn({...book,__advRaw:result.raw,content:result.raw,chapters:result.chapters},opening);
  } catch(error) {
    F('文本处理未应用：'+error.message);
    advBaseZn(book,opening);
  }
}

const advOnlinePresets = [
  { name: '去除常见网址广告', pattern: '(?:https?:\\/\\/)?(?:[a-z0-9-]+\\.)+(?:com|net|org|cc|cn|vip|la|tw|me|top|xyz|info)(?:\\/[^\\s\\u4e00-\\u9fa5]*)?', replacement: '', isRegex: true, isEnabled: true, scopeTitle: false, scopeContent: true, scope: '' },
  { name: '去除求票/求收藏/本章未完', pattern: '^[\\s\\S]{0,6}(?:求推荐票|求月票|求收藏|求订阅|本章未完|点击下一页|请记住本书首发域名|手机版阅读网址|天才一秒记住|笔趣阁|最快更新|无弹窗)[^\\n]*$', replacement: '', isRegex: true, isEnabled: true, scopeTitle: false, scopeContent: true, scope: '' },
  { name: '压缩多余空行', pattern: '\\n{3,}', replacement: '\n\n', isRegex: true, isEnabled: true, scopeTitle: false, scopeContent: true, scope: '' }
];

function advOpen(host){
  if(advModal){advModal.focus();return}
  if(!s.value){F('请先打开一本书籍');return}
  const book=s.value;
  const isOnline=advIsOnlineBook(book);
  if(!isOnline && (!Vt(book.format)||(!book.__advRaw&&Array.isArray(book.chapters)))){
    F('文本处理支持 TXT 与在线阅读书籍');return;
  }
  const raw=isOnline?book:advOriginal(book);
  let onlineScope = isOnline ? 'book' : 'book'; // 'book' | 'global'
  let draft=JSON.parse(JSON.stringify(advConfig(book.filepath)));
  let tab=isOnline?'replace':'toc',signal=null;

  const el=document.createElement('dialog');advModal=el;el.setAttribute('aria-label','文本处理与净化');
  el.style.cssText='margin:auto;width:min(1100px,94vw);height:86vh;padding:0;border:1px solid #999;border-radius:12px;background:'+cs[t.value.theme].bg+';color:'+cs[t.value.theme].text+';box-shadow:0 12px 60px #0006';
  el.innerHTML=`<style>.adv-modal{border-radius:18px!important;border:1px solid #8884!important}.adv-modal::backdrop{background:#0005;backdrop-filter:blur(3px)}.adv-switches{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;padding:12px 16px}.adv-switches label{display:flex;align-items:center;justify-content:space-between;gap:8px;border:1px solid #8884;border-radius:12px;padding:13px;cursor:pointer}.adv-switches label:has(input:checked){background:#8882;border-color:#8888}.adv-switches input{appearance:none;width:38px!important;height:22px;min-width:38px;border-radius:20px!important;padding:2px!important;background:#8884;position:relative;cursor:pointer;border:0!important}.adv-switches input::before{content:"";display:block;width:18px;height:18px;border-radius:50%;background:white;box-shadow:0 1px 4px #0003;transition:transform .15s}.adv-switches input:checked{background:#9b7b42}.adv-switches input:checked::before{transform:translateX(16px)}.adv-switches small{display:block;opacity:.65;font-size:11px;margin-top:4px}.adv-modal [data-tab]{border:0;border-radius:8px}.adv-modal [data-tab][aria-selected=true]{background:#8882}.adv-modal button{cursor:pointer}.adv-modal button:hover{background:#8882}.adv-modal .adv-row{border-radius:12px;padding:14px}.adv-head,.adv-tools{display:flex;gap:8px;align-items:center;padding:12px 16px;border-bottom:1px solid #8885;flex-wrap:wrap}.adv-head strong{flex:1}.adv-grid{display:grid;grid-template-columns:1fr 1fr;height:calc(100% - 245px);min-height:200px}.adv-left,.adv-right{padding:16px;overflow:auto}.adv-right{border-left:1px solid #8885}.adv-row{border:1px solid #8885;border-radius:8px;margin:10px 0;padding:10px}.adv-row label{display:inline-flex;align-items:center;gap:5px;margin:4px}.adv-field,.adv-row .adv-field{display:grid;gap:5px;margin:10px 0;width:100%;box-sizing:border-box}.adv-field input,.adv-field textarea,.adv-field select{width:100%;box-sizing:border-box}.adv-modal button{margin:2px}.adv-modal select option{background:#f5f0e6;color:#222}.adv-modal button,.adv-modal input,.adv-modal select,.adv-modal textarea{font:inherit;color:inherit;background:transparent;border:1px solid #8886;border-radius:5px;padding:6px}.adv-modal button{cursor:pointer}.adv-modal textarea{width:100%;box-sizing:border-box;min-height:70px;resize:vertical}.adv-modal input[type=text]{min-width:0;width:100%;box-sizing:border-box}.adv-modal pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}.adv-msg{padding:8px 16px;font-size:13px}.adv-title{font-size:14px;opacity:.8}.adv-scope-bar{display:flex;gap:8px;align-items:center;padding:8px 16px 0;font-size:12.5px;flex-wrap:wrap}@media(max-width:700px){.adv-grid{grid-template-columns:1fr}.adv-right{border:0}}</style><div class="adv-head"><strong>${isOnline?'在线阅读文本清洗与净化':'文本处理'}</strong><button data-do="close">关闭</button></div><div class="adv-tools">${isOnline?'':'<button data-tab="toc">分章管理</button>'}<button data-tab="replace">替换净化</button><button data-tab="segment">重新分段</button><button data-do="preview">预览效果</button><button data-do="apply">${isOnline?'保存并立即清洗':'应用到本书'}</button><button data-do="reset">恢复原文</button></div>${isOnline?'<div class="adv-scope-bar"><span>作用范围：</span><button data-scope="book" aria-pressed="true">仅当前在线书籍</button><button data-scope="global" aria-pressed="false">全部在线阅读（全局净化）</button></div>':''}<div class="adv-switches"></div><div class="adv-grid"><section class="adv-left"></section><section class="adv-right"><strong>效果预览</strong><p>修改后点击“预览效果”。预览不会改变当前阅读内容。</p><div class="adv-preview"></div></section></div><div class="adv-msg" role="status">${isOnline?'规则会自动应用于当前已加载章节及后续边看边下新拉取的章节，不修改原始缓存。':'设置只应用于当前书籍，不修改磁盘上的 TXT。'}</div>`;
  el.className='adv-modal';mountReaderDialog(el,host);
  const left=el.querySelector('.adv-left'),preview=el.querySelector('.adv-preview'),msg=el.querySelector('.adv-msg');
  function message(text){msg.textContent=text}
  function node(tag,text,parent=left){const n=document.createElement(tag);if(text)n.textContent=text;parent.append(n);return n}
  function button(text,fn,parent=left){const b=node('button',text,parent);b.onclick=fn;return b}
  function field(text,value,set,parent=left,type='text'){const label=node('label',text,parent);label.className='adv-field';const input=node(type==='textarea'?'textarea':'input','',label);if(type!=='textarea')input.type=type;input.value=value??'';input.oninput=()=>set(input.value);return input}
  function check(text,value,set,parent=left){const label=node('label','',parent);const input=node('input','',label);input.type='checkbox';input.checked=!!value;input.onchange=()=>set(input.checked);label.append(document.createTextNode(text));return input}
  function transfer(kind){
    const box=node('div','',left);box.className='adv-row';
    node('p','粘贴 JSON 数组导入，支持阅读/Legado 常用净化规则字段；不执行 JS 规则。',box);
    const area=field('规则 JSON','',()=>{},box,'textarea');
    button('导入规则',()=>{
      try{
        let list=JSON.parse(area.value);
        if(!Array.isArray(list))throw Error('需要 JSON 数组');
        if(list.length>500)throw Error('一次最多导入 500 条');
        if(kind==='toc'){
          const added=list.map((r,j)=>({id:Date.now()+j,name:r.name||'导入规则',rule:r.rule||r.pattern||'',enable:r.enable!==false,desc:r.desc||'自定义规则'}));
          for(const r of added){if(!r.rule)throw Error('正则不能为空');new RegExp(r.rule)}
          draft.rules.push(...added);
        }else{
          const added=list.map(r=>({name:r.name||r.replaceSummary||'导入规则',pattern:r.pattern||r.regex||'',replacement:r.replacement||'',isRegex:r.isRegex!==false,isEnabled:r.isEnabled??r.enable??true,scopeTitle:!!r.scopeTitle,scopeContent:r.scopeContent!==false,scope:r.scope||r.useTo||''}));
          advValidate({...draft,replaces:added},isOnline);
          draft.replaces.push(...added);
        }
        render();message('导入成功，请预览后应用');
      }catch(e){message('导入失败：'+e.message)}
    },box);
    button('导出 JSON',()=>{area.value=JSON.stringify(kind==='toc'?draft.rules:draft.replaces,null,2);message('已生成 JSON，可复制保存')},box);
  }
  function render(){
    left.replaceChildren();
    const switches=el.querySelector('.adv-switches');switches.replaceChildren();
    const switchDefs = isOnline
      ? [['clean','替换净化','按规则清理在线章节广告与乱码'],['segmentEnabled','重新分段','合并断行 · 拆分长段']]
      : [['tocEnabled','分章管理','目录识别 · 长章拆分'],['clean','替换净化','按规则清理标题与正文'],['segmentEnabled','重新分段','合并断行 · 拆分长段']];
    for(const [key,title,description] of switchDefs){
      const label=document.createElement('label'),text=document.createElement('span'),hint=document.createElement('small'),input=document.createElement('input');
      text.textContent=title;hint.textContent=(draft[key]!==false?'已开启 · ':'已关闭 · ')+description;
      text.append(hint);input.type='checkbox';input.checked=draft[key]!==false;input.setAttribute('aria-label',title+'总开关');
      input.onchange=()=>{draft[key]=input.checked;render();message('已更改开关，点击保存即可立即生效')};
      label.append(text,input);switches.append(label);
    }
    el.querySelectorAll('[data-tab]').forEach(b=>{b.style.fontWeight=b.dataset.tab===tab?'700':'400';b.setAttribute('aria-selected',String(b.dataset.tab===tab))});
    el.querySelectorAll('[data-scope]').forEach(b=>{const on=b.dataset.scope===onlineScope;b.style.fontWeight=on?'700':'400';b.style.background=on?'#8883':'transparent';b.setAttribute('aria-pressed',String(on))});
    if((tab==='toc'&&draft.tocEnabled===false)||(tab==='replace'&&!draft.clean)||(tab==='segment'&&draft.segmentEnabled===false)){
      node('p','此功能已关闭，应用时将跳过。可在上方卡片重新开启，已编辑的规则会保留。');
    }
    if(tab==='toc'&&!isOnline){
      node('p','本书的方案初次从全局分章规则复制。应用后按书保存；预览显示本书最终目录。');
      check('拆分超长章节',draft.splitLong,v=>draft.splitLong=v);
      field('单章上限（字）',draft.maxChapter,v=>draft.maxChapter=Number(v),left,'number');
      button('新增规则',()=>{draft.rules.push({id:Date.now(),name:'自定义',rule:'^第[0-9一二三四五六七八九十百千]+章.*$',enable:true,desc:'自定义规则'});render()});
      button('载入当前全局规则',()=>{draft.rules=n.value.map(rule=>({...rule}));render();message('已载入到本书草稿，预览后应用生效。')});
      button('补回缺失的内置规则',()=>{for(const r of mi)if(!draft.rules.some(d=>d.id===r.id))draft.rules.push({...r});render()});
      draft.rules.forEach((r,index)=>{
        const row=node('div','',left);row.className='adv-row';
        check('启用',r.enable,v=>r.enable=v,row);field('名称',r.name,v=>r.name=v,row);field('分章正则',r.rule,v=>r.rule=v,row);
        button('单独预览数量',async()=>{try{new RegExp(r.rule);const list=await Yl(raw.content,[{...r,enable:true}]);message(r.name+'：'+list.filter(c=>Dh(raw.content,c).trim()).length+' 项')}catch(e){message(e.message)}},row);
        button('删除',()=>{draft.rules.splice(index,1);render()},row);
      });
      transfer('toc');
    }else if(tab==='replace'){
      node('p',isOnline
        ? (onlineScope==='global'
            ? '全局在线净化规则会自动应用于所有在线阅读书源的章节。留空替换内容即删除，正则支持 $1 捕获组。'
            : '单书替换规则从上到下处理当前在线书籍的标题与正文（会叠加全局在线净化规则）。留空替换内容即删除。')
        : '分章完成后，替换规则从上到下处理标题和正文。留空替换内容即删除，正则支持 $1 捕获组。作用书名留空表示本书。');
      button('新增替换',()=>{draft.replaces.push({name:'新规则',pattern:'',replacement:'',isRegex:false,isEnabled:true,scopeTitle:false,scopeContent:true,scope:''});render()});
      if(isOnline){
        button('一键添加常用广告清洗预设',()=>{
          for(const preset of advOnlinePresets){
            if(!draft.replaces.some(r=>r.pattern===preset.pattern))draft.replaces.push({...preset});
          }
          render();message('已添加常用广告与空行清洗预设，可预览后保存。');
        });
      }
      draft.replaces.forEach((r,index)=>{
        const row=node('div','',left);row.className='adv-row';
        check('启用',r.isEnabled!==false,v=>r.isEnabled=v,row);
        check('正则',r.isRegex,v=>r.isRegex=v,row);
        check('标题',r.scopeTitle,v=>r.scopeTitle=v,row);
        check('正文',r.scopeContent!==false,v=>r.scopeContent=v,row);
        field('规则名',r.name,v=>r.name=v,row);
        field('查找',r.pattern,v=>r.pattern=v,row,'textarea');
        field('替换为（留空删除）',r.replacement,v=>r.replacement=v,row,'textarea');
        field('作用书名包含（可留空）',r.scope,v=>r.scope=v,row);
        button('上移',()=>{if(index){[draft.replaces[index-1],draft.replaces[index]]=[r,draft.replaces[index-1]];render()}},row);
        button('下移',()=>{if(index<draft.replaces.length-1){[draft.replaces[index+1],draft.replaces[index]]=[r,draft.replaces[index+1]];render()}},row);
        button('删除',()=>{draft.replaces.splice(index,1);render()},row);
      });
      transfer('replace');
    }else{
      node('p','重新分段在替换净化后执行，仅处理正文。原文保留，可随时恢复。');
      const label=node('label','分段模式');label.className='adv-field';
      const select=node('select','',label);select.setAttribute('aria-label','分段模式');
      for(const [value,text] of [['keep','保留原文（使用现有阅读排版）'],['lines','按原始换行分段'],['merge','合并硬换行（句末断段）'],['sentences','按句号、问号、感叹号分段'],['smart','智能长段拆分']]){
        const option=node('option',text,select);option.value=value;
      }
      select.value=draft.segment;select.onchange=()=>draft.segment=select.value;
      field('段落最大字数（50–3000）',draft.maxParagraph,v=>draft.maxParagraph=Number(v),left,'number');
    }
  }
  async function run(apply){
    if(signal)signal.cancelled=true;
    signal={cancelled:false};
    const current=signal;
    try{
      advValidate(draft,isOnline);
      const cfg=JSON.parse(JSON.stringify(draft));
      if(isOnline){
        const loaded=(i.value||[]).filter(c=>c&&c.__onlineLoaded);
        const targetList=loaded.length?loaded:[i.value?.[l.value]].filter(Boolean);
        let totalHits=0;
        const previews=targetList.map(ch=>{
          const rawBody=typeof ch.__rawOnlineText==='string'?ch.__rawOnlineText:(ch.content||'');
          const rawTitle=typeof ch.__rawOnlineTitle==='string'?ch.__rawOnlineTitle:(ch.title||'');
          let body=rawBody,title=rawTitle;
          if(cfg.clean!==false){
            const bt=advReplace(body,'body',cfg,book.filename||'');body=bt.out;totalHits+=bt.hits;
            const tt=advReplace(title,'title',cfg,book.filename||'');title=tt.out;totalHits+=tt.hits;
          }
          body=advSegments(body,cfg);
          return{index:ch.index,title,content:body};
        });
        preview.replaceChildren();
        node('p',`已预览 ${previews.length} 个已加载在线章节 · 当前规则命中 ${totalHits} 次`,preview);
        const list=node('select','',preview);list.setAttribute('aria-label','预览章节');
        previews.forEach((ch,idx)=>{const opt=node('option',(ch.index+1)+'. '+ch.title,list);opt.value=idx});
        const content=node('pre','',preview);
        function show(){const ch=previews[Number(list.value)||0];content.textContent=ch?(ch.content.slice(0,16000)+(ch.content.length>16000?'\n…预览截取前16000字':'')):''}
        list.onchange=show;show();
        if(apply){
          const storeKey=onlineScope==='global'?advGlobalOnlineKey:book.filepath;
          advStore[storeKey]=cfg;
          localStorage.setItem(advKey,JSON.stringify(advStore));
          const count=advRefreshOnlineChaptersLive(book.filepath,book.filename||'');
          message(`已保存${onlineScope==='global'?'全局在线净化':'本书在线净化'}并实时清洗 ${count} 个已加载章节；后续新章节会自动清洗。`);
          F(onlineScope==='global'?'已应用全局在线文本清洗':'已应用本书在线文本清洗');
        }else{
          message('预览完成，确认后点击「保存并立即清洗」。');
        }
        return;
      }
      message('正在计算…');
      const result=await advBuild(raw,cfg,current);
      if(current.cancelled)return;
      preview.replaceChildren();
      node('p',result.chapters.length+' 个目录项 · 替换命中 '+result.hits+' 次 · '+result.chapters.reduce((a,c)=>a+c.content.length,0)+' 字',preview);
      const list=node('select','',preview);list.setAttribute('aria-label','预览章节');
      result.chapters.forEach((ch,index)=>{const opt=node('option',(index+1)+'. '+ch.title,list);opt.value=index});
      const content=node('pre','',preview);
      function show(){const ch=result.chapters[Number(list.value)||0];content.textContent=ch.content.slice(0,16000)+(ch.content.length>16000?'\n…预览截取前16000字':'')}
      list.onchange=show;show();
      if(apply){
        Ge();advStore[book.filepath]=cfg;localStorage.setItem(advKey,JSON.stringify(advStore));
        advBaseZn({...raw,__advRaw:result.raw,chapters:result.chapters});
        message('已应用到本书，设置已保存；重新打开仍会生效。');
      }else message('预览完成，确认后点击“应用到本书”。');
    }catch(error){if(error.message!=='cancelled')message('处理失败：'+error.message)}
  }
  el.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{tab=b.dataset.tab;render()});
  el.querySelectorAll('[data-scope]').forEach(b=>b.onclick=()=>{
    onlineScope=b.dataset.scope;
    const key=onlineScope==='global'?advGlobalOnlineKey:book.filepath;
    draft=JSON.parse(JSON.stringify(advConfig(key)));
    render();
    message(onlineScope==='global'?'正在编辑：全部在线阅读通用净化规则':'正在编辑：仅当前在线书籍净化规则');
  });
  el.querySelector('[data-do=preview]').onclick=()=>run(false);
  el.querySelector('[data-do=apply]').onclick=()=>run(true);
  el.querySelector('[data-do=reset]').onclick=()=>{
    if(signal)signal.cancelled=true;
    if(isOnline){
      const storeKey=onlineScope==='global'?advGlobalOnlineKey:book.filepath;
      delete advStore[storeKey];
      localStorage.setItem(advKey,JSON.stringify(advStore));
      advRefreshOnlineChaptersLive(book.filepath,book.filename||'');
      draft=JSON.parse(JSON.stringify(advConfig(storeKey)));
      render();
      message('已清除当前范围的在线净化规则并恢复原始正文。');
      return;
    }
    Ge();delete advStore[book.filepath];localStorage.setItem(advKey,JSON.stringify(advStore));
    advBaseZn(raw);message('已恢复原文及原分章，磁盘文件未更改。');
  };
  el.querySelector('[data-do=close]').onclick=()=>el.close();
  el.onclose=()=>{if(signal)signal.cancelled=true;el.remove();advModal=null};
  render();
}
