// The toolbar contract and its pure model (sdk/types/toolbar.ts): validation of what an app sends, the person's choices, the width tiers,
// what fits beside the island, and which view owns the band (docs/design/browser-chrome-in-topbar.md).
import { describe, expect, it } from "vitest";
import {
  BTN, PILL_ICON_ONLY, TOOLBAR_LIMITS, bandOwner, chromeTier, fitBand, hasToolbarChoices, moveItem, normalizeToolbarStored, parseSuggestions, parseToolbarState, placeItems, setPlacement,
  type ToolbarItem,
} from "@mini/types/toolbar";

function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
const item = (id: string, d: ToolbarItem["default"] = "menu", extra: Partial<ToolbarItem> = {}): ToolbarItem => ({ id, title: id, icon: "star", default: d, ...extra });
const ITEMS = [item("bookmark", "band"), item("reader", "menu"), item("zoom", "band", { live: false, text: "125%" }), item("downloads", "menu")];

describe("parseToolbarState", () => {
  it("keeps a capped title and a plain colour; drops anything else", () => {
    const base = { v: 1, url: "https://a.test/", text: "a.test", security: "secure", items: [], menu: [] };
    const s = must(parseToolbarState({ ...base, title: `  ${"t".repeat(500)}`, color: "#1a2b3c" }));
    expect(s.title).toHaveLength(TOOLBAR_LIMITS.text);
    expect(s.color).toBe("#1a2b3c");
    expect(must(parseToolbarState({ ...base, color: "rgb(10, 20, 30)" })).color).toBe("rgb(10, 20, 30)");
    expect(must(parseToolbarState({ ...base, color: "hsl(210 40% 50% / 0.5)" })).color).toBe("hsl(210 40% 50% / 0.5)");
    for (const bad of ["red", "url(https://x.test/a)", "var(--ink)", "#12", "rgb(0,0,0); x:y", "#".padEnd(TOOLBAR_LIMITS.color + 2, "f"), 7, null]) {
      expect(must(parseToolbarState({ ...base, color: bad })).color).toBeUndefined();
    }
    const none = must(parseToolbarState({ ...base, title: "   " }));
    expect(none.title).toBeUndefined();
    expect("color" in none).toBe(false);
  });
  const ok = { v: 1, url: "https://a.test/x", text: "a.test", security: "secure", web: true, private: false, agent: false, canBack: true, canForward: false, loading: false, tabs: 3, items: [], menu: [] };

  it("accepts a well-formed state and keeps only what it knows", () => {
    const s = must(parseToolbarState({ ...ok, evil: "x", engine: "Chromium" }));
    expect(s.url).toBe("https://a.test/x");
    expect(s.canForward).toBe(false);
    expect(s.engine).toBe("Chromium");
    expect("evil" in s).toBe(false);
  });
  it("rejects anything that is not version 1", () => {
    expect(parseToolbarState(null)).toBeNull();
    expect(parseToolbarState("x")).toBeNull();
    expect(parseToolbarState({ ...ok, v: 2 })).toBeNull();
  });
  it("caps lengths and counts, and turns unknown security into none", () => {
    const many = Array.from({ length: 60 }, (_, i) => item(`i${i}`));
    const s = must(parseToolbarState({ ...ok, url: "u".repeat(5000), security: "bogus", tabs: 1e9, items: many }));
    expect(s.url.length).toBe(TOOLBAR_LIMITS.url);
    expect(s.security).toBe("none");
    expect(s.tabs).toBe(9999);
    expect(s.items.length).toBe(TOOLBAR_LIMITS.items);
  });
  it("drops items and entries without an id, a title or a valid placement, and duplicate ids", () => {
    const s = must(parseToolbarState({ ...ok, items: [item("a"), item("a"), { id: "b", title: "B", icon: "x", default: "nowhere" }, { id: "c bad", title: "C", icon: "x", default: "band" }, { title: "no id", icon: "x", default: "band" }],
      menu: [{ id: "m1", label: "One" }, { id: "m2" }, { id: "s", kind: "sep" }, { id: "bad id", label: "x" }] }));
    expect(s.items.map((i) => i.id)).toEqual(["a"]);
    expect(s.menu.map((m) => m.id)).toEqual(["m1", "s"]);
  });
  it("treats back and forward as allowed unless the app says no", () => {
    const s = must(parseToolbarState({ ...ok, canBack: undefined, canForward: undefined }));
    expect(s.canBack && s.canForward).toBe(true);
  });
  it("keeps what Reload is on this page (Look again): its own id, a label, a tooltip and the dot", () => {
    const s = must(parseToolbarState({ ...ok, reload: { id: "lookAgain", label: "Look again", title: "Look again (⌘R)", dot: true, evil: 1 } }));
    expect(s.reload).toEqual({ id: "lookAgain", label: "Look again", title: "Look again (⌘R)", dot: true });
    expect(must(parseToolbarState({ ...ok, reload: { id: "lookAgain", label: "Look again", dot: "yes" } })).reload).toEqual({ id: "lookAgain", label: "Look again" });
  });
  it("an old app sends no reload, so the band keeps plain Reload; a malformed one is dropped, never guessed", () => {
    expect("reload" in must(parseToolbarState(ok))).toBe(false);
    for (const reload of [null, "lookAgain", { label: "No id" }, { id: "look again", label: "Bad id" }, { id: "lookAgain" }, { id: "lookAgain", label: "  " }])
      expect(must(parseToolbarState({ ...ok, reload })).reload, JSON.stringify(reload)).toBeUndefined();
  });
  it("Reload can't be turned into one of the band's own presses", () => {
    for (const id of ["back", "forward", "reload", "stop"]) expect(must(parseToolbarState({ ...ok, reload: { id, label: "Look again" } })).reload, id).toBeUndefined();
  });
  it("caps the label and tooltip", () => {
    const s = must(parseToolbarState({ ...ok, reload: { id: "lookAgain", label: "l".repeat(900), title: "t".repeat(900) } }));
    expect([must(s.reload).label.length, must(must(s.reload).title).length]).toEqual([TOOLBAR_LIMITS.text, TOOLBAR_LIMITS.text]);
  });
  // Engine as a lens: one more optional field, read the way `changes` is.
  const LENS = { id: "engine", kind: "chromium", name: "Chromium", label: "Engine lens: Chromium. You chose it in Settings." };
  it("keeps the lens: its own id, one of the three kinds, the name, the sentence and whether the site remembers it", () => {
    expect(must(parseToolbarState({ ...ok, lens: { ...LENS, site: true, evil: 1 } })).lens).toEqual({ ...LENS, site: true });
    expect(must(parseToolbarState({ ...ok, lens: { ...LENS, site: "yes" } })).lens).toEqual(LENS);
    expect(must(must(parseToolbarState({ ...ok, lens: { ...LENS, label: "l".repeat(900) } })).lens).label.length).toBe(TOOLBAR_LIMITS.text);
  });
  it("drops a lens it cannot draw honestly, and keeps the rest of the state", () => {
    for (const bad of [{ ...LENS, kind: "gecko" }, { ...LENS, kind: 1 }, { ...LENS, name: " " }, { ...LENS, label: "" }, { ...LENS, id: "reload" }, { ...LENS, id: "no spaces" }, "chromium", null]) {
      const s = must(parseToolbarState({ ...ok, lens: bad }));
      expect(s.lens, JSON.stringify(bad)).toBeUndefined();
      expect(s.url).toBe(ok.url);
    }
  });
  // Look again's change chip: one more optional field, read the way `reload` is.
  const CH = { id: "lookAgainChanges", label: "Changed since Tue: 2 paragraphs added, 1 removed", count: 3 };
  it("keeps the change chip: its own id, the sentence, the count and whether its panel is open", () => {
    expect(must(parseToolbarState({ ...ok, changes: { ...CH, open: true, evil: 1 } })).changes).toEqual({ ...CH, open: true });
    expect(must(parseToolbarState({ ...ok, changes: { ...CH, open: "yes" } })).changes).toEqual(CH);
    expect(must(must(parseToolbarState({ ...ok, changes: { ...CH, count: 2.6 } })).changes).count).toBe(3);
    expect(must(must(parseToolbarState({ ...ok, changes: { ...CH, count: 1e9 } })).changes).count).toBe(9999);
  });
  it("an old app sends no changes, so the band draws no chip; a malformed one is dropped, never guessed", () => {
    expect("changes" in must(parseToolbarState(ok))).toBe(false);
    for (const changes of [null, "lookAgainChanges", { label: "x", count: 1 }, { ...CH, id: "bad id" }, { ...CH, label: " " }, { ...CH, count: 0 }, { ...CH, count: -2 }, { ...CH, count: "3" }, { ...CH, count: Number.NaN }, { id: CH.id, label: CH.label }])
      expect(must(parseToolbarState({ ...ok, changes })).changes, JSON.stringify(changes)).toBeUndefined();
    for (const id of ["back", "forward", "reload", "stop"]) expect(must(parseToolbarState({ ...ok, changes: { ...CH, id } })).changes, id).toBeUndefined();
    expect(must(must(parseToolbarState({ ...ok, changes: { ...CH, label: "l".repeat(900) } })).changes).label.length).toBe(TOOLBAR_LIMITS.text);
  });
});

