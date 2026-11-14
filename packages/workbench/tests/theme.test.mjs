import { test } from "node:test";
import assert from "node:assert/strict";
import { ThemeController, semanticColors } from "../src/theme.ts";
import {ACCENT_KEY} from '../src/theme-palette.ts';
test("theme persists locally, follows the system and ignores system changes in fixed mode", async () => {
  const store = new Map(); let callback; const media = { matches: false, addEventListener: (_, fn) => callback = fn, removeEventListener() {} }; let result;
  const host = { preference: async key => store.get(key) ?? null, setPreference: async (key, value) => store.set(key, value) };
  let controller = new ThemeController(host, media, (theme, preference) => result = { theme, preference }); await controller.start(); assert.equal(result.theme, "dark");
  await controller.select("system"); assert.equal(result.theme, "light"); media.matches = true; callback(); assert.equal(result.theme, "dark");
  await controller.select("light"); media.matches = true; callback(); assert.equal(result.theme, "light"); controller.stop();
  controller = new ThemeController(host, media, (theme, preference) => result = { theme, preference }); await controller.start(); assert.deepEqual(result, { theme: "light", preference: "light" }); controller.stop();
});
test('accent persists independently of appearance and follows system mode without losing the choice',async()=>{
 const store=new Map();let changed,result;
 const media={matches:false,addEventListener:(_,fn)=>changed=fn,removeEventListener(){}};
 const host={preference:async key=>store.get(key)??null,setPreference:async(key,value)=>store.set(key,value)};
 const render=(theme,preference,accent)=>result={theme,preference,accent};
 let controller=new ThemeController(host,media,render);await controller.start();
 await controller.selectAccent('violet');await controller.select('system');
 assert.deepEqual(result,{theme:'light',preference:'system',accent:'violet'});
 media.matches=true;changed();assert.deepEqual(result,{theme:'dark',preference:'system',accent:'violet'});
 controller.stop();controller=new ThemeController(host,media,render);await controller.start();
 assert.deepEqual(result,{theme:'dark',preference:'system',accent:'violet'});
 await controller.selectAccent('blue');assert.equal(store.get(ACCENT_KEY),'blue');controller.stop();
});
test('late preferences cannot replace a new choice; unavailable storage falls back to the default',async()=>{
 const pending=new Map();let result;
 const media={matches:false,addEventListener(){},removeEventListener(){}};
 const controller=new ThemeController({preference:key=>new Promise(resolve=>pending.set(key,resolve)),setPreference:async()=>{}},media,(theme,preference,accent)=>result={theme,preference,accent});
 const starting=controller.start();await controller.select('light');await controller.selectAccent('rose');
 pending.get('theme')('dark');pending.get(ACCENT_KEY)('mint');await starting;
 assert.deepEqual(result,{theme:'light',preference:'light',accent:'rose'});controller.stop();
 const unavailable=new ThemeController({preference:async()=>{throw new Error('blocked');},setPreference:async()=>{throw new Error('full');}},media,(theme,preference,accent)=>result={theme,preference,accent});
 await unavailable.start();assert.equal(result.accent,'blue');
 await assert.rejects(unavailable.selectAccent('amber'));assert.equal(result.accent,'amber');unavailable.stop();
});
function luminance(hex) { return hex.match(/[0-9a-f]{2}/gi).map(value => parseInt(value, 16) / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4).reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0); }
test("legacy workbench semantic text colors exceed 4.5:1 on both page and panel surfaces", () => {
  for (const [theme, colors] of Object.entries(semanticColors)) for (const surface of ["background", "panel"]) for (const key of ["foreground", "muted", "send", "receive", "success", "warning", "failure"]) {
    const values = [luminance(colors[surface]), luminance(colors[key])].sort((a, b) => a - b); assert.ok((values[1] + 0.05) / (values[0] + 0.05) >= 4.5, `${theme} ${key} on ${surface}`);
  }
});
