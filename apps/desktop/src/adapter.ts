import {getCurrentWindow} from '@tauri-apps/api/window';
import {invoke} from "@tauri-apps/api/core";
import {listen} from "@tauri-apps/api/event";
import {open,save} from "@tauri-apps/plugin-dialog";
import {createProjectConnection,nativeProjectTransport} from "@jt808/workbench";
import type {ResourceDocument} from "@jt808/workbench";
export const connection=createProjectConnection(nativeProjectTransport({
 invoke,
 guardClose(guard){
  const window=getCurrentWindow();
  let active=true;
  const stop=window.onCloseRequested(event=>{
   if(!active)return;
   event.preventDefault();
   guard(()=>void window.destroy());
  });
  return ()=>{active=false;void stop.then(dispose=>dispose());};
 },
 listen:async<T,>(name:string,handler:(event:T)=>void)=>listen<T>(name,event=>handler(event.payload)),
 async openFile(generation){const path=await open({multiple:false,filters:[{name:"JSON",extensions:["json"]}]});if(!path)return null;return invoke<ResourceDocument>("local_file_read",{generation,path});},
 async saveFile(generation,name,content){const path=await save({defaultPath:name,filters:[name.endsWith(".txt")?{name:"Text",extensions:["txt"]}:{name:"JSON",extensions:["json"]}]});if(path)await invoke("local_file_save",{generation,path,content});},
}));
