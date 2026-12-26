import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { readProfile } from "../src/profiles";
import { readSettings } from "../src/settings";
import { contrast } from "../src/theme";
import { BUILT_IN } from "../src/themes/builtin";
import { EXPORTS, filledWords, nameOfFile, plainJson, readThemes, writeTheme } from "../src/themes/files";
import { COLOR_KEYS, freeName, isDark, issues, lifted, mendAll, readColor, readTheme, type Colors } from "../src/themes/model";
import { KNOWN_IDS, colorsOf, findThemes, galleryItems, picks, picksToSave, registry, shownTheme, xtermTheme } from "../src/themes/registry";

const harbour = BUILT_IN.find((t) => t.id === "harbour")!.colors;
const poor: Colors = { ...harbour, foreground: "#2a3c48", blue: "#0a2030", cursor: "#0a1f2c", selection: harbour.background };
const mine = { id: "my-one", name: "Mine", colors: harbour };
const one = (r: ReturnType<typeof readThemes>) => { if (!r.ok) throw new Error(r.error); expect(r.themes).toHaveLength(1); return r.themes[0]!; };

describe("the themes Terminal comes with", () => {
  it.each(BUILT_IN.map((t) => [t.name, t] as const))("%s reads on its own ground", (_, t) => { expect(issues(t.colors)).toEqual([]); expect(contrast(t.colors.foreground, t.colors.background)).toBeGreaterThanOrEqual(7); });
  it("has light and dark ones, each with its own id and name", () => {
    expect(new Set(BUILT_IN.map((t) => t.id)).size).toBe(BUILT_IN.length);
    expect(new Set(BUILT_IN.map((t) => t.name)).size).toBe(BUILT_IN.length);
    expect(BUILT_IN.some((t) => isDark(t.colors.background)) && BUILT_IN.some((t) => !isDark(t.colors.background))).toBe(true);
  });
  it("can all be picked in Terminal's settings too", () => {
    const options = (key: string) => (manifest.settings as { key: string; options?: string[] }[]).find((s) => s.key === key)?.options;
    expect(options("scheme")).toEqual([...KNOWN_IDS, "yours"]);
    expect(options("schemeDark")).toEqual(["same", ...KNOWN_IDS, "yours"]);
  });
});

