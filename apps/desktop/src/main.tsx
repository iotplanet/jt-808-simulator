import {createRoot} from "react-dom/client";
import {ProjectApp} from "@jt808/workbench";
import {connection} from "./adapter";
import {invoke} from '@tauri-apps/api/core';
import {getCurrentWindow} from '@tauri-apps/api/window';
import {initializeWindowChrome,type NativeChromeConfiguration} from './window-chrome';
const root=document.getElementById("root");
if(!root)throw new Error("Missing application root");
const application=createRoot(root);
const nativeWindow=getCurrentWindow();
let disposed=false,stopChrome=()=>{};
if(import.meta.hot)import.meta.hot.dispose(()=>{disposed=true;stopChrome();application.unmount();});
// Establish the native button inset before React first paints its toolbar.
async function mount(){
 stopChrome=await initializeWindowChrome(document.documentElement,{
  configuration:()=>invoke<NativeChromeConfiguration>('window_chrome'),
  isFullscreen:()=>nativeWindow.isFullscreen(),
  onResized:callback=>nativeWindow.onResized(callback),
  onFocusChanged:callback=>nativeWindow.onFocusChanged(callback),
  setTheme:theme=>nativeWindow.setTheme(theme),
 },error=>console.error('Window integration failed',error)).catch(error=>{console.error('Cannot read native window configuration',error);return()=>{};});
 if(disposed){stopChrome();return;}
 application.render(<ProjectApp connection={connection}/>);
}
void mount();
