// @vitest-environment happy-dom
// Row details (Settings › Appearance › Sidebar): a row draws from its facts and the person's show toggles (state/rowFacts.ts). With
// the defaults a row is what it always was; a toggle removes its mark and its word, and a waiting permission is never hidden.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { EntryIcon, EntryRow } from "./rows";
import { api } from "../../api/client";
import { DEFAULT_ROW_SHOW, ROW_PROPS } from "../../state/rowFacts";
import { hydrateSidebarPrefs, resetRowShow, rowShow, setRowShow, sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { apps } from "../../state/store";

const root = document.createElement("div");
document.body.appendChild(root);
const KEY = "mini.sidebar.rowShow";
const session = (extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "dev.mini.terminal", id: "s1", kind: "session", title: "zsh", subtitle: "~/code/mini", state: { unread: true }, ...extra });
const tab = (extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "dev.mini.browser", id: "t1", kind: "tab", title: "Watch", url: "https://www.news.example/live", subtitle: "never drawn for a tab", ...extra });
const draw = (e: SbEntry) => act(() => render(h(EntryRow, { node: { entry: e, children: [] }, onMenu: () => {} }), root));
const label = () => root.querySelector(".sb-r")?.getAttribute("aria-label");
const stored = () => JSON.parse(localStorage.getItem(KEY) ?? "null") as Record<string, boolean>;
let save: MockInstance<typeof api.saveCoreSettings>;

beforeEach(() => { apps.value = [{ id: "dev.mini.browser", enabled: true, manifest: { id: "dev.mini.browser", name: "Browser" } }] as never; save = vi.spyOn(api, "saveCoreSettings").mockResolvedValue({}); });
afterEach(() => {
  act(() => render(null, root));
  rowShow.value = DEFAULT_ROW_SHOW;
  sidebarEntries.value = [];
  apps.value = [];
  localStorage.removeItem(KEY);
  vi.restoreAllMocks();
});

it("with the defaults a row is what it always was: the dot, and no detail beside the name", () => {
  draw(session());
  expect(root.querySelector(".sb-dot")).not.toBeNull();
  expect(root.querySelector(".sb-sub")).toBeNull();
  expect(label()).toBe("zsh, ~/code/mini, unread");
  expect(root.querySelector(".sb-r")?.getAttribute("title")).toBe("zsh\n~/code/mini");
});

it("switching tabs leaves the text of rows without detail untouched", () => {
  draw(tab());
  const observer = new MutationObserver(() => {});
  observer.observe(root, { subtree: true, characterData: true });
  try {
    draw(tab({ selected: true }));
    expect(observer.takeRecords()).toHaveLength(0);
  } finally { observer.disconnect(); }
});

it("Unread dot off: the dot goes from the open row, and the row no longer says unread", () => {
  draw(session());
  act(() => setRowShow("unread", false));
  expect(root.querySelector(".sb-dot")).toBeNull();
  expect(label()).toBe("zsh, ~/code/mini");
});

it("Detail on: the subtitle sits beside the name, and for a tab its site", () => {
  act(() => setRowShow("detail", true));
  draw(session());
  expect(root.querySelector(".sb-sub")?.textContent).toBe("~/code/mini");
  expect(root.querySelector(".sb-r > .t + .sb-sub + .sb-right")).not.toBeNull();
  draw(tab());
  expect(root.querySelector(".sb-sub")?.textContent).toBe("news.example");
  draw(tab({ title: "news.example" }));
  expect(root.querySelector(".sb-sub")).toBeNull();
});

const eng = () => root.querySelector(".sb-eng");
const tip = () => root.querySelector(".sb-r")?.getAttribute("title");
/** The open Browser tabs, by the engine each names (undefined: the one new tabs open in). */
const open = (...badges: (string | undefined)[]) => act(() => { sidebarEntries.value = badges.map((badge, i) => tab({ id: `t${i}`, badge })); });

it("one engine open: no dot and nothing said; the tooltip still names an engine that is not the usual one", () => {
  open("Chromium", "Chromium");
  draw(tab({ badge: "Chromium" }));
  expect(eng()).toBeNull();
  expect(label()).toBe("Watch, news.example");
  expect(tip()).toBe("Watch\nnews.example\nOpened in Chromium");
  open(undefined);
  draw(tab());
  expect(tip()).toBe("Watch\nnews.example");
});

