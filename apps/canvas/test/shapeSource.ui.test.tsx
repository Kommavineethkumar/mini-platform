// @vitest-environment happy-dom
// Sources on a real board (App.tsx over a personal room, and over the relay in teamNet.ts for a shared one): links pasted and dropped
// become cards that open again, a quote keeps its way back, what the research apps send keeps each note's place, a PDF's path never
// reaches a shared board, and the board's words leave for Notes and the Agent with their sources.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabRole, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({
  call: vi.fn(async (..._: unknown[]): Promise<unknown> => ({ id: "n_1" })), collab: undefined as unknown, kv: undefined as unknown, toast: vi.fn(), openView: vi.fn(), apps: [] as unknown,
  listeners: new Map<string, Set<(data: unknown) => void>>(), handlers: new Map<string, (input: unknown) => unknown>(),
}));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    get collab() { return mocks.collab; }, get kv() { return mocks.kv; }, get messages() { return undefined; }, get context() { return { workspace: "ws_1" }; },
    get seam() { return undefined; }, view: { params: {} }, settings: {},
    on: (event: string, cb: (data: unknown) => void) => { const set = mocks.listeners.get(event) ?? new Set(); set.add(cb); mocks.listeners.set(event, set); return () => { set.delete(cb); }; },
    handle: (name: string, fn: (input: unknown) => unknown) => { mocks.handlers.set(name, fn); return () => { mocks.handlers.delete(name); }; },
    request: async () => mocks.apps, call: (...a: unknown[]) => mocks.call(...a),
    ui: { setTitle: vi.fn(), toast: (t: string) => mocks.toast(t), openView: (o: unknown) => mocks.openView(o) },
    activeInterval: () => () => {},
  },
}));
import type { SourceRef } from "@mini/sdk";
import { App } from "../src/App";
import { HELD_SOURCES_KEY, readHeld } from "../src/shapeSource";
import { TAB_MIME } from "../src/linkCards";
import type { CanvasRoom } from "../src/collab";
import { validShape, type BoxShape } from "../src/model";
import { SEAM_QUOTE } from "../src/seams";
import { closeMenus, menuRows, moreRow, rowLabel } from "./fixtures/boardMenus";
import { fakeCollab, fakeKv, relay, teamScope } from "./teamNet";

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v === null || v === undefined) throw new Error(`missing ${what}`); return v; };
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? (s: string) => ({ width: s.length * 7 }) : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const WIKI = "https://en.wikipedia.org/wiki/Cell_biology";
const PAGE: SourceRef = { kind: "page", url: WIKI, title: "Cell biology", quote: "the unit of life" };
const PDF: SourceRef = { kind: "document", path: "papers/cells.pdf", page: 12, title: "Cells", quote: "ATP" };
const HERE = personalCollabScope("ws_1", { workspace: "My space" });
const box = (o: Partial<BoxShape>): BoxShape => ({ kind: "sticky", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 200, h: 100, rot: 0, fill: "progress", stroke: "none", text: "a thought", ...o });

