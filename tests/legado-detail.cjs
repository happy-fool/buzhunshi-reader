// Exercises the generated bundle without creating a user profile.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const source = fs.readFileSync(path.join(__dirname, "../dist/assets/index.js"), "utf8");
function fragment(start, end) {
  const i = source.indexOf(start);
  const j = source.indexOf(end, i);
  assert(i >= 0 && j > i, "Check build-frontend.py anchors for " + start);
  return source.slice(i, j);
}
const calc = Function("chapters","legadoTocPage","legadoTocFilter","legadoTocPageSize",
  fragment("const filterKw = legadoTocFilter.value","const prog =") +
  "return [pageCount,visibleChapters.slice(first,first+legadoTocPageSize).map(ch=>ch.index)]");
for (const count of [0,1,300,301,439,600,601,10000]) {
  const items = Array.from({length:count},(_,index)=>({index,title:"chapter "+index}));
  const pages = calc(items,{value:0},{value:""},300)[0];
  const flat = Array.from({length:pages},(_,value)=>calc(items,{value},{value:""},300)[1]).flat();
  assert.deepEqual(flat,items.map(i=>i.index));
  if (count===601) assert.deepEqual(calc(items,{value:2},{value:"chapter 600"},300),[1,[600]]);
}

const fn = fragment("let legadoDetailRequest = 0;", "async function legadoLaunchOnlineReading");
const names = [...new Set(fn.match(/\blegado\w+(?=\.value)/g))];
const state = Object.fromEntries(names.map(n => [n,{value:null}]));
state.legadoSources.value = [{bookSourceUrl:"a"},{bookSourceUrl:"b"}];
const pending = [];
const invoke = () => new Promise((resolve,reject)=>pending.push({resolve,reject}));
const open = Function(...names, "C", fn+"\nreturn legadoOpenBookDetail")(...Object.values(state),invoke);
async function check() {
  const a = open({sourceUrl:"a"});
  const b = open({sourceUrl:"b"});
  pending[1].resolve({name:"new", chapters:[1,2]});
  await b;
  pending[0].resolve({name:"old", chapters:[]});
  await a;
  assert.equal(state.legadoDetailData.value.name,"new");
  assert.equal(state.legadoRangeEnd.value,2);
  const c = open({sourceUrl:"a"});
  const d = open({sourceUrl:"b"});
  pending[2].reject(new Error("old"));
  await c;
  assert.equal(state.legadoDetailError.value,"");
  assert.equal(state.legadoDetailLoading.value,true);
  pending[3].resolve({name:"new",chapters:[]});
  await d;
  assert.equal(state.legadoDetailLoading.value,false);
  assert(source.includes("detail?.tocWarning"));
  console.log("OK: pagination, filter, stale responses, loading state, warning binding");
}
check().catch(err=>{console.error(err);process.exitCode=1;});