it("two engines open: a dot on the tab that is not in the usual one, which says its engine, and it goes with the last such tab", () => {
  open(undefined, "Chromium");
  draw(tab({ badge: "Chromium" }));
  expect(eng()?.getAttribute("data-engine")).toBe("chromium");
  expect(eng()?.getAttribute("aria-label")).toBe("Opened in Chromium");
  expect(root.querySelector(".sb-right")?.textContent).toBe("");
  expect(label()).toBe("Watch, news.example, opened in Chromium");
  open("Chromium");
  expect(eng()).toBeNull();
  open(undefined, "Chromium");
  draw(tab());
  expect(eng()).toBeNull();
});

it("the engine dot gives way to anything else the row has to say, and Row details turns it off", () => {
  open(undefined, "Chromium");
  draw(tab({ badge: "Chromium", state: { unread: true } }));
  expect(root.querySelector(".sb-dot")).not.toBeNull();
  expect(eng()).toBeNull();
  draw(tab({ badge: "Chromium" }));
  act(() => setRowShow("engineDot", false));
  expect(eng()).toBeNull();
  expect(label()).toBe("Watch, news.example");
});

it("a choice saved for the old engine name, on or off, brings nothing back and does not hide the dot", () => {
  open(undefined, "Chromium");
  for (const engine of [true, false]) {
    hydrateSidebarPrefs({ "sidebar.rowShow": { engine, detail: false } });
    expect(rowShow.value).toEqual(DEFAULT_ROW_SHOW);
    draw(tab({ badge: "Chromium" }));
    expect(eng()).not.toBeNull();
    expect(root.textContent).not.toContain("Chromium");
  }
});

it("Badge off: an unread row with a count shows the dot instead of nothing", () => {
  draw(session({ state: { unread: true, badge: 4 } }));
  expect(root.querySelector(".sb-meta.num")?.textContent).toBe("4");
  expect(root.querySelector(".sb-dot")).toBeNull();
  act(() => setRowShow("badge", false));
  expect(root.querySelector(".sb-meta")).toBeNull();
  expect(root.querySelector(".sb-dot")).not.toBeNull();
});

it("Agent mark off: the mark leaves the row's icon; an icon drawn elsewhere still follows the entry", () => {
  const e = tab({ state: { agent: true } });
  draw(e);
  expect(root.querySelector(".sb-fb")).not.toBeNull();
  act(() => setRowShow("agent", false));
  expect(root.querySelector(".sb-fb")).toBeNull();
  act(() => render(h(EntryIcon, { e }), root));
  expect(root.querySelector(".sb-fb")).not.toBeNull();
  act(() => render(h(EntryIcon, { e, agentMark: false }), root));
  expect(root.querySelector(".sb-fb")).toBeNull();
});

it("a site's moving icon plays on the selected row only, once it is decoded, with the still one kept beside it for reduced motion", () => {
  const icon = "data:image/png;base64,AAAA", iconMotion = "data:image/gif;base64,BBBB", imgs = () => [...root.querySelectorAll<HTMLImageElement>(".sb-fw > img")];
  draw(tab({ icon, iconMotion }));
  expect(imgs().map((i) => i.getAttribute("src"))).toEqual([icon]);
  draw(tab({ icon, iconMotion, selected: true }));
  expect(imgs().map((i) => [i.getAttribute("src"), i.className, i.hidden])).toEqual([[icon, "", false], [iconMotion, "sb-moves", true]]);
  act(() => { imgs()[1]?.dispatchEvent(new Event("load")); });
  expect(imgs().map((i) => [i.className, i.hidden])).toEqual([["sb-still", false], ["sb-moves", false]]);
  // Another moving icon starts from its still again, and one that is no picture never shows.
  draw(tab({ icon, iconMotion: `${iconMotion}CCCC`, selected: true }));
  expect(imgs().map((i) => [i.className, i.hidden])).toEqual([["", false], ["sb-moves", true]]);
  draw(tab({ icon, iconMotion: "https://a.example/x.gif", selected: true }));
  expect(imgs()).toHaveLength(1);
  draw(tab({ icon, iconMotion, selected: false }));
  expect(imgs()).toHaveLength(1);
});

