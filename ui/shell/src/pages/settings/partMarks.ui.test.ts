// @vitest-environment happy-dom
// Settings opened from a part (Change it by pointing): on the section a part's row opens, that part's rows there are marked and a
// line above the section names them, for as long as the part's list shows. Show all settings, or another section, takes the marks
// away. It only marks.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { SettingsPage } from "./index";
import { api } from "../../api/client";
import { PART_MARK_ATTR, markPartRows, partMarksSay, partRowsHere } from "./partMarks";
import { partFilterFrom } from "./partFilter";
import { must } from "../../testSupport";

describe("the words and the rows", () => {
  it("lists the part's rows in one section, in the part's order", () => {
    const f = must(partFilterFrom({ part: "shell.topband", partName: "Top bar", partAt: 1 }), "filter");
    expect(partRowsHere(f, "appearance").map((r) => r.row)).toEqual(["topbar-search", "topbar-relay", "topbar-voice", "look", "transparency"]);
    expect(partRowsHere(f, "general").map((r) => r.row)).toEqual(["my-layout"]);
    expect(partRowsHere(f, "privacy")).toEqual([]);
    expect(partRowsHere(null, "appearance")).toEqual([]);
  });

  it("names one, two or more rows in plain words, and nothing for none", () => {
    expect(partMarksSay("Top bar", [])).toBe("");
    expect(partMarksSay("Top bar", ["Look"])).toBe("Marked on this page for Top bar: Look.");
    expect(partMarksSay("Top bar", ["Look", "Top-bar island"])).toBe("Marked on this page for Top bar: Look and Top-bar island.");
    expect(partMarksSay("Top bar", ["Look", "Reduce transparency", "Top-bar island"])).toBe("Marked on this page for Top bar: Look, Reduce transparency and Top-bar island.");
  });
});

describe("markPartRows", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => root.remove());
  const row = (id: string) => { const d = document.createElement("div"); d.className = "set-row"; d.dataset.setting = id; return d; };

  it("marks the rows there, marks one drawn later, and takes every mark away on cleanup", async () => {
    const a = row("a"), other = row("other");
    root.append(a, other);
    const found = vi.fn();
    const stop = markPartRows(root, ["a", "b"], found);
    expect(a.hasAttribute(PART_MARK_ATTR)).toBe(true);
    expect(other.hasAttribute(PART_MARK_ATTR)).toBe(false);
    expect(found).toHaveBeenLastCalledWith(["a"]);
    const b = row("b");
    root.append(b);
    await new Promise((r) => setTimeout(r, 0));
    expect(b.hasAttribute(PART_MARK_ATTR)).toBe(true);
    expect(found).toHaveBeenLastCalledWith(["a", "b"]);
    b.remove();
    await new Promise((r) => setTimeout(r, 0));
    expect(found).toHaveBeenLastCalledWith(["a"]);
    stop();
    expect(a.hasAttribute(PART_MARK_ATTR)).toBe(false);
    expect(root.querySelectorAll(`[${PART_MARK_ATTR}]`)).toHaveLength(0);
  });
});

describe("on the Settings page", () => {
  let root: HTMLElement;
  const navigate = vi.fn();
  const draw = (params: Record<string, unknown>) => act(() => render(h(SettingsPage, { params, navigate, toast: vi.fn() } as never), root));
  const note = () => root.querySelector<HTMLElement>("[data-part-note]");
  const marked = () => [...root.querySelectorAll<HTMLElement>(`[${PART_MARK_ATTR}]`)].map((e) => e.dataset.setting);
  const partRow = (id: string) => must(root.querySelector<HTMLButtonElement>(`.set-part [data-part-row="${id}"]`), `part row ${id}`);
  const showAll = () => must([...root.querySelectorAll<HTMLButtonElement>(".set-part button")].find((b) => b.textContent?.includes("Show all settings")), "Show all settings");
  const fromTopBar = { section: "appearance", row: "look", part: "shell.topband", partName: "Top bar", partAt: 1 };
  // A section can still be drawing its rows when it opens; the marks follow as they appear.
  // A mark found by the page's observer redraws the line on the next turn, so wait out one more.
  const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

  beforeEach(() => {
    vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, statusText: "OK", json: async () => ({}), text: async () => "{}" }));
    vi.spyOn(api, "coreSettings").mockResolvedValue({});
    vi.spyOn(api, "saveCoreSettings").mockResolvedValue({});
    root = document.createElement("div"); document.body.appendChild(root);
  });
  afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

  it("marks the part's rows on its section and names the ones marked", async () => {
    draw(fromTopBar);
    await settle();
    const m = marked();
    expect(m).toContain("look");
    expect(m).toContain("transparency");
    expect(m).not.toContain("theme");
    expect(m).not.toContain("text-size");
    const words = must(note(), "note").textContent ?? "";
    expect(words.startsWith("Marked on this page for Top bar: ")).toBe(true);
    expect(words.endsWith("Look and Reduce transparency.")).toBe(true);
    // The line names only rows that are on the page.
    if (!m.includes("topbar-search")) expect(words).not.toContain("Search button");
    if (!m.includes("island")) expect(words).not.toContain("Live activity in the top bar");
  });

  it("follows the part's row to another section, and takes the old marks away", async () => {
    draw(fromTopBar);
    await settle();
    act(() => partRow("my-layout").click());
    draw({ section: "general", row: "my-layout" });
    await settle();
    expect(marked()).toEqual(["my-layout"]);
    expect(note()?.textContent).toBe("Marked on this page for Top bar: My layout.");
  });

  it("Show all settings takes the marks and the line away", async () => {
    draw(fromTopBar);
    await settle();
    expect(marked().length).toBeGreaterThan(0);
    act(() => showAll().click());
    await settle();
    expect(marked()).toEqual([]);
    expect(note()).toBeNull();
  });

  it("marks nothing when Settings was not opened from a part", async () => {
    draw({ section: "appearance", row: "look" });
    await settle();
    expect(marked()).toEqual([]);
    expect(note()).toBeNull();
  });

  it("changes nothing: no setting is saved by marking", async () => {
    draw(fromTopBar);
    await settle();
    act(() => partRow("my-layout").click());
    draw({ section: "general", row: "my-layout" });
    await settle();
    expect(api.saveCoreSettings).not.toHaveBeenCalled();
  });
});
