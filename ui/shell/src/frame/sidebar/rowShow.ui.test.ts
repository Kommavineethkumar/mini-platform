// @vitest-environment happy-dom
// Row details (Settings › Appearance › Sidebar): a row draws from its facts and the person's show toggles (state/rowFacts.ts). With
// the defaults a row is what it always was; a toggle removes its mark and its word, and a waiting permission is never hidden.
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { EntryIcon, EntryRow } from "./rows";
import { api } from "../../api/client";
import { DEFAULT_ROW_SHOW, ROW_PROPS } from "../../state/rowFacts";
import { hydrateSidebarPrefs, resetRowShow, rowShow, setRowShow } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";

const root = document.createElement("div");
document.body.appendChild(root);
const KEY = "mini.sidebar.rowShow";
const session = (extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "dev.mini.terminal", id: "s1", kind: "session", title: "zsh", subtitle: "~/code/mini", state: { unread: true }, ...extra });
const tab = (extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "dev.mini.browser", id: "t1", kind: "tab", title: "Watch", url: "https://www.news.example/live", subtitle: "never drawn for a tab", ...extra });
const draw = (e: SbEntry) => act(() => render(h(EntryRow, { node: { entry: e, children: [] }, onMenu: () => {} }), root));
const label = () => root.querySelector(".sb-r")?.getAttribute("aria-label");
const stored = () => JSON.parse(localStorage.getItem(KEY) ?? "null") as Record<string, boolean>;
let save: MockInstance<typeof api.saveCoreSettings>;

beforeEach(() => { save = vi.spyOn(api, "saveCoreSettings").mockResolvedValue({}); });
afterEach(() => {
  act(() => render(null, root));
  rowShow.value = DEFAULT_ROW_SHOW;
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

it("Engine is off by default; on, the chip is drawn and said; off again, neither", () => {
  draw(tab({ badge: "Chromium" }));
  expect(root.querySelector(".sb-engine-badge")).toBeNull();
  expect(label()).toBe("Watch, news.example");
  act(() => setRowShow("engine", true));
  expect(root.querySelector(".sb-engine-badge")?.textContent).toBe("Chromium");
  expect(label()).toBe("Watch, news.example, Chromium");
  act(() => setRowShow("engine", false));
  expect(root.querySelector(".sb-engine-badge")).toBeNull();
  expect(label()).toBe("Watch, news.example");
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
