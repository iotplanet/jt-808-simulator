/** Accent-only themes: surfaces and semantic status colors remain HeroUI's. */
export const themeAccents=[
 {id:'blue',name:'默认蓝',light:'#2476df',dark:'#2476df',swatch:'#2476df'},
 {id:'sky',name:'晴空',light:'#036b91',dark:'#62d2f4',swatch:'#20b9ed'},
 {id:'mint',name:'薄荷',light:'#08755d',dark:'#60dcb6',swatch:'#35cba4'},
 {id:'lime',name:'青柠',light:'#4a7017',dark:'#b3d975',swatch:'#91c444'},
 {id:'violet',name:'鸢尾',light:'#6940cf',dark:'#b69afa',swatch:'#7950e8'},
 {id:'lavender',name:'兰紫',light:'#9135b8',dark:'#df9af4',swatch:'#c75be9'},
 {id:'rose',name:'玫瑰',light:'#b92e64',dark:'#f69abd',swatch:'#e94f91'},
 {id:'coral',name:'珊瑚',light:'#bc4532',dark:'#f7a08d',swatch:'#f27962'},
 {id:'amber',name:'琥珀',light:'#946000',dark:'#f2c568',swatch:'#e9ad32'},
] as const;
export type ThemeAccent=(typeof themeAccents)[number]['id'];
export const ACCENT_KEY='themeAccent';
export function accentPreference(value:string|null):ThemeAccent {
 return themeAccents.find(accent=>accent.id===value)?.id??'blue';
}
export function applyDocumentAccent(mode:'dark'|'light',value:ThemeAccent){
 const root=document.documentElement;
 root.dataset.accent=value;
 // Removing overrides restores the installed library's exact default palette.
 if(value==='blue'){
  root.style.removeProperty('--accent');root.style.removeProperty('--accent-foreground');
 }else{
  const accent=themeAccents.find(accent=>accent.id===value)!;
  root.style.setProperty('--accent',accent[mode]);
  root.style.setProperty('--accent-foreground',mode==='dark'?'var(--eclipse)':'var(--snow)');
 }
}