describe("parseSuggestions", () => {
  it("keeps well-formed rows, at most the limit", () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({ kind: "history", title: `t${i}`, url: `https://a.test/${i}`, label: "History", complete: "x" }));
    expect(parseSuggestions({ rows }).length).toBe(TOOLBAR_LIMITS.suggestions);
    expect(parseSuggestions({ rows: [{ kind: "tab" }, 5, null, { kind: "tab", title: "T", url: "u", label: "Open tab", tabId: "t1", top: true }] })).toEqual([{ kind: "tab", title: "T", url: "u", label: "Open tab", top: true, tabId: "t1" }]);
    expect(parseSuggestions(null)).toEqual([]);
  });

  it("keeps a row's note when it has words, and drops one that does not", () => {
    const row = { kind: "history", title: "T", url: "u", label: "History" };
    expect(parseSuggestions({ rows: [{ ...row, note: { text: "2 changes since Tue", title: "Changed since Tue: 2 paragraphs added." } }] })[0]?.note).toEqual({ text: "2 changes since Tue", title: "Changed since Tue: 2 paragraphs added." });
    expect(parseSuggestions({ rows: [{ ...row, note: { text: "1 change since 09:41" } }] })[0]?.note).toEqual({ text: "1 change since 09:41", title: "1 change since 09:41" });
    for (const note of [{ text: "" }, { title: "only a title" }, "2 changes", 2, null]) expect("note" in (parseSuggestions({ rows: [{ ...row, note }] })[0] ?? {})).toBe(false);
    expect(parseSuggestions({ rows: [{ ...row, note: { text: "x".repeat(200) } }] })[0]?.note?.text).toHaveLength(40);
  });

  it("keeps which row a plain Enter opens: one row at most, and only a real true", () => {
    const row = { kind: "history", title: "T", url: "u", label: "History" };
    expect(parseSuggestions({ rows: [{ ...row, enter: true }, { ...row, enter: true }, row] }).map((r) => r.enter)).toEqual([true, undefined, undefined]);
    expect(parseSuggestions({ rows: [{ ...row, enter: "yes" }, { ...row, enter: 1 }] }).some((r) => "enter" in r)).toBe(false);
  });
});

