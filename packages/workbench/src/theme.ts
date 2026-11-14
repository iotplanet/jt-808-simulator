import type { HostAdapter, ThemePreference } from "./contracts";
import {useSyncExternalStore} from "react";
import {ACCENT_KEY,accentPreference,applyDocumentAccent,type ThemeAccent} from './theme-palette.ts';
export type ResolvedTheme = "dark" | "light";
export const THEME_KEY = "theme";
const themeListeners=new Set<()=>void>();
let themeObserver:MutationObserver|undefined;
function subscribeTheme(listener:()=>void){
  themeListeners.add(listener);
  if(!themeObserver){themeObserver=new MutationObserver(()=>themeListeners.forEach(notify=>notify()));themeObserver.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});}
  return()=>{themeListeners.delete(listener);if(!themeListeners.size){themeObserver?.disconnect();themeObserver=undefined;}};
}
export function useResolvedTheme():ResolvedTheme {
  return useSyncExternalStore(subscribeTheme,()=>document.documentElement.dataset.theme==='light'?'light':'dark',()=> 'dark');
}
export function preference(value: string | null): ThemePreference { return value === "light" || value === "system" ? value : "dark"; }
export function resolveTheme(value: ThemePreference, darkSystem: boolean): ResolvedTheme { return value === "system" ? darkSystem ? "dark" : "light" : value; }
/** Select HeroUI's built-in theme and clear the former inline workbench palette. */
export function applyDocumentTheme(theme:ResolvedTheme,preference:ThemePreference,accent:ThemeAccent='blue'){
 const root=document.documentElement;
 root.dataset.theme=theme;root.dataset.themePreference=preference;
 root.classList.toggle('dark',theme==='dark');root.classList.toggle('light',theme==='light');
 for(const key of ['background','panel','foreground','muted','send','receive','success','warning','failure'])root.style.removeProperty(`--wb-${key}`);
 applyDocumentAccent(theme,accent);
}
export class ThemeController {
  private host:Pick<HostAdapter, "preference" | "setPreference">;
  private media:Pick<MediaQueryList, "matches" | "addEventListener" | "removeEventListener">;
  private render:(theme: ResolvedTheme, preference: ThemePreference, accent:ThemeAccent) => void;
  private value: ThemePreference = "dark";
  private accent:ThemeAccent='blue';
  private selected=false;
  private accentSelected=false;
  private destroyed = false;
  private changed = () => this.apply();
  constructor(host: Pick<HostAdapter, "preference" | "setPreference">, media: Pick<MediaQueryList, "matches" | "addEventListener" | "removeEventListener">, render: (theme: ResolvedTheme, preference: ThemePreference, accent:ThemeAccent) => void) {this.host=host;this.media=media;this.render=render;}
  async start() {
    this.media.addEventListener("change", this.changed);
    const [theme,accent]=await Promise.all([this.host.preference(THEME_KEY).catch(()=>null),this.host.preference(ACCENT_KEY).catch(()=>null)]);
    if(!this.selected)this.value=preference(theme);
    if(!this.accentSelected)this.accent=accentPreference(accent);
    this.apply();
  }
  async select(value: ThemePreference) { this.selected=true;this.value = value; this.apply(); await this.host.setPreference(THEME_KEY, value); }
  async selectAccent(value:ThemeAccent){this.accentSelected=true;this.accent=value;this.apply();await this.host.setPreference(ACCENT_KEY,value);}
  stop() { this.destroyed = true; this.media.removeEventListener("change", this.changed); }
  private apply() { if (!this.destroyed) this.render(resolveTheme(this.value, this.media.matches), this.value,this.accent); }
}
/** Historical palette for the legacy Workbench; ProjectApp uses HeroUI tokens. */
export const semanticColors = {
  dark: { background: "#181a1f", panel: "#1c1f25", foreground: "#c4c9d2", muted: "#969eac", send: "#70c4d6", receive: "#b19bef", success: "#73c99a", warning: "#dfbb76", failure: "#ed91a2" },
  light: { background: "#fafbfc", panel: "#f1f3f7", foreground: "#303640", muted: "#626b7a", send: "#006579", receive: "#6944af", success: "#127044", warning: "#885500", failure: "#bd2348" },
};
