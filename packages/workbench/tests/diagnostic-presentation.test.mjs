import {afterEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {diagnosticPresentation} from '../src/diagnostic-presentation.ts';
import {languages,selectWorkbenchLanguage} from '../src/localization.ts';
afterEach(()=>selectWorkbenchLanguage('zh-CN'));

test('stable codes localize the same immutable error without losing original values',()=>{
 const error={category:'conflict',code:'project.phoneOccupied',message:'original diagnostic',path:'projects',rawHex:'7E00',messageParams:{phone:'00000000015800000001',target:'tcp://127.0.0.1:3927'}};
 const source=JSON.stringify(error),messages=new Set();
 for(const {id} of languages){
  selectWorkbenchLanguage(id);const presented=diagnosticPresentation(error);messages.add(presented.message);
  assert.ok(presented.message.includes(error.messageParams.phone));assert.ok(presented.message.includes(error.messageParams.target));
  assert.deepEqual(JSON.parse(presented.detail),error);assert.equal(JSON.stringify(error),source);
  assert.ok(!presented.message.includes('{{'));assert.ok(!presented.message.includes('original diagnostic'));
 }
 assert.ok(messages.size>=3);
});

test('legacy, unknown and incomplete codes use localized summaries and retain raw evidence',()=>{
 selectWorkbenchLanguage('en');
 for(const error of [{category:'io',message:'操作系统原文',path:'/unknown'},{category:'newCategory',code:'future.code',message:'custom diagnostic'},{category:'io',code:'toString',message:'external original'},{category:'conflict',code:'project.phoneOccupied',message:'phone unavailable',messageParams:{phone:'013800000001'}}]){
  const presented=diagnosticPresentation(error);
  assert.match(presented.message,/original diagnostic/);assert.ok(!presented.message.includes('{{'));assert.deepEqual(JSON.parse(presented.detail),error);
 }
});

test('recovery behavior uses structured code or legacy field path, never an entire error sentence',()=>{
 selectWorkbenchLanguage('en');
 assert.equal(diagnosticPresentation({category:'configuration',code:'project.recoveryRequired',message:'wording may change'}).recovery,true);
 assert.equal(diagnosticPresentation({category:'configuration',path:'execution.recovery.reference',message:'legacy wording'}).recovery,true);
 assert.equal(diagnosticPresentation({category:'io',message:'automatic running requires a valid, independently prepared recovery entry'}).recovery,false);
});

test('local validation requires its explicit code and all range parameters',()=>{
 for(const {id} of languages){
  selectWorkbenchLanguage(id);
  for(const error of [
   {category:'configuration',code:'projects:invalidScenario',message:'external original'},
   {category:'configuration',code:'validation.groupRange',message:'original',messageParams:{index:'1',reason:'terminals:rangeWidth'}},
   {category:'configuration',code:'validation.groupRange',message:'original',messageParams:{index:'1',reason:'toString'}},
  ]){
   const view=diagnosticPresentation(error);assert.ok(!view.message.includes('{{'));assert.deepEqual(JSON.parse(view.detail),error);
  }
  const view=diagnosticPresentation({category:'configuration',code:'validation.groupRange',message:'original',messageParams:{index:'1',name:'用户原文',reason:'terminals:rangeWidth',version:'2019',width:'20',length:'21'}});
  assert.ok(view.message.includes('用户原文'));assert.ok(view.message.includes('2019'));assert.ok(view.message.includes('21'));assert.ok(!view.message.includes('{{'));
 }
});

test('terminal capacity diagnostics show the request, host limit and remaining slots in every language',()=>{
 const error={category:'capacity',code:'project.terminalCapacity',message:'raw',messageParams:{requested:'41',limit:'100',available:'40'}};
 for(const {id} of languages){
  selectWorkbenchLanguage(id);
  const view=diagnosticPresentation(error);
  for(const value of Object.values(error.messageParams))assert.ok(view.message.includes(value));
  assert.deepEqual(JSON.parse(view.detail),error);
 }
});