describe("the person's choices", () => {
  it("places items as the app declared until the person decides", () => {
    const p = placeItems(ITEMS, undefined);
    expect(p.band.map((i) => i.id)).toEqual(["bookmark"]); // zoom is band by default but not live
    expect(p.menu.map((i) => i.id)).toEqual(["reader", "downloads"]);
    expect(p.all.map((i) => i.id)).toEqual(["bookmark", "reader", "zoom", "downloads"]);
  });
  it("moves one to the band, the menu or nowhere; an item that is not live shows nowhere", () => {
    const s = setPlacement(ITEMS, undefined, "reader", "band");
    expect(placeItems(ITEMS, s).band.map((i) => i.id)).toEqual(["bookmark", "reader"]);
    const hidden = setPlacement(ITEMS, s, "bookmark", "hidden");
    const p = placeItems(ITEMS, hidden);
    expect(p.band.map((i) => i.id)).toEqual(["reader"]);
    expect(must(p.all.find((i) => i.id === "bookmark")).placement).toBe("hidden");
    const live = ITEMS.map((i) => (i.id === "zoom" ? { ...i, live: true } : i));
    expect(placeItems(live, undefined).band.map((i) => i.id)).toEqual(["bookmark", "zoom"]);
  });
  it("reorders, and a choice that equals the declaration is not stored (so Reset and 'no choice' are one thing)", () => {
    const moved = moveItem(ITEMS, undefined, "downloads", 0);
    expect(placeItems(ITEMS, moved).all.map((i) => i.id)).toEqual(["downloads", "bookmark", "reader", "zoom"]);
    expect(moveItem(ITEMS, moved, "downloads", 3)).toBeNull();
    expect(setPlacement(ITEMS, setPlacement(ITEMS, undefined, "reader", "band"), "reader", "menu")).toBeNull();
    expect(hasToolbarChoices(moved)).toBe(true);
    expect(hasToolbarChoices(null)).toBe(false);
  });
  it("a new item the app adds later shows where the app says, after the person's own order", () => {
    const stored = moveItem(ITEMS, undefined, "reader", 0);
    const more = [...ITEMS, item("find", "band")];
    const p = placeItems(more, stored);
    expect(p.all.map((i) => i.id)).toEqual(["reader", "bookmark", "zoom", "downloads", "find"]);
    expect(p.band.map((i) => i.id)).toEqual(["bookmark", "find"]);
  });
  it("reads stored values leniently", () => {
    expect(normalizeToolbarStored({ place: { a: "band", b: "bogus", "bad id": "menu" }, order: ["a", 3, "a", "b"] })).toEqual({ place: { a: "band" }, order: ["a", "b"] });
    expect(normalizeToolbarStored("x")).toEqual({});
  });
});

