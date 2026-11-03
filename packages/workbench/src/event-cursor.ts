export function cursorAdvances(current:string,next:string):boolean {
  const split=(cursor:string)=>{const at=cursor.lastIndexOf(":");return {generation:cursor.slice(0,at),sequence:Number(cursor.slice(at+1))};};
  const a=split(current),b=split(next);
  return a.generation!==b.generation||b.sequence>a.sequence;
}

export function cursorFollows(current:string,next:string):boolean {
  const at=current.lastIndexOf(":"),nextAt=next.lastIndexOf(":");
  return current.slice(0,at)===next.slice(0,nextAt)&&Number(next.slice(nextAt+1))===Number(current.slice(at+1))+1;
}