describe("sources on the board", () => {
  const host = document.createElement("div");
  document.body.append(host);
  let room: CanvasRoom | undefined, appKv: ReturnType<typeof fakeKv>, net: ReturnType<typeof relay>;
  const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const shapes = () => must(room, "room").entries().map((e) => ({ id: e.id, ...(e.value as BoxShape) }));
  const canvas = () => must(host.querySelector("canvas"), "canvas");
  const way = () => host.querySelector<HTMLButtonElement>(".source-way button");
  const button = (name: string) => must([...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === name || b.textContent?.trim() === name), name);
  const press = async (b: HTMLElement) => { await act(async () => { b.click(); }); await tick(); };
  const clickAt = async (x: number, y: number) => {
    for (const type of ["pointerdown", "pointerup"]) await act(async () => { canvas().dispatchEvent(new PointerEvent(type, { clientX: x + 40, clientY: y + 40, bubbles: true, button: 0, pointerId: 1 })); });
    await tick();
  };
  const carry = (data: Record<string, string>, allowed = "all") => ({ types: Object.keys(data), getData: (t: string) => data[t] ?? "", setData: () => {}, files: [], effectAllowed: allowed, dropEffect: "none" });
  const paste = async (data: Record<string, string>, on: Element = document.body) => {
    const e = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(e, "clipboardData", { value: carry(data) });
    await act(async () => { on.dispatchEvent(e); });
    await tick();
    return e.defaultPrevented;
  };
  const drag = async (type: "dragover" | "drop", data: Record<string, string>, allowed = "all") => {
    const e = new Event(type, { bubbles: true, cancelable: true }), dataTransfer = carry(data, allowed);
    Object.assign(e, { dataTransfer, clientX: 300, clientY: 200, relatedTarget: null });
    await act(async () => { canvas().dispatchEvent(e); });
    await tick();
    return { taken: e.defaultPrevented, effect: dataTransfer.dropEffect };
  };
  const arrive = async (h: Record<string, unknown>) => {
    const args = { handoff: { v: 1, id: "abcdefgh1234", at: Date.now(), ...h } };
    await act(async () => { for (const cb of mocks.listeners.get("command") ?? []) cb({ name: "view.params", args }); });
    await tick(80);
  };
  const open = async (scope: CollabScope, start: Record<string, BoxShape> = {}, role: CollabRole = "member") => {
    if (Object.keys(start).length && scope.kind !== "personal") {
      const other = await fakeCollab(teamScope("member", { id: "usr_asha", name: "Asha" }), net).collab.room<BoxShape, never>("canvas", { validate: validShape });
      await other.batch(Object.entries(start).map(([id, value]) => ({ op: "set" as const, id, value, ifSeq: 0 })));
      other.close();
    }
    const f = fakeCollab(scope.kind === "personal" ? scope : teamScope(role), net), real = f.collab.room;
    if (Object.keys(start).length && scope.kind === "personal") {
      const r = await f.collab.room<BoxShape, never>("canvas", { validate: validShape });
      await r.batch(Object.entries(start).map(([id, value]) => ({ op: "set" as const, id, value, ifSeq: 0 })));
      r.close();
    }
    mocks.collab = { ...f.collab, room: async (name: string, opts: never) => { const r = await real(name, opts); if (name === "canvas") room = r as unknown as CanvasRoom; return r; } };
    await act(async () => { render(<App />, host); });
    await tick(60);
  };

  beforeEach(() => {
    mocks.toast.mockReset(); mocks.openView.mockReset(); mocks.listeners.clear(); mocks.handlers.clear();
    mocks.apps = [{ id: "dev.mini.notes", enabled: true }, { id: "dev.mini.agent", enabled: true }];
    appKv = fakeKv(); mocks.kv = appKv; net = relay(); room = undefined;
  });
  afterEach(async () => { await closeMenus(); render(null, host); });

  it("makes a card of a pasted address, opens it again, and takes it off in one Undo", async () => {
    await open(HERE);
    expect(await paste({ "text/plain": WIKI })).toBe(true);
    expect(shapes()).toMatchObject([{ kind: "sticky", text: "Cell biology\nen.wikipedia.org", source: { kind: "page", url: WIKI, title: "Cell biology" } }]);
    const open1 = must(way(), "the way back");
    expect([open1.textContent, open1.getAttribute("aria-label")]).toEqual(["Open en.wikipedia.org", "Open en.wikipedia.org, Cell biology · en.wikipedia.org"]);
    await press(open1);
    expect(mocks.openView).toHaveBeenCalledWith({ app: "dev.mini.browser", view: "main", slot: "pane", params: { url: WIKI } });
    await press(button("Undo"));
    expect(shapes()).toEqual([]);
    expect(way()).toBeNull();
  });

  it("makes a card each of several addresses, though they would read as an outline, and leaves other words as text", async () => {
    await open(HERE);
    await paste({ "text/plain": `${WIKI}\n  https://tideline.example/a\n    https://tideline.example/b` });
    expect(shapes().map((s) => s.kind)).toEqual(["sticky", "sticky", "sticky"]);
    await paste({ "text/plain": `Read ${WIKI} first` });
    expect(shapes().at(-1)).toMatchObject({ kind: "text", text: `Read ${WIKI} first` });
    expect(shapes().at(-1)).not.toHaveProperty("source");
  });

  it("leaves an address pasted into words being typed to the field", async () => {
    await open(HERE, { "a:1": box({}) });
    const field = document.createElement("textarea");
    host.append(field);
    expect(await paste({ "text/plain": WIKI }, field)).toBe(false);
    field.remove();
    expect(shapes()).toHaveLength(1);
  });

  it("puts one pasted address on the one shape picked, once, and Undo takes it off", async () => {
    await open(HERE, { "a:1": box({}) });
    await clickAt(20, 20);
    expect(way()).toBeNull();
    await paste({ "text/plain": WIKI });
    expect(shapes()).toMatchObject([{ text: "a thought", source: { url: WIKI } }]);
    expect(mocks.toast).toHaveBeenLastCalledWith("This now opens en.wikipedia.org. Undo takes the link off.");
    expect(way()).toBeTruthy();
    // It came from somewhere now: the next address is a card of its own.
    await paste({ "text/plain": "https://tideline.example/a" });
    expect(shapes()).toHaveLength(2);
    await press(button("Undo")); await press(button("Undo"));
    expect(shapes()).toHaveLength(1);
    expect(shapes()[0]).not.toHaveProperty("source");
  });

  it("takes a dropped tab, link and words, and never a private tab or a file", async () => {
    await open(HERE);
    const tab = { [TAB_MIME]: JSON.stringify({ appId: "dev.mini.browser", tabId: "t", url: WIKI, title: "Cells, all of them", sourceInstance: "i" }), "text/plain": WIKI, "text/uri-list": WIKI };
    expect(await drag("dragover", tab, "move")).toEqual({ taken: true, effect: "move" });
    expect(host.querySelector(".run-drop[data-all]")).toBeTruthy();
    await drag("drop", tab, "move");
    expect(host.querySelector(".run-drop[data-all]")).toBeNull();
    expect(shapes()).toMatchObject([{ text: "Cells, all of them\nen.wikipedia.org", source: { url: WIKI } }]);
    await drag("drop", { "text/plain": "Cells are the unit of life" });
    expect(shapes().at(-1)).toMatchObject({ kind: "sticky", text: "Cells are the unit of life" });
    expect(await drag("dragover", { "text/plain": "x" })).toEqual({ taken: true, effect: "copy" });
    for (const no of [{ [TAB_MIME]: JSON.stringify({ appId: "dev.mini.browser", tabId: "t", url: "", title: "", sourceInstance: "i" }) }, { Files: "", "text/uri-list": "file:///a.pdf" }] as Record<string, string>[]) {
      expect((await drag("dragover", no)).taken).toBe(false);
      expect((await drag("drop", no)).taken).toBe(false);
    }
    expect(shapes()).toHaveLength(2);
  });

  it("keeps a quote's page and words, and shows its title and site, not the address", async () => {
    await open(HERE);
    await act(async () => { await must(mocks.handlers.get(SEAM_QUOTE), "quote")({ text: "the unit of life", title: "Cell biology", url: WIKI, from: "Browser" }); });
    await tick();
    expect(shapes()).toMatchObject([{ text: "the unit of life\n\nCell biology · en.wikipedia.org", source: PAGE }]);
    await press(must(way(), "the way back"));
    expect(mocks.openView).toHaveBeenCalledWith({ app: "dev.mini.browser", view: "main", slot: "pane", params: { url: WIKI, quote: "the unit of life" } });
  });

  it("puts down what Reader sends with each note's place, on your own board", async () => {
    await open(HERE);
    await arrive({ from: "reader", title: "Cells", groups: [{ title: "Highlights", items: [{ text: "ATP", from: PDF }, "A plain note"] }] });
    expect(shapes().filter((s) => s.kind === "sticky")).toMatchObject([{ text: "ATP", source: PDF }, { text: "A plain note" }]);
    expect(host.querySelector(".handoff-notice")?.textContent).toContain("From Reader: Cells");
    expect(shapes().some((s) => s.text?.startsWith("From Reader · "))).toBe(true);
  });

  it("never puts a PDF's path on a shared board: this device keeps it, and still opens it", async () => {
    await open(teamScope("member"));
    await arrive({ from: "reader", title: "Cells", groups: [{ title: "Highlights", items: [{ text: "ATP", from: PDF }, { text: "the unit of life", from: PAGE }] }] });
    const [atp, unit] = shapes().filter((s) => s.kind === "sticky");
    expect(JSON.stringify([...net.entries.values(), ...net.log])).not.toContain("cells.pdf");
    expect(atp).not.toHaveProperty("source");
    expect(unit).toMatchObject({ source: PAGE });
    expect(readHeld(await appKv.get(HELD_SOURCES_KEY))).toMatchObject([{ shape: atp?.id, source: PDF }]);
    // Picked by itself, from the Layers list a person can reach with the keyboard.
    await press(must(await moreRow("Layers", host), "Layers"));
    await press(must([...host.querySelectorAll<HTMLElement>(".layers button, [role=option], li button")].find((b) => b.textContent?.includes("ATP")), "ATP in Layers"));
    await press(must(way(), "the way back"));
    expect(mocks.openView).toHaveBeenLastCalledWith({ app: "dev.mini.reader", view: "main", slot: "pane", params: { path: "papers/cells.pdf", page: 12, quote: "ATP" } });
    // A copy of it keeps the place too, on this device.
    await act(async () => { canvas().dispatchEvent(new KeyboardEvent("keydown", { key: "d", ctrlKey: true, bubbles: true, cancelable: true })); });
    await tick(80);
    expect(readHeld(await appKv.get(HELD_SOURCES_KEY)).filter((r) => r.source.kind === "document")).toHaveLength(2);
    expect(JSON.stringify([...net.entries.values(), ...net.log])).not.toContain("cells.pdf");
  });

  it("keeps the page of a node Reader's Study put down when its words leave", async () => {
    const f = { v: 1, arrivals: [{ board: `${HERE.key}|`, at: 1, path: "/Books/cells.pdf", links: [["a:1", 4]] }] };
    await appKv.set("mini.canvas.studylinks.v1", f);
    await open(HERE, { "a:1": box({ text: "Membranes" }) });
    await clickAt(20, 20);
    expect(way()).toBeNull();
    expect(host.querySelector(".study-ways button")?.textContent).toBe("Open in Reader · p. 4");
    await press(must(await moreRow("Ask the Agent about this", host), "Ask the Agent about this"));
    expect(mocks.openView.mock.lastCall?.[0].params.attachments[0].text).toBe("- Membranes\n\n> — Source: /Books/cells.pdf, page 4 · via Reader");
  });

  it("opens a page from a view-only board, takes nothing onto it, and shows no path another build wrote there", async () => {
    await open(teamScope("viewer"), { "a:1": box({ source: PAGE }), "a:2": box({ x: 300, source: PDF }) }, "viewer");
    await clickAt(20, 20);
    await press(must(way(), "the way back"));
    expect(mocks.openView).toHaveBeenCalledTimes(1);
    await clickAt(320, 20);
    expect(way()).toBeNull();
    expect(await drag("dragover", { "text/uri-list": WIKI, "text/plain": WIKI })).toEqual({ taken: true, effect: "none" });
    await drag("drop", { "text/uri-list": WIKI, "text/plain": WIKI });
    await paste({ "text/plain": WIKI });
    expect(shapes()).toHaveLength(2);
    await arrive({ from: "browser", title: "Coffee", groups: [{ title: "Pages", items: ["x"] }] });
    expect(shapes()).toHaveLength(2);
    expect(document.body.textContent).toContain("This board is view only, so what Browser sent was not added.");
  });

  it("asks the Agent about the selection, and writes the board up as a note from Export, with the sources", async () => {
    await open(HERE, { "a:1": box({ text: "the unit of life", source: PAGE }), "a:2": box({ x: 300, text: "Next week" }) });
    await clickAt(20, 20);
    await press(must(await moreRow("Ask the Agent about this", host), "Ask the Agent about this"));
    expect(mocks.openView).toHaveBeenLastCalledWith({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel", params: { source: "sources", askedIn: { app: "canvas", title: "My space" }, attachments: [
      { kind: "text", title: "Canvas · Ideas from the board", text: `> the unit of life\n\n> — Source: [Cell biology](${WIKI}) · via Browser` },
      { kind: "page", title: "Cell biology", text: "“the unit of life”", from: PAGE, part: "quote" },
    ] } });
    await press(button("Export"));
    await press(must(menuRows("Export").find((r) => rowLabel(r) === "Whole board"), "Whole board"));
    await press(must(menuRows("Export").find((r) => rowLabel(r) === "Write up as a note…"), "Write up as a note…"));
    expect(mocks.call).not.toHaveBeenCalled();
    await press(button("Make the note"));
    expect(mocks.call).toHaveBeenCalledWith("notes.create.v1", {
      text: `My space\n\n> the unit of life\n\n> — Source: [Cell biology](${WIKI}) · via Browser\n\n- Next week`, app: "Canvas", sourceTitle: "My space", back: { view: "main", params: {} }, expectedWorkspace: "ws_1",
    }, expect.anything());
    expect(mocks.openView).toHaveBeenLastCalledWith({ app: "dev.mini.notes", view: "main", slot: "pane", params: { noteId: "n_1" } });
    mocks.apps = []; mocks.openView.mockReset();
    await press(must(await moreRow("Ask the Agent about this", host), "Ask the Agent about this"));
    expect(mocks.openView).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Agent is not installed here. Install it from the Library, then try again.");
  });

  it("offers only what is new when the same note comes again, and one Undo takes that back", async () => {
    const NOTE: SourceRef = { kind: "note", id: "n_1", title: "Cells" }, items = [{ text: "one", from: NOTE }, { text: "“ATP”", from: PDF }];
    await open(HERE);
    await arrive({ from: "notes", title: "Cells", groups: [{ title: "Notes", items }] });
    const first = shapes().length;
    await arrive({ id: "abcdefgh5678", from: "notes", title: "Cells", groups: [{ title: "Notes", items: [...items, { text: "three", from: NOTE }] }] });
    expect(shapes()).toHaveLength(first);
    expect(document.body.textContent).toContain("1 is new or changed. 2 are here already.");
    await press(button("Add what is new"));
    // A title, the line under it, a frame and the one new sticky.
    expect(shapes()).toHaveLength(first + 4);
    expect(shapes().filter((s) => s.kind === "sticky").map((s) => s.text)).toEqual(["one", "“ATP”", "three"]);
    await press(button("Undo"));
    expect(shapes()).toHaveLength(first);
    await arrive({ id: "abcdefgh9012", from: "notes", title: "Cells", groups: [{ title: "Notes", items }] });
    expect(document.body.textContent).toContain("All of it is on this board already.");
    await press(button("Add all of it again"));
    expect(shapes()).toHaveLength(first * 2);
  });
});
