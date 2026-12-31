// @vitest-environment happy-dom
// Look closer (Labs, `labsLookcloser`): which tiles offer it, what the large view holds, and how it opens and closes.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import manifest from "../manifest.json";
import { canLook, chartValues, withoutOwnFooter } from "../src/core/lookcloser";
import type { Instance, WidgetData } from "../src/core/types";
import type { Store } from "../src/store";
import { audience } from "../src/ui/Redacted";
import { modal } from "../src/ui/ctx";
import { button, decl, key, labHost, mountLab, press, settle } from "./labKit";

let aud: Record<string, unknown> = {};
vi.mock("@mini/sdk", async () => {
  const { redactWidgetOutput } = await import("@mini/types/redaction");
  return { mini: { get audience() { return aud; }, on: () => () => {}, activeInterval: () => () => {}, redactWidget: (d: unknown, p: string | undefined) => redactWidgetOutput(d, p, { ...aud, surface: "dashboard" }) } };
});

const root = document.createElement("div");
document.body.append(root);
let store: Store | undefined;
beforeAll(async () => { await import("../src/ui/LookDialog"); });
beforeEach(() => { vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} }); });
afterEach(() => { render(null, root); store?.dispose(); store = undefined; aud = {}; audience.value = {}; modal.value = null; vi.unstubAllGlobals(); });

const app = (id: string, widget: string): Instance => ({ id, ref: { t: "app", app: "dev.mini.notes", widget }, size: "m" });
const DECLS = [decl("dev.mini.notes", "list", { appName: "Notes" }), decl("dev.mini.notes", "chart", { appName: "Notes" })];
const LIST: WidgetData = { kind: "list", title: "Pinned notes", items: Array.from({ length: 30 }, (_, i) => ({ id: `n${i}`, title: `Note ${i}`, open: { app: "dev.mini.notes", params: { id: i } } })) };
const CHART: WidgetData = { kind: "chart", title: "Words", chart: "line", series: [{ name: "Written", points: [["Mon", 1200], ["Tue", 900]] }, { name: "Cut", points: [["Tue", 40]] }] };
const ITEMS: Instance[] = [app("a", "list"), app("b", "chart"), { id: "g", ref: { t: "builtin", id: "clock" }, size: "s" }, { id: "act", ref: { t: "builtin", id: "activity" }, size: "m" }, { id: "n", ref: { t: "builtin", id: "needs-you" }, size: "m" }];
async function mount(settings: Record<string, unknown> = { labsLookcloser: true }) {
  const host = labHost(DECLS, {
    async requests() { return { ok: true, requests: ["Send it", "Save it", "Close it"].map((summary, i) => ({ id: `q${i}`, kind: "action", summary, risk: "low", createdAt: 1 })) }; },
    async activity() { return ["Notes created a note", "Files moved a file", "Board added a task"].map((summary, i) => ({ id: `${i + 1}`, at: 1 + i * 86_400_000, kind: "action", summary, result: "ok", actorKind: "user" })); },
  });
  host.data = { "dev.mini.notes/list": LIST, "dev.mini.notes/chart": CHART };
  store = (await mountLab(root, { host, items: ITEMS, settings })).store;
  await settle();
  return { store, host };
}
const tile = (id: string) => { const t = root.querySelector<HTMLElement>(`section.w[data-id="${id}"]`); if (!t) throw new Error(`no tile ${id}`); return t; };
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');

