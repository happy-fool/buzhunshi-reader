const infClicks=_(localStorage.getItem('xiyue_clicks_enabled')!=='false');function infToggleClicks(){infClicks.value=!infClicks.value;localStorage.setItem('xiyue_clicks_enabled',String(infClicks.value))}
const infRuleCounts=_({});
const infRulePreviewOpen=_(false);
let infPreviewSignal=null;
xn(()=>[p.value,infRulePreviewOpen.value,s.value,n.value],async()=>{
  if(infPreviewSignal)infPreviewSignal.cancelled=true;
  if(!p.value||!infRulePreviewOpen.value)return;
  const signal={cancelled:false};
  infPreviewSignal=signal;
  const book=s.value;
  infRuleCounts.value={};
  if(!book?.content||(Array.isArray(book.chapters)&&!book.__advRaw))return;
  for(const rule of n.value){
    if(signal.cancelled)return;
    let result;
    try {
      new RegExp(rule.rule);
      const chapters=await Yl(book.__advRaw??book.content,[{...rule,enable:true}],{signal});
      result=chapters.length;
    } catch {
      result='规则无效';
    }
    if(signal.cancelled)return;
    infRuleCounts.value={...infRuleCounts.value,[rule.id]:result};
    await new Promise(resolve=>setTimeout(resolve,0));
  }
});
