// @vitest-environment happy-dom
// Pins as places in the Editor: pinning a file is the person's press on Pin in the path bar's More menu; the file is then a sidebar
// row with the place actions, and "Back to where you were" returns to the spot after edits, or opens at the top when it moved.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { placesKey } from "../src/place";

const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn() }));
const listeners = vi.hoisted(() => new Map<string, (data: unknown) => void>());
const kvHost = vi.hoisted(() => {
  const data = new Map<string, unknown>();
  return {
    data,
    get: vi.fn(async (k: string, ws?: string) => data.get(`${ws}|${k}`)),
    set: vi.fn(async (k: string, v: unknown, ws?: string) => { data.set(`${ws}|${k}`, structuredClone(v)); }),
    delete: vi.fn(async (k: string, ws?: string) => { data.delete(`${ws}|${k}`); }),
  };
});
/** `set` hears the pinned rows alone, which is what this file is about; `all` keeps the last whole list (openRows.ts adds the open files). */
const sidebar = vi.hoisted(() => ({
  all: [] as { id: string; state?: { active?: boolean }; actions: { id: string }[] }[],
  handlers: new Map<string, (args: { id: string; action?: string }) => unknown>(),
  set: vi.fn(async (_entries: unknown[]) => 0),
}));
const toasts = vi.hoisted(() => [] as string[]);
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  settings: {}, fs: mocks, kv: kvHost, context: { workspace: "ws-a" }, view: {}, handle: () => () => {},
  ui: { setTitle: () => {}, toast: (t: string) => { toasts.push(t); } },
  sidebar: { set: async (rows: typeof sidebar.all) => {
    const had = sidebar.all.some((r) => r.actions.some((a) => a.id === "unpin"));
    sidebar.all = rows;
    const pinned = rows.filter((r) => r.actions.some((a) => a.id === "unpin")).map(({ state: _s, ...r }) => ({ ...r, actions: r.actions.filter((a) => a.id !== "close") }));
    return pinned.length || had ? sidebar.set(pinned) : 0;
  }, on: (cmd: string, fn: (args: { id: string }) => unknown) => { sidebar.handlers.set(cmd, fn); return () => { sidebar.handlers.delete(cmd); }; } },
  on: (event: string, cb: (data: unknown) => void) => { listeners.set(event, cb); return () => { listeners.delete(event); }; },
} }));

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

const CODE = "// util\nexport function total(items) {\n  let sum = 0;\n  for (const n of items) sum += n;\n  return sum;\n}\n";
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
let root: HTMLDivElement;
let disk: Record<string, string>;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const click = async (selector: string) => { const el = root.querySelector<HTMLElement>(selector); expect(el).toBeTruthy(); await act(async () => { el?.click(); }); await flush(); };
/** The Pin row in the path bar's More menu: "Pin this file", or "Unpin this file" with a check once pinned. */
const pinRow = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => /^(Pin|Unpin) this file$/.test(b.querySelector(".t")?.textContent ?? "")) ?? null;
/** Pin or unpin the open file from the path bar's More menu. */
const pinViaMore = async () => { await click('button[aria-label="More"]'); const row = pinRow(); expect(row).toBeTruthy(); await act(async () => { row?.click(); }); await flush(); };
/** Whether the More menu shows the open file as pinned (its Pin row is checked); the menu is closed again after. */
const pinnedShown = async () => { await click('button[aria-label="More"]'); const on = pinRow()?.getAttribute("aria-current") === "true"; await click('button[aria-label="More"]'); return on; };
const view = () => must(EditorView.findFromDOM(must(root.querySelector<HTMLElement>(".cm-editor"))));
const kept = () => kvHost.data.get(`ws-a|${placesKey("ws-a")}`) as { pins: { path: string; spot?: { line: number } }[] } | undefined;
const lastRows = () => must(sidebar.set.mock.calls.at(-1))[0] as { id: string; subtitle?: string; actions: { id: string }[] }[];
const command = async (cmd: string, args: { id: string; action?: string }) => {
  let out: unknown;
  await act(async () => { out = await must(sidebar.handlers.get(cmd))(args); });
  await flush();
  return out;
};
const caret = () => view().state.selection.main;

beforeEach(async () => {
  localStorage.clear(); listeners.clear(); sidebar.handlers.clear(); sidebar.all = []; vi.clearAllMocks(); kvHost.data.clear(); toasts.length = 0;
  disk = { "util.ts": CODE, "b.txt": "b\n" };
  mocks.list.mockImplementation(async () => Object.keys(disk).map((name) => ({ name, kind: "file" })));
  mocks.stat.mockImplementation(async (p: string) => {
    const f = disk[p.split("/").pop() ?? ""];
    if (f === undefined) throw Object.assign(new Error("not found"), { code: "not_found" });
    return { kind: "file", size: f.length, mtime: 1 };
  });
  mocks.read.mockImplementation(async (p: string) => disk[p.split("/").pop() ?? ""] ?? "");
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); }); await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

