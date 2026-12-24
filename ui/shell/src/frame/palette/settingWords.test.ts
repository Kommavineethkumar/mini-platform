import { describe, expect, it } from "vitest";
import type { PaletteItem } from "../../state/rank";
import { must } from "../../testSupport";
import type { PaletteGroup } from "./bar";
import { dndTyped } from "./dndTyped";
import { LOCKED_LINE, SETTING_GROUP_KEY, flips, placeSettings, settingItems, settingOf, settingVerb, typedSetting, type SettingEntry } from "./settingWords";

const base = { icon: "eye", at: { section: "appearance", row: "x" }, stored: { device: "x" }, about: "", set: () => {} };
const state = { dark: false, size: "default", clip: true, side: true };
const onOff = (on: () => boolean, shows = false) => ({
  value: () => (on() ? "on" : "off"), toggle: { on, turn: () => {}, ...(shows ? { shows } : {}) },
  options: () => [{ value: "on", label: shows ? "Shown" : "On", words: ["on"] }, { value: "off", label: shows ? "Hidden" : "Off", words: ["off"] }],
});
const ENTRIES: SettingEntry[] = [
  { ...base, ...onOff(() => state.dark), id: "command:toggleTheme", title: "Dark mode", names: ["theme"], options: () => [{ value: "on", label: "On", words: ["on", "dark"] }, { value: "off", label: "Off", words: ["off", "light"], alone: ["light mode"] }, { value: "system", label: "Match the system", words: ["system"] }] },
  { ...base, id: "command:setting.size", title: "Text size", names: ["font size"], value: () => state.size, options: () => [{ value: "default", label: "Default" }, { value: "large", label: "Large", words: ["big"] }, { value: "larger", label: "Larger" }] },
  { ...base, id: "command:setting.accent", title: "Accent colour", names: ["accent", "accent color"], value: () => "green", options: () => [{ value: "green", label: "Green" }, { value: "grey", label: "Graphite", words: ["grey"] }] },
  { ...base, ...onOff(() => state.clip), id: "command:setting.clip", title: "Keep clipboard history", names: ["clipboard history"], loses: true },
  { ...base, ...onOff(() => state.side, true), id: "command:toggleSidebar", title: "Sidebar", names: [], mainOnly: true },
  { ...base, id: "command:setting.dnd", title: "Do Not Disturb", names: ["dnd"], value: () => "off", options: () => [{ value: "off", label: "Off", words: ["off"] }, { value: "on", label: "Until I turn it off", words: ["on"] }], typed: dndTyped },
];
const SIZE = must(ENTRIES[1]);
const NOW = new Date(2026, 5, 10, 14, 0).getTime();
const read = (q: string) => { const t = typedSetting(q, ENTRIES, NOW); return t && `${t.entry.title} = ${t.option?.label ?? "?"}`; };

describe("a typed setting", () => {
  it.each([
    ["dark mode on", "Dark mode = On"], ["Turn on dark mode", "Dark mode = On"], ["turn dark mode off", "Dark mode = Off"], ["theme: dark", "Dark mode = On"], ["light mode", "Dark mode = Off"], ["use light mode", "Dark mode = Off"],
    ["set the theme to system", "Dark mode = Match the system"], ["text size large", "Text size = Large"], ["font size to big", "Text size = Large"], ["accent green", "Accent colour = Green"], ["green accent", "Accent colour = Green"],
    ["accent color gre", "Accent colour = ?"], ["accent gra", "Accent colour = Graphite"], ["accent colour graphite", "Accent colour = Graphite"], ["hide the sidebar", "Sidebar = Hidden"], ["disable clipboard history", "Keep clipboard history = Off"],
    ["dnd 30 min", "Do Not Disturb = 30 minutes"], ["do not disturb for 1 hour", "Do Not Disturb = 1 hour"], ["do not disturb off", "Do Not Disturb = Off"],
  ])("%s", (q, says) => expect(read(q)).toBe(says));

  it("is not made of a search that only holds a setting's name", () => {
    for (const q of ["dark mode", "theme pack", "sidebar layout notes", "text size of the poster", "accent on the wrong word", "hide clipboard history", "turn on the lights", "do not disturb the cat", "on", ""]) expect(read(q), q).toBeNull();
  });

  it("keeps naming the setting while its value is being typed", () => {
    for (const q of ["text size l", "text size to", "dnd 30 mi", "dnd for", "accent g"]) expect(read(q), q).toMatch(/= \?$/);
  });
});

describe("how long Do Not Disturb is asked for", () => {
  const label = (s: string) => { const o = dndTyped(s, NOW); return o && o !== "more" ? o.label : o; };
  it.each([
    ["30", "30 minutes"], ["45m", "45 minutes"], ["1h30", "1 hour 30 minutes"], ["1 hour and 15 minutes", "1 hour 15 minutes"], ["1.5 hours", "1 hour 30 minutes"], ["half an hour", "30 minutes"], ["an hour", "1 hour"], ["for 2 hours", "2 hours"],
  ])("%s", (s, says) => expect(label(s)).toBe(says));
  it("takes a clock time as the next one", () => {
    const at = (s: string) => { const o = dndTyped(s, NOW); return o && o !== "more" ? new Date(Number(o.value.slice("until:".length))).toString() : o; };
    expect(at("until 6pm")).toBe(new Date(2026, 5, 10, 18, 0).toString());
    expect(at("until 6")).toBe(new Date(2026, 5, 10, 18, 0).toString());
    expect(at("until 9:30 am")).toBe(new Date(2026, 5, 11, 9, 30).toString());
    expect(at("until 18:15")).toBe(new Date(2026, 5, 10, 18, 15).toString());
  });
  it("does not make up a time", () => {
    for (const s of ["0", "30 potatoes", "3 days", "48 hours", "until 25:00", "until 13pm", "the cat"]) expect(label(s), s).toBeNull();
    for (const s of ["for", "an", "half an", "until", "1 ho"]) expect(label(s), s).toBe("more");
  });
});

