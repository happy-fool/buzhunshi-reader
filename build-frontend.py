from pathlib import Path
from urllib.parse import quote
import json

proj = Path(__file__).parent
root = proj / 'frontend'
dist = proj / 'dist'
assets = dist / 'assets'
assets.mkdir(parents=True, exist_ok=True)

reader_name = '不准时阅读'
reader_version = 'v3.17.1 单连接双向同步、安卓书源兼容与设置中心精修版'

s = (root / 'index.js').read_text('utf8')

def replace(a, b):
    global s
    assert s.count(a) == 1, (a[:80], s.count(a))
    s = s.replace(a, b)

extra = (root / 'infinite.js').read_text('utf-8-sig')
replace('chinestyle:{name:"中国风",bg:"#f7f0e8",text:"#8b2020",accent:"#c83030"}}',
        'chinestyle:{name:"中国风",bg:"#f7f0e8",text:"#8b2020",accent:"#c83030"},mossink:{name:"竹韵宣纸",bg:"#e5decb",text:"#555e40",accent:"#4b5e39"},gruvboxlight:{name:"Gruvbox 浅色",bg:"#fbf1c7",text:"#3c3836",accent:"#af3a03"},gruvboxdark:{name:"Gruvbox 深色",bg:"#282828",text:"#ebdbb2",accent:"#d79921"}}')
replace('function N(d){', extra + 'function N(d){')

a = '[c("h2",Rp,j(i.value[l.value]?.title),1),E.value?(R(),O("div",{key:0,class:"chapter-body md-body",innerHTML:Q.value},null,8,Ap)):(R(),O("div",Op,[(R(!0),O(be,null,We(M.value,(y,L)=>(R(),O("p",{key:L,class:"para"},j(y),1))),128))]))]'
b = 'We(i.value.slice(infStart.value,infEnd.value),(ch,offset)=>c("section",{key:infStart.value+offset,"data-inf-chapter":infStart.value+offset},readerSectionPair()&&!ch.sectionReady?[renderSectionPlaceholder(ch)]:s.value?.ebookMode==="native"?[c("div",{class:"chapter-body md-body ebook-content"+(t.value.ebookUniformLayout===true?" ebook-uniform":(t.value.ebookRichCss!==false?" ebook-rich-css":"")),innerHTML:typeof zhConvertHtml==="function"?zhConvertHtml(ch.content):ch.content})]:[c("h2",Rp,j(typeof zhConvertText==="function"?zhConvertText(ch.title):ch.title),1),E.value&&s.value?.ebookMode!=="ordinary"?c("div",{class:"chapter-body md-body",innerHTML:Co(typeof zhConvertText==="function"?zhConvertText(N(ch)):N(ch))}):renderReaderParagraphs(ch)],-2))'
b = '[(R(true),O(be,null,' + b + ',128))]'
replace(a, b)
replace('function To(d){', 'function To(d){infReset();')
replace('function infReset(){', 'function infReset(){clearReaderPageTail();')
replace('function Oo(){Zn(),No()}', 'function Oo(){if(typeof isMediaReaderBook==="function"&&isMediaReaderBook(s.value)){if(typeof mediaHandleStripScroll==="function")mediaHandleStripScroll();return}if(typeof bookPageMode!=="undefined"&&bookPageMode.value)return;infUpdate();Zn();No()}')

start = s.index('function xo(d,u){'); end = s.index('function To(', start)
s = s[:start] + """function xo(d,u){if(typeof bookPageMode!=="undefined"&&bookPageMode.value){const chPct=typeof u?.chapterPercent==="number"?u.chapterPercent:(typeof u?.bookPercent==="number"?0:(Number(u?.percent)||0));bookPageEntryRatio=Math.min(1,Math.max(0,chPct/100));if(typeof bookPageScheduleMeasure==="function")bookPageScheduleMeasure(false);Zn();infRelease();return}const el=infNodes().find(el=>Number(el.dataset.infChapter)===l.value);if(!el)return;const chPct=typeof u?.chapterPercent==="number"?u.chapterPercent:(Number(u?.percent)||0);const local=u?.infinite?u.scrollTop||0:chPct/100*Math.max(0,el.offsetHeight-d.clientHeight);d.scrollTop=infTop(el)+Math.max(0,Math.min(local,el.offsetHeight-1));Zn()}""" + s[end:]

def function(name, nextname, body):
    global s
    a = s.index('function ' + name + '('); z = s.index('function ' + nextname + '(', a)
    s = s[:a] + body + s[z:]

function('qt', 'Qi', 'function qt(d){if(typeof isMediaReaderBook==="function"&&isMediaReaderBook(s.value)&&typeof mediaJumpChapter==="function"&&mediaJumpChapter(d))return;infJump(d);Pt(()=>typeof uiAnimateChapterSettle==="function"&&uiAnimateChapterSettle())}')
function('Ge', 'jo', "function Ge(){if(!s.value||!Kt)return;if(typeof isMediaReaderBook==='function'&&isMediaReaderBook(s.value)){if(typeof mediaSaveProgress==='function')mediaSaveProgress();return}const el=infCurrent();if(!el||infBusy||readerSectionPair()&&!i.value[l.value]?.sectionReady)return;const bookPct=typeof currentWholeBookPercent==='function'?currentWholeBookPercent():U.value;const chPct=typeof currentChapterPercent==='function'?currentChapterPercent():U.value;if(typeof bookPageMode!=='undefined'&&bookPageMode.value){If(Kt,{chapterIndex:l.value,scrollTop:0,percent:bookPct,bookPercent:bookPct,chapterPercent:chPct,infinite:false,ebook:s.value.ebookMode==='native'});return}If(Kt,{chapterIndex:l.value,scrollTop:Math.max(0,b.value.scrollTop-infTop(el)),percent:bookPct,bookPercent:bookPct,chapterPercent:chPct,infinite:true,ebook:s.value.ebookMode==='native',...txtProgressAnchor(el,b.value)})}")
function('Zn', 'Qo', "function Zn(){const el=infCurrent(),box=b.value;if(!el||!box)return;const span=Math.max(1,el.offsetHeight);U.value=Math.min(100,Math.max(0,(box.scrollTop-infTop(el))/span*100))}")
function('Qo', 'Yo', "function Qo(d){const el=infCurrent();if(!el||!b.value)return;b.value.scrollTop=infTop(el)+Number(d.target.value)/100*Math.max(0,el.offsetHeight-2);infUpdate();Zn()}")
function('Bo', 'Ho', "function Bo(d){m=true;if(k.value)tt();infUpdate()}")
function('Ho', 'Uo', "function Ho(d){if(!b.value)return;b.value.scrollTop+=d*b.value.clientHeight*.9;infUpdate();Zn();No()}")
function('Uo', 'Wo', "function Uo(){const el=infCurrent();if(el&&b.value)b.value.scrollTop=infTop(el)+Math.max(0,el.offsetHeight-b.value.clientHeight);Zn();Ge()}")
replace('l.value=Math.min(y,i.value.length-1),Pt(()=>{b.value&&(b.value.scrollTop=0)})', 'l.value=Math.min(y,i.value.length-1),infJump(l.value)')
replace('if(u.scrollTop>=Xt-1)if(It=0,l.value<i.value.length-1)et=-1,Jn();else{tt(),F("已到最后一章，自动滚动已停止");return}else L>0&&(u.scrollTop=Math.min(u.scrollTop+L,Xt))', 'if(!infBusy){infUpdate();if(u.scrollTop>=Xt-1&&infEnd.value>=i.value.length){tt();F("已到全书末尾，自动滚动已停止");return}if(L>0)u.scrollTop=Math.min(u.scrollTop+L,Math.max(0,u.scrollHeight-u.clientHeight))}')
replace('!d.shiftKey&&Xt?l.value<i.value.length-1&&Jn():(L.scrollTop+=d.shiftKey?-he:he,Zn(),Ge())', '(L.scrollTop+=d.shiftKey?-he:he,infUpdate(),Zn(),No())')
replace('xn(l,()=>{Ge()})', 'xn(l,()=>{No()})')
replace('d.scrollTop=infTop(el)+Math.max(0,Math.min(local,el.offsetHeight-1));Zn()}', 'd.scrollTop=restoreTxtProgressAnchor(el,u)??(infTop(el)+Math.max(0,Math.min(local,el.offsetHeight-1)));Zn();infRelease()}')

