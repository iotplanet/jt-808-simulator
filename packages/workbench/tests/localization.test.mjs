import {afterEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {LANGUAGE_KEY,currentLanguage,formatCount,formatNumber,initializeWorkbenchLanguage,languageResources,languages,matchLanguage,preferredLanguage,selectWorkbenchLanguage,translate,workbenchI18n} from '../src/localization.ts';

afterEach(()=>selectWorkbenchLanguage('zh-CN',{setItem(){},getItem(){return null;}}));

test('language detection respects region before script and iterates device preferences',()=>{
 const cases={'zh-CN':'zh-CN','zh-SG':'zh-CN','zh-Hans-SG':'zh-CN','zh-TW':'zh-TW','zh-Hant-TW':'zh-TW','zh-Hant':'zh-TW','zh-HK':'zh-HK','zh-Hant-HK':'zh-HK','zh-MO':'zh-HK','zh-Hant-MO':'zh-HK',zh:'zh-CN','en-US':'en','en-GB':'en','en-AU':'en'};
 for(const [input,expected] of Object.entries(cases))assert.equal(matchLanguage(input),expected,input);
 for(const input of ['fr-FR','ja-JP','', 'broken_locale'])assert.equal(matchLanguage(input),undefined,input);
 assert.equal(preferredLanguage(null,['fr-FR','zh-HK','en']),'zh-HK');
 assert.equal(preferredLanguage(null,['fr-FR','ja-JP']),'en');
 assert.equal(preferredLanguage('zh-TW',['en']),'zh-TW');
 assert.equal(preferredLanguage('invalid',['zh-HK']),'zh-HK');
 assert.equal(preferredLanguage(null,[]),'en');
});

test('synchronous initialization survives blocked storage and cannot overwrite a newer selection',()=>{
 const blocked={getItem(){throw new Error('blocked');},setItem(){throw new Error('blocked');}};
 assert.equal(initializeWorkbenchLanguage(blocked,['fr-FR','zh-HK']),'zh-HK');
 selectWorkbenchLanguage('en',blocked);assert.equal(currentLanguage(),'en');
 assert.equal(initializeWorkbenchLanguage({getItem:()=> 'zh-CN',setItem(){}},['zh-CN']),'en');
 const saved=new Map();selectWorkbenchLanguage('zh-TW',{getItem:key=>saved.get(key)??null,setItem:(key,value)=>saved.set(key,value)});
 assert.equal(saved.get(LANGUAGE_KEY),'zh-TW');assert.equal(currentLanguage(),'zh-TW');
 selectWorkbenchLanguage('unsupported',blocked);assert.equal(currentLanguage(),'zh-TW');
});

const flatten=(object,prefix='')=>Object.fromEntries(Object.entries(object).flatMap(([key,value])=>typeof value==='string'?[[prefix+key,value]]:Object.entries(flatten(value,prefix+key+'.'))));
const parameters=value=>[...value.matchAll(/{{\s*([^}, ]+)[^}]*}}/g)].map(match=>match[1]).sort();
test('four explicit dictionaries have nonempty matching semantic keys and interpolation parameters',()=>{
 const baseline=flatten(languageResources.en);
 for(const {id} of languages){
  const messages=flatten(languageResources[id]);
  assert.deepEqual(Object.keys(messages).sort(),Object.keys(baseline).sort(),id);
  for(const [key,value] of Object.entries(messages)){
   assert.ok(value.trim(),`${id} ${key}`);
   assert.deepEqual(parameters(value),parameters(baseline[key]),`${id} ${key}`);
  }
 }
});

test('region terminology, English plural rules and interpolation remain distinct',()=>{
 selectWorkbenchLanguage('zh-TW');assert.equal(translate('diagnostics:network'),'網路操作失敗');assert.equal(translate('diagnostics:software'),'軟體版本');
 selectWorkbenchLanguage('zh-HK');assert.equal(translate('diagnostics:network'),'網絡操作失敗');assert.equal(translate('diagnostics:software'),'軟件版本');
 selectWorkbenchLanguage('en');
 for(const [count,expected] of [[0,'0 terminals'],[1,'1 terminal'],[2,'2 terminals']])assert.equal(translate('common:terminal',{count}),expected);
 assert.equal(translate('auth:namedAccountMenu',{username:'<用户>&'}),'Account menu: <用户>&');
});

test('English fallback resolves a missing regional message without returning its key',()=>{
 selectWorkbenchLanguage('zh-HK');
 workbenchI18n.addResource('en','testOnly','fallback','Readable fallback');
 assert.equal(translate('testOnly:fallback'),'Readable fallback');
 workbenchI18n.removeResourceBundle('en','testOnly');
});