describe("what is worked out", () => {
  it("offers it only where there is more to see", () => {
    const ref = ITEMS[0].ref;
    expect(canLook(ref, LIST, "full")).toBe(true);
    expect([canLook(ref, undefined, "full"), canLook(ref, { kind: "empty" }, "full"), canLook(ref, LIST, "redacted"), canLook(ref, LIST, "hidden")]).toEqual([false, false, false, false]);
    expect(["needs-you", "activity", "today", "clock", "links", "greeting", "summary"].filter((id) => canLook({ t: "builtin", id }, { rows: [1, 2, 3], requests: [1, 2], runs: [1] }, "hidden"))).toEqual(["needs-you", "activity", "today"]);
    expect(["needs-you", "activity"].filter((id) => canLook({ t: "builtin", id }, { rows: [1], requests: [], runs: [1, 2] }, "full"))).toEqual([]);
    expect(canLook({ t: "action", app: "x", action: "y", label: "z" }, {}, "full")).toBe(false);
  });

  it("does not offer it where the card shows all there is", () => {
    const ref = ITEMS[0].ref, look = (d: Partial<WidgetData>, size: "s" | "m" | "l" = "m") => canLook(ref, d, "full", size);
    const list = (n: number, title = "Milk"): Partial<WidgetData> => ({ kind: "list", items: Array.from({ length: n }, () => ({ title })) });
    expect([look({ kind: "metric", value: 4 }), look({ kind: "progress", progress: { value: 1, max: 3 } }), look({ kind: "chart", series: [] }), look({ kind: "markdown", markdown: "All quiet." })]).toEqual([false, false, false, false]);
    expect([look(list(2)), look(list(3)), look(list(2), "s"), look(list(6), "l"), look(list(7), "l"), look(list(1, "A title so long that no card has the room to show the whole of it on one line"))]).toEqual([false, true, true, false, true, true]);
    expect([look(CHART), look({ kind: "table", rows: [["a", 1], ["b", 2], ["c", 3]] }), look({ kind: "progress", progress: { value: 1, max: 9 }, items: (list(8).items) })]).toEqual([true, true, true]);
  });

  it("lists every point of a chart, with gaps, and tells moments of one day apart", () => {
    expect(chartValues(CHART.series ?? [])).toEqual({ columns: ["Written", "Cut"], rows: [{ key: "Mon", x: "Mon", values: [1200, null] }, { key: "Tue", x: "Tue", values: [900, 40] }] });
    const t = new Date(2026, 0, 5, 9).getTime();
    const one = chartValues([{ name: "", points: [[t, 1], [t + 3_600_000, 2]] }]);
    expect(one.columns).toEqual(["Value"]);
    expect(new Set(one.rows.map((r) => r.x)).size).toBe(2);
  });

  it("drops a footer that only repeats Open <app>", () => {
    const d: WidgetData = { kind: "list", footer: { text: "Open Notes", open: { app: "n" } } };
    expect(withoutOwnFooter(d, "n", "Notes").footer).toBeUndefined();
    expect(withoutOwnFooter({ ...d, footer: { text: "3 overdue", open: { app: "n" } } }, "n", "Notes").footer).toBeDefined();
  });
});