describe("chromeTier", () => {
  it("full from 1000, compact from 800, tight from 720, off below or with a finger", () => {
    expect(chromeTier(1440, false)).toBe("full");
    expect(chromeTier(1000, false)).toBe("full");
    expect(chromeTier(999, false)).toBe("compact");
    expect(chromeTier(800, false)).toBe("compact");
    expect(chromeTier(799, false)).toBe("tight");
    expect(chromeTier(720, false)).toBe("tight");
    expect(chromeTier(719, false)).toBe("off");
    expect(chromeTier(1440, true)).toBe("off");
  });
});

describe("fitBand", () => {
  const band = [item("bookmark", "band"), item("zoom", "band", { text: "125%" }), item("reader", "band")];
  it("gives a wide window everything: forward, a roomy pill, every item", () => {
    const f = fitBand({ tier: "full", leftRoom: 456, rightRoom: 290, band, tabChip: false });
    expect(f.forward).toBe(true);
    expect(f.pill).toBeGreaterThanOrEqual(300);
    expect(f.shown.map((i) => i.id)).toEqual(["bookmark", "zoom", "reader"]);
    expect(f.overflow).toEqual([]);
  });
  it("keeps the pill within its bounds", () => {
    expect(fitBand({ tier: "full", leftRoom: 2000, rightRoom: 500, band, tabChip: false }).pill).toBe(380);
  });
  it("drops items from the right end into the menu when the right side is tight, always leaving room for More", () => {
    const f = fitBand({ tier: "full", leftRoom: 456, rightRoom: BTN * 2 + 8, band, tabChip: false });
    expect(f.shown.map((i) => i.id)).toEqual(["bookmark"]);
    expect(f.overflow.map((i) => i.id)).toEqual(["zoom", "reader"]);
  });
  it("makes room for the tab chip first", () => {
    const withChip = fitBand({ tier: "full", leftRoom: 456, rightRoom: 120, band, tabChip: true });
    const without = fitBand({ tier: "full", leftRoom: 456, rightRoom: 120, band, tabChip: false });
    expect(withChip.shown.length).toBeLessThan(without.shown.length);
  });
  it("gives up Forward before the pill's text, and the text before the pill itself", () => {
    const tight = fitBand({ tier: "full", leftRoom: 90 + 130 + 8 - 10, rightRoom: 200, band, tabChip: false });
    expect(tight.forward).toBe(false);
    const tiny = fitBand({ tier: "compact", leftRoom: 80, rightRoom: 200, band, tabChip: false });
    expect(tiny.forward).toBe(false);
    expect(tiny.pill).toBe(PILL_ICON_ONLY);
  });
  it("BRW-04: under 1000 px (compact) the page items fold into More however much room is left; from 1000 they show", () => {
    const narrow = fitBand({ tier: "compact", leftRoom: 600, rightRoom: 2000, band, tabChip: false });
    expect(narrow.shown).toEqual([]);
    expect(narrow.overflow.map((i) => i.id)).toEqual(["bookmark", "zoom", "reader"]);
    expect(fitBand({ tier: chromeTier(999, false) as "compact", leftRoom: 600, rightRoom: 2000, band, tabChip: false }).shown).toEqual([]);
    expect(fitBand({ tier: chromeTier(1000, false) as "full", leftRoom: 600, rightRoom: 2000, band, tabChip: false }).shown.map((i) => i.id)).toEqual(["bookmark", "zoom", "reader"]);
  });
  it("only the full tier has a Forward button; the tight tier keeps only More", () => {
    expect(fitBand({ tier: "compact", leftRoom: 600, rightRoom: 300, band, tabChip: true }).forward).toBe(false);
    const t = fitBand({ tier: "tight", leftRoom: 600, rightRoom: 300, band, tabChip: true });
    expect(t.shown).toEqual([]);
    expect(t.overflow.length).toBe(3);
  });
  it("matches the design's table: at 1280 with the full sidebar and a resting island there is a usable pill", () => {
    // band 1028, island at rest ~200: half = 1028/2 - 100 - 12 = 402; left offset ~44 → ~358 left room
    const f = fitBand({ tier: "full", leftRoom: 358, rightRoom: 215, band, tabChip: false });
    expect(f.pill).toBeGreaterThanOrEqual(180);
  });
});

