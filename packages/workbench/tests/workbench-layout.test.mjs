import {test} from 'node:test';
import assert from 'node:assert/strict';
import {defaultWorkbenchLayout,dockSizes,readWorkbenchLayout,toggleTool,writeWorkbenchLayout} from '../src/workbench-layout.ts';
const memory=()=>{const values=new Map();return {values,getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};};

test('dock preferences preserve explicit collapse and are isolated by endpoint and account',()=>{
 const storage=memory();
 const a={projects:false,right:'help',bottom:'runs',leftWidth:316,rightWidth:280,bottomHeight:270};
 writeWorkbenchLayout('web-a/alice',a,storage);
 writeWorkbenchLayout('web-a/bob',{...defaultWorkbenchLayout,right:'inspector'},storage);
 assert.deepEqual(readWorkbenchLayout('web-a/alice',storage),a);
 assert.equal(readWorkbenchLayout('web-a/bob',storage).right,'inspector');
 assert.deepEqual(readWorkbenchLayout('web-b/alice',storage),defaultWorkbenchLayout);
 assert.deepEqual(readWorkbenchLayout('desktop/alice',storage),defaultWorkbenchLayout);
 assert.deepEqual(Object.keys(JSON.parse([...storage.values.values()][0])).sort(),['version',...Object.keys(defaultWorkbenchLayout)].sort(),'only layout, no notifications or project data');
});
test('invalid storage, future versions and illegal dimensions cannot break the workspace',()=>{
 const storage=memory();writeWorkbenchLayout('scope',defaultWorkbenchLayout,storage);const key=[...storage.values.keys()][0];
 for(const raw of ['{','null','[]','{"version":2}']){storage.values.set(key,raw);assert.deepEqual(readWorkbenchLayout('scope',storage),defaultWorkbenchLayout);}
 storage.values.set(key,JSON.stringify({version:1,projects:false,right:'unknown',bottom:[],leftWidth:99999,rightWidth:-2,bottomHeight:'999'}));
 assert.deepEqual(readWorkbenchLayout('scope',storage),{...defaultWorkbenchLayout,projects:false,leftWidth:480,rightWidth:240});
 const blocked={getItem:()=>{throw new Error('blocked');},setItem:()=>{throw new Error('full');}};
 assert.deepEqual(readWorkbenchLayout('scope',blocked),defaultWorkbenchLayout);
 assert.doesNotThrow(()=>writeWorkbenchLayout('scope',defaultWorkbenchLayout,blocked));
});
test('dock toggles close the same tool and replace another tool on its edge',()=>{
 assert.equal(toggleTool(null,'runs'),'runs');
 assert.equal(toggleTool('runs','runs'),null);
 assert.equal(toggleTool('notifications','runs'),'runs');
 assert.equal(toggleTool('inspector','help'),'help');
});
test('resized windows preserve minimum editor and tool widths without changing preferences',()=>{
 const layout={...defaultWorkbenchLayout,leftWidth:480,rightWidth:480,right:'help'};
 const before=structuredClone(layout);
 for(const width of [920,1000,1280,1920]){
  const sizes=dockSizes(layout,width,800);
  assert.equal(sizes.compact,false);
  assert.ok(sizes.left>=200&&sizes.left<=480);
  assert.ok(sizes.right>=240&&sizes.right<=480);
  assert.ok(width-76-10-sizes.left-sizes.right>=359,'editor keeps at least 360px, allowing integer rounding');
 }
 const compact=dockSizes(layout,600,300);assert.equal(compact.compact,true);assert.equal(compact.bottom,120);
 assert.deepEqual(layout,before);
 assert.deepEqual(dockSizes({...defaultWorkbenchLayout,projects:false},1280,800),{compact:false,left:0,right:0,bottom:218});
});