describe("on the Dashboard", () => {
  it("is declared off, and off leaves no trace", async () => {
    expect(manifest.settings.find((s) => s.key === "labsLookcloser")).toMatchObject({ type: "boolean", default: false });
    await mount({});
    expect(button(/^Look closer/)).toBeUndefined();
    expect(tile("a").getAttribute("tabindex")).toBeNull();
    await key(tile("a"), "l");
    expect(modal.value).toBeNull();
    await act(async () => { modal.value = { t: "look", id: "a" }; });
    await settle();
    expect([dialog(), modal.value]).toEqual([null, null]);
  });

  it("the button opens every row with when, Refresh and Open; closing comes back to it", async () => {
    const { store: s, host } = await mount();
    expect(button("Look closer at Clock and date")).toBeUndefined();
    expect(tile("a").textContent).not.toContain("Note 29");
    await press("Look closer at Pinned notes");
    expect(dialog()?.textContent).toContain("Note 29");
    expect(dialog()?.textContent).toMatch(/Updated/);
    const refresh = vi.spyOn(s, "refresh");
    await press("Refresh");
    expect(refresh).toHaveBeenCalledWith("a");
    await press("Note 29");
    expect(host.opened.at(-1)).toMatchObject({ app: "dev.mini.notes", params: { id: 29 } });
    await press("Open Notes");
    expect(host.opened.at(-1)).toMatchObject({ app: "dev.mini.notes", view: "main" });
    await press("Close");
    expect(dialog()).toBeNull();
    expect(tile("a").contains(document.activeElement)).toBe(true);
  });

  it("follows the tile's own refresh while open", async () => {
    const { store: s } = await mount();
    await press("Look closer at Pinned notes");
    await act(async () => { s.state("a").value = { status: "error", error: "Can't reach Mini right now.", data: { ...LIST, items: [{ title: "Newest" }] }, at: Date.now() }; });
    expect(dialog()?.textContent).toContain("Newest");
    expect(dialog()?.textContent).toContain("Couldn't refresh: Can't reach Mini right now.");
  });

  it("a list pasted into its box is asked about there too, as on the tile", async () => {
    const { store: s } = await mount();
    const many = vi.spyOn(s, "runMany").mockResolvedValue([null, null]);
    await act(async () => { s.state("a").value = { status: "ok", data: { ...LIST, add: { id: "notes.create.v1", label: "Add a note", field: "title" } }, at: Date.now() }; });
    await press("Look closer at Pinned notes");
    const box = dialog()?.querySelector<HTMLInputElement>("input");
    if (!box) throw new Error("no box to type in");
    const paste = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { getData: () => "Milk\nBread", types: ["text/plain"] } });
    await act(async () => { box.dispatchEvent(paste); });
    expect(paste.defaultPrevented).toBe(true);
    await press(/^Add 2/);
    expect(many).toHaveBeenCalledWith("a", [expect.objectContaining({ input: { title: "Milk" } }), expect.objectContaining({ input: { title: "Bread" } })]);
  });

  it("announces a refresh, and not the minutes passing", async () => {
    const { store: s } = await mount();
    await press("Look closer at Pinned notes");
    const status = () => dialog()?.querySelector('.m-sub [role="status"]')?.textContent;
    expect(dialog()?.querySelector(".m-sub")?.textContent).toMatch(/^Updated/);
    expect(status()).toBe("");
    await act(async () => { s.state("a").value = { ...s.state("a").value, busy: true }; });
    expect(status()).toBe("Refreshing…");
  });

  it("L in a tile opens it, Escape closes it, and a field in a tile keeps its letters", async () => {
    const { store: s, host } = await mount();
    const at = button("Refresh Words");
    at?.focus();
    await key(at ?? window, "l");
    expect(host.opened).toEqual([]);
    expect([...(dialog()?.querySelectorAll(".lc-values tbody tr") ?? [])].map((r) => r.textContent)).toEqual(["Mon1,200–", "Tue90040"]);
    await key(document.activeElement ?? window, "e");
    expect(s.editing.value).toBe(false);
    await key(document.activeElement ?? window, "Escape");
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(at);
    const field = document.createElement("input");
    tile("b").append(field);
    await key(field, "l");
    await key(at ?? window, "l", { ctrlKey: true });
    expect(dialog()).toBeNull();
  });

  it("built-ins with rows open too", async () => {
    await mount();
    await press("Look closer at Recent activity");
    expect(dialog()?.textContent).toContain("Notes created a note");
    expect(button(/^Open (undefined|Dashboard)/)).toBeUndefined();
    await press("Close");
    await press("Look closer at Needs you");
    expect(dialog()?.textContent).toContain("Send it");
  });

  it("hides the same things as the tile while presenting, and is not offered there", async () => {
    await mount();
    await press("Look closer at Pinned notes");
    await act(async () => { aud = { presenting: true }; audience.value = { presenting: true }; });
    expect(dialog()?.textContent).not.toContain("Note 1");
    await press("Close");
    expect(tile("a").querySelector('[aria-label^="Look closer"]')).toBeNull();
  });

  it("goes with editing, a removed tile, and the switch", async () => {
    const { store: s } = await mount();
    await act(async () => { s.editing.value = true; });
    expect(button(/^Look closer/)).toBeUndefined();
    await act(async () => { s.editing.value = false; });
    await press("Look closer at Pinned notes");
    await act(async () => { s.remove("a"); });
    await settle();
    expect([dialog(), modal.value]).toEqual([null, null]);
    await press("Look closer at Words");
    await act(async () => { s.setMine({}); });
    await settle();
    expect([dialog(), modal.value]).toEqual([null, null]);
    expect(button(/^Look closer/)).toBeUndefined();
  });
});