function('Zn', 'Qo', "function Zn(){const el=infCurrent(),box=b.value;if(!el||!box)return;const local=Math.min(1,Math.max(0,(box.scrollTop-infTop(el))/Math.max(1,el.offsetHeight-(infEnabled.value?0:box.clientHeight))));U.value=infEnabled.value?(box.scrollTop>=box.scrollHeight-box.clientHeight-2&&infEnd.value===i.value.length?100:(l.value+local)/Math.max(1,i.value.length)*100):local*100}")
function('Qo', 'Yo', "function Qo(d){const value=Math.min(100,Math.max(0,Number(d.target.value)));if(infEnabled.value){const position=value/100*i.value.length,index=Math.min(i.value.length-1,Math.floor(position));infJump(index);Pt(()=>{const el=infCurrent();if(el&&b.value)b.value.scrollTop=value===100?b.value.scrollHeight:infTop(el)+(position-index)*el.offsetHeight;Zn()})}else{const el=infCurrent();if(el&&b.value)b.value.scrollTop=infTop(el)+value/100*Math.max(0,el.offsetHeight-b.value.clientHeight);Zn()}}")
function('Bo', 'Ho', "function Bo(d){if(typeof bookPageHandleWheel==='function'&&bookPageHandleWheel(d))return;m=true;if(k.value)tt();if(infEnabled.value){infUpdate();return}const box=b.value;if(box&&d.deltaY>0&&box.scrollTop>=box.scrollHeight-box.clientHeight-2&&Date.now()-zi>800){zi=Date.now();Jn()}}")
replace('onWheelPassive:Bo', 'onWheel:Bo')
function('Ho', 'Uo', "function Ho(d){const box=b.value;if(!box)return;if(!infEnabled.value){if(d>0&&box.scrollTop>=box.scrollHeight-box.clientHeight-2){Jn();return}if(d<0&&box.scrollTop<=2){Qi();Pt(Uo);return}}box.scrollTop+=d*box.clientHeight*.9;infUpdate();Zn();No()}")
replace('if(!infBusy){infUpdate();if(u.scrollTop>=Xt-1&&infEnd.value>=i.value.length)', 'if(!infBusy){infUpdate();if(!infEnabled.value&&u.scrollTop>=Xt-1&&l.value<i.value.length-1){Jn();et=-1}else if(u.scrollTop>=Xt-1&&infEnd.value>=i.value.length)')
function('Wo', 'Vo', "function Wo(d){if(!s.value||d.target.closest?.('a,button,input,select,textarea,video')||d.detail>=2||window.getSelection()?.type==='Range')return;const rect=b.value?.getBoundingClientRect();if(!rect)return;const row=Math.min(2,Math.max(0,Math.floor((d.clientY-rect.top)/rect.height*3))),col=Math.min(2,Math.max(0,Math.floor((d.clientX-rect.left)/rect.width*3))),action=infZones.value[row*3+col];if(action==='none')return;if(typeof uiSpawnClickRipple==='function')uiSpawnClickRipple(d);m=true;if(action!=='auto'&&k.value)tt();if(action==='up')Ho(-1);else if(action==='down')Ho(1);else if(action==='prev')Qi();else if(action==='next')Jn();else if(action==='toc')P(!o.value);else if(action==='settings')Eo();else if(action==='auto')Lo();else if(action==='toolbar'){H.value=!H.value;zo()}}")

controls = (root / 'controls.js').read_text('utf-8-sig').strip()
replace('c("div",{class:"reader-container"', controls + ',renderDocumentRibbon(),renderReaderInformation("header"),c("div",{class:"reader-container"')
replace('],544),s.value?(R(),O("div",Mp', ',renderDisguiseDecoySheet(),renderBookPageChrome(),renderOnlineSwitchModal(),renderOnlineCacheModal(),renderDisguiseEditorModal(),(typeof renderLanSyncModal==="function"?renderLanSyncModal():ce("",true))],544),renderReaderInformation("footer"),s.value||disguiseDecoyActive.value?(R(),O("div",Mp')
replace('j(U.value.toFixed(0))+"%"', '(infEnabled.value?"全书 ":"本章 ")+j(U.value.toFixed(0))+"%"')

buttons = (root / 'toolbar-buttons.js').read_text('utf-8-sig').strip()
replace('c("button",{class:"btn icon-btn",onClick:Be,title:"打开文件"}', buttons + ',renderBookPageButton(),renderDocumentViewButton(),c("button",{class:"btn icon-btn",onClick:Be,title:"打开文件"}')
function('Zn', 'Qo', "function Zn(){updateReaderProgress()}")
function('Qo', 'Yo', "function Qo(d){const value=Math.min(100,Math.max(0,Number(d.target.value)));if(infBook.value){const position=value/100*i.value.length,index=Math.min(i.value.length-1,Math.floor(position));infJump(index);Pt(()=>{const el=infCurrent();if(el&&b.value)b.value.scrollTop=value===100?b.value.scrollHeight:infTop(el)+(position-index)*Math.max(1,el.offsetHeight-(infEnabled.value?3:b.value.clientHeight));Zn()})}else{const el=infCurrent();if(el&&b.value)b.value.scrollTop=infTop(el)+value/100*Math.max(0,el.offsetHeight-(infEnabled.value?3:b.value.clientHeight));Zn()}}")
replace('c("span",Bp,(infEnabled.value?"全书 ":"本章 ")+j(U.value.toFixed(0))+"%",1)', 'c("button",{class:"nav-btn nav-text-btn",onClick:infScope,title:"点击切换全书 / 本章进度（全书按章节等权）","aria-label":"切换进度范围",style:"min-width:76px;white-space:nowrap"},(infBook.value?"全书 ":"本章 ")+j(U.value.toFixed(0))+"% ⇄",1)')

