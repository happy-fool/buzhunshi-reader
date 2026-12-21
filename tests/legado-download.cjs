// Run against the generated bundle, using a mock of Tauri invoke.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const js = fs.readFileSync(path.join(__dirname, "../dist/assets/index.js"), "utf8");
const start = js.indexOf("const legadoMissing =");
const end = js.indexOf("async function legadoCancelDownload", start);
assert(start > 0 && end > start);
const block = js.slice(start,end);
const bindings = [...new Set(block.match(/\blegado\w+(?=\.value)/g))]
  .filter(k=>!["legadoActiveDownload","legadoMissing"].includes(k));
const ref = value=>({value});
const state = Object.fromEntries(bindings.map(k=>[k,ref(null)]));
const book = {bookUrl:"https://example.org/book/", sourceUrl:"https://example.org",name:"Fixture"};
const chapters = Array.from({length:8},(_,index)=>({index,title:"C"+index,url:"/"+index}));
state.legadoDetailBook.value = book;
state.legadoSources.value = [{bookSourceUrl:book.sourceUrl}];
state.legadoDetailData.value = {chapters};
state.legadoRangeStart.value = 3;
state.legadoRangeEnd.value = 7;
state.legadoSaveDir.value = "test";
const calls=[],messages=[];
async function invoke(command, payload) {
  assert.equal(command,"legado_download_book");
  calls.push(payload);
  const retryPositions = calls.length===1?[1,4]:[];
  return {filepath:"fixture.txt",retryPositions,failedChapters:retryPositions.length,
    savedChapters:payload.chapters.length-retryPositions.length,cancelled:false};
}
const api = Function(...bindings, "_","legadoDetailRequest","C","F",
  block+"\nreturn {run:legadoStartDownload,missing:legadoMissingFor}")(
  ...Object.values(state),ref,1,invoke,msg=>messages.push(msg));
async function test(){
  await api.run();
  assert.equal(calls.length,1,messages.join("\n"));
  assert.deepEqual(calls[0].chapters.map(c=>c.index),[2,3,4,5,6]);
  assert.deepEqual(api.missing(book).map(c=>c.index),[3,6]);
  assert.equal(api.missing({...book,sourceUrl:"other"}).length,0);
  await api.run(true);
  assert.deepEqual(calls[1].chapters.map(c=>c.index),[3,6]);
  assert.equal(calls[1].bookName,"Fixture（补章）");
  assert.equal(api.missing(book).length,0);
  assert.equal(state.legadoDownloading.value,false);
  console.log("OK: selected range, missing positions, source isolation, separate repair file");
}
test().catch(err=>{console.error(err);process.exitCode=1;});
