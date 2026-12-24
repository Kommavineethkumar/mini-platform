// @vitest-environment happy-dom
// Consolidated Palette UI suite (app preview, pane fill, pane fill anchor, pane preview, preview, words, words both, words numbers, why) using paletteRecallHarness.
import { parseAppMessage } from "../state/bridgeMsg";
import { labBar } from "../state/labs";
import { emptyLayout, type ViewItem } from "../state/layout";
import type { PaletteItem } from "../state/rank";
import { schemaToFields } from "../state/schema";
import { activeWorkspaceId, apps, focusedId, layout, paletteOpen, winH, winW } from "../state/store";
import { Palette } from "./Palette";
import { markReady, registerFrame } from "./bridge";
import { ghostLineBox, rowAppPreview } from "./palette/appPreview";
import { barUndo, type BarUndo } from "./palette/barUndo";
import { applyPaneFill, fillValues, filledFromPane, paneFillAsk, paneFillLine } from "./palette/paneFill";
import { panePreviewAsk, undoPanePreviewAsk } from "./palette/panePreview";
import { DOCK_SHARE, PREVIEW_COMMANDS, barPreview, rowCommand, type PreviewContext } from "./palette/preview";
import { enterWord, formatShortcut } from "@mini/kit";
import type { ActionInfo } from "@mini/types";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePaletteRecallEnv, must, flush } from "./paletteRecall.fixture";

const mockApi = vi.hoisted(() => ({
  actions: async () => [] as unknown[],
  coreSettings: async () => ({}) as Record<string, unknown>,
  saveCoreSettings: async () => ({}) as unknown,
  iconUrl: () => "",
  invoke: async (..._args: unknown[]): Promise<unknown> => ({ status: "ok", invocation: "i", output: {} }),
  usage: async (): Promise<unknown> => ({ enabled: false, proactive: false, apps: [], recent: [] }),
  usageRecord: async (): Promise<unknown> => ({ recorded: true }),
}));

function resetMockApi() {
  mockApi.actions = async () => [];
  mockApi.coreSettings = async () => ({});
  mockApi.saveCoreSettings = async () => ({});
  mockApi.iconUrl = () => "";
  mockApi.invoke = async () => ({ status: "ok", invocation: "i", output: {} });
  mockApi.usage = async () => ({ enabled: false, proactive: false, apps: [], recent: [] });
  mockApi.usageRecord = async () => ({ recorded: true });
}

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return {
    ...m,
    api: {
      ...m.api,
      actions: (...a: unknown[]) => (mockApi.actions as (...x: unknown[]) => unknown)(...a),
      coreSettings: (...a: unknown[]) => (mockApi.coreSettings as (...x: unknown[]) => unknown)(...a),
      saveCoreSettings: (...a: unknown[]) => (mockApi.saveCoreSettings as (...x: unknown[]) => unknown)(...a),
      iconUrl: (...a: unknown[]) => (mockApi.iconUrl as (...x: unknown[]) => unknown)(...a),
      invoke: (...a: unknown[]) => (mockApi.invoke as (...x: unknown[]) => unknown)(...a),
      usage: (...a: unknown[]) => (mockApi.usage as (...x: unknown[]) => unknown)(...a),
      usageRecord: (...a: unknown[]) => (mockApi.usageRecord as (...x: unknown[]) => unknown)(...a),
    },
  };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

