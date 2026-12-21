const cachePolicyKey='xiyue_parse_cache_policy';
const cacheFormats=['epub','azw3','awz3','mobi','txt'];
let cachePolicy={enabled:true,formats:[],books:[]};
let pendingCacheClears=0;
try {
  const saved=JSON.parse(localStorage.getItem(cachePolicyKey));
  if (saved) cachePolicy={
    enabled:saved.enabled!==false,
    formats:Array.isArray(saved.formats)?saved.formats:[],
    books:Array.isArray(saved.books)?saved.books:[]
  };
} catch {}

function bookCacheFormat(filename,format) {
  const suffix=/\.([^.\\/]+)$/.exec(filename||'')?.[1]?.toLowerCase();
  if (cacheFormats.includes(suffix)) return suffix;
  return cacheFormats.includes(format)?format:'other';
}

function canUseBookCache(key,filename,format) {
  return !!key&&!pendingCacheClears&&cachePolicy.enabled&&!cachePolicy.books.includes(key)&&
    !cachePolicy.formats.includes(bookCacheFormat(filename,format));
}

function setBookCachePolicy(group,key,enabled) {
  const next={...cachePolicy};
  if (group==='enabled') next.enabled=enabled;
  else next[group]=enabled?next[group].filter(value=>value!==key):[...new Set([...next[group],key])];
  localStorage.setItem(cachePolicyKey,JSON.stringify(next));
  cachePolicy=next;
  ebookLayoutGeneration++;
}

async function whileClearingBookCache(work) {
  ebookLayoutGeneration++;
  pendingCacheClears++;
  try {return await work()}
  finally {pendingCacheClears--}
}
