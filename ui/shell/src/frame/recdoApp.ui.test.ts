// @vitest-environment happy-dom
// Recipes by doing, actions done inside an app's own screen (labs.recdo): an app's `action.did` (`mini.actions.did`) is kept as a
// step only while a recording is on, only from that app's own frame on screen, only for an action that app declares, and only when
// the input passes the action's schema; otherwise it is dropped. It is recorded like a command-bar step: never a password field,
// never Recipes' own actions, and one that sends, deletes or approves, or whose top-bar entry declares a confirm, is saved as a
// step that asks again at every run. Nothing runs: the only call is the person's Save, to Recipes' own save action.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp, InvokeRequest, InvokeResponse } from "@mini/types";
import { validateRecipe } from "../../../../apps/recipes/src/core";
import { api } from "../api/client";
import * as client from "../api/client";
import { parseAppMessage } from "../state/bridgeMsg";
import { labRecdo } from "../state/labs";
import { protection } from "../state/lock";
import { noteAppDid, recdoDraft, recdoRecording, resetRecdoForTests, saveDraft, setRecdoDeps, startRecording, stopRecording, tapActionsSeen, wireRecdo } from "../state/recdoStore";
import { sidebarEntries } from "../state/sidebar";
import { apps, layout, winW } from "../state/store";
import { AppFrame } from "./AppFrame";
import { frameById } from "./bridge";

