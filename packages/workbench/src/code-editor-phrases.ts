import type {WorkbenchLanguage} from './localization';
import {EditorState} from '@codemirror/state';
import {type ViewUpdate} from '@codemirror/view';
import {closeSearchPanel,openSearchPanel,searchPanelOpen} from '@codemirror/search';

/** The stock search panel reads phrases at creation, rather than on updates. */
export function refreshSearchPanelLanguage(update:ViewUpdate){
 const before=update.startState.facet(EditorState.phrases),after=update.state.facet(EditorState.phrases);
 if(before.length===after.length&&before.every((value,index)=>value===after[index])||!searchPanelOpen(update.state))return;
 queueMicrotask(()=>{
  const view=update.view;if(!view.dom.isConnected||!searchPanelOpen(view.state))return;
  const active=view.dom.ownerDocument.activeElement;
  closeSearchPanel(view);openSearchPanel(view);
  if(active instanceof HTMLElement&&active.isConnected)active.focus({preventScroll:true});
 });
}

/** CodeMirror interpolates its own `$` placeholders; these are not i18next keys. */
const zhCN:Record<string,string>={
 'Find':'查找','Replace':'替换','next':'下一个','previous':'上一个','all':'全部',
 'match case':'区分大小写','regexp':'正则表达式','by word':'全词匹配',
 'replace':'替换','replace all':'全部替换','close':'关闭',
 'Go to line':'跳转到行','go':'跳转','current match':'当前匹配','on line':'位于行',
 'replaced match on line $':'已替换第 $ 行的匹配','replaced $ matches':'已替换 $ 处匹配',
 'Folded lines':'已折叠行','Unfolded lines':'已展开行','to':'至',
 'folded code':'已折叠的代码','unfold':'展开','Fold line':'折叠行','Unfold line':'展开行',
 'Diagnostics':'诊断','No diagnostics':'无诊断信息','Control character':'控制字符',
};
const zhTW:Record<string,string>={
 'Find':'尋找','Replace':'取代','next':'下一個','previous':'上一個','all':'全部',
 'match case':'區分大小寫','regexp':'正規表示式','by word':'全字相符',
 'replace':'取代','replace all':'全部取代','close':'關閉',
 'Go to line':'跳至行','go':'跳至','current match':'目前相符項目','on line':'位於行',
 'replaced match on line $':'已取代第 $ 行的相符項目','replaced $ matches':'已取代 $ 個相符項目',
 'Folded lines':'已摺疊行','Unfolded lines':'已展開行','to':'至',
 'folded code':'已摺疊的程式碼','unfold':'展開','Fold line':'摺疊行','Unfold line':'展開行',
 'Diagnostics':'診斷','No diagnostics':'無診斷資訊','Control character':'控制字元',
};
const zhHK:Record<string,string>={
 'Find':'尋找','Replace':'取代','next':'下一個','previous':'上一個','all':'全部',
 'match case':'區分大小寫','regexp':'正則表達式','by word':'全字匹配',
 'replace':'取代','replace all':'全部取代','close':'關閉',
 'Go to line':'跳至行','go':'跳至','current match':'目前匹配項目','on line':'位於行',
 'replaced match on line $':'已取代第 $ 行的匹配項目','replaced $ matches':'已取代 $ 個匹配項目',
 'Folded lines':'已摺疊行','Unfolded lines':'已展開行','to':'至',
 'folded code':'已摺疊的程式碼','unfold':'展開','Fold line':'摺疊行','Unfold line':'展開行',
 'Diagnostics':'診斷','No diagnostics':'無診斷資訊','Control character':'控制字元',
};
export const editorPhrases:Record<WorkbenchLanguage,Record<string,string>>={'zh-CN':zhCN,'zh-TW':zhTW,'zh-HK':zhHK,en:{}};