const env = usePaletteRecallEnv();
const { field } = env;
beforeEach(() => { resetMockApi(); });
describe("Palette · app preview", () => {
  const FILES = "dev.mini.files", NOTES = "dev.mini.notes";
  const CREATE: ActionInfo = {
    id: "notes.create.v1", title: "Create a note", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes",
    input: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
    preview: { kind: "text", template: "Creates a note titled “{text}”" },
  };
  const BROKEN: ActionInfo = {
    id: "notes.broken.v1", title: "Broken preview", sideEffect: "none", handler: "worker", appId: NOTES, appName: "Notes",
    input: { type: "object", properties: {} }, preview: { kind: "text", template: "Uses {missing}" },
  };
  const REVEAL: ActionInfo = {
    id: "files.reveal.v1", title: "Reveal a path", sideEffect: "none", handler: "worker", appId: FILES, appName: "Files",
    input: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
    preview: { kind: "text", template: "Shows {path} in Files" },
  };
  const HOST_ACTIONS = [CREATE, BROKEN, REVEAL];
  const { invoke } = ({ invoke: vi.fn(async () => ({ status: "ok" })) });

  let els: HTMLElement[] = [];
  const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const input = () => env.root.querySelector<HTMLInputElement>(".pal-head input")!;
  const selected = () => env.root.querySelector<HTMLElement>(".pal-item[aria-selected='true']");
  const detailText = () => env.root.querySelector<HTMLElement>(".pal-detail .pal-app-preview-text")?.textContent ?? null;
  const ghostLine = () => env.root.querySelector<HTMLElement>(".pal-scrim .pal-ghost-line");
  const type = async (text: string) => { act(() => { input().value = text; input().dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };
  async function select(title: string) {
    for (let i = 0; i < 40 && selected()?.querySelector(".a")?.textContent !== title; i++) {
      act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
      await flush();
    }
    expect(selected()?.querySelector(".a")?.textContent).toBe(title);
  }

  const rect = (x: number, y: number, w: number, hh: number) => ({ left: x, top: y, width: w, height: hh, right: x + w, bottom: y + hh, x, y, toJSON: () => ({}) }) as DOMRect;
  function box(el: HTMLElement, r: [number, number, number, number]) { el.getBoundingClientRect = () => rect(...r); document.body.appendChild(el); els.push(el); return el; }
  function pane(id: string, r: [number, number, number, number]) {
    const el = document.createElement("section"); el.className = "pane"; el.dataset.pane = id;
    const body = document.createElement("div"); body.className = "pbody"; body.getBoundingClientRect = () => rect(r[0], r[1] + 34, r[2], r[3] - 34);
    el.appendChild(body);
    return box(el, r);
  }
  function twoPanes() {
    apps.value = [FILES, NOTES].map((id) => ({ id, enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name: id === NOTES ? "Notes" : "Files", views: [{ id: "main", title: "Main" }], actions: [] } })) as never;
    const f: ViewItem = { id: "f1", appId: FILES, viewId: "main", slot: "pane" };
    const n: ViewItem = { id: "n1", appId: NOTES, viewId: "main", slot: "pane" };
    layout.value = { mode: 2, items: [f, n] } as never;
    focusedId.value = "n1";
    const area = document.createElement("div"); area.className = "panes"; box(area, [100, 50, 1200, 800]);
    pane("f1", [100, 50, 600, 800]);
    pane("n1", [700, 50, 600, 800]);
  }

  beforeEach(() => {
    Object.assign(mockApi, {
      actions: async () => HOST_ACTIONS, coreSettings: async () => ({}), iconUrl: () => "", invoke,
    });
  });

  beforeEach(() => {
    apps.value = []; layout.value = emptyLayout(); focusedId.value = null;
    winW.value = 1400; winH.value = 900;
    labBar.value = true;
    paletteOpen.value = true;
  });

  describe("bar app previews", () => {
    it("shows the app's sentence in the detail and as a ghost line over its pane, filled live from the form", async () => {
      twoPanes();
      act(() => render(h(Palette, {}), env.root)); await flush();
      expect(env.root.querySelector(".palette")!.classList.contains("anchored")).toBe(true);
      await select("Create a note");
      // Nothing typed yet: the placeholder reads as its key.
      expect(detailText()).toBe("Creates a note titled “‹text›”");
      expect(env.root.querySelector(".pal-app-preview")?.textContent).toContain("Written by Notes");
      const line = ghostLine()!;
      expect(line.dataset.previewAction).toBe("notes.create.v1");
      // Along the bottom of the Notes pane (700,50 600×800), inset like the bar.
      expect([line.style.left, line.style.top, line.style.width].map((v) => parseFloat(v))).toEqual([712, 838, 576]);
      expect(line.querySelector(".pal-ghost-line-cap")?.textContent).toContain("run");
      // Typing in the form fills it (trimmed; the first-line rule is in the shared cases).
      const field = env.root.querySelector<HTMLInputElement | HTMLTextAreaElement>("#pf_text")!;
      act(() => { field.value = "  Groceries "; field.dispatchEvent(new Event("input", { bubbles: true })); }); await flush();
      expect(detailText()).toBe("Creates a note titled “Groceries”");
      expect(ghostLine()!.querySelector(".pal-ghost-line-text")?.textContent).toBe("Creates a note titled “Groceries”");
      expect(env.root.querySelector(".pal-ghost-line .pal-app-preview-val")?.textContent).toBe("Groceries");
      // The row's description says it in words.
      const desc = selected()!.getAttribute("aria-describedby")!;
      expect(document.getElementById(desc)?.textContent).toBe(`Preview: Creates a note titled “Groceries”. Nothing runs until you press ${enterWord()}.`);
      // Drawing it ran nothing and asked the app nothing.
      expect(invoke).not.toHaveBeenCalled();
    });

    it("a quick verb's preview is filled from the text typed in the bar", async () => {
      twoPanes();
      act(() => render(h(Palette, {}), env.root)); await flush();
      await type("Buy milk");
      await select("Save as a note: \"Buy milk\"");
      expect(detailText()).toBe("Creates a note titled “Buy milk”");
      expect(ghostLine()?.textContent).toContain("Creates a note titled “Buy milk”");
      expect(invoke).not.toHaveBeenCalled();
    });

    it("another app's action shows its sentence in the detail only, never over this pane", async () => {
      twoPanes();
      act(() => render(h(Palette, {}), env.root)); await flush();
      await type("reveal a path");
      await select("Reveal a path");
      expect(detailText()).toBe("Shows ‹path› in Files");
      expect(ghostLine()).toBeNull();
    });

    it("an invalid preview draws nothing", async () => {
      twoPanes();
      act(() => render(h(Palette, {}), env.root)); await flush();
      await select("Broken preview");
      expect(env.root.querySelector(".pal-app-preview")).toBeNull();
      expect(ghostLine()).toBeNull();
      expect(selected()!.hasAttribute("aria-describedby")).toBe(false);
    });

    it("with the lab off there is no app preview at all", async () => {
      labBar.value = false;
      twoPanes();
      act(() => render(h(Palette, {}), env.root)); await flush();
      await type("create a note");
      await select("Create a note");
      expect(env.root.querySelector(".pal-app-preview")).toBeNull();
      expect(ghostLine()).toBeNull();
      expect(selected()!.hasAttribute("aria-describedby")).toBe(false);
    });
  });

  describe("rowAppPreview", () => {
    const actionRow = (a: ActionInfo): PaletteItem => ({ id: `action:${a.id}`, kind: "action", title: a.title, sub: a.id, data: a });
    it("fills an action row from its form values and a verb row from its typed input", () => {
      expect(rowAppPreview(actionRow(CREATE), { text: "Plan" })).toMatchObject({ actionId: "notes.create.v1", appId: NOTES, filled: { text: "Creates a note titled “Plan”", complete: true } });
      const verb: PaletteItem = { id: "verb:note", kind: "verb", title: "Save", data: { action: CREATE, input: { text: "Typed" } } };
      expect(rowAppPreview(verb, { text: "ignored" })?.filled.text).toBe("Creates a note titled “Typed”");
    });
    it("is null for rows with no action, no preview, or an invalid one", () => {
      expect(rowAppPreview(undefined, {})).toBeNull();
      expect(rowAppPreview({ id: "page:x", kind: "setting", title: "X", data: { route: "x" } }, {})).toBeNull();
      const { preview: _p, ...plain } = CREATE;
      expect(rowAppPreview(actionRow(plain as ActionInfo), {})).toBeNull();
      expect(rowAppPreview(actionRow(BROKEN), {})).toBeNull();
    });
    it("never prints structured values", () => {
      expect(rowAppPreview(actionRow(CREATE), { text: { secret: "x" } })?.filled.text).toBe("Creates a note titled “‹text›”");
    });
  });

  describe("ghostLineBox", () => {
    it("sits on the pane's bottom edge, inset from its sides", () => {
      expect(ghostLineBox({ left: 700, top: 50, width: 600, height: 800 })).toEqual({ left: 712, top: 838, width: 576 });
      expect(ghostLineBox({ left: 0, top: 0, width: 10, height: 10 }).width).toBe(0);
    });
  });
});

describe("Palette · pane fill", () => {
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
  const { invoke } = ({ invoke: vi.fn(async () => ({ status: "ok" })) });

  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
  type Posted = { mini: 1; type: string; seq: number; action?: string; fields?: string[] };
  const fakeWin = () => ({ postMessage: vi.fn() }) as unknown as Window & { postMessage: ReturnType<typeof vi.fn> };
  const fillAsks = (w: { postMessage: ReturnType<typeof vi.fn> }) => w.postMessage.mock.calls.map(([m]) => m as Posted).filter((m) => m.type === "bar.fill");
  const lastAsk = (w: { postMessage: ReturnType<typeof vi.fn> }) => must(fillAsks(w).at(-1), "fill ask");
  const say = (source: Window, data: Record<string, unknown>) => act(() => { window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: source as unknown as MessageEventSource, origin: "null" })); });

  let els: HTMLElement[] = [];
  let offs: (() => void)[] = [];
  const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const input = () => env.root.querySelector(".pal-head input") as HTMLInputElement;
  const selected = () => env.root.querySelector<HTMLElement>(".pal-item[aria-selected='true']");
  const field = (id: string) => env.root.querySelector(`#pf_${id}`) as HTMLInputElement | null;
  const line = () => env.root.querySelector<HTMLElement>("[data-pane-fill='shown']");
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
  const open = async () => { act(() => render(h(Palette, {}), env.root)); await flush(); };

  beforeEach(() => {
    Object.assign(mockApi, {
      actions: async () => HOST_ACTIONS, coreSettings: async () => ({}), iconUrl: () => "", invoke,
    });
  });

  beforeEach(() => {
    apps.value = []; layout.value = emptyLayout(); focusedId.value = null;
    winW.value = 1400; winH.value = 900;
    labBar.value = true;
    paletteOpen.value = true;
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
      act(() => { must(env.root.querySelector<HTMLFormElement>(".pal-detail form"), "form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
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
      act(() => render(null, env.root)); await flush();
      winW.value = 700;
      await open();
      await select("Update a note");
      expect(fillAsks(notesWin)).toEqual([]);
      act(() => render(null, env.root)); await flush();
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
});

describe("Palette · pane fill anchor", () => {
  beforeEach(() => {
    Object.assign(mockApi, {
      actions: async () => [ACTION, SECOND], coreSettings: async () => ({}), usage: async () => ({ enabled: false, proactive: false, windowDays: 7, apps: [] }), iconUrl: () => "", invoke,
    });
  });

  const APP = "dev.test.survey";
  const ACTION: ActionInfo = {
    id: "survey.fictional-review.v1", title: "Review a sample", sideEffect: "none", handler: "worker", appId: APP, appName: "Fictional Survey",
    input: { type: "object", properties: { subject: { type: "string" }, description: { type: "string" }, keep: { type: "string" }, blank: { type: "string" }, withDefault: { type: "string", default: "Fictional default" } }, required: ["subject"] },
  };
  const SECOND: ActionInfo = { ...ACTION, id: "survey.fictional-summary.v1", title: "Summarize a sample" };
  const { invoke } = ({ invoke: vi.fn(async () => { throw new Error("Unexpected synthetic action"); }) });

  function must<T>(x: T | null | undefined, label: string): T { if (x == null) throw new Error(`missing ${label}`); return x; }
  const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
  const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

  it("retires untouched pane autofill when the same form follows focus to another pane of its app", async () => {
    const root = document.createElement("div");
    const area = document.createElement("div");
    area.className = "panes";
    area.getBoundingClientRect = () => rect(100, 50, 1200, 800);
    document.body.append(root, area);
    const dispose: (() => void)[] = [];
    const fetchGuard = vi.spyOn(globalThis, "fetch");
    const fakePane = (id: string, left: number) => {
      const section = document.createElement("section");
      section.className = "pane";
      section.dataset.pane = id;
      section.getBoundingClientRect = () => rect(left, 50, 600, 800);
      const body = document.createElement("div");
      body.className = "pbody";
      body.getBoundingClientRect = () => rect(left, 84, 600, 766);
      section.append(body);
      area.append(section);
      const postMessage = vi.fn();
      const win = { postMessage } as unknown as Window;
      const f = registerFrame({ itemId: id, appId: APP, win, hostOrigin: "https://fixture.invalid", handler: vi.fn() });
      markReady(f.ctx);
      dispose.push(f.unregister);
      return {
        lastAsk: () => must(postMessage.mock.calls.map(([m]) => m as { type: string; seq: number; action: string }).filter((m) => m.type === "bar.fill").at(-1), "fill ask"),
        reply: (seq: number, values: Record<string, string>, labels: Record<string, string>) => act(() => {
          window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "bar.fill.shown", seq, values, labels }, source: win, origin: "null" }));
        }),
      };
    };
    const active = () => root.querySelector<HTMLElement>(".pal-item[aria-selected='true'] .a");
    const field = (id: string) => must(root.querySelector<HTMLInputElement>(`#pf_${id}`), id);
    const line = () => root.querySelector<HTMLElement>("[data-pane-fill='shown']");
    const prior = { apps: apps.value, layout: layout.value, focus: focusedId.value, open: paletteOpen.value, bar: labBar.value, w: winW.value, h: winH.value };
    try {
      apps.value = [{ id: APP, enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name: ACTION.appName, views: [{ id: "main", title: "Main" }], actions: [] } }] as never;
      layout.value = { mode: 2, items: ["fiction-a", "fiction-b"].map((id) => ({ id, appId: APP, viewId: "main", slot: "pane" })) };
      focusedId.value = "fiction-a";
      winW.value = 1400; winH.value = 900;
      labBar.value = true; paletteOpen.value = true;
      const a = fakePane("fiction-a", 100), b = fakePane("fiction-b", 700);
      act(() => render(h(Palette, {}), root));
      await flush();
      const search = must(root.querySelector<HTMLInputElement>(".pal-head input"), "bar search");
      const select = async (title: string) => {
        const rows = [...root.querySelectorAll(".pal-item .a")];
        const target = rows.findIndex((row) => row.textContent === title);
        expect(target).toBeGreaterThanOrEqual(0);
        const selected = active();
        const current = selected ? rows.indexOf(selected) : -1;
        const key = target < current ? "ArrowUp" : "ArrowDown";
        for (let i = 0; i < rows.length && active()?.textContent !== title; i++) {
          act(() => { search.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
          await flush();
        }
        expect(active()?.textContent).toBe(title);
      };
      const type = (id: string, value: string) => act(() => {
        const input = field(id);
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await select(ACTION.title);
      const fromA = a.lastAsk();
      expect(fromA.action).toBe(ACTION.id);
      a.reply(fromA.seq, { subject: "subject-a", keep: "kept-a", blank: "blank-a", withDefault: "not the default" }, { subject: "Fictional item A", keep: "Fictional Keep A" });
      await flush();
      expect(field("subject").value).toBe("subject-a");
      expect(field("keep").value).toBe("kept-a");
      expect(field("blank").value).toBe("blank-a");
      expect(field("withDefault").value).toBe("Fictional default");
      expect(line()?.textContent).toContain("Fictional item A");
      type("description", "A deliberately typed description");
      type("keep", "temporary");
      type("keep", "kept-a"); // Identical text entered by the person is not pane-owned.
      type("blank", ""); // An explicit empty value belongs to the person too.
      await flush();
      expect(field("subject").value).toBe("subject-a");
      expect(line()?.textContent).toContain("Fictional item A");
      expect.soft(line()?.textContent ?? "").not.toContain("Fictional Keep A");

      act(() => { focusedId.value = "fiction-b"; });
      await flush();
      expect(active()?.textContent).toBe(ACTION.title);
      const fromB = b.lastAsk();
      expect(fromB.action).toBe(ACTION.id);
      expect(fromB.seq).not.toBe(fromA.seq);
      expect.soft(field("subject").value).toBe("");
      expect(line()).toBeNull();
      expect(field("description").value).toBe("A deliberately typed description");

      a.reply(fromA.seq, { subject: "subject-a-late" }, { subject: "Late A" });
      await flush();
      expect.soft(field("subject").value).toBe("");
      expect(line()).toBeNull();

      b.reply(fromB.seq, { subject: "subject-b", keep: "kept-b", blank: "blank-b" }, { subject: "Fictional item B" });
      await flush();
      expect.soft(field("subject").value).toBe("subject-b");
      expect.soft(line()?.textContent ?? "").toContain("Fictional item B");
      expect(field("description").value).toBe("A deliberately typed description");
      expect(field("keep").value).toBe("kept-a");
      expect.soft(field("blank").value).toBe("");
      expect(field("withDefault").value).toBe("Fictional default");

      await select(SECOND.title);
      expect(field("description").value).toBe("");
      expect(field("keep").value).toBe("");
      expect(line()).toBeNull();
      const secondAsk = b.lastAsk();
      expect(secondAsk.action).toBe(SECOND.id);
      b.reply(secondAsk.seq, { subject: "fresh-row", keep: "new-row-fill", blank: "new-row-blank" }, { subject: "Fictional second row" });
      await flush();
      expect(field("subject").value).toBe("fresh-row");
      expect(field("keep").value).toBe("new-row-fill");
      expect(field("blank").value).toBe("new-row-blank");
      expect(invoke).not.toHaveBeenCalled();
      expect(fetchGuard).not.toHaveBeenCalled();
    } finally {
      act(() => render(null, root));
      dispose.forEach((off) => { off(); });
      area.remove(); root.remove();
      apps.value = prior.apps; layout.value = prior.layout; focusedId.value = prior.focus;
      paletteOpen.value = prior.open; labBar.value = prior.bar; winW.value = prior.w; winH.value = prior.h;
      fetchGuard.mockRestore();
    }
  });
});

describe("Palette · pane preview", () => {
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
  const { invoke } = ({ invoke: vi.fn(async () => ({ status: "ok" })) });

  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
  type Posted = { mini: 1; type: string; seq?: number; action?: string; input?: Record<string, unknown> };
  const fakeWin = () => ({ postMessage: vi.fn() }) as unknown as Window & { postMessage: ReturnType<typeof vi.fn> };
  const dryRuns = (w: { postMessage: ReturnType<typeof vi.fn> }) => w.postMessage.mock.calls.map(([m]) => m as Posted).filter((m) => m.type.startsWith("bar.preview"));
  const lastAsk = (w: { postMessage: ReturnType<typeof vi.fn> }) => must(dryRuns(w).filter((m) => m.type === "bar.preview").at(-1), "dry-run ask");
  const say = (source: Window, data: Record<string, unknown>) => act(() => { window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: source as unknown as MessageEventSource, origin: "null" })); });

  let els: HTMLElement[] = [];
  let offs: (() => void)[] = [];
  const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const input = () => env.root.querySelector(".pal-head input") as HTMLInputElement;
  const selected = () => env.root.querySelector<HTMLElement>(".pal-item[aria-selected='true']");
  const ghostLine = () => env.root.querySelector<HTMLElement>(".pal-scrim .pal-ghost-line");
  const type = async (text: string) => { act(() => { input().value = text; input().dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };
  const key = async (k: string) => { act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); }); await flush(); };
  async function select(title: string) {
    for (let i = 0; i < 40 && selected()?.querySelector(".a")?.textContent !== title; i++) await key("ArrowDown");
    expect(selected()?.querySelector(".a")?.textContent).toBe(title);
  }
  const fill = async (id: string, value: string) => {
    const f = env.root.querySelector(`#pf_${id}`) as HTMLInputElement | HTMLTextAreaElement;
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
    Object.assign(mockApi, {
      actions: async () => HOST_ACTIONS, coreSettings: async () => ({}), iconUrl: () => "", invoke,
    });
  });

  beforeEach(() => {
    apps.value = []; layout.value = emptyLayout(); focusedId.value = null;
    winW.value = 1400; winH.value = 900;
    labBar.value = true;
    paletteOpen.value = true;
  });

  describe("a dry run in the pane", () => {
    it("asks the pane's app to draw the selected action with what was typed, and says what it drew", async () => {
      const { notesWin, filesWin } = twoPanes();
      act(() => render(h(Palette, {}), env.root)); await flush();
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
      expect(env.root.querySelector(".pal-app-preview-pane")?.textContent).toBe("Notes shows it in its pane: A new note at the top of the list.");
      const desc = must(must(selected(), "selected row").getAttribute("aria-describedby"), "description id");
      expect(document.getElementById(desc)?.textContent).toContain("Notes shows it in its pane");
      // Another frame never hears of it, and nothing ran.
      expect(dryRuns(filesWin)).toEqual([]);
      expect(invoke).not.toHaveBeenCalled();
    });

    it("drops an answer from another frame or for an older ask", async () => {
      const { notesWin, filesWin } = twoPanes();
      act(() => render(h(Palette, {}), env.root)); await flush();
      await select("Create a note");
      await flush();
      const ask = lastAsk(notesWin);
      say(filesWin, { type: "bar.preview.shown", seq: ask.seq, shown: true, label: "From Files" });
      say(notesWin, { type: "bar.preview.shown", seq: must(ask.seq, "seq") - 1, shown: true, label: "Too old" });
      await flush();
      expect(env.root.querySelector(".pal-app-preview-pane")).toBeNull();
      expect(ghostLine()?.querySelector(".pal-ghost-line-cap")?.textContent).toBe(`Preview · ${formatShortcut("Enter")} run · esc cancel`);
    });

    it("moving to a row with no dry run, and closing, take the drawing away", async () => {
      const { notesWin } = twoPanes();
      act(() => render(h(Palette, {}), env.root)); await flush();
      await select("Create a note");
      await flush();
      const ask = lastAsk(notesWin);
      say(notesWin, { type: "bar.preview.shown", seq: ask.seq, shown: true });
      await flush();
      await select("List notes");
      // Whatever row the arrows passed on the way, the last ask out is taken away, and so was the one the app answered.
      expect(dryRuns(notesWin).at(-1)).toEqual({ mini: 1, type: "bar.preview.end", seq: lastAsk(notesWin).seq });
      expect(dryRuns(notesWin)).toContainEqual({ mini: 1, type: "bar.preview.end", seq: ask.seq });
      expect(env.root.querySelector(".pal-app-preview-pane")).toBeNull();
      await type("search notes");
      await select("Search notes");
      await flush();
      const again = lastAsk(notesWin);
      expect(again).toMatchObject({ type: "bar.preview", action: "notes.search.v1" });
      act(() => { paletteOpen.value = false; }); await flush();
      act(() => render(null, env.root)); await flush();
      expect(dryRuns(notesWin).at(-1)).toEqual({ mini: 1, type: "bar.preview.end", seq: again.seq });
    });

    it("running takes the drawing away before the action runs, and runs it only on Return", async () => {
      const { notesWin } = twoPanes();
      const order: string[] = [];
      notesWin.postMessage.mockImplementation((m: Posted) => { if (m.type.startsWith("bar.preview")) order.push(m.type); });
      invoke.mockImplementation(async () => { order.push("invoke"); return { status: "ok" }; });
      act(() => render(h(Palette, {}), env.root)); await flush();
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
      act(() => render(h(Palette, {}), env.root)); await flush();
      await type("reveal a path");
      notesWin.postMessage.mockClear();
      await select("Reveal a path");
      await type("share a note");
      await select("Share a note");
      await type("unlock a note");
      await select("Unlock a note");
      expect(dryRuns(notesWin).filter((m) => m.type === "bar.preview")).toEqual([]);
      expect(dryRuns(filesWin)).toEqual([]);
      act(() => render(null, env.root)); await flush();
      labBar.value = false;
      notesWin.postMessage.mockClear();
      act(() => render(h(Palette, {}), env.root)); await flush();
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
      act(() => render(h(Palette, {}), env.root)); await flush();
      await select("Undo Update a note");
      const ask = lastAsk(notesWin);
      expect(ask).toMatchObject({ type: "bar.preview", action: "notes.revisions.restore.v1", input: { id: "n_1", revisionId: "r_1", expectedUpdatedAt: 5 } });
      // An undo row draws no ghost line of its own: it has no sentence typed for it.
      expect(ghostLine()).toBeNull();
      say(notesWin, { type: "bar.preview.shown", seq: ask.seq, shown: true, label: "“Ring buffers v2” would go back to “Ring buffers”" });
      await flush();
      expect(env.root.querySelector("[data-undo-pane='shown']")?.textContent).toBe("Notes shows what it would put back in its pane: “Ring buffers v2” would go back to “Ring buffers”. Nothing changes until you press Undo.");
      expect(env.root.querySelector(".pal-app-preview")).toBeNull();
      expect(dryRuns(filesWin)).toEqual([]);
      expect(invoke).not.toHaveBeenCalled();
      // Moving off it takes the drawing away.
      await key("ArrowUp");
      expect(dryRuns(notesWin)).toContainEqual({ mini: 1, type: "bar.preview.end", seq: ask.seq });
      expect(env.root.querySelector("[data-undo-pane]")).toBeNull();
    });

    it("the press that runs the undo takes the drawing away first", async () => {
      const { notesWin } = twoPanes();
      const order: string[] = [];
      notesWin.postMessage.mockImplementation((m: Posted) => { if (m.type.startsWith("bar.preview")) order.push(m.type); });
      invoke.mockImplementation(async () => { order.push("invoke"); return { status: "ok" }; });
      barUndo.value = undo(REVERT, { id: "n_1", revisionId: "r_1" });
      act(() => render(h(Palette, {}), env.root)); await flush();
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
      act(() => render(h(Palette, {}), env.root)); await flush();
      await select("Undo Create a note");
      expect(dryRuns(notesWin).filter((m) => m.type === "bar.preview" && m.action === "notes.delete.v1")).toEqual([]);
      expect(env.root.querySelector("[data-undo-pane]")).toBeNull();
      act(() => render(null, env.root)); await flush();
      barUndo.value = undo(REVERT, { id: "n_1", revisionId: "r_1" });
      labBar.value = false;
      notesWin.postMessage.mockClear();
      act(() => render(h(Palette, {}), env.root)); await flush();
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
});

describe("Palette · preview", () => {
  const FILES = "dev.mini.files", NOTES = "dev.mini.notes";
  const HOST_ACTIONS = [{ id: "notes.new", title: "New note", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes" }];
  const { invoke } = ({ invoke: vi.fn(async () => ({ status: "ok" })) });

  let els: HTMLElement[] = [];
  const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const input = () => env.root.querySelector<HTMLInputElement>(".pal-head input")!;
  const selected = () => env.root.querySelector<HTMLElement>(".pal-item[aria-selected='true']");
  const ghost = () => env.root.querySelector<HTMLElement>(".pal-scrim .pal-ghost-layer");
  const boxes = (tone: string) => [...env.root.querySelectorAll<HTMLElement>(`.pal-ghost.${tone}`)].map((b) => [b.style.left, b.style.top, b.style.width, b.style.height].map((v) => parseFloat(v)));
  const type = async (text: string) => { act(() => { input().value = text; input().dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };
  /** Move the selection to the row titled `title`. */
  async function select(title: string) {
    for (let i = 0; i < 40 && selected()?.querySelector(".a")?.textContent !== title; i++) {
      act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
      await flush();
    }
    expect(selected()?.querySelector(".a")?.textContent).toBe(title);
  }

  const rect = (x: number, y: number, w: number, hh: number) => ({ left: x, top: y, width: w, height: hh, right: x + w, bottom: y + hh, x, y, toJSON: () => ({}) }) as DOMRect;
  function box(el: HTMLElement, r: [number, number, number, number]) { el.getBoundingClientRect = () => rect(...r); document.body.appendChild(el); els.push(el); return el; }
  function pane(id: string, r: [number, number, number, number]) {
    const el = document.createElement("section"); el.className = "pane"; el.dataset.pane = id;
    const body = document.createElement("div"); body.className = "pbody"; body.getBoundingClientRect = () => rect(r[0], r[1] + 34, r[2], r[3] - 34);
    el.appendChild(body);
    return box(el, r);
  }

  function twoPanes() {
    apps.value = [FILES, NOTES].map((id) => ({ id, enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name: id === NOTES ? "Notes" : "Files", views: [{ id: "main", title: "Main" }], actions: [] } })) as never;
    const f: ViewItem = { id: "f1", appId: FILES, viewId: "main", slot: "pane" };
    const n: ViewItem = { id: "n1", appId: NOTES, viewId: "main", slot: "pane" };
    layout.value = { mode: 2, items: [f, n] } as never;
    focusedId.value = "n1";
    const area = document.createElement("div"); area.className = "panes"; box(area, [100, 50, 1200, 800]);
    pane("f1", [100, 50, 600, 800]);
    pane("n1", [700, 50, 600, 800]);
  }

  beforeEach(() => {
    Object.assign(mockApi, {
      actions: async () => HOST_ACTIONS, coreSettings: async () => ({}), iconUrl: () => "", invoke,
    });
  });

  beforeEach(() => {
    apps.value = []; layout.value = emptyLayout(); focusedId.value = null;
    winW.value = 1400; winH.value = 900;
    labBar.value = true;
    paletteOpen.value = true;
  });

  describe("bar previews", () => {
    it("draws the result of a layout command over the panes, and changes nothing until Return", async () => {
      twoPanes();
      const before = layout.value;
      act(() => render(h(Palette, {}), env.root)); await flush();
      expect(env.root.querySelector(".palette")!.classList.contains("anchored")).toBe(true);
      await type("restore default layout");
      await select("Restore default layout");
      expect(ghost()?.dataset.preview).toBe("layout.restoreDefault");
      expect(boxes("to")).toEqual([[100, 50, 1200, 800]]);
      expect(env.root.querySelector(".pal-ghost-cap")?.textContent).toContain("commit");
      // The row says the same in words, as its description.
      const desc = selected()!.getAttribute("aria-describedby")!;
      expect(document.getElementById(desc)?.textContent).toContain("One pane fills the workspace");
      expect(env.root.querySelector(".pal-preview-note")?.textContent).toContain(`Nothing changes until you press ${enterWord()}`);
      // Selecting it ran nothing.
      expect(layout.value).toBe(before);
      expect(invoke).not.toHaveBeenCalled();
      // Return asks its one line first (flow SHL-22); the step's Restore commits it.
      act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }); await flush();
      expect(env.root.querySelector(".pal-confirm")?.textContent).toContain("Put the panes back to the default? Undo stays in the toast.");
      expect(layout.value).toBe(before);
      const restore = [...env.root.querySelectorAll<HTMLButtonElement>(".pal-confirm button")].find((b) => b.textContent === "Restore");
      expect(restore).toBeTruthy();
      act(() => { restore?.click(); }); await flush();
      expect(layout.value).not.toBe(before);
      expect(layout.value.mode).toBe(1);
    });

    it("previews an arrangement as its columns", async () => {
      twoPanes();
      act(() => render(h(Palette, {}), env.root)); await flush();
      await type("focus left 67");
      await select("Arrange: Wide left (67 / 33)");
      expect(boxes("to")).toEqual([[100, 50, 800, 800], [900, 50, 400, 800]]);
    });

    it("draws no preview for an app's own action, or with the bar not anchored", async () => {
      twoPanes();
      act(() => render(h(Palette, {}), env.root)); await flush();
      await select("New note");
      expect(ghost()).toBeNull();
      expect(selected()!.hasAttribute("aria-describedby")).toBe(false);
      act(() => render(null, env.root));
      // No pane on screen: centred palette, no previews.
      for (const el of els) el.remove();
      els = [];
      act(() => render(h(Palette, {}), env.root)); await flush();
      await type("restore default layout");
      await select("Restore default layout");
      expect(ghost()).toBeNull();
    });

    it("with the lab off there is no preview", async () => {
      labBar.value = false;
      twoPanes();
      act(() => render(h(Palette, {}), env.root)); await flush();
      await type("restore default layout");
      await select("Restore default layout");
      expect(ghost()).toBeNull();
      expect(env.root.querySelector(".pal-preview-note")).toBeNull();
      expect(selected()!.hasAttribute("aria-describedby")).toBe(false);
    });
  });

  describe("barPreview", () => {
    const ctx = (over: Partial<PreviewContext> = {}): PreviewContext => ({
      pane: { left: 700, top: 50, width: 600, height: 800 }, slot: "pane",
      cols: [{ left: 100, top: 50, width: 600, height: 800 }, { left: 700, top: 50, width: 600, height: 800 }], at: 1,
      area: { left: 100, top: 50, width: 1200, height: 800 }, win: { w: 1400, h: 900 }, ...over,
    });
    it("moves and swaps target the neighbouring column; none past the edge", () => {
      expect(barPreview("pane.move.left", ctx())!.boxes).toEqual([{ left: 700, top: 50, width: 600, height: 800, tone: "from" }, { left: 100, top: 50, width: 600, height: 800, tone: "to" }]);
      expect(barPreview("pane.move.right", ctx())).toBeNull();
      expect(barPreview("pane.swapNext", ctx())!.boxes[1]).toMatchObject({ left: 100, tone: "to" });
    });
    it("docking shows the lower part of the panes area; up only from the dock", () => {
      const d = barPreview("pane.dock", ctx())!.boxes[1]!;
      expect(d.top).toBe(Math.round(50 + 800 * (1 - DOCK_SHARE)));
      expect(barPreview("pane.move.up", ctx())).toBeNull();
      expect(barPreview("pane.move.up", ctx({ slot: "dock" }))).not.toBeNull();
    });
    it("covers popping out, filling the window and closing; nothing for unknown commands", () => {
      expect(barPreview("pane.popOut", ctx())!.label).toBe("Leaves for its own window");
      expect(barPreview("toggleSkin", ctx())!.boxes).toEqual([{ left: 0, top: 0, width: 1400, height: 900, tone: "to" }]);
      expect(barPreview("toggleSkin", ctx({ fullSkin: true }))).toBeNull();
      expect(barPreview("closeView", ctx())!.boxes.map((b) => b.tone)).toEqual(["from"]);
      expect(barPreview("openInbox", ctx())).toBeNull();
      expect(PREVIEW_COMMANDS).toContain("arrange.split-even");
    });
    it("reads a row's command only from shell command rows", () => {
      expect(rowCommand({ id: "command:layout.undo", kind: "view", title: "Undo", data: { command: "layout.undo" } })).toBe("layout.undo");
      expect(rowCommand({ id: "action:x", kind: "action", title: "X", data: { command: "layout.undo" } })).toBeNull();
    });
  });
});

describe("Palette · words", () => {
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
  const { invoke } = ({ invoke: vi.fn(async () => ({ status: "ok" })) });

  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
  type Posted = { mini: 1; type: string; seq: number; action?: string; input?: Record<string, unknown>; fields?: string[] };
  const fakeWin = () => ({ postMessage: vi.fn() }) as unknown as Window & { postMessage: ReturnType<typeof vi.fn> };
  const posted = (w: { postMessage: ReturnType<typeof vi.fn> }, type: string) => w.postMessage.mock.calls.map(([m]) => m as Posted).filter((m) => m.type === type);
  const say = (source: Window, data: Record<string, unknown>) => act(() => { window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: source as unknown as MessageEventSource, origin: "null" })); });

  let els: HTMLElement[] = [];
  let offs: (() => void)[] = [];
  const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const input = () => env.root.querySelector(".pal-head input") as HTMLInputElement;
  const selected = () => env.root.querySelector<HTMLElement>(".pal-item[aria-selected='true']");
  const field = (id: string) => env.root.querySelector(`#pf_${id}`) as HTMLInputElement | null;
  const wordsGroup = () => env.root.querySelector<HTMLElement>("[data-group='bar:words']");
  const line = () => env.root.querySelector<HTMLElement>("[data-bar-words='shown']");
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
  const open = async (props: Record<string, unknown> = {}) => { act(() => render(h(Palette, props), env.root)); await flush(); };

  beforeEach(() => {
    Object.assign(mockApi, {
      actions: async () => HOST_ACTIONS, coreSettings: async () => ({}), iconUrl: () => "", invoke,
    });
  });

  beforeEach(() => {
    apps.value = []; layout.value = emptyLayout(); focusedId.value = null;
    winW.value = 1400; winH.value = 900;
    labBar.value = true;
    paletteOpen.value = true;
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
      expect(env.root.querySelector(".pal-confirm")?.textContent).toContain("Mail a note sends data out of Mini through Notes. Run it?");
    });

    it("offers nothing with the lab off, over another app's pane, or in the floating palette", async () => {
      twoPanes();
      labBar.value = false;
      await open();
      await type("find ring");
      expect(wordsGroup()).toBeNull();
      act(() => render(null, env.root));

      labBar.value = true;
      focusedId.value = "f1";
      await open();
      await type("find ring");
      expect(wordsGroup()?.textContent).toContain("Search files: “ring”");
      expect(wordsGroup()?.textContent).not.toContain("Search notes");
      act(() => render(null, env.root));

      focusedId.value = "n1";
      await open({ standalone: true });
      await type("find ring");
      expect(wordsGroup()).toBeNull();
      expect(invoke).not.toHaveBeenCalled();
    });
  });
});

