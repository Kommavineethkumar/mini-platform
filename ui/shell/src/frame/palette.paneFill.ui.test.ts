// @vitest-environment happy-dom
// "The bar knows the pane", filled in from the pane (Labs: labs.bar, command.html#bar, CONTRACT § 5 "Filled in from the
// pane"): with the bar anchored to a pane, selecting one of that pane's own app's actions asks the app which empty fields of
// the form it can fill from what it shows (`bar.fill`). Its answer (`bar.fill.shown`) goes into the form, with a line saying
// where it came from; Return from the list then moves into the form instead of running, and nothing runs until the person
// presses in the form. Never for another app's action, one that sends data out or deletes, one with a secret field, a
// narrow window (no form on screen) or with the lab off, and never over a value the person typed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ActionInfo } from "@mini/types";
import { apps, focusedId, layout, paletteOpen, winH, winW } from "../state/store";
import { emptyLayout, type ViewItem } from "../state/layout";
import { labBar } from "../state/labs";
import { schemaToFields } from "../state/schema";
import { markReady, registerFrame } from "./bridge";
import { Palette } from "./Palette";
import { applyPaneFill, fillValues, filledFromPane, paneFillAsk, paneFillLine } from "./palette/paneFill";

const FILES = "dev.mini.files", NOTES = "dev.mini.notes";
const UPDATE: ActionInfo = {
  id: "notes.update.v1", title: "Update a note", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes",
  input: { type: "object", properties: { id: { type: "string" }, text: { type: "string" }, pinned: { type: "boolean" }, expectedUpdatedAt: { type: "integer", minimum: 0 } }, required: ["id"] },
};
const DELETE: ActionInfo = {
  id: "notes.delete.v1", title: "Delete a note", sideEffect: "destructive", handler: "worker", appId: NOTES, appName: "Notes",
  input: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
};
const UNLOCK: ActionInfo = {
  id: "notes.unlock.v1", title: "Unlock a note", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes",
  input: { type: "object", properties: { id: { type: "string" }, password: { type: "string" } } },
};
const REVEAL: ActionInfo = {
  id: "files.reveal.v1", title: "Reveal a path", sideEffect: "none", handler: "worker", appId: FILES, appName: "Files",
  input: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
};
const HOST_ACTIONS = [UPDATE, DELETE, UNLOCK, REVEAL];
const { invoke } = vi.hoisted(() => ({ invoke: vi.fn(async () => ({ status: "ok" })) }));

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => HOST_ACTIONS, coreSettings: async () => ({}), iconUrl: () => "", invoke } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
type Posted = { mini: 1; type: string; seq: number; action?: string; fields?: string[] };
const fakeWin = () => ({ postMessage: vi.fn() }) as unknown as Window & { postMessage: ReturnType<typeof vi.fn> };
const fillAsks = (w: { postMessage: ReturnType<typeof vi.fn> }) => w.postMessage.mock.calls.map(([m]) => m as Posted).filter((m) => m.type === "bar.fill");
const lastAsk = (w: { postMessage: ReturnType<typeof vi.fn> }) => must(fillAsks(w).at(-1), "fill ask");
const say = (source: Window, data: Record<string, unknown>) => act(() => { window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: source as unknown as MessageEventSource, origin: "null" })); });