replace('function N(d){', (root / 'v3.js').read_text('utf-8-sig') + 'function N(d){')
replace('function Wo(d){if(!s.value', 'function Wo(d){if(!infClicks.value||!s.value')
replace('chapterRules:{type:Array,required:!0},', 'chapterRules:{type:Array,required:!0},ruleCounts:{type:Object,default:()=>({})},')
replace('c("span",Ud,j(I.desc),1)', 'c("span",Ud,j(I.desc),1),c("span",{class:"rule-count-preview",style:"display:block;font-size:12px;color:inherit;opacity:.75;margin-top:4px"},e.bookIsPlainText?"单独启用此规则："+(e.ruleCounts[I.id]===undefined?"计算中…":e.ruleCounts[I.id]+(typeof e.ruleCounts[I.id]===\"number\"?\" 项\":\"\")):"打开 TXT 后显示目录项数",1)')
replace('chapterRules:n.value,systemFonts:Z.value', 'chapterRules:n.value,ruleCounts:infRuleCounts.value,systemFonts:Z.value')
replace('["settings","chapterRules","systemFonts"', '["settings","chapterRules","ruleCounts","systemFonts"')
clickButton = (root / 'click-button.js').read_text('utf-8-sig').strip()
replace('s.value?(R(),O("button",{key:901,class:"btn icon-btn",onClick:infToggle,', clickButton + ',s.value?(R(),O("button",{key:901,class:"btn icon-btn",onClick:infToggle,')
replace('function zn(d){', 'function advBaseZn(d){')
replace('function N(d){', (root / 'advanced.js').read_text('utf-8-sig') + 'function N(d){')
replace('s.value?(R(),O("button",{key:903,class:"btn icon-btn",onClick:infToggleClicks,', 's.value?(R(),O("button",{key:904,class:"btn icon-btn",onClick:advOpen,title:"文本处理：分章 / 替换净化 / 重新分段","aria-label":"文本处理"},[c("svg",{width:"18",height:"18",viewBox:"0 0 24 24",fill:"none",stroke:"currentColor","stroke-width":"1.6","stroke-linecap":"round","stroke-linejoin":"round"},[c("path",{d:"M4 4h10M4 9h7M4 14h5M4 19h10m2-12 4 4-7 7-4 1 1-4Z"})])])):ce("",true),s.value?(R(),O("button",{key:903,class:"btn icon-btn",onClick:infToggleClicks,')
replace('emits:["update","toggle-rule"', 'emits:["text-processing","update","toggle-rule"')
replace('c("div",Md,[(R(!0)', '''c("div",{class:"rules-scope"},[
  c("strong",null,"全局分章规则"),
  c("p",null,e.bookHasTextProcessing?"当前书籍正在使用已保存的文本处理方案。这里的开关只更新全局默认规则。":"新打开的 TXT 默认使用这里的规则。单书方案可在文本处理里预览并应用。",1),
  c("p",null,"一行命中多条规则仍只产生一个目录项。单条预览的数量包含识别到的卷和开篇。")
],-2),c("button",{class:"btn btn-primary",onClick:()=>V.$emit("text-processing")},"打开本书的文本处理"),c("div",Md,[(R(!0)''')
replace('ruleCounts:{type:Object,default:()=>({})},', 'ruleCounts:{type:Object,default:()=>({})},bookHasTextProcessing:Boolean,')
replace('ruleCounts:infRuleCounts.value,', 'ruleCounts:infRuleCounts.value,bookHasTextProcessing:!!s.value?.__advRaw,')
replace('["settings","chapterRules","ruleCounts","systemFonts"', '["settings","chapterRules","ruleCounts","bookHasTextProcessing","systemFonts"')
replace('onUpdate:Yi,onToggleRule:Ro', 'onTextProcessing:()=>suitePanel?.querySelector("[data-suite-tab=processing]")?.click(),onUpdate:Yi,onToggleRule:Ro')

replace('function N(d){', (root / 'annotations.js').read_text('utf-8-sig') + 'function N(d){')
replace('s.value?(R(),O("button",{key:904,class:"btn icon-btn",onClick:advOpen,', 's.value?(R(),O("button",{key:905,class:"btn icon-btn",onMousedown:event=>{annCapture();event.preventDefault()},onClick:annOpen,title:"书签、高亮、笔记与导出","aria-label":"书签与标注"},[c("svg",{width:"18",height:"18",viewBox:"0 0 24 24",fill:"none",stroke:"currentColor","stroke-width":"1.6"},[c("path",{d:"M6 3h12v18l-6-4-6 4Z"})])])):ce("",true),s.value?(R(),O("button",{key:904,class:"btn icon-btn",onClick:advOpen,')
replace('function N(d){', (root / 'selection-popup.js').read_text('utf-8-sig') + 'function N(d){')
replace('function N(d){', (root / 'annotation-v7.js').read_text('utf-8-sig') + 'function N(d){')
replace('function Wo(d){', 'function Wo(d){if(annHitClick(d))return;')
replace('function N(d){', (root / 'external-fonts.js').read_text('utf-8-sig') + 'function N(d){')
replace('function N(d){', (root / 'settings-suite.js').read_text('utf-8-sig') + 'function N(d){')
replace('function Yi(d){', 'function Yi(d){if((d.fontFamily||d.customFont)&&!String(d.customFont||" ").startsWith("XiyueExternal_"))extFontApply(null);')

a = s.index('function Yh('); z = s.index('function jh(', a)
s = s[:a] + "function Yh(text){return text?text.replace(/\\r\\n?/g,'\\n').split('\\n').map(line=>line.trim()).filter(Boolean):[]}" + s[z:]
a = s.index('function Yl('); z = s.index('function Dh(', a)
s = s[:a] + s[z:]

replace('function N(d){', (root / 'reader-v10.js').read_text('utf-8-sig') + (root / 'reader-page-turn.js').read_text('utf8') + '\nfunction N(d){')
replace("v10Style.textContent='.reader-content{", "v10Style.textContent='.app:not(.document-view):not(.book-page-mode) .reader-content{")
replace("for(const p of box.querySelectorAll('.para,.md-body p,h2'))", "for(const p of readerPageTurnParagraphs(box,bounds.top,bounds.bottom))")
function('Ho', 'Uo', 'function Ho(d){v10Turn(d)}')
replace('hidden:H.value&&t.value.autoHideToolbar&&s.value', 'hidden:H.value&&s.value')
function('jo', 'Go', 'function jo(event){if(!t.value.autoHideToolbar||!s.value)return;const rect=b.value?.getBoundingClientRect();if(rect&&event&&(event.clientY<rect.top+16||event.clientY>rect.bottom-16)){H.value=false;Bs()}}')
replace('function Bs(){clearTimeout(kt),kt=setTimeout(()=>{H.value=!0},2e3)}', 'function Bs(){clearTimeout(kt),kt=setTimeout(()=>{if(typeof mediaState!=="undefined"&&(mediaState.value?.settingsOpen||mediaState.value?.actionsMenuOpen))return;H.value=!0},2e3)}')
replace('s.value?(R(),O("button",{key:904,class:"btn icon-btn",onClick:advOpen,', 's.value?(R(),O("button",{key:906,class:"btn icon-btn",onClick:v12ToggleOptimization,title:t.value.pageTurnOptimization===false?"翻页优化已关闭，点击开启":"翻页优化已开启，点击关闭","aria-label":"翻页优化","aria-pressed":String(t.value.pageTurnOptimization!==false),style:t.value.pageTurnOptimization!==false?"background:#9b7b4233;border-radius:7px":""},[c("svg",{width:"18",height:"18",viewBox:"0 0 24 24",fill:"none",stroke:"currentColor","stroke-width":"1.6","stroke-linecap":"round"},[c("path",{d:"M4 4h16M4 20h16M7 8h10M7 12h10M7 16h10"})])],8,["title","aria-pressed","style"])):ce("",true),s.value?(R(),O("button",{key:904,class:"btn icon-btn",onClick:advOpen,')

ui_css = json.dumps('\n'.join((root / name).read_text('utf8') for name in (
    'interface.css', 'preferences.css', 'reader-v15.css', 'reader-v16.css',
    'bookmark-menu.css', 'ebook-reader.css', 'opening-progress.css',
    'cache-manager.css', 'document-view.css', 'book-page-mode.css', 'legado-sources.css', 'media-reader.css', 'ui-polish.css', 'mobile-responsive.css', 'lan-sync.css'
)), ensure_ascii=False)
s += '\n{const sheet=document.createElement("style");sheet.textContent=' + ui_css + ';document.head.append(sheet)}'