const rows = (q = "", main = true) => settingItems(ENTRIES, { main }, q, NOW);
const row = (id: string, q = "", main = true) => must(rows(q, main).find((i) => i.id === id), id);
const data = (it: PaletteItem) => must(settingOf(it));

describe("a setting's row", () => {
  it("says the present value, and what Return does with it", () => {
    expect(row("command:toggleTheme").sub).toBe("Off");
    expect(settingVerb(data(row("command:toggleTheme")))).toBe("turn on");
    expect(row("command:setting.size").sub).toBe("Default");
    expect(settingVerb(data(row("command:setting.size")))).toBe("choose");
    expect(settingVerb(data(row("command:toggleSidebar")))).toBe("hide");
  });
  it("carries the typed value under the same id, so there is one row for one setting", () => {
    const all = rows("text size large");
    expect(all.filter((i) => i.id === "command:setting.size")).toHaveLength(1);
    expect(row("command:setting.size", "text size large")).toMatchObject({ title: "Text size: Large", sub: "Now: Default" });
    expect(row("command:setting.size", "text size default").sub).toBe("In use now");
  });
  it("does not flip off what throws something away", () => {
    expect(flips(data(row("command:setting.clip")))).toBe(false);
    state.clip = false;
    expect(flips(data(row("command:setting.clip")))).toBe(true);
    state.clip = true;
  });
  it("opens Settings when the organisation chose it, when it is not read yet, and from another window", () => {
    const of = (e: Partial<SettingEntry>) => must(settingItems([{ ...SIZE, ...e }], { main: true }, "text size large", NOW)[0]);
    expect(of({ locked: () => true }).sub).toBe(LOCKED_LINE);
    for (const it of [of({ locked: () => true }), of({ value: () => null }), row("command:toggleSidebar", "sidebar off", false)]) {
      expect(settingOf(it)).toMatchObject({ opens: true, route: "settings/appearance", row: "x" });
      expect(data(it).option).toBeUndefined();
      expect(settingVerb(data(it))).toBe("open");
    }
  });
  it("is left out where Settings has no such row", () => {
    expect(settingItems([{ ...SIZE, here: () => false }], { main: true }, "", NOW)).toEqual([]);
  });
});

describe("where the settings stand", () => {
  const g = (kind: PaletteItem["kind"], ...titles: string[]): PaletteGroup => ({ kind, title: kind, items: titles.map((t) => ({ id: `${kind}:${t}`, kind, title: t })) });
  const settings = (q: string): PaletteGroup => ({ kind: "setting", title: "Settings", items: [{ id: "page:settings/appearance", kind: "setting", title: "Settings · Appearance" }, ...rows(q)] });
  const placed = (q: string, before: PaletteGroup[], after: PaletteGroup[] = [], all = true) => placeSettings([...before, settings(q), ...after], q, { all });
  const ids = (gs: PaletteGroup[]) => gs.map((x) => x.key ?? x.kind);
  const mine = (gs: PaletteGroup[]) => gs.find((x) => x.key === SETTING_GROUP_KEY)?.items.map((i) => i.title) ?? [];

  it("lead when the words name one, but not over a thing called exactly that", () => {
    expect(ids(placed("dark mode", [g("action", "Something dark")]))).toEqual([SETTING_GROUP_KEY, "action", "setting"]);
    expect(ids(placed("sidebar", [g("app", "Sidebar"), g("view", "Other")]))).toEqual(["app", SETTING_GROUP_KEY, "view", "setting"]);
    expect(ids(placed("text size large", [g("calc", "4"), g("action", "Large text")]))).toEqual(["calc", SETTING_GROUP_KEY, "action", "setting"]);
  });
  it("come after what is named as well by a few letters", () => {
    expect(ids(placed("text", [g("app", "Text editor")]))).toEqual(["app", SETTING_GROUP_KEY, "setting"]);
  });
  it("leave out what is hardly named, and everything for one or two letters", () => {
    expect(mine(placed("dark mode", []))).toEqual(["Dark mode"]);
    expect(mine(placed("si", []))).toEqual([]);
    expect(mine(placed("zebra", []))).toEqual([]);
  });
  it("follow the Settings pages with nothing typed", () => {
    const gs = placed("", [], [], false);
    expect(ids(gs)).toEqual(["setting", SETTING_GROUP_KEY]);
    expect(mine(gs)).toHaveLength(ENTRIES.length);
  });
  it("leave a pinned or aliased row where it is", () => {
    const pinned: PaletteGroup = { kind: "setting", key: "bar:pinned", title: "Pinned", items: [row("command:setting.dnd")] };
    expect(placeSettings([pinned], "", {})).toEqual([pinned]);
  });
});