test('English quantity labels use singular grammar across project and resource views',()=>{
 selectWorkbenchLanguage('en');
 for(const [key,expected] of [
  ['shell:selectedCount','1 project selected'],
  ['shell:groupCount','1 group'],
  ['dashboard:configuredTerminals','1 configured terminal'],
  ['terminals:capacityCount','1 number'],
  ['scenarios:library.total','1 item'],
  ['scenarios:editor.stepCount','1 step'],
  ['scenarios:editor.pendingCount','1 input is incomplete. Correct it first.'],
  ['codec:fieldCount','1 field · Select to locate matching bytes'],
 ])assert.equal(translate(key,{count:1}),expected,key);
 assert.equal(translate('shell:selectedCount',{count:0}),'0 projects selected');
 assert.equal(translate('shell:selectedCount',{count:2}),'2 projects selected');
 assert.equal(translate('dashboard:dailyCount',{date:'2026-11-15',count:1}),'2026-11-15 · 1 start');
 assert.equal(translate('terminals:groupSummary',{groups:1,terminals:1}),'Groups: 1 · Terminals: 1');
});

test('Chinese groups digits by four and English by three while preserving precision',()=>{
 const value=18446744073709551615n;
 for(const {id} of languages){
  assert.equal(formatNumber(value,{},id),id==='en'?'18,446,744,073,709,551,615':'1844,6744,0737,0955,1615');
  assert.equal(formatNumber(9999,{},id),id==='en'?'9,999':'9999');
  assert.equal(formatNumber(10000,{},id),id==='en'?'10,000':'1,0000');
  assert.equal(formatNumber(-12345.678,{maximumFractionDigits:1},id),id==='en'?'-12,345.7':'-1,2345.7');
  assert.equal(formatNumber(value,{useGrouping:false},id),String(value));
  assert.equal(formatNumber(12.345,{maximumFractionDigits:1},id),'12.3');
 }
});

test('exact integer counts choose English plurals without rounding or altering identifiers',()=>{
 selectWorkbenchLanguage('en');
 for(const [count,expected] of [['0','0 runs'],['1','1 run'],[2n,'2 runs'],['18,446,744,073,709,551,615','18,446,744,073,709,551,615 runs']]){
  assert.equal(translate('monitor:history.count',{count}),expected);
 }
 assert.equal(translate('auth:namedAccountMenu',{username:'00000000015800000001'}),'Account menu: 00000000015800000001');
});

test('display counts preserve numeric strings beyond the safe integer range',()=>{
 selectWorkbenchLanguage('zh-CN');
 assert.equal(formatCount('18446744073709551615'),'1844,6744,0737,0955,1615');
 assert.equal(formatCount(10000),'1,0000');
 assert.equal(formatCount(0n),'0');
 for(const invalid of [undefined,null,-1,Infinity,NaN,'-1','not a count'])assert.equal(formatCount(invalid),undefined);
 selectWorkbenchLanguage('en');
 assert.equal(formatCount('18446744073709551615'),'18,446,744,073,709,551,615');
});

test('local validation can change language without parsing the source again',async()=>{
 const {readVisualScenario}=await import('../src/scenario-visual-model.ts');
 selectWorkbenchLanguage('zh-CN');const scene=readVisualScenario('{');const chinese=scene.issue;
 selectWorkbenchLanguage('en');assert.notEqual(scene.issue,chinese);assert.match(scene.issue,/JSON/);
 assert.deepEqual(scene.steps,[]);
});

test('an exact count also works when a message has no plural branches',()=>{
 for(const {id} of languages){
  selectWorkbenchLanguage(id);
  const expected=id==='en'?'18,446,744,073,709,551,615':'1844,6744,0737,0955,1615';
  assert.ok(translate('terminals:capacityCount',{count:18446744073709551615n}).includes(expected));
 }
});

test('count interpolation accepts only bounded integers or valid grouped decimal strings',()=>{
 selectWorkbenchLanguage('en');
 assert.equal(translate('monitor:history.count',{count:1000}),'1,000 runs');
 assert.equal(translate('monitor:history.count',{count:'97,0712'}),'970,712 runs');
 selectWorkbenchLanguage('zh-CN');
 assert.equal(translate('monitor:history.count',{count:'970,712'}),'97,0712 个运行段');
 for(const count of ['1,,2','1,00','1,000,','1234,567','1'.repeat(300)]){
  assert.doesNotThrow(()=>translate('monitor:history.count',{count}));
  assert.ok(translate('monitor:history.count',{count}).includes(count));
 }
});