replace('class:"progress-slider",min:', 'class:"progress-slider","aria-label":"阅读进度",style:{"--read-progress":U.value+"%"},min:')
replace('null,40,Lp)', 'null,44,Lp)')
replace('O("div",{key:U,class:ue(["theme-card"', 'O("button",{key:U,type:"button","aria-pressed":e.settings.theme===U,class:ue(["theme-card"')
replace('14,Hf)', '14,["onClick","aria-pressed"])')
replace('轻量 · 纯净 · 智能分章的多格式阅读器', '选择书籍，或将文件拖到窗口中')
replace('class:"close-btn",onClick:b[3]', 'class:"close-btn","aria-label":"关闭设置",onClick:b[3]')
replace('function N(d){', (root / 'interface.js').read_text('utf8') + '\nfunction N(d){')

for extension in (
    'preferences-theme.js', 'document-view.js', 'book-page-mode.js', 'preferences-keys.js', 'preferences-profiles.js',
    'theme-library.js', 'toolbar-settings.js', 'reader-sidebar.js', 'reader-home.js', 'reader-information.js', 'bookmark-menu.js',
    'ebook-structure.js', 'ebook-reader.js', 'ebook-storage.js', 'ebook-repair.js', 'ebook-views.js', 'ebook-assets.js',
    'section-cache.js', 'epub-sections.js', 'kindle-sections.js', 'section-reader-session.js', 'txt-reader.js',
    'opening-progress.js', 'cache-policy.js', 'cache-manager.js', 'bookshelf-manager.js', 'legado-sources.js', 'legado-explore.js', 'media-reader.js', 'window-size-memory.js', 'home-annotations.js', 'zh-convert.js', 'updater-ui.js', 'ui-motion.js', 'mobile-touch.js', 'lan-sync.js', 'native-disk-ebook.js'
):
    replace('function N(d){', (root / extension).read_text('utf8') + '\nfunction N(d){')

replace('class:"settings-panel slide-in"', 'class:"settings-panel suite-panel"')
replace('key:0,settings:t.value,chapterRules:', 'key:0,onVnodeMounted:()=>{suiteObserve();v10Settings()},onVnodeBeforeUnmount:()=>{endShortcutCapture();suiteCloseEmbedded()},settings:t.value,chapterRules:')
replace('class:"overlay",onClick:u[10]', 'class:"overlay preferences-overlay",onClick:u[10]')
replace('快捷键：← → 翻章 · Esc 关闭面板', 'Esc 关闭面板')
replace('onClick:X=>A("theme",U)', 'onClick:X=>s("update",{theme:U,customTheme:null,customThemeId:null,readerBackground:null})')
replace('"aria-pressed":e.settings.theme===U', '"aria-pressed":!e.settings.customTheme&&e.settings.theme===U')
replace('{active:e.settings.theme===U}', '{active:!e.settings.customTheme&&e.settings.theme===U}')
replace('class:ue(["app",`theme-${t.value.theme}`])', 'class:ue(["app",`theme-${t.value.theme}`,{"document-view":documentView.value,"disguise-feishu":documentView.value&&docFormat.value.skin==="feishu","disguise-decoy":disguiseDecoyActive.value,"book-page-mode":bookPageMode.value,"media-reader-active":typeof isMediaReaderBook==="function"&&isMediaReaderBook(s.value),"media-comic-active":typeof mediaIsComicBook==="function"&&mediaIsComicBook(s.value)}]),style:readerPaletteStyles()')
replace('t.value.pageWidth==="auto"?z.value+"px":t.value.pageWidth+"px"',
        't.value.pageWidth==="auto"?(documentView.value?Math.min(z.value,820):z.value)+"px":t.value.pageWidth+"px"')
replace('c("input",{type:"range",class:"progress-slider"',
        'renderDocumentLocation(),c("input",{type:"range",class:"progress-slider"')
replace('c("svg",{width:"14",height:"14",viewBox:"0 0 24 24",fill:"none",stroke:"currentColor","stroke-width":"2"},[c("polyline",{points:"9 18 15 12 9 6"})],-1)])])])):ce("",!0)',
        'c("svg",{width:"14",height:"14",viewBox:"0 0 24 24",fill:"none",stroke:"currentColor","stroke-width":"2"},[c("polyline",{points:"9 18 15 12 9 6"})],-1)])]),renderDocumentZoomStatus()])):ce("",!0)')
replace('async function Se(){try{await jt().close()}catch(d){console.error("close failed",d)}}',
        'async function Se(){Ge();tt();if(typeof shelfCleanupUnusedCovers==="function"){try{await shelfCleanupUnusedCovers()}catch{}}if(t.value.closeToTray===true){try{if(await C("hide_to_tray"))return}catch(d){console.error("hide_to_tray failed",d)}try{await jt().minimize();return}catch{}}try{await jt().close()}catch(d){console.error("close failed",d)}}')
replace('c("button",{class:"win-btn close",onClick:Se,title:"关闭"},[...u[18]||(u[18]=[c("svg",{width:"12",height:"12",viewBox:"0 0 12 12"},[c("path",{d:"M1 1L11 11M11 1L1 11",stroke:"currentColor","stroke-width":"1.2"})],-1)])])',
        'c("button",{class:"win-btn close",onClick:Se,title:t.value.closeToTray===true?"最小化到托盘":"关闭"},[...u[18]||(u[18]=[c("svg",{width:"12",height:"12",viewBox:"0 0 12 12"},[c("path",{d:"M1 1L11 11M11 1L1 11",stroke:"currentColor","stroke-width":"1.2"})],-1)])],8,["title"])')
replace('c("div",{class:"titlebar-right","data-tauri-drag-region":"false"}',
        'renderDocumentTitlebarExtras(),c("div",{class:"titlebar-right","data-tauri-drag-region":"false"}')
replace('],2))}},jp=Vn(Yp', '],6))}},jp=Vn(Yp')
s = s.replace('cs[t.value.theme]', 'activeReaderTheme()')
replace('validPalette(t.value.customTheme) || activeReaderTheme() || cs.beige', 'validPalette(t.value.customTheme) || cs[t.value.theme] || cs.beige')
replace('t.value={...t.value,theme:y},ts(t.value)', 'Yi({theme:y,customTheme:null,customThemeId:null,readerBackground:null})')

function('Zo', 'Us', 'function Zo(d){const key=normalizedBossKey(t.value.bossKey);return !!key&&shortcutFromEvent(d)===key}async ')
function('Xo', 'Ji', '''function Xo(event){
  if(Hs||event.defaultPrevented||event.isComposing)return;
  if(!hn.value&&Zo(event)){event.preventDefault();if(!event.repeat)qo();return}
  if(event.key==="Escape"){
    if(document.querySelector('dialog:modal'))return;
    if(typeof ebookNoteDialog!=='undefined'&&ebookNoteDialog){event.preventDefault();closeEbookNotePopover();return}
    if(typeof onlineCacheModalOpen!=='undefined'&&onlineCacheModalOpen.value){event.preventDefault();onlineCacheModalOpen.value=false;return}
    if(typeof onlinePanelOpen!=='undefined'&&onlinePanelOpen.value){event.preventDefault();onlinePanelOpen.value=false;return}
    if(typeof shelfEditBook!=='undefined'&&shelfEditBook.value){event.preventDefault();shelfEditBook.value=null;return}
    if(typeof legadoDebugModal!=='undefined'&&legadoDebugModal.value){event.preventDefault();legadoDebugModal.value=null;return}
    if(typeof legadoComicDebugModal!=='undefined'&&legadoComicDebugModal.value){event.preventDefault();legadoComicDebugModal.value=null;return}
    if(typeof homeShowcasePickerOpen!=='undefined'&&homeShowcasePickerOpen.value){event.preventDefault();homeShowcasePickerOpen.value=false;return}
    if(typeof mediaState!=='undefined'&&mediaState.value?.actionsMenuOpen){event.preventDefault();mediaState.value={...mediaState.value,actionsMenuOpen:false};return}
    if(typeof mediaState!=='undefined'&&mediaState.value?.settingsOpen){event.preventDefault();mediaState.value={...mediaState.value,settingsOpen:false};return}
    if(typeof legadoImportPicker!=='undefined'&&legadoImportPicker.value&&!legadoImportPicker.value.committing){event.preventDefault();legadoImportPicker.value=null;return}
    if(typeof legadoEditSource!=='undefined'&&legadoEditSource.value){event.preventDefault();legadoEditSource.value=null;return}
    if(typeof legadoPreview!=='undefined'&&legadoPreview.value){event.preventDefault();legadoPreview.value=null;return}
    if(typeof legadoInspectSource!=='undefined'&&legadoInspectSource.value){event.preventDefault();legadoInspectSource.value=null;return}
    if(typeof disguiseEditorOpen!=='undefined'&&disguiseEditorOpen.value){event.preventDefault();disguiseEditorOpen.value=false;return}
    if(typeof disguiseDecoyActive!=='undefined'&&disguiseDecoyActive.value){event.preventDefault();return}
    if(te.value){S(false);return}
    if(p.value)p.value=false;else if(v.value)v.value=false;else if(w.value)w.value=false;
    else if(documentView.value){event.preventDefault();if(!event.repeat)toggleDocumentView();}
    else if(bookPageMode.value){event.preventDefault();if(!event.repeat)toggleBookPageMode();}
    else if(k.value)tt();else if(o.value)P(false);else if(s.value)Vi();
    return;
  }
  runReaderShortcut(event);
}''')