it("with motion reduced, by the setting or the system, the still icon shows in place of the moving one", () => {
  const css = readFileSync(join(process.cwd(), "src/sidebar.css"), "utf8");
  for (const root of [':root[data-motion="reduced"]', ':root:not([data-motion="full"])']) {
    expect(css).toContain(`${root} .sb-fw > .sb-still { display: block; }`);
    expect(css).toContain(`${root} .sb-fw > .sb-moves { display: none; }`);
  }
  expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ :root:not\(\[data-motion="full"\]\) \.sb-fw > \.sb-still/);
});

it("a tab asking for permission keeps its mark with every toggle off", () => {
  const ask = "news.example is asking to use your camera";
  act(() => { for (const p of ROW_PROPS) setRowShow(p.id, false); });
  draw(tab({ subtitle: ask, badge: "Chromium", state: { badge: "asking", unread: true, loading: true, audible: true, agent: true } }));
  expect(root.querySelector(".sb-ask")?.getAttribute("aria-label")).toBe(ask);
  expect(label()).toBe(`Watch, news.example, ${ask}`);
  expect(root.querySelector(".sb-right")?.children).toHaveLength(1);
});

it("a toggle is kept on this device and saved to the core settings, once", () => {
  setRowShow("unread", false);
  expect(rowShow.value).toEqual({ ...DEFAULT_ROW_SHOW, unread: false });
  expect(stored()).toEqual({ ...DEFAULT_ROW_SHOW, unread: false });
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith({ "sidebar.rowShow": { ...DEFAULT_ROW_SHOW, unread: false } });
  setRowShow("unread", false);
  expect(save).toHaveBeenCalledTimes(1);
});

it("Reset goes back to the defaults and saves them; resetting the defaults saves nothing", () => {
  resetRowShow();
  expect(save).not.toHaveBeenCalled();
  expect(localStorage.getItem(KEY)).toBeNull();
  setRowShow("detail", true);
  setRowShow("spark", true);
  resetRowShow();
  expect(rowShow.value).toEqual(DEFAULT_ROW_SHOW);
  expect(stored()).toEqual(DEFAULT_ROW_SHOW);
  expect(save).toHaveBeenLastCalledWith({ "sidebar.rowShow": DEFAULT_ROW_SHOW });
  expect(save).toHaveBeenCalledTimes(3);
});

it("a save that fails keeps the choice here and only warns", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  save.mockRejectedValueOnce(new Error("offline"));
  setRowShow("audio", false);
  await Promise.resolve();
  await Promise.resolve();
  expect(rowShow.value.audio).toBe(false);
  expect(warn).toHaveBeenCalledTimes(1);
});

it("takes the choice from the core settings, flat or nested, and leaves it alone when it is missing or malformed", () => {
  hydrateSidebarPrefs({ "sidebar.rowShow": { badge: false } });
  expect(rowShow.value).toEqual({ ...DEFAULT_ROW_SHOW, badge: false });
  expect(stored()).toEqual({ ...DEFAULT_ROW_SHOW, badge: false });
  for (const core of [{ "sidebar.rowShow": "x" }, { "sidebar.rowShow": [{ badge: true }] }, { "sidebar.rowShow": null }, {}, null, undefined]) {
    hydrateSidebarPrefs(core);
    expect(rowShow.value.badge).toBe(false);
  }
  hydrateSidebarPrefs({ sidebar: { rowShow: { badge: true } } });
  expect(rowShow.value).toEqual(DEFAULT_ROW_SHOW);
  // Hydrating is reading, never writing back.
  expect(save).not.toHaveBeenCalled();
});

it("hydrating the choice already held changes nothing: open rows do not redraw", () => {
  const before = rowShow.value;
  hydrateSidebarPrefs({ "sidebar.rowShow": { ...DEFAULT_ROW_SHOW } });
  expect(rowShow.value).toBe(before);
  expect(localStorage.getItem(KEY)).toBeNull();
});
