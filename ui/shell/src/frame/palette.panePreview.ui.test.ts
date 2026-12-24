// @vitest-environment happy-dom
// "The bar knows the pane", a dry run in the pane (Labs: labs.bar, command.html#bar "the result is previewed in the pane
// before you commit", CONTRACT § 5 "A dry run in the pane"): with the bar anchored to a pane, arrowing onto one of that
// pane's own app's actions that declares a preview and changes nothing outside the app asks the app's frame to draw the
// result in its pane (`bar.preview`), with the plain input typed so far. The app's answer (`bar.preview.shown`) is said
// in the ghost line and the detail. Moving off, closing and running take it away (`bar.preview.end`) first; nothing runs
// until Return. Never for another app's action, one that sends data out or deletes, one with a secret in its input, a
// floating palette or with the lab off.
import { formatShortcut } from "@mini/kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatShortcut } from "@mini/kit";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ActionInfo } from "@mini/types";
import { activeWorkspaceId, apps, focusedId, layout, paletteOpen, winH, winW } from "../state/store";
import { emptyLayout, type ViewItem } from "../state/layout";
import { labBar } from "../state/labs";
import type { PaletteItem } from "../state/rank";
import { markReady, registerFrame } from "./bridge";
import { Palette } from "./Palette";
import { panePreviewAsk, undoPanePreviewAsk } from "./palette/panePreview";
import { barUndo, type BarUndo } from "./palette/barUndo";
import { parseAppMessage } from "../state/bridgeMsg";

const FILES = "dev.mini.files", NOTES = "dev.mini.notes";
const CREATE: ActionInfo = {
  id: "notes.create.v1", title: "Create a note", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes",
  input: { type: "object", properties: { text: { type: "string" }, pinned: { type: "boolean" } }, required: ["text"] },
  preview: { kind: "text", template: "Creates a note titled “{text}”" },
};
const SEARCH: ActionInfo = {
  id: "notes.search.v1", title: "Search notes", sideEffect: "none", handler: "worker", appId: NOTES, appName: "Notes",
  input: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  preview: { kind: "text", template: "Lists notes that contain every word of “{query}”. Changes nothing." },
};
const SHARE: ActionInfo = {
  id: "notes.share.v1", title: "Share a note", sideEffect: "external", handler: "worker", appId: NOTES, appName: "Notes",
  input: { type: "object", properties: { to: { type: "string" } } }, preview: { kind: "text", template: "Sends the note to {to}" },
};
const UNLOCK: ActionInfo = {
  id: "notes.unlock.v1", title: "Unlock a note", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes",
  input: { type: "object", properties: { id: { type: "string" }, password: { type: "string" } } }, preview: { kind: "text", template: "Unlocks note {id}" },
};
const PLAIN: ActionInfo = {
  id: "notes.list.v1", title: "List notes", sideEffect: "none", handler: "worker", appId: NOTES, appName: "Notes",
  input: { type: "object", properties: {} },
};
const REVEAL: ActionInfo = {
  id: "files.reveal.v1", title: "Reveal a path", sideEffect: "none", handler: "worker", appId: FILES, appName: "Files",
  input: { type: "object", properties: { path: { type: "string" } }, required: ["path"] }, preview: { kind: "text", template: "Shows {path} in Files" },
};
// The undos Notes answers with (one undo), each one of its own actions.
const REVERT: ActionInfo = {
  id: "notes.revisions.restore.v1", title: "Restore an earlier version of a note", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes",
  input: { type: "object", properties: { id: { type: "string" }, revisionId: { type: "string" }, expectedUpdatedAt: { type: "integer" } }, required: ["id", "revisionId"] },
  preview: { kind: "text", template: "Puts back version {revisionId} of note {id}" },
};
const TRASH: ActionInfo = {
  id: "notes.delete.v1", title: "Delete a note", sideEffect: "destructive", handler: "worker", appId: NOTES, appName: "Notes",
  input: { type: "object", properties: { id: { type: "string" }, expectedUpdatedAt: { type: "integer" } } }, preview: { kind: "text", template: "Moves note {id} to Trash" },
};
const RESTORE_CP: ActionInfo = {
  id: "files.checkpoint.restore.v1", title: "Restore a checkpoint", sideEffect: "local", handler: "worker", appId: FILES, appName: "Files",
  input: { type: "object", properties: { id: { type: "string" }, review: { type: "object" } }, required: ["id"] }, preview: { kind: "text", template: "Puts back checkpoint {id}" },
};
const HOST_ACTIONS = [CREATE, SEARCH, SHARE, UNLOCK, PLAIN, REVEAL];
const { invoke } = vi.hoisted(() => ({ invoke: vi.fn(async () => ({ status: "ok" })) }));

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => HOST_ACTIONS, coreSettings: async () => ({}), iconUrl: () => "", invoke } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
type Posted = { mini: 1; type: string; seq?: number; action?: string; input?: Record<string, unknown> };
const fakeWin = () => ({ postMessage: vi.fn() }) as unknown as Window & { postMessage: ReturnType<typeof vi.fn> };
const dryRuns = (w: { postMessage: ReturnType<typeof vi.fn> }) => w.postMessage.mock.calls.map(([m]) => m as Posted).filter((m) => m.type.startsWith("bar.preview"));
const lastAsk = (w: { postMessage: ReturnType<typeof vi.fn> }) => must(dryRuns(w).filter((m) => m.type === "bar.preview").at(-1), "dry-run ask");
const say = (source: Window, data: Record<string, unknown>) => act(() => { window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: source as unknown as MessageEventSource, origin: "null" })); });