brand = (root / 'brand.svg').read_text('utf8').strip()
replace('const oo="/icon.png"', 'const readerAppName=' + json.dumps(reader_name, ensure_ascii=False) +
        ',readerVersion=' + json.dumps(reader_version, ensure_ascii=False) + ',oo=' + json.dumps('data:image/svg+xml,' + quote(brand)) +
        ';document.title=readerAppName;Pt(()=>jt().setTitle(readerAppName).catch(()=>{}));function themedBrand(className){return c("svg",{class:className+" theme-brand",viewBox:"0 0 64 64","aria-hidden":"true"},[c("rect",{class:"brand-bg",x:"2",y:"2",width:"60",height:"60",rx:"14"}),c("rect",{class:"brand-sheen",x:"2",y:"2",width:"60",height:"30",rx:"14"}),c("path",{class:"brand-page",d:"M13 19c8-2 14 0 18 4v25c-5-4-11-5-18-3z"}),c("path",{class:"brand-page",d:"M51 19c-8-2-14 0-18 4v25c5-4 11-5 18-3z"}),c("path",{class:"brand-ribbon",d:"M39 18c2-1 5-1.4 7-1.3v16l-3.5-2.3-3.5 3z"})])}')
replace('c("img",{src:oo,class:"titlebar-icon",alt:""},null,-1)', 'themedBrand("titlebar-icon")')
replace('Ce(tn)(s.value.filename):"喜阅TXT"', 'Ce(tn)(s.value.filename):readerAppName')

a = s.index(',hh="data:image/png;base64,')
b = s.index(',Ih={class:"confirm-box"', a)
about = ''' ,kh={emits:["close","shortcuts"],setup(e,{emit}){
  const formats=["TXT","EPUB","MOBI","AZW3","PDF","CBZ 漫画","Legado/异次元图源","Markdown","FB2","HTML","RTF","DOCX"];
  return ()=>c("section",{class:"reader-about",role:"dialog","aria-label":"关于"+readerAppName},[
    c("button",{class:"about-close","aria-label":"关闭关于",onClick:()=>emit("close")},"×"),
    c("header",null,[themedBrand("about-brand"),c("div",null,[c("h2",null,readerAppName),c("p",null,readerVersion)])]),
    c("p",{class:"about-description"},"本地原生电子书阅读器。原生直读磁盘电子书，支持 Legado / 异次元书源与漫画发现及在线阅读、在线文本净化、连续滚动、书页精排双页模式、高仿真 Word/飞书伪装模式与一键伪装工作稿，以及便携单文件自动更新。"),
    typeof window.__buzhunshiRenderAboutUpdateBox==="function"?window.__buzhunshiRenderAboutUpdateBox():null,
    c("h3",null,"支持的格式"),
    c("ul",{class:"about-formats"},formats.map(format=>c("li",{key:format},format))),
    c("div",{style:"display:flex;gap:8px;flex-wrap:wrap"},[
      c("button",{class:"about-keys",onClick:()=>emit("shortcuts")},"查看和自定义快捷键")
    ])
  ]);
}}'''
s = s[:a] + about + s[b:]
replace('"boss-key":t.value.bossKey,"boss-key-global":hn.value,', 'onShortcuts:openShortcutSettings,')
replace('null,8,["boss-key","boss-key-global"])', 'null)')

replace('[s.value?(R(),O("div",{key:1,class:"reader-content"', '[s.value?(typeof isMediaReaderBook==="function"&&isMediaReaderBook(s.value)?renderMediaReaderView():(R(),O("div",{key:1,class:"reader-content"')
a = s.index(':(R(),O("div",up,[u[37]')
b = s.index(',X.value||de.value?', a)
s = s[:a] + '):renderReaderHome()' + s[b:]

replace('recents:{type:Array,default:()=>[]},bookName:', 'recents:{type:Array,default:()=>[]},visibleTabs:{type:Array,default:()=>[]},bookmarks:{type:Array,default:()=>[]},canBookmark:Boolean,bookName:')
replace('emits:["select-chapter","select-recent","remove-recent","switch-tab","close"]',
        'emits:["select-chapter","select-recent","remove-recent","switch-tab","add-bookmark","jump-bookmark","bookmark-menu","close"]')
replace(']))]))]))}},gf=Vn(pf', ']))]))],-2))}},gf=Vn(pf')
a = s.index('c("div",qu,[c("button",')
b = s.index('c("button",{class:"close-btn"', a)
s = s[:a] + '''c("div",qu,[
  ...e.visibleTabs.map(([id,label])=>c("button",{key:id,class:ue(["tab",{active:e.activeTab===id}]),
    "aria-current":e.activeTab===id?"page":null,onClick:()=>i.$emit("switch-tab",id)},label)),
  ''' + s[b:]
a = s.index(':(R(),O("div",rf,[e.recents.length')
s = s[:a] + ''' : e.activeTab==="bookmarks" ? c("div",{class:"sidebar-content sidebar-bookmarks"},[
  c("button",{class:"sidebar-bookmark-add",disabled:!e.canBookmark,onClick:()=>i.$emit("add-bookmark")},"＋ 添加当前位置书签"),
  e.bookmarks.length ? c("ul",{class:"sidebar-bookmark-list"},e.bookmarks.map(mark=>
    c("li",{key:mark.id,onContextmenu:event=>i.$emit("bookmark-menu",event,mark)},[
      c("button",{class:"sidebar-bookmark-jump",title:mark.displayTitle,onClick:()=>i.$emit("jump-bookmark",mark)},[
        c("strong",null,mark.displayTitle),
        mark.displayTitle!==mark.chapterTitle&&mark.chapterTitle?c("span",null,mark.chapterTitle):null,
        mark.quote||mark.note?c("span",null,mark.quote||mark.note):null
      ]),
      c("button",{class:"sidebar-bookmark-more","aria-haspopup":"menu","aria-label":"管理书签 "+mark.displayTitle,
        onClick:event=>i.$emit("bookmark-menu",event,mark)},"⋯")
    ]))) : c("p",{class:"sidebar-bookmark-empty"},e.canBookmark?"本书暂无书签。":"打开书籍后可添加书签。")
])''' + s[a:]
replace('activeTab:a.value,tocWarning:r.value,onSelectChapter:', '''activeTab:sidebarVisibleTabs().some(([id])=>id===a.value)?a.value:sidebarVisibleTabs()[0][0],
visibleTabs:sidebarVisibleTabs(),bookmarks:sidebarBookmarks.value,canBookmark:!!s.value?.filepath&&i.value.length>0,
onAddBookmark:addSidebarBookmark,onJumpBookmark:goToReaderAnnotation,onBookmarkMenu:openBookmarkMenu,tocWarning:r.value,onSelectChapter:''')
replace('["chapters","currentIndex","recents","activeTab","tocWarning"]',
        '["chapters","currentIndex","recents","activeTab","visibleTabs","bookmarks","canBookmark","tocWarning"]')

