// @vitest-environment happy-dom
// The floating launcher asks Mini's window what it knows, leaves the person in their program when nothing needs to be shown, and
// offers what was just copied. The main window is a stand-in on the same channel here; its own side is in linkAnswers.ui.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, contexts, dismissToast, paletteOpen, toasts } from "../state/store";
import { clipboardHistory, closeFloatingPalette, dispatchPalettePayload, paletteSession, receiveClipboardHistory } from "../state/desktopBridge";
import { __resetClipKeepForTests } from "../state/clipKeepStore";
import { must } from "../testSupport";
import { closeFloating, floatSaid, handOver } from "./palette/floating";
import { Palette } from "./Palette";

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required });
const text = { type: "string" };
const ACTIONS = [
  { id: "notes.create.v1", title: "Create a note", sideEffect: "local", handler: "worker", appId: "dev.mini.notes", appName: "Notes", input: obj({ text }, ["text"]) },
  { id: "teamboard.task.create.v1", title: "Add a task", sideEffect: "local", handler: "worker", appId: "dev.mini.teamboard", appName: "Board", input: obj({ title: text }, ["title"]) },
];
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => ACTIONS, coreSettings: async () => ({}), saveCoreSettings: async () => {}, iconUrl: () => "", usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), invoke: async () => ({ status: "ok", output: {} }) } };
});
vi.mock("../state/desktopBridge", async (orig) => ({ ...(await orig<typeof import("../state/desktopBridge")>()), dispatchPalettePayload: vi.fn(), closeFloatingPalette: vi.fn() }));

let root: HTMLElement, main: BroadcastChannel | null = null;
const flush = async (ms = 0) => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'));
const type = async (t: string) => { act(() => { field().value = t; field().dispatchEvent(new Event("input", { bubbles: true })); }); await flush(20); };
const key = async (k: string, o: KeyboardEventInit = {}) => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await flush(); };
const group = (title: string) => [...root.querySelectorAll<HTMLElement>('[role="group"]')].find((g) => g.getAttribute("aria-label") === title);
const rows = (title: string) => [...(group(title)?.querySelectorAll(".tl .a") ?? [])].map((e) => e.textContent);
const line = () => root.querySelector(".pal-said")?.textContent;
const button = (t: string) => must([...root.querySelectorAll<HTMLButtonElement>(".pal-said button")].find((b) => b.textContent?.trim() === t), t);
/** What Mini's window answers comes when it comes: a busy computer takes longer. */
const until = (check: () => void) => vi.waitFor(check, { timeout: 2000, interval: 5 });
const sent = () => vi.mocked(dispatchPalettePayload).mock.calls.map((c) => c[0]);
/** The launcher is shown, and has heard that Mini's window is there: until then a pick is handed over as before, and how long the answer takes is up to the computer. */
const shown = async (show: () => void) => {
  const ear = new BroadcastChannel("mini.launcher.link");
  const heard = main && !paletteSession.peek().locked && new Promise<void>((r) => { ear.onmessage = (e: MessageEvent) => { if (e.data?.answer === true) r(); }; });
  await act(async () => { show(); }); await heard; await flush(20); ear.close();
};
const open = async () => { await shown(() => render(h(Palette, { standalone: true }), root)); field().focus(); };
/** Mini's window: answers what it is asked, and says `said` of what it is handed. */
const mainSays = (answers: Record<string, unknown>, said?: unknown) => {
  main = new BroadcastChannel("mini.launcher.link");
  main.onmessage = (e: MessageEvent) => { const q = e.data; if (q?.ask && q.ask in answers) main?.postMessage({ to: q.nonce, answer: answers[q.ask] }); };
  vi.mocked(dispatchPalettePayload).mockImplementation((p) => { if (p.quiet && said) setTimeout(() => main?.postMessage({ to: p.nonce, answer: said }), 5); return true; });
};
const app = (id: string, name: string) => ({ id, enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }], actions: ACTIONS.filter((a) => a.appId === id) } });

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear(); __resetClipKeepForTests();
  clipboardHistory.value = [];
  apps.value = [app("dev.mini.notes", "Notes"), app("dev.mini.teamboard", "Board")] as unknown as typeof apps.value;
  contexts.value = { local: [{ id: "w1", name: "One" }], accounts: [], active: { workspace: "w1" } } as unknown as typeof contexts.value;
  paletteSession.value = { shown: true, locked: false, seq: 1 };
  paletteOpen.value = true;
  vi.mocked(dispatchPalettePayload).mockReset(); vi.mocked(closeFloatingPalette).mockClear();
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); main?.close(); main = null;
  for (const t of toasts.peek()) dismissToast(t.id);
  paletteOpen.value = false; clipboardHistory.value = []; vi.unstubAllGlobals();
});

