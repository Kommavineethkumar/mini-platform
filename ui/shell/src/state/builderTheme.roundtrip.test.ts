import { describe, it, expect } from "vitest";
import { makeTheme, toPackFile } from "../../../../apps/builder/src/core/themeMake";
import { parseThemePack } from "./themePack";
const reply = JSON.stringify({ name: "Ocean Dusk", radius: 1,
  light: { ground:"#f4f7fa", raised:"#ffffff", field:"#e8eef4", wash:"#e8eef4", hair:"#d5dee8", ink:"#1a2433", muted:"#4a5a70", faint:"#5c6b80", accent:"#0e6ba8", "on-accent":"#ffffff" },
  dark: { ground:"#0b1220", raised:"#111a2b", field:"#16213a", wash:"#16213a", hair:"#1f2b45", ink:"#e4ebf5", muted:"#a9b6c9", faint:"#8794aa", accent:"#5cc0ff", "on-accent":"#04121c" } });
const bad = JSON.stringify({ name: "Low", radius: 1,
  light: { ground:"#ffffff", raised:"#ffffff", ink:"#dddddd", muted:"#eeeeee", accent:"#ffff00", "on-accent":"#ffffff", hair:"#eeeeee" },
  dark: { ground:"#000000", raised:"#000000", ink:"#222222", muted:"#111111", accent:"#000033", "on-accent":"#000000", hair:"#111111" } });
function fake(text: string): any {
  return { complete: () => (async function* () { yield { type: "text", text }; yield { type: "done" }; })(), catalog: async () => ({ access: "ready" }) };
}
describe("builder theme → shell parse", () => {
  for (const [label, text] of [["good", reply], ["unreadable (auto-fixed)", bad]] as const) {
    it(label, async () => {
      const r = await makeTheme({ model: fake(text) }, "an ocean at dusk");
      if (!r.ok) throw new Error("make failed: " + r.error);
      const p = parseThemePack(toPackFile(r.theme));
      if (!p.ok) console.log(label, p.errors);
      expect(p.ok).toBe(true);
    });
  }
});