toolbar_start = s.index('c("div",tp,[')
toolbar_end = s.index('renderReaderInformation("header")', toolbar_start)
toolbar = s[toolbar_start:toolbar_end]
for anchor, identifier in [
    ('onClick:So}', '编码'), ('onClick:Lo,', '自动滚动'), ('onClick:Vi,', '返回主页'),
    ('onClick:annOpen,', '书签与标注'), ('onClick:v12ToggleOptimization,', '翻页优化'),
    ('onClick:advOpen,', '文本处理'), ('onClick:infToggleClicks,', '点击功能'),
    ('onClick:infToggle,', '连续滚动'), ('onClick:()=>infPanel.value=!infPanel.value,', '点击区域设置'),
    ('onClick:Be,title:"打开文件"', '打开文件'), ('onClick:Eo,', '阅读设置'), ('title:"关于"', '关于')
]:
    assert toolbar.count(anchor) == 1, anchor
    toolbar = toolbar.replace(anchor, '"data-suite-id":' + json.dumps(identifier, ensure_ascii=False) + ',' + anchor)
toolbar = toolbar.replace(',style:t.value.pageTurnOptimization!==false?"background:#9b7b4233;border-radius:7px":""', '')
toolbar = toolbar.replace('["title","aria-pressed","style"]', '["title","aria-pressed"]')
s = s[:toolbar_start] + toolbar + s[toolbar_end:]
replace('rp={key:2,class:"autoscroll-wrapper"}', 'rp={key:2,class:"autoscroll-wrapper","data-suite-id":"滚动速度"}')

replace('function Wo(d){if(annHitClick(d))return;', 'function Wo(d){if(handleEbookLink(d)||(typeof handleBookImageClick==="function"&&handleBookImageClick(d))||annHitClick(d))return;')
replace('function Qi(){l.value>0&&qt(l.value-1)}', 'function Qi(){if(typeof isMediaReaderBook==="function"&&isMediaReaderBook(s.value)&&typeof mediaComicStep==="function"){if(mediaState.value?.type==="online-comic"){if(l.value>0)mediaJumpChapter(l.value-1)}else mediaComicStep(-1);return}if(!stepEbookChapter(-1)&&l.value>0)qt(l.value-1)}')
replace('function Jn(){l.value<i.value.length-1&&qt(l.value+1)}', 'function Jn(){if(typeof isMediaReaderBook==="function"&&isMediaReaderBook(s.value)&&typeof mediaComicStep==="function"){if(mediaState.value?.type==="online-comic"){if(l.value<i.value.length-1)mediaJumpChapter(l.value+1)}else mediaComicStep(1);return}if(!stepEbookChapter(1)&&l.value<i.value.length-1)qt(l.value+1)}')
replace('function Zn(){updateReaderProgress()}', 'function Zn(){if(typeof isMediaReaderBook==="function"&&isMediaReaderBook(s.value)){if(typeof mediaSaveProgress==="function")mediaSaveProgress();return}if(typeof bookPageMode!=="undefined"&&bookPageMode.value){bookPageSyncProgress();if(s.value?.ebook)updateEbookTocPosition();return}updateReaderProgress();if(s.value?.ebook)updateEbookTocPosition()}')

a = s.index('async function Be(){')
b = s.index('function jn(', a)
s = s[:a] + r'''
async function Be() {
  const opening=beginBookOpening("系统选书与读取","",true);
  de.value=true;
  try {
    let book=null;
    if (window.__buzhunshiIsAndroid && typeof window.mobilePickFile==="function") {
      const picked=await window.mobilePickFile(".txt,.md,.markdown,.epub,.mobi,.azw3,.awz3,.pdf,.cbz,.zip,.fb2,.html,.htm,.rtf,.docx",false);
      if (picked && picked.bytes?.length) {
        book=await C("open_book_from_bytes",{filename:picked.name||"book.txt",bytes:picked.bytes,encoding:t.value.defaultEncoding||"auto"});
      }
    } else {
      book=await C("open_book",{encoding:t.value.defaultEncoding||"auto"});
    }
    if (book?.directDiskEbook) {
      await openDirectDiskEbook(book,undefined,opening);
      return;
    }
    if (book?.format==="pdf" && typeof openLocalPdfBook==="function") {
      await openLocalPdfBook(book.filepath,opening);
      return;
    }
    if (book?.format==="cbz" && typeof openLocalComicBook==="function") {
      await openLocalComicBook(book.filepath,opening);
      return;
    }
    if (book) await zn(book,undefined,opening);
  } catch(error) {
    console.error("打开文件失败:",error);
    F("打开失败："+(error?.message||error||"文件无法解析"));
  } finally {
    de.value=false;
    finishBookOpeningInput(opening);
  }
}
async function ot(path,stage="读取书架记录") {
  if (typeof isOnlineLegadoPath === 'function' && isOnlineLegadoPath(path)) return restoreOnlineLegadoBook(path);
  if (ebookLocalPath(path)) return restoreEbookFile(path);
  const name=path.split(/[\\/]/).pop()||"";
  const opening=beginBookOpening(stage,name);
  if (ebookFormat(name)) {
    return openDirectDiskEbook({filepath:path,filename:name},undefined,opening);
  }
  if (/\.pdf$/i.test(name) && typeof openLocalPdfBook==="function") {
    de.value=true;
    try { await openLocalPdfBook(path,opening); return; }
    catch(error) { console.error("打开PDF失败:",error); F("打开失败："+(error?.message||error)); return; }
    finally { de.value=false; finishBookOpeningInput(opening); }
  }
  if (/\.cbz$/i.test(name) && typeof openLocalComicBook==="function") {
    de.value=true;
    try { await openLocalComicBook(path,opening); return; }
    catch(error) { console.error("打开漫画失败:",error); F("打开失败："+(error?.message||error)); return; }
    finally { de.value=false; finishBookOpeningInput(opening); }
  }
  de.value=true;
  try {
    const encoding=Qe(jn(path));
    const book=encoding?await C("read_book_encoded",{path,encoding}):await C("read_book",{path});
    if (book?.directDiskEbook) {
      await openDirectDiskEbook(book,undefined,opening);
      return;
    }
    if (book?.format==="pdf" && typeof openLocalPdfBook==="function") {
      await openLocalPdfBook(book.filepath,opening);
      return;
    }
    if (book?.format==="cbz" && typeof openLocalComicBook==="function") {
      await openLocalComicBook(book.filepath,opening);
      return;
    }
    if (book) await zn(book,ebookResumeMode(book),opening);
    else F("无法打开「"+tn(name)+"」：文件可能已被移动、损坏，或格式不受支持");
  } catch(error) {
    console.error("打开文件失败:",error);
    F("打开失败："+(error?.message||error||"文件无法解析"));
  } finally {
    de.value=false;
    finishBookOpeningInput(opening);
  }
}
''' + s[b:]