/** Open util.ts and put the caret on "sum += n", then press Pin. */
async function pinAtSum() {
  await click('.trow[title="util.ts"]');
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy()); // the editor chunk loads with the first file
  const pos = CODE.indexOf("sum += n");
  await act(async () => { view().dispatch({ selection: { anchor: pos } }); });
  await pinViaMore();
}

it("lists the open file as a row, and Close in its menu closes it but never gives edits up", async () => {
  await click('.trow[title="util.ts"]');
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy(), 5000);
  await vi.waitFor(() => expect(sidebar.all.map((r) => [r.id, r.state?.active])).toEqual([["util.ts", true]]));
  const close = () => must(sidebar.handlers.get("action"))({ id: "util.ts", action: "closeFile" }) as Promise<unknown>;
  const v = view();
  await act(async () => { v.dispatch({ changes: { from: 0, insert: "// more\n" } }); });
  await expect(close()).rejects.toMatchObject({ code: "conflict" });
  await act(async () => { v.dispatch({ changes: { from: 0, to: 8, insert: "" } }); });
  await act(async () => { await close(); });
  await vi.waitFor(() => expect(sidebar.all).toEqual([]));
});

it("closes an open file from the × on its row, and keeps one with edits", async () => {
  await click('.trow[title="util.ts"]');
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy());
  await vi.waitFor(() => expect(sidebar.all.map((r) => r.actions.map((a) => a.id))).toEqual([["close"]]));
  const close = () => must(sidebar.handlers.get("close"))({ id: "util.ts" }) as Promise<unknown>;
  const v = view();
  await act(async () => { v.dispatch({ changes: { from: 0, insert: "// more\n" } }); });
  await expect(close()).rejects.toMatchObject({ code: "conflict" });
  await act(async () => { v.dispatch({ changes: { from: 0, to: 8, insert: "" } }); });
  await act(async () => { expect(await close()).toEqual({ closed: true }); });
  await vi.waitFor(() => expect(sidebar.all).toEqual([]));
  expect(await close()).toEqual({ closed: false });
});

it("publishes no place until a file is pinned, then the pinned file as a place", async () => {
  expect(sidebar.set).not.toHaveBeenCalled();
  expect(sidebar.handlers.has("activate") && sidebar.handlers.has("action")).toBe(true);
  await pinAtSum();
  expect(await pinnedShown()).toBe(true);
  expect(kept()?.pins).toMatchObject([{ path: "util.ts", spot: { line: 4 } }]);
  const rows = lastRows();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ id: "util.ts", kind: "item", title: "util.ts", subtitle: "Workspace folder" });
  expect(rows[0]?.actions.map((a) => a.id)).toEqual(["place", "unpin", "spot", "addPlace"]);
  expect(JSON.stringify(rows)).not.toContain("sum += n"); // the spot stays in the Editor
  expect(toasts).toContain("Pinned util.ts to the sidebar");
});

it("pins a file only once on a fast double click and can then unpin it", async () => {
  await click('.trow[title="util.ts"]');
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy());
  await click('button[aria-label="More"]');
  const pin = must(pinRow());
  const writes = () => kvHost.set.mock.calls.filter(c => c[0] === placesKey("ws-a"));
  await act(async () => { pin.click(); pin.click(); });
  await flush();
  expect(writes()).toHaveLength(1);
  expect(toasts.filter(t => t === "Pinned util.ts to the sidebar")).toHaveLength(1);
  expect(kept()?.pins.map(p => p.path)).toEqual(["util.ts"]);
  await pinViaMore();
  expect(writes()).toHaveLength(2);
  expect(kept()?.pins).toEqual([]);
});

it("goes back to where you were after lines were added above it", async () => {
  await pinAtSum();
  await click('.trow[title="b.txt"]');
  disk["util.ts"] = `// a new header\n// and another\n${CODE}`;
  await click('.tab button[aria-label="Close util.ts"]');
  // What the Places section sends: show the file, then go back to the spot.
  expect(await command("activate", { id: "util.ts" })).toEqual({ opened: true });
  expect(await command("action", { id: "util.ts", action: "place" })).toEqual({ done: true, found: "exact" });
  expect(caret().head).toBe(disk["util.ts"].indexOf("sum += n"));
  expect(view().state.doc.lineAt(caret().head).number).toBe(6);
});

