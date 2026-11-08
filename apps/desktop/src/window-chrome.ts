export interface NativeChromeConfiguration {style:'standard'|'macos-overlay';fullscreen:boolean}
interface NativeChromeHost {
 configuration():Promise<NativeChromeConfiguration>;
 isFullscreen():Promise<boolean>;
 onResized(callback:()=>void):Promise<()=>void>;
 onFocusChanged(callback:()=>void):Promise<()=>void>;
 setTheme(theme:'dark'|'light'|null):Promise<void>;
}

/** Native frame integration only; independent of account and project execution. */
export async function initializeWindowChrome(root:HTMLElement,host:NativeChromeHost,onError:(error:unknown)=>void=()=>{}):Promise<()=>void>{
 const configuration=await host.configuration();
 if(configuration.style!=='macos-overlay')return()=>{};
 root.dataset.windowChrome='macos-overlay';
 root.dataset.windowFullscreen=String(configuration.fullscreen);
 let stopped=false,checking=false,pending=false,sequence=0;
 let resizeTimer:ReturnType<typeof setTimeout>|undefined;
 const disposers:(()=>void)[]=[];
 const checkFullscreen=async()=>{
  if(stopped)return;
  if(checking){pending=true;return;}
  checking=true;
  try{const fullscreen=await host.isFullscreen();if(!stopped)root.dataset.windowFullscreen=String(fullscreen);}catch(error){if(!stopped)onError(error);}
  finally{checking=false;if(pending&&!stopped){pending=false;void checkFullscreen();}}
 };
 const changed=()=>{
  if(stopped)return;
  void checkFullscreen();
  // AppKit emits size events during its fullscreen animation. Read again once
  // the burst settles, including when the window's native fullscreen flag lags.
  clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>void checkFullscreen(),200);
 };
 const attach=(listen:(callback:()=>void)=>Promise<()=>void>)=>void listen(changed).then(dispose=>{if(stopped)dispose();else disposers.push(dispose);}).catch(error=>{if(!stopped)onError(error);});
 attach(host.onResized);attach(host.onFocusChanged);
 // Serial theme changes preserve the latest app preference through slow IPC.
 let theme:'dark'|'light'|null|undefined;
 let themeWork=Promise.resolve();
 const syncTheme=()=>{
  // Reset native appearance when following the system. Forcing its resolved
  // color would also force WKWebView's prefers-color-scheme and pin system mode.
  const next=root.dataset.themePreference==='system'?null:root.dataset.theme==='light'?'light':'dark';
  if(theme===next)return;theme=next;const version=++sequence;
  themeWork=themeWork.then(async()=>{if(stopped||version!==sequence)return;try{await host.setTheme(next);}catch(error){if(!stopped)onError(error);}});
 };
 const observer=new MutationObserver(syncTheme);
 observer.observe(root,{attributes:true,attributeFilter:['data-theme','data-theme-preference']});syncTheme();
 // Close the gap between the initial query and subscription installation.
 changed();
 return()=>{stopped=true;++sequence;observer.disconnect();clearTimeout(resizeTimer);for(const dispose of disposers)dispose();delete root.dataset.windowChrome;delete root.dataset.windowFullscreen;};
}