describe("what needs me, from another program", () => {
  const needs = { count: 2, rows: [{ id: "req:r1", title: "Send “Plan” to Sam", sub: "Waiting 4 min · Mail", icon: "shield", verb: "review it" }, { id: "note:k", title: "Asha mentioned you in Budget", icon: "bell", verb: "open" }] };
  it("lists the main window's rows and hands back only which one was picked", async () => {
    mainSays({ there: true, needs });
    await open(); await type("what needs me"); await flush(20);
    expect(rows("Needs you · 2")).toEqual(["Send “Plan” to Sam", "Asha mentioned you in Budget"]);
    await key("Enter");
    expect(sent()).toEqual([{ kind: "need", id: "req:r1", ask: "needs" }]);
    expect(closeFloatingPalette).toHaveBeenCalled();
  });
  it("asks nothing while Mini is locked", async () => {
    const asked = vi.fn();
    mainSays({ there: true, needs });
    const spy = new BroadcastChannel("mini.launcher.link"); spy.onmessage = (e: MessageEvent) => { if (e.data?.ask === "needs") asked(); };
    paletteSession.value = { shown: true, locked: true, seq: 1 };
    await open(); await type("what needs me"); await flush(20);
    expect(asked).not.toHaveBeenCalled();
    expect(root.textContent).not.toContain("Asha");
    spy.close();
  });
});

describe("undo, from another program", () => {
  it("lists what the main window can take back, and it goes back there with Mini left where it is", async () => {
    mainSays({ there: true, changes: [{ id: "change-3", line: "Moved “venue.md” to Trash", at: Date.now() - 120_000 }] }, { text: "Put “venue.md” back.", icon: "check" });
    await open(); await type("undo"); await flush(20);
    expect(rows("Take back")).toEqual(["Moved “venue.md” to Trash"]);
    await key("Enter"); await flush(20);
    expect(sent()).toEqual([expect.objectContaining({ kind: "change", id: "change-3", quiet: true })]);
    await until(() => expect(line()).toBe("Put “venue.md” back."));
  });
});