describe("reading and mending", () => {
  it("names what cannot be read, and mends all of it", () => {
    expect(issues(poor).map((i) => i.key)).toEqual(["foreground", "cursor", "blue", "selection"]);
    const good = mendAll(poor);
    expect(issues(good)).toEqual([]);
    expect(good.background).toBe(poor.background);
    expect(good.red).toBe(poor.red);
  });
  it("changes a colour no more than it has to, and leaves one that reads", () => {
    const near = lifted("#0a2030", harbour.background, 4.5);
    expect(contrast(near, harbour.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(near, harbour.background)).toBeLessThan(4.8);
    expect(lifted("#ffffff", harbour.background, 4.5)).toBe("#ffffff");
  });
  it("mends any ground, a middle grey included", () => {
    for (const background of ["#000000", "#777777", "#ffffff", "#3355ff", "#ffee00"]) expect(issues(mendAll({ ...poor, background })).filter((i) => i.ratio < i.need - 0.1), background).toEqual([]);
  });
  it("reads the ways a colour is written", () => {
    expect(["#abc", "ABCDEF", "0x102030", "rgb(1, 2, 3)", "rgb:ff/00/80"].map((c) => readColor(c)?.hex)).toEqual(["#aabbcc", "#abcdef", "#102030", "#010203", "#ff0080"]);
    expect(readColor("#00000080")?.alpha).toBeCloseTo(0.5, 1);
    for (const bad of ["", "red", "#12", "#12345", "rgb(300,0,0)", "javascript:alert(1)", null, 5]) expect(readColor(bad), String(bad)).toBeNull();
  });
  it("keeps only whole themes with an id and a name", () => {
    expect(readTheme(mine)).toEqual(mine);
    expect(readTheme({ ...mine, id: "harbour" })).toBeNull();
    expect(readTheme({ ...mine, name: "  " })).toBeNull();
    expect(readTheme({ ...mine, colors: { ...harbour, red: "url(x)" } })).toBeNull();
    expect(freeName("Mine", ["mine", "Mine 2"])).toBe("Mine 3");
  });
});

describe("what a session shows", () => {
  const set = (scheme: string, schemeDark = "same", own = [mine], kept = {}) => { registry.setOwn(own, kept); registry.setSetting({ scheme, schemeDark }); };
  it("keeps the old choices working", () => {
    for (const id of ["mini", "midnight", "paper", "contrast"]) { set(readSettings({ scheme: id }).scheme); expect(picks()).toEqual({ light: id, dark: id }); }
    expect(readSettings({ scheme: "gone" }).scheme).toBe("mini");
  });
  it("has one theme for light and one for dark, the person's own included, and saves the same choice", () => {
    for (const p of [{ light: "linen", dark: "harbour" }, { light: "my-one", dark: "my-one" }, { light: "mini", dark: "my-one" }, { light: "my-one", dark: "ember" }]) {
      const s = picksToSave(p);
      set(s.setting.scheme, s.setting.schemeDark, [mine], s.own);
      expect(picks()).toEqual(p);
      expect(readSettings({ ...s.setting })).toMatchObject(s.setting);
    }
    set("linen", "harbour");
    expect([shownTheme(undefined, false), shownTheme(undefined, true)]).toEqual(["linen", "harbour"]);
  });
  it("goes back to Mini's colours when a theme is gone, and to the setting's for a profile", () => {
    set("yours", "same", [], { light: "my-gone" });
    expect(picks()).toEqual({ light: "mini", dark: "mini" });
    set("linen");
    expect(shownTheme("my-gone", false)).toBe("linen");
    expect(readProfile({ id: "p", name: "P", scheme: "my-gone" })?.scheme).toBe("my-gone");
    expect(readProfile({ id: "p", name: "P", scheme: "nope" })?.scheme).toBe("");
  });
  it("shows the one being tried everywhere, a profile's sessions too", () => {
    set("linen");
    registry.try("ember");
    expect([shownTheme("moss", true), shownTheme(undefined, false)]).toEqual(["ember", "ember"]);
    registry.try(null);
    expect(shownTheme("moss", true)).toBe("moss");
  });
  it("gives xterm every colour, and an edit twenty plain ones", () => {
    set("mini");
    expect(xtermTheme("harbour", false)).toMatchObject({ background: harbour.background, brightCyan: harbour.brightCyan, selectionBackground: harbour.selection });
    for (const id of KNOWN_IDS) for (const dark of [true, false]) for (const v of Object.values(colorsOf(id, dark))) expect(v).toMatch(/^#[0-9a-f]{6}$/);
  });
  it("finds themes by name and by what they are like", () => {
    set("mini");
    const all = galleryItems(true, true);
    expect(all[0]?.name).toBe("Mine");
    expect(findThemes(all, "harb", "all").map((t) => t.id)).toEqual(["harbour"]);
    expect(findThemes(all, "", "light").every((t) => !t.dark)).toBe(true);
    expect(findThemes(all, "green dark", "all").map((t) => t.id)).toContain("moss");
    expect(findThemes(all, "zzz", "all")).toEqual([]);
  });
});

describe("theme files", () => {
  it.each(EXPORTS)("writes $label and reads it back the same", ({ kind }) => {
    const f = writeTheme(kind, "Harbour at night", harbour);
    const back = one(readThemes(f.text, f.file));
    expect(back.colors).toEqual(harbour);
    expect(back.filled).toEqual([]);
    expect(back.name).toBe("Harbour at night");
  });
  it("reads an editor's theme, comments and see-through colours too", () => {
    const text = `{ // a theme\n "name": "Editor one", "colors": { "editor.background": "#101010", "terminal.foreground": "#eeeeee", "terminal.selectionBackground": "#ffffff80", /* these */ "terminal.ansiRed": "#ff5555", "terminal.ansiGreen": "#55ff55", "terminal.ansiBlue": "#5555ff", "terminal.ansiYellow": "#ffff55", }, }`;
    const t = one(readThemes(text, "x.json"));
    expect(t).toMatchObject({ name: "Editor one", colors: { background: "#101010", selection: "#888888", brightRed: "#ff5555" } });
    expect(filledWords(t)).toContain("left out");
    expect(plainJson('{"a":"// no, }",}')).toBe('{"a":"// no, }"}');
  });
  it("reads the themes in a Windows Terminal settings file", () => {
    const w = JSON.parse(writeTheme("windows", "A", harbour).text);
    const r = readThemes(JSON.stringify({ profiles: {}, schemes: [w, { ...w, name: "B" }, { name: "broken" }] }), "settings.json");
    expect(r.ok && r.themes.map((t) => t.name)).toEqual(["A", "B"]);
  });
  it("reads Alacritty's older YAML and Xresources", () => {
    const names = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"];
    const rows = (from: number) => names.map((n, i) => `    ${n}: '0x${harbour[COLOR_KEYS[4 + from + i]!].slice(1)}'`).join("\n");
    const yaml = one(readThemes(`colors:\n  primary:\n    background: '0x${harbour.background.slice(1)}'\n    foreground: '0x${harbour.foreground.slice(1)}'\n  normal:\n${rows(0)}\n  bright:\n${rows(8)}\n`, "my_theme.yml"));
    expect(yaml).toMatchObject({ name: "My theme", filled: ["cursor", "selection"], colors: { red: harbour.red, brightWhite: harbour.brightWhite } });
    const x = one(readThemes(`! comment\n*.background: ${harbour.background}\nURxvt*foreground: ${harbour.foreground}\n${names.map((_, i) => `*.color${i}: ${harbour[COLOR_KEYS[4 + i]!]}`).join("\n")}`, "a.Xresources"));
    expect(x.colors).toMatchObject({ background: harbour.background, foreground: harbour.foreground, blue: harbour.blue });
  });
  it("says in plain words why a file is no theme, and never throws", () => {
    for (const bad of ["", "{", "[]", "{}", "hello there", "\0\0", "<plist></plist>", "<?xml version='1.0'?><a/>", "null", "x".repeat(600_000), '{"colors":5}', '{"themes":[null,1,"a"]}', "[colors]\nred=blue"]) {
      const r = readThemes(bad, "a.json");
      expect(r.ok, bad.slice(0, 20)).toBe(false);
      if (!r.ok) expect(r.error).toMatch(/^[A-Z].+\.$/);
    }
    expect(nameOfFile("/tmp/deep-sea_blue.itermcolors")).toBe("Deep sea blue");
  });
});