describe("bandOwner", () => {
  const cols = (...a: [string, boolean][]) => a.map(([id, hasState]) => ({ id, hasState }));
  it("alone on the stage: that view, if it published a toolbar", () => {
    expect(bandOwner(cols(["b1", true]), "b1", null, true)).toBe("b1");
    expect(bandOwner(cols(["b1", false]), "b1", null, true)).toBeNull();
    expect(bandOwner(cols(["b1", true]), null, null, false)).toBe("b1"); // the setting is for several panes only
  });
  it("several panes: the focused Browser, else the one that had the band, else the first", () => {
    const c = cols(["b1", true], ["agent", false], ["b2", true]);
    expect(bandOwner(c, "b2", "b1", true)).toBe("b2");
    expect(bandOwner(c, "agent", "b2", true)).toBe("b2"); // focus on the Agent pane does not hand the band back
    expect(bandOwner(c, "agent", null, true)).toBe("b1");
    expect(bandOwner(c, "agent", "gone", true)).toBe("b1");
  });
  it("several panes with the setting off: none", () => {
    expect(bandOwner(cols(["b1", true], ["b2", true]), "b1", "b1", false)).toBeNull();
  });
  it("no Browser among several panes: none", () => {
    expect(bandOwner(cols(["a", false], ["b", false]), "a", null, true)).toBeNull();
  });
});