replace('ot(L.paths[0])', 'ot(L.paths[0],"读取拖入的文件")')
replace('T.value=!0;try{const u=d.encoding', 'const opening=beginBookOpening("恢复上次阅读",d.filename);T.value=!0;try{if(typeof isOnlineLegadoPath==="function"&&isOnlineLegadoPath(d.filepath)){await restoreOnlineLegadoBook(d.filepath);return}if(ebookLocalPath(d.filepath)){await restoreEbookFile(d.filepath,opening);return}if(ebookFormat(d.filename)){await openDirectDiskEbook({filepath:d.filepath,filename:d.filename},undefined,opening);return}const u=d.encoding')
replace('y?zn(y):bn()', 'y?.directDiskEbook?await openDirectDiskEbook(y,undefined,opening):y?.format==="pdf"?await openLocalPdfBook(y.filepath,opening):y?.format==="cbz"?await openLocalComicBook(y.filepath,opening):y?await zn(y,ebookResumeMode(y),opening):bn()')
replace('finally{T.value=!1}}}return xn(l', 'finally{T.value=!1;finishBookOpeningInput(opening)}}}return xn(l')
replace('async function Ne(d){if(s.value){de.value=!0;', 'async function Ne(d){if(s.value){const opening=beginBookOpening("按所选编码读取",s.value.filename);de.value=!0;')
replace('zn(u),Ve.value=', 'await zn(u,undefined,opening),Ve.value=')
replace('finally{de.value=!1}}}async function He', 'finally{de.value=!1;finishBookOpeningInput(opening)}}}async function He')
replace('function advBaseZn(d){if(', 'function advBaseZn(d,opening){acceptBookOpening(opening,d);if(')
a = s.index('function advBaseZn(d,opening)')
b = s.index('function Wi(', a)
s = s[:a] + s[a:b].replace('Wi(d)', 'Wi(d,opening)') + s[b:]
replace('function Wi(d){Kt=', 'function Wi(d,opening){Kt=')
replace('Vl(d),a.value="toc",To(u),T.value=!1}', 'Vl(d),a.value="toc",To(u),T.value=!1,finishBookOpening(opening)}')
replace('X.value||de.value?(R(),O("div",Np', '!showBookOpeningProgress()&&(X.value||de.value)?(R(),O("div",Np')
replace('T.value?(R(),O("div",Wp', 'T.value&&!showBookOpeningProgress()?(R(),O("div",Wp')
replace('const u=kf(Kt);l.value=', 'const u=restoredEbookProgress(d,kf(Kt));l.value=')
replace('content:u.content||"",startLine:0', 'content:u.content||"",css:u.css||"",sectionReady:u.sectionReady,startLine:0')
replace('Yl(y,n.value,{signal:u,onProgress:L=>{ne.value=L}})', 'readerChapterIndex(d,y,n.value,{signal:u,opening,onProgress:(percent,cached)=>{ne.value=percent;if(!cached)bookOpeningStage(opening,"扫描分章",percent,"分章")}})')
replace('await Yl(raw,cfg.rules,{signal})', 'await readerChapterIndex(book,raw,cfg.rules,{signal})')
replace('function Qo(d){const value=Math.min(100,Math.max(0,Number(d.target.value)));', 'function Qo(d){seekReaderProgress(Number(d.target.value))}function seekReaderProgress(value){value=Math.min(100,Math.max(0,value));if(typeof isMediaReaderBook==="function"&&isMediaReaderBook(s.value)&&typeof mediaSeekPercent==="function"&&mediaSeekPercent(value))return;if(typeof bookPageSeek==="function"&&bookPageSeek(value))return;')
replace('index=Math.min(i.value.length-1,Math.floor(position));infJump(index);', 'index=Math.min(i.value.length-1,Math.floor(position));if(deferReaderSectionJump(index,()=>seekReaderProgress(value)))return;infJump(index);')
replace('function Vi(){Ge(),', 'function Vi(){Ge(),typeof mediaCloseSession==="function"&&mediaCloseSession(),typeof v11HideGuards==="function"&&v11HideGuards(),infPanel.value=false,typeof onlinePanelOpen!=="undefined"&&(onlinePanelOpen.value=false),typeof closeEbookNotePopover==="function"&&closeEbookNotePopover(),typeof closeBookImageLightbox==="function"&&closeBookImageLightbox(),clearBookOpening(),forgetEbookPair(),')
replace('function Ls(d){const u=A.value.find', 'function Ls(d){if(ebookLocalPath(d)&&s.value?.filepath!==d)deleteStoredEbook(d);setTimeout(()=>typeof shelfCleanupUnusedCovers==="function"&&shelfCleanupUnusedCovers(),80);const u=A.value.find')
replace('A.value=[],localStorage.removeItem("xiyue_recents")', 'A.value.forEach(book=>{if(ebookLocalPath(book.filepath)&&book.filepath!==s.value?.filepath)deleteStoredEbook(book.filepath)}),A.value=[],localStorage.removeItem("xiyue_recents"),setTimeout(()=>typeof shelfCleanupUnusedCovers==="function"&&shelfCleanupUnusedCovers(),80)')
replace('L&&(y=(N(L)||d.content||"")', 'L&&d.ebookMode!=="native"&&(y=(N(L)||d.content||"")')
replace('chapterCount:i.value.length,excerpt:y', 'chapterCount:i.value.length,excerpt:y,ebookMode:d.ebookMode,ebookNativeToc:!!d.ebook?.nativeToc')
a = s.index('function Wi(d,opening)')
b = s.index('function xo(', a)
wi = s[a:b]
body_start = wi.index('let y="";')
body_end = wi.index('Vl(d),', body_start)
memory = wi[body_start:body_end]
wi = wi[:body_start] + 'rememberReaderBook(d),' + wi[body_end + len('Vl(d),'):]
wi = wi.replace('Kt=Wl(d.filepath,d.size);', 'Kt=d.filepath?Wl(d.filepath,d.size):null;')
s = s[:a] + wi + 'function rememberReaderBook(d){if(!d.filepath)return;' + memory + 'Vl(d)}' + s[b:]
replace('function annRead(){try{', 'function annRead(){if(!s.value?.filepath)return [];try{')
replace('function annWrite(a){localStorage', 'function annWrite(a){if(!s.value?.filepath)throw Error("电子书正在确认，稍后即可保存标注。");localStorage')
replace('function annOpen(host){if(!s.value){F(\'请先打开书籍\');return}', 'function annOpen(host){if(!s.value){F(\'请先打开书籍\');return}if(!s.value.filepath){F("电子书正在确认，稍后即可使用标注。");return}')
replace('recents:A.value,activeTab:', 'recents:A.value.map(book=>({...book,readerModeLabel:ebookShelfLabel(book)})),activeTab:')
replace('j(Ce(as)(r.format)||r.encoding||""),1)', 'j(Ce(as)(r.format)||r.encoding||"")+(r.readerModeLabel?" · "+r.readerModeLabel:""),1)')
replace('c("div",Zh,[c("div",Kh', '''c("input",{id:"ebook-file-picker",type:"file",hidden:true,accept:".epub,.azw3,.awz3,.mobi","aria-label":"选择电子书",onChange:importEbookFile}),
c("input",{id:"ebook-repair-picker",type:"file",hidden:true,accept:".epub,.azw3,.awz3,.mobi","aria-label":"选择用于修复目录的原书",onChange:repairEbookFile}),
c("div",Zh,[c("div",Kh''')
replace('),c("button",{class:"btn icon-btn","data-suite-id":"阅读设置"', '''),
c("button",{class:"btn icon-btn ebook-open-icon","data-suite-id":"原生电子书",title:"打开 EPUB / AZW3 / MOBI（直读原书）","aria-label":"原生打开电子书",onClick:()=>openEbookPicker("native")},[
  c("svg",{width:"18",height:"18",viewBox:"0 0 24 24",fill:"none",stroke:"currentColor","stroke-width":"1.65","stroke-linecap":"round","stroke-linejoin":"round"},[
    c("path",{d:"M3 5c4-1 6 0 9 2 3-2 5-3 9-2v13c-4-1-6 0-9 2-3-2-5-3-9-2z M12 7v13 M6 9l3 1 M15 10l3-1"})
  ])
]),c("button",{class:"btn icon-btn","data-suite-id":"局域网同步",title:"局域网同步（Windows ↔ Android 书架与书源）","aria-label":"局域网同步",onClick:()=>typeof openLanSyncModal==="function"&&openLanSyncModal()},[
  c("svg",{width:"18",height:"18",viewBox:"0 0 24 24",fill:"none",stroke:"currentColor","stroke-width":"1.65","stroke-linecap":"round","stroke-linejoin":"round"},[
    c("path",{d:"M5 12.55a11 11 0 0 1 14.08 0M1.42 9a16 16 0 0 1 21.16 0M8.53 16.11a6 6 0 0 1 6.95 0M12 20h.01"})
  ])
]),c("button",{class:"btn icon-btn","data-suite-id":"阅读设置"''')
replace('j(i.value[l.value]?.title||"")', 'j(typeof zhConvertText==="function"?zhConvertText(currentReaderChapterTitle()):currentReaderChapterTitle())')
replace('O("span",ep,j(typeof zhConvertText==="function"?zhConvertText(currentReaderChapterTitle()):currentReaderChapterTitle()),1)):ce("",!0)]),c("div",tp', 'O("span",ep,j(typeof zhConvertText==="function"?zhConvertText(currentReaderChapterTitle()):currentReaderChapterTitle()),1)):ce("",!0),renderEbookModeToggle(),renderOnlineReaderControls(),renderZhConvertButton()]),renderHomeToolbarTabs(),c("div",tp')
replace('tocWarning:{type:String,default:""}', 'tocWarning:{type:String,default:""},ebookToc:Array,ebookTocActive:String,canRepair:Boolean,onlineBook:Boolean,onlineCached:Object,onlineLoading:Object,onlineCachedCount:{type:Number,default:0},onlineTotalCount:{type:Number,default:0},onlineCacheBusy:Boolean')
replace('"bookmark-menu","close"]', '"bookmark-menu","repair-ebook","online-cache-more","online-clear-cache","close"]')
replace('O("div",Xu,[e.tocWarning?', '''O("div",Xu,[e.canRepair?(R(),O("button",{class:"btn ebook-repair",title:"选择原书以使用书内目录",onClick:()=>i.$emit("repair-ebook")},"读取原书目录",-2)):ce("",true),e.onlineBook?(R(),O("div",{class:"sidebar-online-bar"},[c("span",{class:"sidebar-online-stat"},[c("span",{class:"sidebar-online-dot"}),c("span",null,`已缓存 ${e.onlineCachedCount}/${e.onlineTotalCount}`)]),c("div",{class:"sidebar-online-actions"},[c("button",{type:"button",class:"sidebar-online-btn",disabled:e.onlineCacheBusy,onClick:()=>i.$emit("online-cache-more")},e.onlineCacheBusy?"缓存中…":"缓存30章"),c("button",{type:"button",class:"sidebar-online-btn danger-subtle",title:"清空本书已下载章节缓存并重新获取当前章",onClick:()=>i.$emit("online-clear-cache")},"清缓存")])],-2)):ce("",true),e.tocWarning?''')
replace('if(!n.value)return t.chapters;const i=n.value.toLowerCase();return t.chapters.filter',
        'const source=t.ebookToc||t.chapters;if(!n.value)return source;const i=n.value.toLowerCase();return source.filter')