it("opens at the top with Notes' words when the spot moved, and offers to forget it", async () => {
  await pinAtSum();
  await act(async () => { view().dispatch({ changes: { from: 0, to: view().state.doc.length, insert: "all new text\n" } }); });
  expect(await command("action", { id: "util.ts", action: "place" })).toEqual({ done: true, found: "moved" });
  expect(caret().head).toBe(0);
  expect(toasts).toContain("Your spot here moved, so the file opens at the top.");
  await vi.waitFor(() => expect(lastRows()[0]).toMatchObject({ subtitle: "Your spot here moved · Workspace folder" }));
  expect(lastRows()[0]?.actions.map((a) => a.id)).toEqual(["unpin", "spot", "forgetSpot"]);
  expect(await command("action", { id: "util.ts", action: "forgetSpot" })).toEqual({ done: true });
  expect(kept()?.pins[0]?.spot).toBeUndefined();
  expect(lastRows()[0]?.actions.map((a) => a.id)).toEqual(["unpin", "spot"]);
});

it("remembers a new spot only in the open, pinned file, and unpins from the sidebar", async () => {
  await pinAtSum();
  const ret = CODE.indexOf("return sum");
  await act(async () => { view().dispatch({ selection: { anchor: ret, head: ret + "return sum".length } }); });
  expect(await command("action", { id: "util.ts", action: "spot" })).toEqual({ done: true });
  expect(kept()?.pins[0]?.spot).toMatchObject({ line: 5, sel: 10 });
  expect(toasts).toContain("Mini will bring you back to this passage in util.ts");
  await click('.trow[title="b.txt"]');
  await expect(must(sidebar.handlers.get("action"))({ id: "util.ts", action: "spot" })).rejects.toThrow("Open this file first");
  await expect(must(sidebar.handlers.get("action"))({ id: "b.txt", action: "spot" })).rejects.toThrow("Pin this file first");
  expect(await command("action", { id: "util.ts", action: "unpin" })).toEqual({ done: true, undo: "undoPlace" });
  expect(kept()?.pins).toEqual([]);
  expect(lastRows()).toEqual([]);
  await click('.tab button.name'); // util.ts again
  expect(await pinnedShown()).toBe(false);
});

it("brings the pinned files back to the sidebar when the Editor opens again, with a deleted file marked", async () => {
  await pinAtSum();
  act(() => render(null, root)); listeners.clear(); sidebar.handlers.clear(); sidebar.all = []; sidebar.set.mockClear();
  delete disk["util.ts"];
  await act(async () => { render(<App />, root); }); await flush();
  await vi.waitFor(() => expect(sidebar.set).toHaveBeenCalled());
  expect(lastRows()[0]).toMatchObject({ id: "util.ts", subtitle: "Not in the folder now · Workspace folder" });
});

// More places in one file, on the sidebar row's presses (place.ts, "more places"), and Unpin given back with Undo.
const keptPin = () => must(kept()?.pins[0]) as { path: string; more?: { id: string; spot: { line: number } }[]; gone?: unknown };
const caretAt = async (needle: string) => { const pos = view().state.doc.toString().indexOf(needle); await act(async () => { view().dispatch({ selection: { anchor: pos } }); }); };

it("keeps another place in the open pinned file on a press, and goes back to it from another file", async () => {
  await pinAtSum();
  await caretAt("return sum");
  const out = await command("action", { id: "util.ts", action: "addPlace" }) as { done: boolean; placeId: string };
  expect(out.done).toBe(true);
  expect(keptPin().more).toMatchObject([{ id: out.placeId, spot: { line: 5 } }]);
  expect(toasts).toContain("Mini will bring you back here too, as util.ts, line 5");
  await vi.waitFor(() => expect(lastRows()[0]?.actions.map((a) => a.id)).toEqual(["place", "unpin", "spot", "addPlace", `place:${out.placeId}`]));
  expect(JSON.stringify(lastRows())).not.toContain("return sum");
  // The same spot twice keeps nothing new.
  await expect(must(sidebar.handlers.get("action"))({ id: "util.ts", action: "addPlace" })).rejects.toThrow("already keeps a place here");
  await click('.trow[title="b.txt"]');
  await expect(must(sidebar.handlers.get("action"))({ id: "util.ts", action: "addPlace" })).rejects.toThrow("Open this file first");
  expect(await command("activate", { id: "util.ts" })).toEqual({ opened: true });
  expect(await command("action", { id: "util.ts", action: `place:${out.placeId}` })).toEqual({ done: true, found: "exact" });
  expect(caret().head).toBe(CODE.indexOf("return sum"));
  // The first place is still its own way back.
  expect(await command("action", { id: "util.ts", action: "place" })).toEqual({ done: true, found: "exact" });
  expect(caret().head).toBe(CODE.indexOf("sum += n"));
});