describe("Palette · words both", () => {
  const FOCUS = "dev.mini.focus", NOTES = "dev.mini.notes";
  const START: ActionInfo = {
    id: "focus.session.start.v1", title: "Session Start", sideEffect: "local", handler: "worker", appId: FOCUS, appName: "Focus",
    input: { type: "object", properties: { title: { type: "string" }, minutes: { type: "integer", minimum: 15, maximum: 180 } } },
    preview: { kind: "text", template: "Starts a private focus block, 25 minutes unless you give the minutes" },
  } as ActionInfo;
  const SEARCH: ActionInfo = {
    id: "notes.search.v1", title: "Search notes", sideEffect: "none", handler: "worker", appId: NOTES, appName: "Notes",
    input: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    preview: { kind: "text", template: "Lists notes that contain every word of “{query}”." },
  } as ActionInfo;
  const HOST_ACTIONS = [START, SEARCH];
  const { invoke } = ({ invoke: vi.fn(async () => ({ status: "ok" })) });

  type Posted = { mini: 1; type: string; seq: number; action?: string; input?: Record<string, unknown>; fields?: string[] };
  const fakeWin = () => ({ postMessage: vi.fn() }) as unknown as Window & { postMessage: ReturnType<typeof vi.fn> };
  const posted = (w: { postMessage: ReturnType<typeof vi.fn> }, type: string) => w.postMessage.mock.calls.map(([m]) => m as Posted).filter((m) => m.type === type);

  let els: HTMLElement[] = [];
  let offs: (() => void)[] = [];
  const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const input = () => env.root.querySelector(".pal-head input") as HTMLInputElement;
  const selected = () => env.root.querySelector<HTMLElement>(".pal-item[aria-selected='true']");
  const field = (id: string) => env.root.querySelector(`#pf_${id}`) as HTMLInputElement | null;
  const wordsGroup = () => env.root.querySelector<HTMLElement>("[data-group='bar:words']");
  const line = () => env.root.querySelector<HTMLElement>("[data-bar-words='shown']");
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
  /** Notes and Focus side by side, `focus` focused, each with a running frame. */
  function twoPanes(focus = "n1") {
    apps.value = [NOTES, FOCUS].map((id) => ({ id, enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name: id === NOTES ? "Notes" : "Focus", views: [{ id: "main", title: "Main" }], actions: [] } })) as never;
    const f: ViewItem = { id: "f1", appId: NOTES, viewId: "main", slot: "pane" };
    const n: ViewItem = { id: "n1", appId: FOCUS, viewId: "main", slot: "pane" };
    layout.value = { mode: 2, items: [f, n] } as never;
    focusedId.value = focus;
    const area = document.createElement("div"); area.className = "panes"; box(area, [100, 50, 1200, 800]);
    pane("f1", [100, 50, 600, 800]);
    pane("n1", [700, 50, 600, 800]);
    const focusWin = fakeWin(), notesWin = fakeWin();
    const rn = registerFrame({ itemId: "n1", appId: FOCUS, win: focusWin, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
    const rf = registerFrame({ itemId: "f1", appId: NOTES, win: notesWin, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
    markReady(rn.ctx); markReady(rf.ctx);
    offs.push(rn.unregister, rf.unregister);
    return { focusWin, notesWin };
  }
  const open = async (props: Record<string, unknown> = {}) => { act(() => render(h(Palette, props), env.root)); await flush(); };

  beforeEach(() => {
    Object.assign(mockApi, {
      actions: async () => HOST_ACTIONS, coreSettings: async () => ({}), iconUrl: () => "", invoke,
    });
  });

  beforeEach(() => {
    apps.value = []; layout.value = emptyLayout(); focusedId.value = null;
    winW.value = 1400; winH.value = 900;
    labBar.value = true;
    paletteOpen.value = true;
  });

  describe("a number and words at once", () => {
    it("fills Minutes and Title from one sentence, the pane draws both, and only Return runs it", async () => {
      const { focusWin, notesWin } = twoPanes();
      await open();
      await type("start 25 on the pricing page");
      expect(wordsGroup()?.getAttribute("aria-label")).toBe("In Focus, with your words");
      expect(selected()?.querySelector(".a")?.textContent).toBe("Session Start: 25 minutes, “pricing page”");
      expect(field("minutes")?.value).toBe("25");
      expect(field("title")?.value).toBe("pricing page");
      expect(line()?.textContent).toBe("Your words fill Minutes: 25 and Title: “pricing page”. Change them here if you mean something else.");
      expect(posted(focusWin, "bar.preview").at(-1)).toMatchObject({ action: "focus.session.start.v1", input: { minutes: 25, title: "pricing page" } });
      // Typing on follows the words into both fields.
      await type("start pricing review for 1 hour");
      expect(selected()?.querySelector(".a")?.textContent).toBe("Session Start: “pricing review”, 60 minutes");
      expect(field("minutes")?.value).toBe("60");
      expect(field("title")?.value).toBe("pricing review");
      expect(line()?.textContent).toBe("Your words fill Title: “pricing review” and Minutes: 60, from “1 hour”. Change them here if you mean something else.");
      expect(posted(focusWin, "bar.preview").at(-1)).toMatchObject({ input: { minutes: 60, title: "pricing review" } });
      expect(posted(notesWin, "bar.preview")).toEqual([]);
      expect(invoke).not.toHaveBeenCalled();
      await key("Enter");
      expect(invoke).toHaveBeenCalledTimes(1);
      expect(invoke).toHaveBeenCalledWith({ action: "focus.session.start.v1", input: { minutes: 60, title: "pricing review" } });
    });

    it("keeps the person's own edit to one field, and the line then names only the other", async () => {
      twoPanes();
      await open();
      await type("start 25 on pricing");
      const t = field("title");
      if (!t) throw new Error("missing title");
      act(() => { t.value = "Pricing copy"; t.dispatchEvent(new Event("input", { bubbles: true })); });
      await flush();
      expect(field("minutes")?.value).toBe("25");
      expect(line()?.textContent).toBe("Your words fill Minutes: 25. Change it here if you mean something else.");
      expect(invoke).not.toHaveBeenCalled();
    });

    it("makes no row for a bare number with no joining word, or a number the field would not take", async () => {
      twoPanes();
      await open();
      await type("start 25 pricing");
      expect(wordsGroup()).toBeNull();
      await type("start 5 on pricing");
      expect(wordsGroup()).toBeNull();
    });

    it("offers nothing with the lab off, over another app's pane, or in the floating palette", async () => {
      twoPanes();
      labBar.value = false;
      await open();
      await type("start 25 on pricing");
      expect(wordsGroup()).toBeNull();
      act(() => render(null, env.root));

      labBar.value = true;
      focusedId.value = "f1";
      await open();
      await type("start 25 on pricing");
      expect(wordsGroup()).toBeNull();
      act(() => render(null, env.root));

      focusedId.value = "n1";
      await open({ standalone: true });
      await type("start 25 on pricing");
      expect(wordsGroup()).toBeNull();
      expect(invoke).not.toHaveBeenCalled();
    });
  });

  describe("a number and words at once, typing on", () => {
    it("changing the words leaves the person's own minutes, changing the number leaves their own title", async () => {
      twoPanes();
      await open();
      await type("start 25 on pricing");
      const m = field("minutes");
      if (!m) throw new Error("missing minutes");
      act(() => { m.value = "40"; m.dispatchEvent(new Event("input", { bubbles: true })); });
      await flush();
      await type("start 25 on pricing copy");
      expect(field("title")?.value).toBe("pricing copy");
      expect(field("minutes")?.value).toBe("40");
      expect(line()?.textContent).toBe("Your words fill Title: “pricing copy”. Change it here if you mean something else.");
      const t = field("title");
      if (!t) throw new Error("missing title");
      act(() => { t.value = "Mine"; t.dispatchEvent(new Event("input", { bubbles: true })); });
      await flush();
      await type("start 30 on pricing copy");
      expect(field("minutes")?.value).toBe("30");
      expect(field("title")?.value).toBe("Mine");
      expect(invoke).not.toHaveBeenCalled();
    });
  });
});

describe("Palette · words numbers", () => {
  const FOCUS = "dev.mini.focus", NOTES = "dev.mini.notes";
  const START: ActionInfo = {
    id: "focus.session.start.v1", title: "Session Start", sideEffect: "local", handler: "worker", appId: FOCUS, appName: "Focus",
    input: { type: "object", properties: { title: { type: "string" }, minutes: { type: "integer", minimum: 15, maximum: 180 } } },
    preview: { kind: "text", template: "Starts a private focus block, 25 minutes unless you give the minutes" },
  } as ActionInfo;
  const SEARCH: ActionInfo = {
    id: "notes.search.v1", title: "Search notes", sideEffect: "none", handler: "worker", appId: NOTES, appName: "Notes",
    input: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    preview: { kind: "text", template: "Lists notes that contain every word of “{query}”." },
  } as ActionInfo;
  const HOST_ACTIONS = [START, SEARCH];
  const { invoke } = ({ invoke: vi.fn(async () => ({ status: "ok" })) });

  type Posted = { mini: 1; type: string; seq: number; action?: string; input?: Record<string, unknown>; fields?: string[] };
  const fakeWin = () => ({ postMessage: vi.fn() }) as unknown as Window & { postMessage: ReturnType<typeof vi.fn> };
  const posted = (w: { postMessage: ReturnType<typeof vi.fn> }, type: string) => w.postMessage.mock.calls.map(([m]) => m as Posted).filter((m) => m.type === type);

  let els: HTMLElement[] = [];
  let offs: (() => void)[] = [];
  const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const input = () => env.root.querySelector(".pal-head input") as HTMLInputElement;
  const selected = () => env.root.querySelector<HTMLElement>(".pal-item[aria-selected='true']");
  const field = (id: string) => env.root.querySelector(`#pf_${id}`) as HTMLInputElement | null;
  const wordsGroup = () => env.root.querySelector<HTMLElement>("[data-group='bar:words']");
  const line = () => env.root.querySelector<HTMLElement>("[data-bar-words='shown']");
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
  /** Notes and Focus side by side, `focus` focused, each with a running frame. */
  function twoPanes(focus = "n1") {
    apps.value = [NOTES, FOCUS].map((id) => ({ id, enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name: id === NOTES ? "Notes" : "Focus", views: [{ id: "main", title: "Main" }], actions: [] } })) as never;
    const f: ViewItem = { id: "f1", appId: NOTES, viewId: "main", slot: "pane" };
    const n: ViewItem = { id: "n1", appId: FOCUS, viewId: "main", slot: "pane" };
    layout.value = { mode: 2, items: [f, n] } as never;
    focusedId.value = focus;
    const area = document.createElement("div"); area.className = "panes"; box(area, [100, 50, 1200, 800]);
    pane("f1", [100, 50, 600, 800]);
    pane("n1", [700, 50, 600, 800]);
    const focusWin = fakeWin(), notesWin = fakeWin();
    const rn = registerFrame({ itemId: "n1", appId: FOCUS, win: focusWin, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
    const rf = registerFrame({ itemId: "f1", appId: NOTES, win: notesWin, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
    markReady(rn.ctx); markReady(rf.ctx);
    offs.push(rn.unregister, rf.unregister);
    return { focusWin, notesWin };
  }
  const open = async (props: Record<string, unknown> = {}) => { act(() => render(h(Palette, props), env.root)); await flush(); };

  beforeEach(() => {
    Object.assign(mockApi, {
      actions: async () => HOST_ACTIONS, coreSettings: async () => ({}), iconUrl: () => "", invoke,
    });
  });

  beforeEach(() => {
    apps.value = []; layout.value = emptyLayout(); focusedId.value = null;
    winW.value = 1400; winH.value = 900;
    labBar.value = true;
    paletteOpen.value = true;
  });

  describe("numbers and times in plain words", () => {
    it("puts a time into the pane's verb's minutes field, the pane draws it from the number, and only Return runs it", async () => {
      const { focusWin, notesWin } = twoPanes();
      await open();
      await type("start 1 hour");
      expect(wordsGroup()?.getAttribute("aria-label")).toBe("In Focus, with your words");
      expect(selected()?.querySelector(".a")?.textContent).toBe("Session Start: 60 minutes");
      expect(field("minutes")?.value).toBe("60");
      expect(line()?.textContent).toBe("Your words fill Minutes: 60, from “1 hour”. Change it here if you mean something else.");
      // The dry run gets a number, as the action would when it runs.
      expect(posted(focusWin, "bar.preview").at(-1)).toMatchObject({ action: "focus.session.start.v1", input: { minutes: 60 } });
      await type("start 25");
      expect(field("minutes")?.value).toBe("25");
      expect(posted(focusWin, "bar.preview").at(-1)).toMatchObject({ input: { minutes: 25 } });
      expect(posted(notesWin, "bar.preview")).toEqual([]);
      expect(invoke).not.toHaveBeenCalled();
      await key("Enter");
      expect(invoke).toHaveBeenCalledTimes(1);
      expect(invoke).toHaveBeenCalledWith({ action: "focus.session.start.v1", input: { minutes: 25 } });
    });

    it("a number typed into the form by hand reaches the dry run as a number", async () => {
      const { focusWin } = twoPanes();
      await open();
      await type("start 25");
      const f = field("minutes");
      if (!f) throw new Error("missing minutes");
      act(() => { f.value = "45"; f.dispatchEvent(new Event("input", { bubbles: true })); });
      await flush();
      expect(line()).toBeNull();
      expect(posted(focusWin, "bar.preview").at(-1)).toMatchObject({ input: { minutes: 45 } });
      // Text that is not a plain number stays text, so the app says why it would refuse it.
      act(() => { f.value = "45 min"; f.dispatchEvent(new Event("input", { bubbles: true })); });
      await flush();
      expect(posted(focusWin, "bar.preview").at(-1)).toMatchObject({ input: { minutes: "45 min" } });
      expect(invoke).not.toHaveBeenCalled();
    });

    it("makes no row for a number the field would not take, a search keeps its number as words", async () => {
      twoPanes();
      await open();
      await type("start 5");
      expect(wordsGroup()).toBeNull();
      act(() => render(null, env.root));
      focusedId.value = "f1";
      await open();
      await type("search 12");
      expect(selected()?.querySelector(".a")?.textContent).toBe("Search notes: “12”");
    });

    it("offers nothing with the lab off, over another app's pane, or in the floating palette", async () => {
      twoPanes();
      labBar.value = false;
      await open();
      await type("start 25");
      expect(wordsGroup()).toBeNull();
      act(() => render(null, env.root));

      labBar.value = true;
      focusedId.value = "f1";
      await open();
      await type("start 25");
      expect(wordsGroup()).toBeNull();
      act(() => render(null, env.root));

      focusedId.value = "n1";
      await open({ standalone: true });
      await type("start 25");
      expect(wordsGroup()).toBeNull();
      expect(invoke).not.toHaveBeenCalled();
    });
  });
});

describe("Palette · why", () => {
  const FILES = "dev.mini.files", NOTES = "dev.mini.notes";
  const ACTIONS: Record<string, [string, string][]> = {
    [FILES]: [["files.open", "Open file"], ["files.find", "Find file"]],
    [NOTES]: [["notes.new", "New note"], ["notes.find", "Find in notes"], ["notes.recent", "Recently opened file"]],
  };
  const NAMES: Record<string, string> = { [FILES]: "Files", [NOTES]: "Notes" };
  const HOST_ACTIONS = Object.entries(ACTIONS).flatMap(([appId, list]) => list.map(([id, title]) => ({ id, title, sideEffect: "none", handler: "worker", appId, appName: NAMES[appId] })));

  let paneEls: HTMLElement[] = [];
  const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const sections = () => [...env.root.querySelectorAll(".pal-sec")].map((s) => s.textContent);
  const rows = () => [...env.root.querySelectorAll(".pal-item .tl .a")].map((s) => s.textContent);
  const type = async (text: string) => {
    const input = must(env.root.querySelector<HTMLInputElement>(".pal-head input"), "palette input");
    act(() => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
  };

  /** A pane box on screen, as Panes.tsx draws it (section.pane[data-pane] > .pbody under its header). */
  function paneBox(id: string, r: { left: number; top: number; width: number; height: number; head?: number }) {
    const el = document.createElement("section");
    el.className = "pane";
    el.dataset.pane = id;
    const body = document.createElement("div");
    body.className = "pbody";
    el.appendChild(body);
    const rect = (x: number, y: number, w: number, hh: number) => ({ left: x, top: y, width: w, height: hh, right: x + w, bottom: y + hh, x, y, toJSON: () => ({}) }) as DOMRect;
    el.getBoundingClientRect = () => rect(r.left, r.top, r.width, r.height);
    const head = r.head ?? 34;
    body.getBoundingClientRect = () => rect(r.left, r.top + head, r.width, r.height - head);
    document.body.appendChild(el);
    paneEls.push(el);
  }

  function openPanes(focus: string | null = "n1") {
    apps.value = Object.keys(ACTIONS).map((id) => ({
      id, enabled: true, version: "1", scope: { kind: "personal" },
      manifest: { name: NAMES[id], views: [{ id: "main", title: NAMES[id] }], actions: must(ACTIONS[id], id).map(([aid, title]) => ({ id: aid, title, sideEffect: "none", handler: "worker" })) },
    })) as never;
    const files: ViewItem = { id: "f1", appId: FILES, viewId: "main", slot: "pane" };
    const notes: ViewItem = { id: "n1", appId: NOTES, viewId: "main", slot: "pane" };
    layout.value = { mode: 2, items: [files, notes] } as never;
    focusedId.value = focus;
  }

  beforeEach(() => {
    Object.assign(mockApi, {
      actions: async () => HOST_ACTIONS, coreSettings: async () => ({}), iconUrl: () => "",
    });
  });

  beforeEach(() => {
    apps.value = [];
    layout.value = emptyLayout();
    focusedId.value = null;
    winW.value = 1400; winH.value = 900;
    labBar.value = false;
    paletteOpen.value = true;
  });

  const why = () => env.root.querySelector<HTMLElement>('[data-testid="pal-why"]');
  const selected = () => env.root.querySelector<HTMLElement>('.pal-item[aria-selected="true"]');
  const press = async (key: string) => {
    const input = must(env.root.querySelector<HTMLInputElement>(".pal-head input"), "palette input");
    act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
    await flush();
  };

  describe("why a row is where it is: switch off", () => {
    it("adds nothing to the detail", async () => {
      openPanes();
      paneBox("n1", { left: 700, top: 50, width: 600, height: 800 });
      act(() => render(h(Palette, {}), env.root)); await flush();
      expect(selected()).not.toBeNull();
      expect(why()).toBeNull();
      await type("find");
      expect(why()).toBeNull();
    });
  });

  describe("why a row is where it is: switch on", () => {
    beforeEach(() => { labBar.value = true; });

    it("says the pane's app offers the leading row", async () => {
      openPanes();
      paneBox("n1", { left: 700, top: 50, width: 600, height: 800 });
      act(() => render(h(Palette, {}), env.root)); await flush();
      expect(sections()[0]).toBe("In Notes");
      expect(selected()?.textContent).toContain("New note");
      expect(why()?.textContent).toBe("Why it's hereNotes offers it, and Notes is the pane you are in.");
      expect(document.getElementById("pal-why")).toBe(why());
    });

    it("follows the selection to a row from another app", async () => {
      openPanes();
      paneBox("n1", { left: 700, top: 50, width: 600, height: 800 });
      act(() => render(h(Palette, {}), env.root)); await flush();
      for (let i = 0; i < 10 && !selected()?.textContent?.includes("Open file"); i++) await press("ArrowDown");
      expect(selected()?.textContent).toContain("Open file");
      // Listed with the rest of its kind: no reason to give.
      expect(why()).toBeNull();
    });

    it("while typing, names the lift and the word that matched", async () => {
      openPanes();
      paneBox("n1", { left: 700, top: 50, width: 600, height: 800 });
      act(() => render(h(Palette, {}), env.root)); await flush();
      await type("find");
      expect(selected()?.textContent).toContain("Find in notes");
      expect(why()?.textContent).toContain("Notes offers it and you are in Notes, so it gets a small lift.");
      expect(why()?.textContent).toContain('Its name starts with “find”.');
      await press("ArrowDown");
      expect(selected()?.textContent).toContain("Find file");
      expect(why()?.textContent).toBe('Why it\'s hereIts name starts with “find”.');
    });

    it("never changes the order the bar would show without it", async () => {
      openPanes();
      paneBox("n1", { left: 700, top: 50, width: 600, height: 800 });
      act(() => render(h(Palette, {}), env.root)); await flush();
      expect(rows().slice(0, 5)).toEqual(["New note", "Find in notes", "Recently opened file", "Open file", "Find file"]);
    });
  });
});