const NOTES = "dev.mini.notes";
const FOCUS = "dev.mini.focus";
const RECIPES = "dev.mini.recipes";
const str = { type: "string" };
const NOTES_ACTIONS = [
  { id: "notes.create.v1", title: "Create a note", sideEffect: "local", handler: "worker", input: { type: "object", properties: { text: str, pinned: { type: "boolean" } }, required: ["text"] } },
  { id: "notes.delete.v1", title: "Delete a note", sideEffect: "destructive", handler: "worker", input: { type: "object", properties: { id: str }, required: ["id"] } },
  { id: "notes.share.v1", title: "Share a note", sideEffect: "local", handler: "worker", input: { type: "object", properties: { id: str } } },
  { id: "notes.tidy.v1", title: "Tidy the list", sideEffect: "local", handler: "worker", input: { type: "object", properties: { list: str } } },
  { id: "notes.lock.v1", title: "Lock a note", sideEffect: "local", handler: "worker", input: { type: "object", properties: { passcode: str } } },
];
const FOCUS_ACTIONS = [
  { id: "focus.session.start.v1", title: "Session Start", sideEffect: "local", handler: "worker", input: { type: "object", properties: { title: str, minutes: { type: "integer", minimum: 15, maximum: 180 } } } },
];
const mk = (id: string, name: string, actions: unknown[] = [], topbar?: unknown) => ({
  id, version: "1.0.0", enabled: true, scope: { kind: "local" },
  manifest: { name, category: "productivity", capabilities: [], entry: { ui: "ui/index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }], actions, ...(topbar ? { topbar } : {}) },
}) as unknown as InstalledApp;
const notesItem = { id: "n1", appId: NOTES, viewId: "main", slot: "pane" as const };

let invoked: InvokeRequest[] = [];
let root: HTMLElement;
const clock = Date.UTC(2026, 11, 10, 9, 0);

beforeEach(() => {
  resetRecdoForTests();
  invoked = [];
  setRecdoDeps({
    invoke: async (r) => { invoked.push(r); return { status: "ok", output: { recipe: { id: (r.input as { recipe: { id: string } }).recipe.id } }, invocation: "i1" } as InvokeResponse; },
    actions: async () => [],
    announce: () => {},
    toast: () => 1,
    openRecipe: () => {},
    now: () => clock,
  });
  apps.value = [
    mk(NOTES, "Notes", NOTES_ACTIONS, { actions: [{ id: "tidy", title: "Tidy", icon: "wand", action: "notes.tidy.v1", confirm: "Tidy the whole list?" }] }),
    mk(FOCUS, "Focus", FOCUS_ACTIONS),
    mk(RECIPES, "Recipes", [{ id: "recipes.save.v1", title: "Save a recipe", sideEffect: "local", handler: "worker", input: { type: "object", properties: { recipe: { type: "object" } } } }]),
  ];
  sidebarEntries.value = [];
  layout.value = { mode: 1, items: [notesItem] };
  winW.value = 1600;
  protection.value = null;
  labRecdo.value = false;
  wireRecdo();
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  resetRecdoForTests();
  labRecdo.value = false;
  protection.value = null;
  apps.value = [];
  layout.value = { mode: 1, items: [] };
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const record = () => { labRecdo.value = true; expect(startRecording()).toBe(true); };
const events = () => recdoRecording.value?.events ?? [];

describe("the message", () => {
  it("is checked like every frame message: the id and plain input only, from the frame's own window", () => {
    const src = {};
    const ev = (data: unknown, source: unknown = src) => ({ data, source, origin: "null" });
    expect(parseAppMessage(ev({ mini: 1, type: "action.did", action: "notes.create.v1", input: { text: "Plan" }, appId: "dev.mini.other" }), src)).toEqual({ type: "action.did", action: "notes.create.v1", input: { text: "Plan" } });
    expect(parseAppMessage(ev({ mini: 1, type: "action.did", action: "notes.create.v1", input: { text: "Plan" } }, {}), src)).toBeNull();
    expect(parseAppMessage(ev({ mini: 1, type: "action.did", action: "notes", input: {} }), src)).toBeNull();
    expect(parseAppMessage(ev({ mini: 1, type: "action.did", action: "notes.create.v1", input: "Plan" }), src)).toBeNull();
  });
});

describe("noteAppDid", () => {
  it("drops it unless a recording is on: the lab off, or on but not recording", () => {
    expect(noteAppDid(NOTES, "notes.create.v1", { text: "Plan" })).toBe("not-recording");
    labRecdo.value = true;
    expect(noteAppDid(NOTES, "notes.create.v1", { text: "Plan" })).toBe("not-recording");
    expect(recdoRecording.value).toBeNull();
  });

  it("keeps an action the app declares, with input its schema takes, as an ordinary step", () => {
    record();
    expect(noteAppDid(NOTES, "notes.create.v1", { text: "Groceries" })).toBe("recorded");
    expect(noteAppDid(FOCUS, "focus.session.start.v1", { title: "Write", minutes: 25 })).toBe("recorded");
    expect(events()).toEqual([
      { kind: "action", at: clock, appId: NOTES, appName: "Notes", action: "notes.create.v1", title: "Create a note", sideEffect: "local", input: { text: "Groceries" } },
      { kind: "action", at: clock, appId: FOCUS, appName: "Focus", action: "focus.session.start.v1", title: "Session Start", sideEffect: "local", input: { title: "Write", minutes: 25 } },
    ]);
  });

  it("drops another app's action, an undeclared one, a disabled app's and input the schema refuses", () => {
    record();
    expect(noteAppDid(NOTES, "focus.session.start.v1", { title: "Write" })).toBe("unknown-action");
    expect(noteAppDid(NOTES, "notes.export.v1", {})).toBe("unknown-action");
    expect(noteAppDid("dev.mini.nope", "nope.do.v1", {})).toBe("unknown-action");
    expect(noteAppDid(NOTES, "notes.create.v1", {})).toBe("bad-input");
    expect(noteAppDid(NOTES, "notes.create.v1", { text: 3 })).toBe("bad-input");
    expect(noteAppDid(FOCUS, "focus.session.start.v1", { minutes: 5 })).toBe("bad-input");
    apps.value = apps.value.map((a) => (a.id === FOCUS ? ({ ...a, enabled: false } as InstalledApp) : a));
    expect(noteAppDid(FOCUS, "focus.session.start.v1", { title: "Write", minutes: 25 })).toBe("unknown-action");
    expect(events()).toEqual([]);
    expect(recdoRecording.value?.left).toEqual([]);
  });

  it("never keeps a password or code field, nor Recipes' own actions, and says so", () => {
    record();
    expect(noteAppDid(NOTES, "notes.lock.v1", { passcode: "1234" })).toBe("left");
    expect(noteAppDid(RECIPES, "recipes.save.v1", { recipe: {} })).toBe("left");
    expect(events()).toEqual([]);
    expect(recdoRecording.value?.left).toEqual([
      "“Lock a note” was left out: it has a password, card or code field, which is never recorded.",
      "Recipes' own actions (saving or running a recipe) are not recorded.",
    ]);
    expect(JSON.stringify(recdoRecording.value)).not.toMatch(/1234/);
  });

  it("keeps a step that deletes, shares or has a declared confirm as one that asks again; a plain one does not", () => {
    record();
    noteAppDid(NOTES, "notes.delete.v1", { id: "n9" });
    noteAppDid(NOTES, "notes.share.v1", { id: "n9" });
    noteAppDid(NOTES, "notes.tidy.v1", { list: "Groceries" });
    noteAppDid(NOTES, "notes.create.v1", { text: "Plan" });
    expect(events().map((e) => [e.kind === "action" ? e.action : "", "ask" in e && e.ask === true])).toEqual([
      ["notes.delete.v1", true], ["notes.share.v1", true], ["notes.tidy.v1", true], ["notes.create.v1", false],
    ]);
  });

  it("is dropped while Mini is locked, and is not heard by Tab for the desk", () => {
    const heard: unknown[] = [];
    const off = tapActionsSeen((a) => { heard.push(a.id); });
    record();
    protection.value = { state: "locked" } as never; // locking stops the recording …
    expect(noteAppDid(NOTES, "notes.create.v1", { text: "Plan" })).toBe("not-recording");
    protection.value = null;
    record();
    noteAppDid(NOTES, "notes.create.v1", { text: "Plan" });
    off();
    expect(heard).toEqual([]);
    expect(events()).toHaveLength(1);
  });

  it("saves an ordinary recipe: a declared-confirm step asks at every run, nothing ran before Save", async () => {
    record();
    noteAppDid(NOTES, "notes.create.v1", { text: "Groceries" });
    noteAppDid(NOTES, "notes.tidy.v1", { list: "Groceries" });
    stopRecording();
    expect(recdoDraft.value?.steps.map((s) => [s.action, !!s.ask])).toEqual([["notes.create.v1", false], ["notes.tidy.v1", true]]);
    expect(invoked).toEqual([]);
    expect(await saveDraft()).toBe(true);
    expect(invoked.map((r) => r.action)).toEqual(["recipes.save.v1"]);
    const saved = validateRecipe((invoked[0]?.input as { recipe: unknown } | undefined)?.recipe);
    expect(saved.steps.map((s) => [s.action, !!s.ask])).toEqual([["notes.create.v1", false], ["notes.tidy.v1", true]]);
    expect(saved.mode).toBe("ask");
  });
});

describe("from an app frame", () => {
  beforeEach(() => {
    vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue({ postMessage: vi.fn() } as unknown as Window);
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.spyOn(client, "hostUrl").mockReturnValue("http://localhost");
    vi.spyOn(api, "appToken").mockResolvedValue({ token: "token_0123456789" } as never);
    vi.spyOn(api, "settings").mockResolvedValue({});
    vi.spyOn(api, "started").mockResolvedValue({} as never);
    vi.spyOn(api, "invoke").mockImplementation(async () => { throw new Error("nothing may run"); });
  });
  const frameFor = async (hidden = false) => {
    const app = apps.value.find((a) => a.id === NOTES) as InstalledApp;
    await act(async () => { render(h(AppFrame, { item: notesItem, app, hidden }), root); });
    const frame = frameById(notesItem.id);
    if (!frame) throw new Error("missing: the Notes frame");
    return frame;
  };

  it("takes the app from the frame, never from the message, and runs nothing", async () => {
    record();
    const frame = await frameFor();
    frame.handler({ type: "action.did", action: "notes.create.v1", input: { text: "Groceries" } });
    // Notes' frame cannot describe Focus's action as its own.
    frame.handler({ type: "action.did", action: "focus.session.start.v1", input: { title: "Write", minutes: 25 } });
    expect(events()).toEqual([expect.objectContaining({ appId: NOTES, action: "notes.create.v1", input: { text: "Groceries" } })]);
    expect(api.invoke).not.toHaveBeenCalled();
  });

  it("ignores a hidden frame, and keeps nothing with the lab off", async () => {
    let frame = await frameFor();
    frame.handler({ type: "action.did", action: "notes.create.v1", input: { text: "Groceries" } });
    expect(recdoRecording.value).toBeNull();
    act(() => { render(null, root); });
    record();
    frame = await frameFor(true);
    frame.handler({ type: "action.did", action: "notes.create.v1", input: { text: "Groceries" } });
    expect(events()).toEqual([]);
  });
});