let root: HTMLElement;
let els: HTMLElement[] = [];
let offs: (() => void)[] = [];
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const input = () => root.querySelector(".pal-head input") as HTMLInputElement;
const selected = () => root.querySelector<HTMLElement>(".pal-item[aria-selected='true']");
const field = (id: string) => root.querySelector(`#pf_${id}`) as HTMLInputElement | null;
const line = () => root.querySelector<HTMLElement>("[data-pane-fill='shown']");
const key = async (k: string) => { act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); }); await flush(); };
async function select(title: string) {
  for (let i = 0; i < 40 && selected()?.querySelector(".a")?.textContent !== title; i++) await key("ArrowDown");
  expect(selected()?.querySelector(".a")?.textContent).toBe(title);
}
const typeIn = async (id: string, value: string) => {
  const f = must(field(id), `field ${id}`);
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
const open = async () => { act(() => render(h(Palette, {}), root)); await flush(); };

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

describe("filled in from the pane", () => {
  it("asks the pane's app for the empty plain fields and puts its answer in the form, with a line saying so", async () => {
    const { notesWin, filesWin } = twoPanes();
    await open();
    await select("Update a note");
    const ask = lastAsk(notesWin);
    // Booleans keep the action's own default, so only the text and number fields are asked about.
    expect(ask).toMatchObject({ type: "bar.fill", action: "notes.update.v1", fields: ["id", "text", "expectedUpdatedAt"] });
    expect(line()).toBeNull();
    say(notesWin, { type: "bar.fill.shown", seq: ask.seq, values: { id: "n-7", pinned: "true", other: "x" }, labels: { id: "“Standup · Q3”" } });
    await flush();
    expect(field("id")?.value).toBe("n-7");
    expect(field("text")?.value).toBe("");
    expect(line()?.textContent).toBe("Filled in from the Notes pane: Id is “Standup · Q3”. Change it if you mean another.");
    expect(fillAsks(filesWin)).toEqual([]);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("Return from the list moves into the form; the press in the form runs it", async () => {
    const { notesWin } = twoPanes();
    await open();
    await select("Update a note");
    say(notesWin, { type: "bar.fill.shown", seq: lastAsk(notesWin).seq, values: { id: "n-7" } });
    await flush();
    await key("Enter");
    expect(invoke).not.toHaveBeenCalled();
    // Focus goes to the first field the pane did not fill.
    expect(document.activeElement).toBe(field("text"));
    await typeIn("text", "Shorter standup");
    act(() => { must(root.querySelector<HTMLFormElement>(".pal-detail form"), "form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await flush();
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(invoke.mock.calls[0])).toContain("\"id\":\"n-7\"");
    expect(JSON.stringify(invoke.mock.calls[0])).toContain("Shorter standup");
  });

  it("never writes over what the person typed, and drops answers from another frame or an older ask", async () => {
    const { notesWin, filesWin } = twoPanes();
    await open();
    await select("Update a note");
    const ask = lastAsk(notesWin);
    say(filesWin, { type: "bar.fill.shown", seq: ask.seq, values: { id: "from-files" } });
    say(notesWin, { type: "bar.fill.shown", seq: ask.seq - 1, values: { id: "too-old" } });
    await flush();
    expect(field("id")?.value).toBe("");
    await typeIn("id", "mine");
    say(notesWin, { type: "bar.fill.shown", seq: ask.seq, values: { id: "n-7", text: "4111 1111 1111 1111", expectedUpdatedAt: 1.5 } });
    await flush();
    expect(field("id")?.value).toBe("mine");
    // A card number and a fraction for a whole-number field are never put in.
    expect(field("text")?.value).toBe("");
    expect(field("expectedUpdatedAt")?.value).toBe("");
    expect(line()).toBeNull();
  });

  it("the line goes once the person changes the value", async () => {
    const { notesWin } = twoPanes();
    await open();
    await select("Update a note");
    say(notesWin, { type: "bar.fill.shown", seq: lastAsk(notesWin).seq, values: { id: "n-7" } });
    await flush();
    expect(line()).not.toBeNull();
    await typeIn("id", "n-8");
    expect(line()).toBeNull();
    // Return from the list now runs as before: the value is the person's own.
    await key("Enter");
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("never for a delete, a secret field, another app's action, a narrow window or with the lab off", async () => {
    const { notesWin, filesWin } = twoPanes();
    await open();
    await select("Delete a note");
    await select("Unlock a note");
    // The arrows may pass Update a note on the way; nothing is asked for the delete or the action with a password.
    expect(fillAsks(notesWin).filter((m) => m.action !== "notes.update.v1")).toEqual([]);
    notesWin.postMessage.mockClear();
    act(() => { input().value = "reveal"; input().dispatchEvent(new Event("input", { bubbles: true })); }); await flush();
    await select("Reveal a path");
    expect(fillAsks(notesWin)).toEqual([]);
    expect(fillAsks(filesWin)).toEqual([]);
    act(() => render(null, root)); await flush();
    winW.value = 700;
    await open();
    await select("Update a note");
    expect(fillAsks(notesWin)).toEqual([]);
    act(() => render(null, root)); await flush();
    winW.value = 1400; labBar.value = false;
    await open();
    await select("Update a note");
    expect(fillAsks(notesWin)).toEqual([]);
  });
});

describe("paneFill, the pure parts", () => {
  const fields = schemaToFields(UPDATE.input);
  it("asks only for the pane's own app's quiet actions, without secrets, about empty plain fields", () => {
    const row = (a: ActionInfo) => ({ id: `action:${a.id}`, kind: "action", title: a.title, data: a }) as const;
    expect(paneFillAsk(row(UPDATE), fields, { id: "", text: "", pinned: false, expectedUpdatedAt: "" }, NOTES)).toEqual({ actionId: "notes.update.v1", appId: NOTES, fields: ["id", "text", "expectedUpdatedAt"] });
    expect(paneFillAsk(row(UPDATE), fields, { id: "", text: "x", pinned: false, expectedUpdatedAt: "3" }, NOTES)?.fields).toEqual(["id"]);
    expect(paneFillAsk(row(UPDATE), fields, { id: "", text: "", pinned: false }, FILES)).toBeNull();
    expect(paneFillAsk(row(DELETE), schemaToFields(DELETE.input), { id: "" }, NOTES)).toBeNull();
    expect(paneFillAsk(row(UNLOCK), schemaToFields(UNLOCK.input), { id: "", password: "" }, NOTES)).toBeNull();
    expect(paneFillAsk(row(UPDATE), fields, { id: "", text: "" }, null)).toBeNull();
  });
  it("turns an answer into form values, applies it to empty fields only and words the line", () => {
    const got = fillValues(fields, ["id", "expectedUpdatedAt"], { id: "n-7", expectedUpdatedAt: -1, text: "not asked" }, { id: "“Standup”", text: "x" });
    expect(got).toEqual({ values: { id: "n-7" }, labels: { id: "“Standup”" } });
    expect(fillValues(fields, ["expectedUpdatedAt"], { expectedUpdatedAt: "1700000000000" }).values).toEqual({ expectedUpdatedAt: "1700000000000" });
    // Round two hundred and fifteen: never a card number, however its digits are separated; a date still fills.
    for (const v of ["4242.4242.4242.4242", "4242/4242/4242/4242", "4242_4242_4242_4242", "4242 4242-4242.4242"]) expect(fillValues(fields, ["id"], { id: v }).values, v).toEqual({});
    expect(fillValues(fields, ["id"], { id: "10.12.2026" }).values).toEqual({ id: "10.12.2026" });
    const form = { id: "", text: "typed", pinned: false };
    expect(applyPaneFill(form, { values: { id: "n-7", text: "over" } })).toEqual({ id: "n-7", text: "typed", pinned: false });
    expect(applyPaneFill(form, { values: { text: "over" } })).toBe(form);
    const fill = { values: { id: "n-7", text: "Hi" }, labels: { id: "“Standup”" } };
    const keys = filledFromPane(fields, { id: "n-7", text: "Hi" }, fill);
    expect(keys).toEqual(["id", "text"]);
    expect(paneFillLine("Notes", fields, keys, fill)).toBe("Filled in from the Notes pane: Id is “Standup”; Text is “Hi”. Change them if you mean another.");
    expect(paneFillLine("Notes", fields, [], fill)).toBeNull();
  });
});
