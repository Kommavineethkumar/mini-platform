// @vitest-environment happy-dom
// "The bar knows the pane", plain words for the pane's verbs (Labs: labs.bar, command.html#bar: "Type plain words ... the
// result is previewed in the pane before you commit"). Over a pane, typing one of its app's verbs and what it acts on
// ("find ring") makes a row of that action with the words in its form, which leads the bar; the pane draws its dry run from
// them, the pane's fill still fills the rest, and only the person's press runs it. Nothing with the lab off, over another
// app's pane, or in the floating palette; an action that sends data out still waits for its confirm step.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ActionInfo } from "@mini/types";
import { apps, focusedId, layout, paletteOpen, winH, winW } from "../state/store";
import { emptyLayout, type ViewItem } from "../state/layout";
import { labBar } from "../state/labs";
import { markReady, registerFrame } from "./bridge";
import { Palette } from "./Palette";

const FILES = "dev.mini.files", NOTES = "dev.mini.notes";
const SEARCH: ActionInfo = {
  id: "notes.search.v1", title: "Search notes", sideEffect: "none", handler: "worker", appId: NOTES, appName: "Notes",
  input: { type: "object", properties: { query: { type: "string" }, limit: { type: "integer", minimum: 1 } }, required: ["query"] },
  preview: { kind: "text", template: "Lists notes that contain every word of “{query}”." },
} as ActionInfo;
const APPEND: ActionInfo = {
  id: "notes.append.v1", title: "Append to a note", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes",
  input: { type: "object", properties: { id: { type: "string" }, text: { type: "string" } }, required: ["id", "text"] },
};
const MAIL: ActionInfo = {
  id: "notes.mail.v1", title: "Mail a note", sideEffect: "external", handler: "worker", appId: NOTES, appName: "Notes",
  input: { type: "object", properties: { to: { type: "string" } }, required: ["to"] },
};
const FIND_FILES: ActionInfo = {
  id: "files.search.v1", title: "Search files", sideEffect: "local", handler: "worker", appId: FILES, appName: "Files",
  input: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
};
const HOST_ACTIONS = [SEARCH, APPEND, MAIL, FIND_FILES];
const { invoke } = vi.hoisted(() => ({ invoke: vi.fn(async () => ({ status: "ok" })) }));

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => HOST_ACTIONS, coreSettings: async () => ({}), iconUrl: () => "", invoke } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
type Posted = { mini: 1; type: string; seq: number; action?: string; input?: Record<string, unknown>; fields?: string[] };
const fakeWin = () => ({ postMessage: vi.fn() }) as unknown as Window & { postMessage: ReturnType<typeof vi.fn> };
const posted = (w: { postMessage: ReturnType<typeof vi.fn> }, type: string) => w.postMessage.mock.calls.map(([m]) => m as Posted).filter((m) => m.type === type);
const say = (source: Window, data: Record<string, unknown>) => act(() => { window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: source as unknown as MessageEventSource, origin: "null" })); });