let root: HTMLElement;
let els: HTMLElement[] = [];
let offs: (() => void)[] = [];
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const input = () => root.querySelector(".pal-head input") as HTMLInputElement;
const selected = () => root.querySelector<HTMLElement>(".pal-item[aria-selected='true']");
const ghostLine = () => root.querySelector<HTMLElement>(".pal-scrim .pal-ghost-line");
const type = async (text: string) => { act(() => { input().value = text; input().dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };
const key = async (k: string) => { act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); }); await flush(); };
async function select(title: string) {
  for (let i = 0; i < 40 && selected()?.querySelector(".a")?.textContent !== title; i++) await key("ArrowDown");
  expect(selected()?.querySelector(".a")?.textContent).toBe(title);
}
const fill = async (id: string, value: string) => {
  const f = root.querySelector(`#pf_${id}`) as HTMLInputElement | HTMLTextAreaElement;
  act(() => { f.value = value; f.dispatchEvent(new Event("input", { bubbles: true })); }); await flush();
};

const rect = (x: number, y: number, w: number, hh: number) => ({ left: x, top: y, width: w, height: hh, right: x + w, bottom: y + hh, x, y, toJSON: () => ({}) }) as DOMRect;
function box(el: HTMLElement, r: [number, number, number, number]) { el.getBoundingClientRect = () => rect(...r); document.body.appendChild(el); els.push(el); return el; }
function pane(id: string, r: [number, number, number, number]) {
  const el = document.createElement("section"); el.className = "pane"; el.dataset.pane = id;
  const body = document.createElement("div"); body.className = "pbody"; body.getBoundingClientRect = () => rect(r[0], r[1] + 34, r[2], r[3] - 34);
  el.appendChild(body);
  return box(el, r);
}
/** Files and Notes side by side, Notes focused, each with a running frame. */
function twoPanes() {
  apps.value = [FILES, NOTES].map((id) => ({ id, enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name: id === NOTES ? "Notes" : "Files", views: [{ id: "main", title: "Main" }], actions: [] } })) as never;
  const f: ViewItem = { id: "f1", appId: FILES, viewId: "main", slot: "pane" };
  const n: ViewItem = { id: "n1", appId: NOTES, viewId: "main", slot: "pane" };
  layout.value = { mode: 2, items: [f, n] } as never;
  focusedId.value = "n1";
  const area = document.createElement("div"); area.className = "panes"; box(area, [100, 50, 1200, 800]);
  pane("f1", [100, 50, 600, 800]);
  pane("n1", [700, 50, 600, 800]);
  const notesWin = fakeWin(), filesWin = fakeWin();
  const rn = registerFrame({ itemId: "n1", appId: NOTES, win: notesWin, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
  const rf = registerFrame({ itemId: "f1", appId: FILES, win: filesWin, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
  markReady(rn.ctx); markReady(rf.ctx);
  offs.push(rn.unregister, rf.unregister);
  return { notesWin, filesWin };
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = []; layout.value = emptyLayout(); focusedId.value = null;
  winW.value = 1400; winH.value = 900;
  labBar.value = true;
  paletteOpen.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  for (const el of els) el.remove();
  for (const off of offs) off();
  els = []; offs = [];
  labBar.value = false; paletteOpen.value = false;
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("a dry run in the pane", () => {
  it("asks the pane's app to draw the selected action with what was typed, and says what it drew", async () => {
    const { notesWin, filesWin } = twoPanes();
    act(() => render(h(Palette, {}), root)); await flush();
    await select("Create a note");
    let runs = dryRuns(notesWin);
    expect(runs.at(-1)).toMatchObject({ type: "bar.preview", action: "notes.create.v1", input: {} });
    await fill("text", "Ring buffers");
    runs = dryRuns(notesWin);
    const ask = must(runs.at(-1), "ask");
    expect(ask).toMatchObject({ type: "bar.preview", action: "notes.create.v1", input: { text: "Ring buffers" } });
    // Each new ask takes the one before away first.
    expect(runs.at(-2)).toMatchObject({ type: "bar.preview.end", seq: must(runs.at(-3), "earlier ask").seq });
    // Until the app answers, the ghost line keeps the sentence from the catalog.
    expect(ghostLine()?.querySelector(".pal-ghost-line-cap")?.textContent).toBe(`Preview · ${formatShortcut("Enter")} run · esc cancel`);
    say(notesWin, { type: "bar.preview.shown", seq: ask.seq, shown: true, label: "A new note at the top of the list" });
    await flush();
    // The app's own drawing takes the ghost line's place at the pane's bottom edge.
    expect(ghostLine()).toBeNull();
    expect(root.querySelector(".pal-app-preview-pane")?.textContent).toBe("Notes shows it in its pane: A new note at the top of the list.");
    const desc = must(must(selected(), "selected row").getAttribute("aria-describedby"), "description id");
    expect(document.getElementById(desc)?.textContent).toContain("Notes shows it in its pane");
    // Another frame never hears of it, and nothing ran.
    expect(dryRuns(filesWin)).toEqual([]);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("drops an answer from another frame or for an older ask", async () => {
    const { notesWin, filesWin } = twoPanes();
    act(() => render(h(Palette, {}), root)); await flush();
    await select("Create a note");
    await flush();
    const ask = lastAsk(notesWin);
    say(filesWin, { type: "bar.preview.shown", seq: ask.seq, shown: true, label: "From Files" });
    say(notesWin, { type: "bar.preview.shown", seq: must(ask.seq, "seq") - 1, shown: true, label: "Too old" });
    await flush();
    expect(root.querySelector(".pal-app-preview-pane")).toBeNull();
    expect(ghostLine()?.querySelector(".pal-ghost-line-cap")?.textContent).toBe(`Preview · ${formatShortcut("Enter")} run · esc cancel`);
  });

  it("moving to a row with no dry run, and closing, take the drawing away", async () => {
    const { notesWin } = twoPanes();
    act(() => render(h(Palette, {}), root)); await flush();
    await select("Create a note");
    await flush();
    const ask = lastAsk(notesWin);
    say(notesWin, { type: "bar.preview.shown", seq: ask.seq, shown: true });
    await flush();
    await select("List notes");
    // Whatever row the arrows passed on the way, the last ask out is taken away, and so was the one the app answered.
    expect(dryRuns(notesWin).at(-1)).toEqual({ mini: 1, type: "bar.preview.end", seq: lastAsk(notesWin).seq });
    expect(dryRuns(notesWin)).toContainEqual({ mini: 1, type: "bar.preview.end", seq: ask.seq });
    expect(root.querySelector(".pal-app-preview-pane")).toBeNull();
    await type("search notes");
    await select("Search notes");
    await flush();
    const again = lastAsk(notesWin);
    expect(again).toMatchObject({ type: "bar.preview", action: "notes.search.v1" });
    act(() => { paletteOpen.value = false; }); await flush();
    act(() => render(null, root)); await flush();
    expect(dryRuns(notesWin).at(-1)).toEqual({ mini: 1, type: "bar.preview.end", seq: again.seq });
  });

  it("running takes the drawing away before the action runs, and runs it only on Return", async () => {
    const { notesWin } = twoPanes();
    const order: string[] = [];
    notesWin.postMessage.mockImplementation((m: Posted) => { if (m.type.startsWith("bar.preview")) order.push(m.type); });
    invoke.mockImplementation(async () => { order.push("invoke"); return { status: "ok" }; });
    act(() => render(h(Palette, {}), root)); await flush();
    await type("Buy milk");
    await select("Save as a note: \"Buy milk\"");
    expect(dryRuns(notesWin).at(-1)).toMatchObject({ type: "bar.preview", action: "notes.create.v1", input: { text: "Buy milk" } });
    expect(invoke).not.toHaveBeenCalled();
    await key("Enter");
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(order.slice(-2)).toEqual(["bar.preview.end", "invoke"]);
  });

  it("never for another app's action, one that sends data out, one with a secret, or with the lab off", async () => {
    const { notesWin, filesWin } = twoPanes();
    act(() => render(h(Palette, {}), root)); await flush();
    await type("reveal a path");
    notesWin.postMessage.mockClear();
    await select("Reveal a path");
    await type("share a note");
    await select("Share a note");
    await type("unlock a note");
    await select("Unlock a note");
    expect(dryRuns(notesWin).filter((m) => m.type === "bar.preview")).toEqual([]);
    expect(dryRuns(filesWin)).toEqual([]);
    act(() => render(null, root)); await flush();
    labBar.value = false;
    notesWin.postMessage.mockClear();
    act(() => render(h(Palette, {}), root)); await flush();
    await type("create a note");
    await select("Create a note");
    expect(dryRuns(notesWin).filter((m) => m.type === "bar.preview")).toEqual([]);
  });
});

describe("panePreviewAsk", () => {
  const row = (a: ActionInfo): PaletteItem => ({ id: `action:${a.id}`, kind: "action", title: a.title, sub: a.id, data: a });
  it("sends only the declared keys with plain values, and nothing empty", () => {
    expect(panePreviewAsk(row(CREATE), { text: "Plan", pinned: true, stray: "x", empty: "" }, NOTES)).toEqual({ actionId: "notes.create.v1", appId: NOTES, input: { text: "Plan", pinned: true } });
    expect(panePreviewAsk(row(CREATE), { text: "" }, NOTES)).toEqual({ actionId: "notes.create.v1", appId: NOTES, input: {} });
  });
  it("is null for another pane's app, no preview, an action that reaches out, a secret, a card number or structured input", () => {
    expect(panePreviewAsk(row(CREATE), { text: "x" }, FILES)).toBeNull();
    expect(panePreviewAsk(row(CREATE), { text: "x" }, null)).toBeNull();
    expect(panePreviewAsk(row(PLAIN), {}, NOTES)).toBeNull();
    expect(panePreviewAsk(row(SHARE), { to: "a@b.c" }, NOTES)).toBeNull();
    expect(panePreviewAsk(row(UNLOCK), { id: "n1" }, NOTES)).toBeNull();
    expect(panePreviewAsk(row(CREATE), { text: "4111 1111 1111 1111" }, NOTES)).toBeNull();
    // Round two hundred and fifteen: a card number however its digits are separated.
    for (const v of ["4242.4242.4242.4242", "Pay 4242/4242/4242/4242 now", "4242_4242_4242_4242", "4242 4242-4242.4242"]) expect(panePreviewAsk(row(CREATE), { text: v }, NOTES), v).toBeNull();
    expect(panePreviewAsk(row(CREATE), { text: { a: 1 } }, NOTES)).toBeNull();
    expect(panePreviewAsk(row(CREATE), { text: "x".repeat(2001) }, NOTES)).toBeNull();
  });
});

describe("the Undo row draws in the pane too", () => {
  const undo = (action: ActionInfo, input: Record<string, unknown>, extra: Partial<BarUndo> = {}): BarUndo => ({
    id: "u1", appId: action.appId, appName: action.appName ?? action.appId, workspace: activeWorkspaceId.peek(), from: "Update a note",
    action: action.id, input, line: "Put back “Ring buffers” as it was", at: Date.now(), ...extra,
  });
  beforeEach(() => { HOST_ACTIONS.push(REVERT, TRASH); });
  afterEach(() => { HOST_ACTIONS.splice(HOST_ACTIONS.indexOf(REVERT), 2); barUndo.value = null; });

  it("asks the pane's app to draw what the undo would put back, says so in the undo's detail, and runs nothing", async () => {
    const { notesWin, filesWin } = twoPanes();
    barUndo.value = undo(REVERT, { id: "n_1", revisionId: "r_1", expectedUpdatedAt: 5 });
    act(() => render(h(Palette, {}), root)); await flush();
    await select("Undo Update a note");
    const ask = lastAsk(notesWin);
    expect(ask).toMatchObject({ type: "bar.preview", action: "notes.revisions.restore.v1", input: { id: "n_1", revisionId: "r_1", expectedUpdatedAt: 5 } });
    // An undo row draws no ghost line of its own: it has no sentence typed for it.
    expect(ghostLine()).toBeNull();
    say(notesWin, { type: "bar.preview.shown", seq: ask.seq, shown: true, label: "“Ring buffers v2” would go back to “Ring buffers”" });
    await flush();
    expect(root.querySelector("[data-undo-pane='shown']")?.textContent).toBe("Notes shows what it would put back in its pane: “Ring buffers v2” would go back to “Ring buffers”. Nothing changes until you press Undo.");
    expect(root.querySelector(".pal-app-preview")).toBeNull();
    expect(dryRuns(filesWin)).toEqual([]);
    expect(invoke).not.toHaveBeenCalled();
    // Moving off it takes the drawing away.
    await key("ArrowUp");
    expect(dryRuns(notesWin)).toContainEqual({ mini: 1, type: "bar.preview.end", seq: ask.seq });
    expect(root.querySelector("[data-undo-pane]")).toBeNull();
  });

  it("the press that runs the undo takes the drawing away first", async () => {
    const { notesWin } = twoPanes();
    const order: string[] = [];
    notesWin.postMessage.mockImplementation((m: Posted) => { if (m.type.startsWith("bar.preview")) order.push(m.type); });
    invoke.mockImplementation(async () => { order.push("invoke"); return { status: "ok" }; });
    barUndo.value = undo(REVERT, { id: "n_1", revisionId: "r_1" });
    act(() => render(h(Palette, {}), root)); await flush();
    await select("Undo Update a note");
    expect(order.at(-1)).toBe("bar.preview");
    expect(invoke).not.toHaveBeenCalled();
    await key("Enter");
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(order.slice(-2)).toEqual(["bar.preview.end", "invoke"]);
  });

  it("never for an undo that deletes (it keeps its confirm step), or with the lab off", async () => {
    const { notesWin } = twoPanes();
    barUndo.value = undo(TRASH, { id: "n_1", expectedUpdatedAt: 5 }, { from: "Create a note" });
    act(() => render(h(Palette, {}), root)); await flush();
    await select("Undo Create a note");
    expect(dryRuns(notesWin).filter((m) => m.type === "bar.preview" && m.action === "notes.delete.v1")).toEqual([]);
    expect(root.querySelector("[data-undo-pane]")).toBeNull();
    act(() => render(null, root)); await flush();
    barUndo.value = undo(REVERT, { id: "n_1", revisionId: "r_1" });
    labBar.value = false;
    notesWin.postMessage.mockClear();
    act(() => render(h(Palette, {}), root)); await flush();
    for (let i = 0; i < 12; i++) await key("ArrowDown");
    expect(dryRuns(notesWin).filter((m) => m.type === "bar.preview")).toEqual([]);
  });
});

describe("undoPanePreviewAsk", () => {
  const u = (action: ActionInfo, input: Record<string, unknown>) => ({ undo: { appId: action.appId, input }, action });
  it("sends the undo's own input, its declared plain keys only, leaving out a structured guard", () => {
    expect(undoPanePreviewAsk(u(REVERT, { id: "n_1", revisionId: "r_1", expectedUpdatedAt: 5, stray: "x" }), NOTES)).toEqual({ actionId: "notes.revisions.restore.v1", appId: NOTES, input: { id: "n_1", revisionId: "r_1", expectedUpdatedAt: 5 } });
    expect(undoPanePreviewAsk(u(RESTORE_CP, { id: "cp_1", review: { path: "a.md", currentHash: "0123456789abcdef" } }), FILES)).toEqual({ actionId: "files.checkpoint.restore.v1", appId: FILES, input: { id: "cp_1" } });
  });
  it("asks the Editor to draw its write undo with the kept copy's id, the path and the written text's hash, and nothing else", () => {
    // As apps/editor/manifest.json declares it: local, with a preview, and no field that reads as a secret.
    const EDITOR = "dev.mini.editor";
    const PUT_BACK: ActionInfo = {
      id: "editor.write.undo.v1", title: "Put a file back as it was before a write", sideEffect: "local", handler: "worker", appId: EDITOR, appName: "Editor",
      input: { type: "object", properties: { id: { type: "string" }, path: { type: "string" }, writtenHash: { type: "string" } }, required: ["id", "path", "writtenHash"] },
      preview: { kind: "text", template: "Puts {path} back as it was before your write from the bar, only while the file still holds what that write left there" },
    };
    const input = { id: "uw_3f1c9a2e", path: "src/util.ts", writtenHash: "h0123456789abcdef" };
    expect(undoPanePreviewAsk(u(PUT_BACK, input), EDITOR)).toEqual({ actionId: "editor.write.undo.v1", appId: EDITOR, input });
    expect(undoPanePreviewAsk(u(PUT_BACK, input), NOTES)).toBeNull();
  });
  it("is null for another pane, no undo, an undo that deletes or reaches out, or a secret", () => {
    expect(undoPanePreviewAsk(u(REVERT, { id: "n_1", revisionId: "r_1" }), FILES)).toBeNull();
    expect(undoPanePreviewAsk(null, NOTES)).toBeNull();
    expect(undoPanePreviewAsk(u(REVERT, { id: "n_1" }), null)).toBeNull();
    expect(undoPanePreviewAsk(u(TRASH, { id: "n_1" }), NOTES)).toBeNull();
    expect(undoPanePreviewAsk(u(SHARE, { to: "a@b.c" }), NOTES)).toBeNull();
    expect(undoPanePreviewAsk(u(UNLOCK, { id: "n_1" }), NOTES)).toBeNull();
    expect(undoPanePreviewAsk(u(REVERT, { id: "4111 1111 1111 1111", revisionId: "r" }), NOTES)).toBeNull();
    expect(undoPanePreviewAsk({ undo: { appId: FILES, input: { id: "n_1", revisionId: "r_1" } }, action: REVERT }, NOTES)).toBeNull();
  });
});

describe("bar.preview.shown from a frame", () => {
  it("is checked before the shell reads it", () => {
    const win = fakeWin();
    const ev = (data: unknown) => parseAppMessage({ data, source: win, origin: "null" }, win, "http://127.0.0.1:7410");
    expect(ev({ mini: 1, type: "bar.preview.shown", seq: 3, shown: true, label: "2 notes match" })).toEqual({ type: "bar.preview.shown", seq: 3, shown: true, label: "2 notes match" });
    expect(ev({ mini: 1, type: "bar.preview.shown", seq: "3", shown: true })).toBeNull();
  });
});