describe("doing something with nothing to show", () => {
  const copied = () => receiveClipboardHistory([{ id: "c1", text: "Ring the venue about chairs", copiedAt: Date.now() - 5000 }]);
  it("saves what was just copied as a note, says so with Undo, and closes by itself", async () => {
    mainSays({ there: true }, { text: "Created the note.", icon: "check", action: "Undo", undo: true });
    copied(); await open();
    expect(rows("What you just copied").slice(0, 2)).toEqual(["Save it as a note", "Add it as a task"]);
    await key("Enter"); await flush(20);
    const p = must(sent()[0]);
    expect(p).toMatchObject({ kind: "action", actionId: "notes.create.v1", input: { text: "Ring the venue about chairs" }, quiet: true });
    await until(() => expect(line()).toContain("Created the note."));
    expect(closeFloatingPalette).not.toHaveBeenCalled();
    // Undo goes to the main window too, by the number of what it said.
    act(() => button("Undo").click()); await flush(20);
    expect(sent()[1]).toMatchObject({ kind: "notice", of: p.nonce, press: "action", quiet: true });
    await key("Escape");
    expect(closeFloatingPalette).toHaveBeenCalledOnce();
    expect(floatSaid.value).toBeNull();
  });
  it("closes on its own after a moment", async () => {
    mainSays({ there: true }, { text: "Done.", icon: "check" });
    copied(); await open(); await key("Enter"); await flush(20);
    await until(() => expect(line()).toBe("Done."));
    await until(() => expect(closeFloatingPalette).toHaveBeenCalledOnce());
  });
  it("hands it over as before when Mini's window does not answer", async () => {
    vi.mocked(dispatchPalettePayload).mockImplementation(() => true);
    copied(); await open(); await key("Enter"); await flush();
    expect(sent()).toEqual([{ kind: "action", actionId: "notes.create.v1", title: "Create a note", input: { text: "Ring the venue about chairs" }, what: "Saved “Ring the venue about chairs” as a note" }]);
    expect(closeFloatingPalette).toHaveBeenCalled();
    expect(line()).toBeUndefined();
  });
  it("brings Mini forward when it waits for the person's answer", async () => {
    mainSays({ there: true }, { text: "Create a note is waiting for approval.", icon: "shield", action: "Review", forward: true });
    copied(); await open(); await key("Enter"); await flush(20);
    await until(() => expect(sent()).toHaveLength(2));
    const [first, second] = sent();
    expect(second).toEqual({ kind: "notice", of: must(first).nonce, press: "action" });
    expect(closeFloatingPalette).toHaveBeenCalled();
  });
  it("says it as well when the press hands over first and closes then, and Escape does not wait for the answer", async () => {
    mainSays({ there: true }, { text: "Marked “Plan” as done.", icon: "check" });
    await open();
    act(() => { handOver({ kind: "hit", verb: "done", hit: { id: "x" } }); closeFloating(); }); await flush(20);
    await until(() => expect(line()).toBe("Marked “Plan” as done."));
    await key("Escape"); expect(closeFloatingPalette).toHaveBeenCalledOnce();
    vi.mocked(dispatchPalettePayload).mockImplementation(() => true);
    await shown(() => { paletteSession.value = { shown: true, locked: false, seq: 2 }; });
    act(() => { handOver({ kind: "hit", verb: "done", hit: { id: "x" } }); closeFloating(); }); await flush(20);
    await key("Escape"); expect(closeFloatingPalette).toHaveBeenCalledTimes(2);
  });
  it("still brings Mini forward to open something", async () => {
    mainSays({ there: true });
    await open(); act(() => handOver({ kind: "view", appId: "dev.mini.notes" }));
    expect(sent()).toEqual([{ kind: "view", appId: "dev.mini.notes" }]);
  });
  it("goes on typing where a line was said", async () => {
    mainSays({ there: true }, { text: "Done.", icon: "check" });
    copied(); await open(); await key("Enter"); await flush(20);
    await key("b");
    expect(line()).toBeUndefined();
    expect(document.activeElement).toBe(field());
    await flush(500);
    expect(closeFloatingPalette).not.toHaveBeenCalled();
  });
});

describe("what was just copied", () => {
  it("is not offered when it is old, reads like a secret, or Mini is locked", async () => {
    receiveClipboardHistory([{ id: "c1", text: "An old copy", copiedAt: Date.now() - 10 * 60_000 }]);
    await open(); expect(group("What you just copied")).toBeUndefined();
    await act(async () => { receiveClipboardHistory([{ id: "c2", text: "Your verification code is 482913", copiedAt: Date.now() }]); }); await flush();
    expect(group("What you just copied")).toBeUndefined();
    await act(async () => { paletteSession.value = { shown: true, locked: true, seq: 2 }; receiveClipboardHistory([{ id: "c3", text: "Plain words", copiedAt: Date.now() }]); }); await flush();
    expect(root.textContent).not.toContain("Plain words");
  });
  it("is found by what to do with it", async () => {
    receiveClipboardHistory([{ id: "c1", text: "Ring the venue about chairs", copiedAt: Date.now() }]);
    await open(); await type("add as a task");
    expect(rows("What you just copied")).toEqual(["Add it as a task"]);
    await type("budget"); expect(group("What you just copied")).toBeUndefined();
  });
});
