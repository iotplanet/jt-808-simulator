import { test } from "node:test";
import assert from "node:assert/strict";
import { ThemeController, semanticColors } from "../src/theme.ts";
test("theme persists locally, follows the system and ignores system changes in fixed mode", async () => {
  const store = new Map(); let callback; const media = { matches: false, addEventListener: (_, fn) => callback = fn, removeEventListener() {} }; let result;
  const host = { preference: async key => store.get(key) ?? null, setPreference: async (key, value) => store.set(key, value) };
  let controller = new ThemeController(host, media, (theme, preference) => result = { theme, preference }); await controller.start(); assert.equal(result.theme, "dark");
  await controller.select("system"); assert.equal(result.theme, "light"); media.matches = true; callback(); assert.equal(result.theme, "dark");
  await controller.select("light"); media.matches = true; callback(); assert.equal(result.theme, "light"); controller.stop();
  controller = new ThemeController(host, media, (theme, preference) => result = { theme, preference }); await controller.start(); assert.deepEqual(result, { theme: "light", preference: "light" }); controller.stop();
});
function luminance(hex) { return hex.match(/[0-9a-f]{2}/gi).map(value => parseInt(value, 16) / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4).reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0); }
test("legacy workbench semantic text colors exceed 4.5:1 on both page and panel surfaces", () => {
  for (const [theme, colors] of Object.entries(semanticColors)) for (const surface of ["background", "panel"]) for (const key of ["foreground", "muted", "send", "receive", "success", "warning", "failure"]) {
    const values = [luminance(colors[surface]), luminance(colors[key])].sort((a, b) => a - b); assert.ok((values[1] + 0.05) / (values[0] + 0.05) >= 4.5, `${theme} ${key} on ${surface}`);
  }
});
