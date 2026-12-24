import { describe, it, expect } from "vitest";
import { makeTheme, toPackFile } from "../../../../apps/builder/src/core/themeMake";
import { DEPTHS } from "../../../../apps/builder/src/core/themeFinish";
import { packContrastMore, packFile, parseThemePack, themePackCss } from "./themePack";
const reply = JSON.stringify({ name: "Ocean Dusk", radius: 1,
  light: { ground:"#f4f7fa", raised:"#ffffff", field:"#e8eef4", wash:"#e8eef4", hair:"#d5dee8", ink:"#1a2433", muted:"#4a5a70", faint:"#5c6b80", accent:"#0e6ba8", "on-accent":"#ffffff" },
  dark: { ground:"#0b1220", raised:"#111a2b", field:"#16213a", wash:"#16213a", hair:"#1f2b45", ink:"#e4ebf5", muted:"#a9b6c9", faint:"#8794aa", accent:"#5cc0ff", "on-accent":"#04121c" } });
const bad = JSON.stringify({ name: "Low", radius: 1,
  light: { ground:"#ffffff", raised:"#ffffff", ink:"#dddddd", muted:"#eeeeee", accent:"#ffff00", "on-accent":"#ffffff", hair:"#eeeeee" },
  dark: { ground:"#000000", raised:"#000000", ink:"#222222", muted:"#111111", accent:"#000033", "on-accent":"#000000", hair:"#111111" } });
function fake(text: string): any {
  return { complete: () => (async function* () { yield { type: "text", text }; yield { type: "done" }; })(), catalog: async () => ({ access: "ready" }) };
}
/** A repeatable run of numbers from 0 to 1. */
const dice = (seed: number) => () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };

describe("builder theme → shell parse", () => {
  for (const [label, text] of [["good", reply], ["unreadable (auto-fixed)", bad]] as const) {
    it(label, async () => {
      const r = await makeTheme({ model: fake(text) }, "an ocean at dusk");
      if (!r.ok) throw new Error(`make failed: ${r.error}`);
      const p = parseThemePack(toPackFile(r.theme));
      if (!p.ok) console.log(label, p.errors);
      expect(p.ok).toBe(true);
    });
  }

  it("takes whatever a model answers, in every depth and roundness, finish and all", async () => {
    // Colours at random, in the right half of the scale or not, with a foot and a chosen row that may not read: Mini must never have to refuse.
    const roll = dice(20261224), byte = (lo: number, hi: number) => Math.round(lo + roll() * (hi - lo)).toString(16).padStart(2, "0");
    const hex = (lo: number, hi: number) => `#${byte(lo, hi)}${byte(lo, hi)}${byte(lo, hi)}`;
    const mode = (dark: boolean) => { const s = () => (dark ? hex(0, 90) : hex(170, 255)), i = () => (dark ? hex(130, 255) : hex(0, 120));
      return { ground: s(), raised: s(), field: s(), wash: s(), hair: hex(0, 255), side: s(), side2: hex(0, 255), pick: hex(0, 255), ink: i(), muted: i(), faint: i(), accent: hex(0, 255), "on-accent": hex(0, 255) }; };
    for (let n = 0; n < 60; n++) {
      const theme = { name: `Roll ${n}`, radius: roll() * 2.4, depth: DEPTHS[n % DEPTHS.length], light: mode(false), dark: mode(true) };
      const r = await makeTheme({ model: { ...fake(JSON.stringify(theme)), complete: once(JSON.stringify(theme)) } }, "anything");
      if (!r.ok) throw new Error(r.error);
      const p = parseThemePack(toPackFile(r.theme));
      expect(p.ok ? [] : p.errors, JSON.stringify(theme)).toEqual([]);
      if (p.ok) expect(parseThemePack(packFile(p.pack)).ok).toBe(true); // and once more, as it is kept on the device
    }
  });

  it("has a finish: controls, a shaded side bar and a chosen row, all given back to Mini's own under Increase contrast", async () => {
    const r = await makeTheme({ model: fake(reply) }, "an ocean at dusk");
    if (!r.ok) throw new Error(r.error);
    const p = parseThemePack(toPackFile(r.theme));
    if (!p.ok) throw new Error(p.errors.join());
    const css = themePackCss(p.pack);
    expect(css).toMatch(/\.sidebar\{background:linear-gradient\(180deg,var\(--side\),var\(--x-side2\)\)\}/);
    expect(css).toMatch(/--c-row-sel-c:#[0-9a-f]{6}/);
    expect(css).toMatch(/\[data-contrast="more"\]\{[^}]*--c-row-sel-c:initial/);
    expect(packContrastMore(p.pack.dark, "dark").muted).toMatch(/^#/);
  });
});

/** Answers each design request with `text`, and stops at the picture, so a run of many themes draws none. */
function once(text: string) {
  return (messages: { content: unknown }[]) => (async function* () {
    if (messages.some((m) => Array.isArray(m.content))) { yield { type: "error", error: "no pictures" }; return; }
    yield { type: "text", text }; yield { type: "done" };
  })();
}
