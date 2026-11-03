import type { HostAdapter, ThemePreference } from "./contracts";
export type ResolvedTheme = "dark" | "light";
export const THEME_KEY = "theme";
export function preference(value: string | null): ThemePreference { return value === "light" || value === "system" ? value : "dark"; }
export function resolveTheme(value: ThemePreference, darkSystem: boolean): ResolvedTheme { return value === "system" ? darkSystem ? "dark" : "light" : value; }
export class ThemeController {
  private host:Pick<HostAdapter, "preference" | "setPreference">;
  private media:Pick<MediaQueryList, "matches" | "addEventListener" | "removeEventListener">;
  private render:(theme: ResolvedTheme, preference: ThemePreference) => void;
  private value: ThemePreference = "dark";
  private destroyed = false;
  private changed = () => this.apply();
  constructor(host: Pick<HostAdapter, "preference" | "setPreference">, media: Pick<MediaQueryList, "matches" | "addEventListener" | "removeEventListener">, render: (theme: ResolvedTheme, preference: ThemePreference) => void) {this.host=host;this.media=media;this.render=render;}
  async start() { this.media.addEventListener("change", this.changed); this.value = preference(await this.host.preference(THEME_KEY)); if (!this.destroyed) this.apply(); }
  async select(value: ThemePreference) { this.value = value; this.apply(); await this.host.setPreference(THEME_KEY, value); }
  stop() { this.destroyed = true; this.media.removeEventListener("change", this.changed); }
  private apply() { if (!this.destroyed) this.render(resolveTheme(this.value, this.media.matches), this.value); }
}
export const semanticColors = {
  dark: { background: "#1e1f22", panel: "#25262a", foreground: "#dfe1e5", muted: "#a1a3ab", send: "#6bcde4", receive: "#b4a1f5", success: "#67d9a0", warning: "#f0c66e", failure: "#fb91a1" },
  light: { background: "#ffffff", panel: "#f5f5f5", foreground: "#25262b", muted: "#60626b", send: "#006579", receive: "#6944af", success: "#127044", warning: "#885500", failure: "#bd2348" },
};
