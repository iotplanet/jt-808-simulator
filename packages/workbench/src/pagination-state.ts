/** A bounded window for large known totals; never allocate one item per page. */
export function pageItems(page:number,count:number,compact=false):(number|'gap')[]{
 const last=Math.max(0,Math.floor(count)-1);
 const current=Math.max(0,Math.min(Math.floor(page),last));
 if(compact){
  if(last<5)return Array.from({length:last+1},(_,index)=>index);
  if(current<=2)return [0,1,2,'gap',last];
  if(current>=last-2)return [0,'gap',last-2,last-1,last];
  return [0,'gap',current,'gap',last];
 }
 if(last<7)return Array.from({length:last+1},(_,index)=>index);
 const pages=new Set([0,last]);
 const start=Math.max(1,Math.min(current-1,last-3));
 for(let i=start;i<=Math.min(last-1,start+2);i++)pages.add(i);
 const result:(number|'gap')[]=[];
 for(const value of [...pages].sort((a,b)=>a-b)){
  const previous=result.at(-1);
  if(typeof previous==='number'&&value-previous>1){
   if(value-previous===2)result.push(previous+1);else result.push('gap');
  }
  result.push(value);
 }
 return result;
}

/** Cursor history is bounded by pages actually visited, without guessing a total. */
export function moveCursor<C>(trail:(C|null)[],page:number,next:C|null|undefined):(C|null)[]{
 if(page===0)return [];
 if(page===trail.length-1)return trail.slice(0,-1);
 if(page===trail.length+1&&next!=null)return [...trail,next];
 return trail;
}
