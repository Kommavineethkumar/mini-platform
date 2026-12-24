// The shell's frame, its packs and styles.css keep their text readable and say their states without colour alone.
// The first check is the shared one (kit testing/readableText.ts), over the files this folder owns; the rest hold the rules
// that carry a state in forced colours (fills and shadows are dropped there) and with motion stilled.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio, parseColor } from "@mini/kit";
import { unreadable, unreadableIn } from "../../../kit/src/testing/readableText";

const css = (file: string) => readFileSync(join(__dirname, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
/** Drawn marks and icon-only keys: 3:1 is their floor (WCAG 1.4.11), and the accent keeps it on every pack (state/themePack.ts systemAccentBound). */
const ICONS: Record<string, string> = {
  ':root[data-frame="dial"] .dl[data-open] .dl-hub': "the hub's app icon",
  ':root[data-frame="dial"] .dl-b[aria-current="true"]': "an app icon on the arc",
  ':root[data-frame="dial"] .dl-side[aria-current="true"]': "the pane's app icon",
  ':root[data-frame="dial"] .dl-ib[aria-pressed="true"]': "a tool's icon",
  ':root[data-frame="wall"] .wall-ib[aria-pressed="true"]': "a tool's icon",
  ':root[data-frame="wall"] .wall-hit[aria-current="true"] .wall-hint': "the current row is white paper in both schemes: 8:1",
  ".rhand": "the phone's cursor; its label has its own ink",
};

/** The bodies of every `@media (<query>)` block in a sheet, joined. */
function media(source: string, query: string): string {
  let out = "";
  for (let at = source.indexOf(`@media (${query})`); at >= 0; at = source.indexOf(`@media (${query})`, at + 1)) {
    let depth = 0, i = source.indexOf("{", at);
    const open = i;
    for (; i < source.length; i++) { if (source[i] === "{") depth++; else if (source[i] === "}" && --depth === 0) break; }
    out += source.slice(open + 1, i);
  }
  return out;
}

describe("text in the frame and its packs", () => {
  it("is 4.5:1 or more by its own rule, light and dark", () => {
    const frame = unreadable(__dirname, ICONS).filter((u) => !/^(?:sidebar|tideLine)/.test(u));
    const sheet = unreadableIn(readFileSync(join(__dirname, "../styles.css"), "utf8"), "styles.css").map((u) => `${u.at} ${u.selector} (${u.why})`);
    expect([...frame, ...sheet]).toEqual([]);
  });
  it("Poster's placeholder reads on all twelve colour pairs", () => {
    const pack = JSON.parse(readFileSync(join(__dirname, "../themes/poster/theme.json"), "utf8")) as { theme: { tokens: Record<"light" | "dark", Record<string, string>> } };
    const opacity = Number(/\.bb-t\.ph \{ opacity: ([\d.]+)/.exec(css("frames/poster/poster.css"))?.[1]);
    for (const mode of ["light", "dark"] as const) for (let n = 1; n <= 6; n++) {
      const t = pack.theme.tokens[mode], ground = t[`x-c${n}`] ?? "", ink = parseColor(t[`x-k${n}`] ?? "");
      if (!ink) throw new Error(`no ink ${mode} ${n}`);
      expect(contrastRatio(`rgba(${ink.rgb.map((v) => Math.round(v * 255)).join(",")},${opacity})`, ground), `${mode} ${n}`).toBeGreaterThanOrEqual(4.5);
    }
  });
  it("Poster's working block runs along the bar's foot, clear of the words in its own colour", () => {
    const rule = /\.po-work i \{([^}]*)\}/.exec(css("frames/poster/poster.css"))?.[1] ?? "";
    expect(rule).toMatch(/inset: auto auto 0 0/); expect(rule).toMatch(/height: 8px/);
  });
});

describe("a state in forced colours keeps a system mark", () => {
  const ON: [string, string[]][] = [
    ["frames/poster/poster.css", ['.po-ib[aria-pressed="true"]', ".po-band[data-focus]"]],
    ["frames/wall/wall.css", ['.wall-ib[aria-pressed="true"]', ".wall-app[data-new]", ".wall-head:not([data-aside]"]],
    ["frames/dial/dial.css", ['.dl-ib[aria-pressed="true"]', '.dl-b[data-st="new"]', '.dl-b[data-st="working"]']],
    ["frames/tint/tint.css", ['.tint-ib[aria-pressed="true"]', ".tint-tile[data-st]", '.tint-hit[aria-current="true"] :is(.tint-ic, .tint-hint)']],
    ["frames/sheet/sheet.css", ['.mt-key[aria-pressed="true"]', '.mt-st[data-s="new"]', ".mt-app[data-open]"]],
    ["frames/island/island.css", ['.is-ib[aria-pressed="true"]', '.is-pl[data-st="new"]', ".is-tag .is-dot"]],
    ["frames/leaf/leaf.css", ['.leaf-ib[aria-pressed="true"]']],
    ["frames/ruler/ruler.css", ['.ruler-ib[aria-pressed="true"]']],
    ["frames/lamp/lamp.css", ['.lamp-ib[aria-pressed="true"]']],
    ["../styles.css", [".onb-app.on", ".lib-card.sel", '.kind-chip[aria-pressed="true"]', '.set-hit[aria-selected="true"]']],
    ["../sidebar.css", [".sb-item.sel", ".sb-pin:is(.sel", ".app-btn:is([aria-pressed"]],
    ["sidebar/thread.css", ['.th-cell[aria-pressed="true"]']],
    ["sidebar/inbox-sites.css", ['.sb-inbox-tabs button[aria-pressed="true"]', ".sb-inbox-row.sel"]],
    ["sidebar/rooms.css", ['.rm-cell[aria-pressed="true"]']],
    ["sidebar/lanes.css", [".rm-chip.sel"]],
    ["sidebar/journal.css", ['.jr-tgl[aria-pressed="true"]']],
    ["sidebar/tape.css", ['.tp-frame[aria-pressed="true"]']],
    ["../pages/map/map.css", ['.map-frame[aria-current="true"]']],
    ["../pages/activity/activity.css", ['.act-top button[aria-pressed="true"]']],
    ["../pages/reminders/reminders.css", ['.rem-days button[aria-pressed="true"]']],
    ["../pages/menubar/menubar.css", [".mb-mode[data-on]", ".mb-tile[data-on]"]],
    ["picker/picker.css", ['.lp-act[aria-selected="true"]']],
    ["picker/sort.css", [".lsort-row[aria-current]"]],
    ["contactPick.css", ['.cp-row[aria-selected="true"]']],
    ["rehearse.css", ['.rh-step[aria-current="step"]']],
    ["browserBand.css", [".bb-btn.on", ".bb-tab-scope"]],
    ["commons.css", [".cm-seg-btn"]],
    ["glide.css", [".gl-card.sel", ".gl-tile.sel", ".gl-map-card.sel"]],
    ["intents.css", [".ic-row.sel"]],
    ["magnet.css", [".rsw-row"]],
    ["phoneShell.css", [".ph-card[aria-current"]],
    ["tabletRooms.css", [".tr-card[aria-current"]],
    ["recallClue.css", [".rcl-chip[aria-pressed", ".rcl-opt[aria-selected"]],
    ["layoutEdit/layoutEdit.css", [".ed-seg button[aria-pressed", ".ed-tog button[aria-pressed", ".ed-pop button[aria-checked", '.cb[aria-checked="true"]']],
  ];
  it.each(ON)("%s", (file, selectors) => {
    const forced = media(css(file), "forced-colors: active");
    for (const s of selectors) expect(forced, s).toContain(s);
  });
});

describe("a still working mark keeps its own shape", () => {
  it.each([["frames/wall/wall.css", /stroke-dasharray/g], ["frames/dial/dial.css", /inset 0 0 0 var\(--bw-strong\) var\(--sys-accent\)/g]] as const)("%s, by the setting and by the system", (file, mark) => {
    const source = css(file), system = media(source, "prefers-reduced-motion: reduce");
    expect(system.match(mark)?.length ?? 0).toBeGreaterThan(0);
    expect(source.match(mark)?.length).toBe(2 * (system.match(mark)?.length ?? 0));
  });
});