it("forgets another place on a press and brings it back with Undo", async () => {
  await pinAtSum();
  await caretAt("return sum");
  const { placeId } = await command("action", { id: "util.ts", action: "addPlace" }) as { placeId: string };
  expect(await command("action", { id: "util.ts", action: `forgetPlace:${placeId}` })).toEqual({ done: true });
  expect(keptPin().more ?? []).toEqual([]);
  expect(lastRows()[0]?.actions.map((a) => a.id)).not.toContain(`place:${placeId}`);
  expect(await command("action", { id: "util.ts", action: `place:${placeId}` })).toEqual({ done: true, found: "none" });
  expect(toasts).toContain("This place is no longer kept in this file.");
  expect(await command("action", { id: "util.ts", action: `restorePlace:${placeId}` })).toEqual({ done: true });
  expect(keptPin().more?.map((m) => m.id)).toEqual([placeId]);
  expect(lastRows()[0]?.actions.map((a) => a.id)).toContain(`place:${placeId}`);
  await expect(must(sidebar.handlers.get("action"))({ id: "util.ts", action: `restorePlace:${placeId}` })).rejects.toThrow("can't be brought back now");
});

it("gives an unpinned file back with its places on Undo, never after it was pinned again by hand", async () => {
  await pinAtSum();
  await caretAt("return sum");
  const { placeId } = await command("action", { id: "util.ts", action: "addPlace" }) as { placeId: string };
  expect(await command("action", { id: "util.ts", action: "unpin" })).toEqual({ done: true, undo: "undoPlace" });
  expect(lastRows()).toEqual([]);
  expect(await pinnedShown()).toBe(false);
  expect(await command("action", { id: "util.ts", action: "undoPlace" })).toEqual({ done: true });
  expect(keptPin()).toMatchObject({ path: "util.ts", more: [{ id: placeId }] });
  expect(lastRows()[0]?.actions.map((a) => a.id)).toContain(`place:${placeId}`);
  expect(await pinnedShown()).toBe(true);
  // Unpinned again, then pinned by hand from the More menu: the new pin is the place, so Undo brings nothing back.
  expect(await command("action", { id: "util.ts", action: "unpin" })).toEqual({ done: true, undo: "undoPlace" });
  await pinViaMore();
  await expect(must(sidebar.handlers.get("action"))({ id: "util.ts", action: "undoPlace" })).rejects.toThrow("can't be brought back now");
  expect(keptPin().more).toBeUndefined();
});

it("keeps what another Editor pane pinned at the same moment, and shows it when the person comes back to this one", async () => {
  const swap = vi.fn(async (k: string, was: unknown, next: unknown, ws?: string) => {
    const at = `${ws}|${k}`;
    if (JSON.stringify(kvHost.data.get(at)) !== JSON.stringify(was)) return false;
    kvHost.data.set(at, structuredClone(next)); return true;
  });
  (kvHost as Record<string, unknown>).compareExchange = swap;
  try {
    const at = `ws-a|${placesKey("ws-a")}`, theirs = { v: 1, pins: [{ path: "b.txt", at: 5 }] };
    await click('[data-path="util.ts"]');
    kvHost.get.mockImplementation(async (k: string, ws?: string) => {
      const v = structuredClone(kvHost.data.get(`${ws}|${k}`));
      if (k === placesKey("ws-a")) { kvHost.get.mockImplementation(async (q: string, w?: string) => structuredClone(kvHost.data.get(`${w}|${q}`))); kvHost.data.set(at, theirs); }
      return v;
    });
    await pinViaMore();
    expect(kept()?.pins.map((p) => p.path)).toEqual(["b.txt", "util.ts"]);
    // The other pane unpins its file: this pane does not put the row back.
    kvHost.data.set(at, { ...kept(), pins: kept()?.pins.slice(1) });
    await act(async () => { window.dispatchEvent(new Event("focus")); }); await flush();
    expect(lastRows().map((r) => r.id)).toEqual(["util.ts"]);
    // What a newer Editor keeps is not written over.
    kvHost.data.set(at, { v: 2, pins: {} });
    await pinViaMore();
    expect(kvHost.data.get(at)).toEqual({ v: 2, pins: {} });
    expect(root.textContent).toContain("The pins kept here could not be read. Nothing was changed.");
  } finally { delete (kvHost as Record<string, unknown>).compareExchange; kvHost.get.mockImplementation(async (k: string, ws?: string) => kvHost.data.get(`${ws}|${k}`)); }
});
