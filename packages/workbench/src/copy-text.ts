/** Plain HTTP on a LAN may lack the asynchronous clipboard API. */
export async function copyText(text:string){
 if(navigator.clipboard?.writeText)return navigator.clipboard.writeText(text);
 const focus=document.activeElement;
 const area=document.createElement('textarea');
 area.value=text;area.style.position='fixed';area.style.opacity='0';
 document.body.append(area);
 try{area.select();if(!document.execCommand('copy'))throw new Error();}
 finally{area.remove();if(focus instanceof HTMLElement)focus.focus({preventScroll:true});}
}
