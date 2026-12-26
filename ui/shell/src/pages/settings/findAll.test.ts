// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { LABS } from "../../state/labs";
import { SETTINGS } from "../../frame/palette/settingRows";
import { typedSetting } from "../../frame/palette/settingWords";
import { EVERYDAY, everydayFor, meant } from "./everyday";
import { findAll, markWords, shortExtra, type AppToSearch, type Found } from "./findAll";
import { sectionEntries } from "./nav";
import { ROW_ABOUT } from "./rowAbout";
import { ROW_NAMES } from "./rowNames";
import { ROW_IDS } from "./search";

const sections = sectionEntries({ relay: true, channels: true, engine: true, developer: true } as never).map((e) => ({ value: e.section as string, label: e.path, icon: e.icon }));
const apps: AppToSearch[] = [
  { id: "dev.mini.browser", name: "Browser", defs: [{ key: "engine", title: "Search engine", type: "enum", options: ["google", "duckduckgo"], description: "Where words typed in the address bar are looked up." }, { key: "home", title: "Home page", type: "string" }] },
  { id: "dev.mini.notes", name: "Notes", defs: [{ key: "spell", title: "Check spelling", type: "boolean", description: "Underline words that look wrong." }] },
] as never;
const look = (q: string) => findAll({ sections, apps, labs: LABS, direct: typedSetting(q, SETTINGS, 0) }, q);
const rowOf = (f: Found | undefined) => (f ? ("section" in f.at ? f.at.row : f.at.key) : undefined);

it("only names rows that exist, in the everyday words and in the lines", () => {
  const known = new Set(Object.values(ROW_IDS).flatMap((r) => (typeof r === "string" ? [r] : Object.values(r as object))) as string[]);
  const real = (row: string) => known.has(row) || row in ROW_NAMES;
  expect(EVERYDAY.flatMap((e) => e.rows).filter(([, r]) => !real(r))).toEqual([]);
  expect(EVERYDAY.flatMap((e) => e.rows).filter(([s]) => !sections.some((x) => x.value === s))).toEqual([]);
  expect(Object.keys(ROW_ABOUT).filter((r) => !real(r))).toEqual([]);
});

it("finds what bothers somebody, with the words around it or without", () => {
  expect(rowOf(look("too bright").places[0]?.found[0])).toBe("theme");
  expect(rowOf(look("my eyes hurt at night").places[0]?.found[0])).toBe("theme");
  expect(everydayFor("popup")?.rows[0]).toEqual(["notifications", "dnd"]);
  expect(meant("please make the text bigger")).toBe("text bigger");
});

it("finds an app's own setting, under the app, and leaves out the line that Mini has none", () => {
  const all = look("search engine");
  expect(all.places[0]).toMatchObject({ appId: "dev.mini.browser", label: "Browser" });
  expect(rowOf(all.places[0]?.found[0])).toBe("engine");
  expect(all.say).toBeUndefined();
  // The app's name lists all of its settings; a word of a line finds one.
  expect(look("browser").places[0]).toMatchObject({ appId: "dev.mini.browser", found: [{}, {}] });
  expect(look("underline").places.some((p) => p.appId === "dev.mini.notes")).toBe(true);
});

it("puts Mini's own setting first, each once, and the one a value was typed for ahead of all", () => {
  const all = look("text size large");
  expect(rowOf(all.places[0]?.found[0])).toBe("text-size");
  for (const q of ["dark", "password", "notifications", "agent"]) {
    const ids = look(q).places.flatMap((p) => p.found.map((f) => f.id));
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
  }
});

it("offers the closest for a slip, and nothing for nonsense", () => {
  expect(look("passwrod")).toMatchObject({ near: true });
  expect(look("qqqzzz")).toEqual({ places: [], total: 0, near: false });
  expect(look("  ").total).toBe(0);
});

it("gives the short list an app's settings and the everyday ones", () => {
  expect(shortExtra({ sections, apps }, "search engine", []).apps.map((h) => h.match)).toEqual(["Search engine"]);
  expect(shortExtra({ sections, apps }, "too bright", []).first[0]).toMatchObject({ value: "appearance", row: "theme" });
});

it("marks the start of the words typed", () => {
  expect(markWords("Text size", "siz te")).toEqual([{ text: "Te", hit: true }, { text: "xt ", hit: false }, { text: "siz", hit: true }, { text: "e", hit: false }]);
});
