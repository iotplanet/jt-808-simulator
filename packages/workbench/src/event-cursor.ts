export function cursorAdvances(current:string,next:string):boolean {
  const split=(cursor:string)=>{const at=cursor.lastIndexOf(":");return {generation:cursor.slice(0,at),sequence:Number(cursor.slice(at+1))};};
  const a=split(current),b=split(next);
  return a.generation!==b.generation||b.sequence>a.sequence;
}
