// @vitest-environment happy-dom
// The file itself: what is written, what never is, and that a broken, foreign or newer one changes nothing.
import { expect, it } from "vitest";
import { compareSettings, FILE_VERSION, looksSecret, readSettings, writeSettings, type FileSetting, type HereSetting, type SettingsFile } from "./settingsFile";

const at = new Date("2026-12-26T10:00:00Z");
const list: FileSetting[] = [
  { id: "mini/look", part: "Appearance", title: "Look", value: "liquid" },
  { id: "app/dev.mini.browser/homePage", part: "Browser", title: "Home page", value: "https://example.org/a-long-page-name/2026" },
  { id: "lab/pair", part: "Labs", title: "Drag two apps together", value: true },
];
const text = (l = list) => writeSettings(l, "Mini 1.2.3", at);
const read = (t: string): SettingsFile => { const f = readSettings(t); if (typeof f === "string") throw new Error(f); return f; };

it("reads back what it wrote", () => {
  expect(read(text())).toEqual({ made: at.toISOString(), by: "Mini 1.2.3", settings: list, changed: false, newer: false });
});

it("keeps passwords, keys and tokens out, wherever they hide", () => {
  const github = `ghp_${"a1B2c3D4e5F6g7H8i9".repeat(2)}`;
  const bad = [
    github, "sk-ant-abcdefghijklmnop1234", "https://kagi.com/search?token=abc.def&q=%s", "https://me:pass@example.org/", "Bearer abcdef123456", "eyJhbGciOi.eyJzdWIiOi.abc",
    "https://example.org/hook/a81bc81bdead4e5dabff90865d1e13b1x", "https://x.org/?api_key=12", [{ title: "x", url: "https://x.org/?access_token=1" }], { note: { password: "x" } },
  ];
  for (const v of bad) expect(looksSecret(v), JSON.stringify(v)).toBe(true);
  for (const name of ["apiKey", "API key", "Password", "authToken"]) expect(looksSecret("", name), name).toBe(true);
  for (const v of ["https://www.youtube.com/results?search_query={query}", "https://duckduckgo.com/?q=%s", "Inter", "Mod+Shift+K", "command:setting.text-size", true, 12, "Keyboard"]) expect(looksSecret(v), String(v)).toBe(false);
  for (const name of ["Keyboard shortcuts", "Tokens per page", "keyHints", "monkey"]) expect(looksSecret("", name), name).toBe(false);
  expect(text([...list, { id: "x", part: "X", title: "X", value: github }])).not.toContain("ghp_");
});

it("says why a file cannot be used, and never half reads one", () => {
  const whole = text();
  expect(readSettings("")).toBe("This file is empty.");
  expect(readSettings("hello")).toMatch(/not a file with Mini's settings/);
  expect(readSettings("[1,2]")).toMatch(/not a file with Mini's settings/);
  expect(readSettings(JSON.stringify({ quicklinks: [] }))).toMatch(/quicklinks/);
  expect(readSettings(whole.slice(0, -80))).toMatch(/damaged/);
  const o = JSON.parse(whole);
  expect(readSettings(JSON.stringify({ ...o, settings: "x" }))).toMatch(/damaged/);
  expect(readSettings(JSON.stringify({ ...o, version: 9, reads: FILE_VERSION + 1 }))).toMatch(/newer Mini/);
  expect(read(JSON.stringify({ ...o, version: FILE_VERSION + 1, more: {} })).newer).toBe(true);
});

it("notices a file that was changed, and drops lines that make no sense", () => {
  const o = JSON.parse(text());
  o.settings[0].value = "classic";
  expect(read(JSON.stringify(o)).changed).toBe(true);
  o.settings.push({ id: 5, value: true }, { id: "mini/look", value: "liquid" }, { id: "z", value: null }, { id: "ok", title: "A\u0000\n<b>".repeat(80), value: 1 });
  const f = read(JSON.stringify(o));
  expect(f.settings.map((s) => s.id)).toEqual(["mini/look", "app/dev.mini.browser/homePage", "lab/pair", "ok"]);
  expect(f.settings[0]?.value).toBe("classic");
  expect(f.settings[3]?.title.length).toBeLessThanOrEqual(120);
});

it("compares: what would change, what is the same, and what cannot come back and why", () => {
  const h = (id: string, value: HereSetting["value"], more: Partial<HereSetting> = {}): [string, HereSetting] => [id, { id, part: "P", title: id, value, text: String, takes: (v) => typeof v === typeof value, set: async () => true, ...more }];
  const here = new Map([h("a", "x"), h("b", true), h("c", false, { ask: (v) => v === true }), h("d", 1), h("f", "ghp_a1B2c3D4e5F6g7H8i9a1B2"), h("untouched", 1)]);
  const file = { settings: [["a", "y"], ["b", true], ["c", true], ["d", "one"], ["e", 1], ["f", "z"]].map(([id, value]) => ({ id: id as string, part: "Old", title: `T ${id}`, value: value as string })) };
  const c = compareSettings(file, here, () => "gone");
  expect(c.total).toBe(2);
  expect(c.parts[0]?.changes.map((x) => [x.id, x.now, x.next, x.ask])).toEqual([["a", "x", "y", false], ["c", "false", "true", true]]);
  expect(c.same).toBe(1);
  expect(c.out.map((o) => [o.title, o.why.slice(0, 12)])).toEqual([["T e", "gone"], ["d", "This Mini ca"], ["f", "What is here"]]);
});