replace('e.chapters.length>0?(R(),O("div",$u', 's.value.length>0||n.value?(R(),O("div",$u')
replace('key:r.index,class:ue(["chapter-item",{active:r.index===e.currentIndex}]),onClick:o=>i.$emit("select-chapter",r.index)',
        '''key:r.id??r.index,class:ue(["chapter-item",{active:e.ebookToc?r.id===e.ebookTocActive:r.index===e.currentIndex,
        "ebook-toc-group":r.index<0,
        "online-ch-cached":e.onlineBook&&!!e.onlineCached?.[r.index],
        "online-ch-loading":e.onlineBook&&!!e.onlineLoading?.[r.index],
        "online-ch-uncached":e.onlineBook&&!e.onlineCached?.[r.index]&&!e.onlineLoading?.[r.index]}]),"data-ebook-toc":e.ebookToc?"true":null,"data-online-cache":e.onlineBook?(e.onlineLoading?.[r.index]?"loading":(e.onlineCached?.[r.index]?"cached":"uncached")):null,
        style:r.depth?{"--ebook-toc-depth":r.depth}:null,onClick:()=>r.index>=0&&i.$emit("select-chapter",r.index,r.anchor)''')
replace('j(r.index+1)', 'j(r.serial??(r.index+1))')
replace('c("span",sf,j(r.title),1)]', 'c("span",sf,j(typeof zhConvertText==="function"?zhConvertText(r.title):r.title),1),e.onlineBook?c("span",{class:ue(["ch-cache-pill",e.onlineLoading?.[r.index]?"is-loading":(e.onlineCached?.[r.index]?"is-cached":"is-uncached")])},e.onlineLoading?.[r.index]?"下载中":(e.onlineCached?.[r.index]?"已缓存":"未下载")):null]')
replace('],10,tf)', '],-2)')
replace('tocWarning:r.value,onSelectChapter:qt,', 'tocWarning:s.value?.ebook?"":r.value,ebookToc:s.value?.ebook?.toc,ebookTocActive:ebookTocActive.value,canRepair:canRepairEbook(s.value),onlineBook:Boolean(onlineSession.value&&s.value?.filepath===onlineSession.value.filepath),onlineCached:onlineCachedMap.value,onlineLoading:onlineLoadingMap.value,onlineCachedCount:onlineSession.value?.cachedCount||0,onlineTotalCount:onlineSession.value?.chapters?.length||0,onlineCacheBusy:onlineCacheAheadBusy.value,onOnlineCacheMore:()=>onlineCacheNextBatch(30),onOnlineClearCache:onlineClearCurrentBookCache,onRepairEbook:openEbookRepairPicker,onSelectChapter:(index,anchor)=>s.value?.ebook?goToEbookLocation(index,anchor):qt(index),')
replace('"canBookmark","tocWarning"]', '"canBookmark","tocWarning","ebookToc","ebookTocActive","canRepair","onlineBook","onlineCached","onlineLoading","onlineCachedCount","onlineTotalCount","onlineCacheBusy","onSelectChapter"]')

s = (root / 'ebook-vendor' / 'parsers.js').read_text('utf8') + '\n' + s

(assets / 'index.js').write_text(s, 'utf8')
(assets / 'index.css').write_text((root / 'index.css').read_text('utf8'), 'utf8')
(dist / 'index.html').write_text('''<!DOCTYPE html>
<html lang="zh-CN" class="app-booting">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=5.0, viewport-fit=cover">
  <title>不准时阅读</title>
  <script type="module" crossorigin src="/assets/index.js"></script>
  <link rel="stylesheet" crossorigin href="/assets/index.css">
</head>
<body>
  <div id="app"></div>
</body>
</html>
''', 'utf8')
print('Built frontend dist successfully! index.js bytes:', len(s.encode('utf8')))