let root: HTMLElement;
let els: HTMLElement[] = [];
let offs: (() => void)[] = [];
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const input = () => root.querySelector(".pal-head input") as HTMLInputElement;
const selected = () => root.querySelector<HTMLElement>(".pal-item[aria-selected='true']");
const field = (id: string) => root.querySelector(`#pf_${id}`) as HTMLInputElement | null;
const wordsGroup = () => root.querySelector<HTMLElement>("[data-group='bar:words']");
const line = () => root.querySelector<HTMLElement>("[data-bar-words='shown']");
const key = async (k: string) => { act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); }); await flush(); };
const type = async (text: string) => { act(() => { input().value = text; input().dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };

const rect = (x: number, y: number, w: number, hh: number) => ({ left: x, top: y, width: w, height: hh, right: x + w, bottom: y + hh, x, y, toJSON: () => ({}) }) as DOMRect;
function box(el: HTMLElement, r: [number, number, number, number]) { el.getBoundingClientRect = () => rect(...r); document.body.appendChild(el); els.push(el); return el; }
function pane(id: string, r: [number, number, number, number]) {
  const el = document.createElement("section"); el.className = "pane"; el.dataset.pane = id;
  const body = document.createElement("div"); body.className = "pbody"; body.getBoundingClientRect = () => rect(r[0], r[1] + 34, r[2], r[3] - 34);
  el.appendChild(body);
  return box(el, r);
}
/** Files and Notes side by side, `focus` focused, each with a running frame. */
function twoPanes(focus = "n1") {
  apps.value = [FILES, NOTES].map((id) => ({ id, enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name: id === NOTES ? "Notes" : "Files", views: [{ id: "main", title: "Main" }], actions: [] } })) as never;
  const f: ViewItem = { id: "f1", appId: FILES, viewId: "main", slot: "pane" };
  const n: ViewItem = { id: "n1", appId: NOTES, viewId: "main", slot: "pane" };
  layout.value = { mode: 2, items: [f, n] } as never;
  focusedId.value = focus;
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
const open = async (props: Record<string, unknown> = {}) => { act(() => render(h(Palette, props), root)); await flush(); };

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

describe("plain words for the pane's verbs", () => {
  it("makes the pane's verb a row with the words in its form, leading the bar, and the pane draws it from them", async () => {
    const { notesWin, filesWin } = twoPanes();
    await open();
    await type("find ring");
    expect(wordsGroup()?.getAttribute("aria-label")).toBe("In Notes, with your words");
    expect(selected()?.querySelector(".a")?.textContent).toBe("Search notes: “ring”");
    expect(field("query")?.value).toBe("ring");
    expect(line()?.textContent).toBe("Your words fill Query: “ring”. Change it here if you mean something else.");
    expect(posted(notesWin, "bar.preview").at(-1)).toMatchObject({ action: "notes.search.v1", input: { query: "ring" } });
    // Typing on follows the words; the other app's pane is never asked.
    await type("find ring buffers");
    expect(field("query")?.value).toBe("ring buffers");
    expect(posted(notesWin, "bar.preview").at(-1)).toMatchObject({ input: { query: "ring buffers" } });
    expect(posted(filesWin, "bar.preview")).toEqual([]);
    expect(invoke).not.toHaveBeenCalled();
    // The person's Return runs exactly what the form shows.
    await key("Enter");
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith({ action: "notes.search.v1", input: { query: "ring buffers" } });
  });

  it("follows a row whose whole title is what was typed, in place of taking its last word as something to act on", async () => {
    twoPanes();
    await open();
    await type("search files");
    expect(selected()?.querySelector(".a")?.textContent).toBe("Search files");
    expect(wordsGroup()?.querySelector(".a")?.textContent).toBe("Search notes: “files”");
  });

  it("keeps what the pane filled while the words change, and Return then moves into the form", async () => {
    const { notesWin } = twoPanes();
    await open();
    await type("append ship it");
    expect(selected()?.querySelector(".a")?.textContent).toBe("Append to a note: “ship it”");
    const ask = must(posted(notesWin, "bar.fill").at(-1), "fill ask");
    // The words' field is not asked about: it holds the words.
    expect(ask).toMatchObject({ action: "notes.append.v1", fields: ["id"] });
    say(notesWin, { type: "bar.fill.shown", seq: ask.seq, values: { id: "n-7" } });
    await flush();
    expect(field("id")?.value).toBe("n-7");
    await type("append ship it Thursday");
    expect(field("text")?.value).toBe("ship it Thursday");
    expect(field("id")?.value).toBe("n-7");
    await key("Enter");
    expect(invoke).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(field("id"));
  });

  it("a person's own edit of the words' field stands until the words change", async () => {
    twoPanes();
    await open();
    await type("search ring");
    const f = must(field("query"), "query");
    act(() => { f.value = "rings"; f.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
    expect(field("query")?.value).toBe("rings");
    expect(line()).toBeNull();
  });

  it("an action that sends data out waits for its confirm step", async () => {
    twoPanes();
    await open();
    await type("mail ana@example.com");
    expect(selected()?.querySelector(".a")?.textContent).toBe("Mail a note: “ana@example.com”");
    await key("Enter");
    expect(invoke).not.toHaveBeenCalled();
    expect(root.querySelector(".pal-confirm")?.textContent).toContain("Mail a note sends data out of Mini through Notes. Run it?");
  });

  it("offers nothing with the lab off, over another app's pane, or in the floating palette", async () => {
    twoPanes();
    labBar.value = false;
    await open();
    await type("find ring");
    expect(wordsGroup()).toBeNull();
    act(() => render(null, root));

    labBar.value = true;
    focusedId.value = "f1";
    await open();
    await type("find ring");
    expect(wordsGroup()?.textContent).toContain("Search files: “ring”");
    expect(wordsGroup()?.textContent).not.toContain("Search notes");
    act(() => render(null, root));

    focusedId.value = "n1";
    await open({ standalone: true });
    await type("find ring");
    expect(wordsGroup()).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });
});
