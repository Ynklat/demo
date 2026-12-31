// 从工作区执行 node tests/gallery.cjs，无需网络或安装依赖。
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../assets');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'stickmen/manifest.json')));
assert.equal(new Set(manifest.map(x => x.file)).size, 50);
for (const x of manifest) assert.ok(fs.statSync(path.join(root, 'stickmen', x.file)).size);
console.log('SVG 资源清单通过，共', manifest.length, '项');
const game = fs.readFileSync(path.join(root,'js/stickmen-game.js'), 'utf8');
async function boot(reduced) {
  const requests = [];
  let frames=0, click;
  const window = {matchMedia: () => ({matches: reduced}), addEventListener(){}, Demo:{StickmenFX:{charge:{}}},
    requestAnimationFrame(){frames++}};
  const status={appendChild(button){click=button.click}};
  const document = {addEventListener(){},body:{getAttribute: () => 'stickmen'}, querySelector:()=>({}),
    createElement:()=>({addEventListener(event,fn){this[event]=fn}}),
    getElementById:id=>id==='game-status'?status:{addEventListener(){},classList:{toggle(){}}}};
  vm.runInNewContext(game, {document,window,fetch:async url=>{
    requests.push(url);
    return {ok:requests.length>1,json:async()=>[{file:'test.svg'}]};
  }});
  await new Promise(resolve=>setImmediate(resolve));
  if(reduced) {
    assert.equal(requests.length,0);
    assert.match(status.textContent,/暂停/);
    await click();
  }
  assert.match(status.textContent,/失败/);
  await click();
  assert.equal(requests.length,2);
  assert.equal(frames,1);
}
Promise.all([boot(true),boot(false)]).then(()=>console.log('PASS motion preference, opt-in and manifest retry'));
