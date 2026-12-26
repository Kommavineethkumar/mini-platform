// @vitest-environment happy-dom
// A voice recording in the Notes view: begun from the menu, stopped into the note, called off, refused, and one that is left.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

type Args = { action: string; input: { name: string; path: string; mediaType: string; data: string } };
const mocks = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>, cbs: new Set<(s: Record<string, unknown>) => void>(), context: { workspace: "local:ws_1" }, params: { noteId: "n_1" } as unknown, openView: vi.fn(), call: vi.fn(),
  cap: vi.fn(), api: { list: vi.fn(), get: vi.fn(), update: vi.fn(), create: vi.fn(), search: vi.fn(async () => []), remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => []), revisions: vi.fn(async () => []), restoreRevision: vi.fn() },
}));
vi.mock("../src/api", () => ({ api: mocks.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    get context() { return mocks.context; }, get settings() { return mocks.settings; }, view: { get params() { return mocks.params; }, slot: "pane" }, cap: mocks.cap, call: mocks.call,
    on: (name: string, cb: (s: Record<string, unknown>) => void) => { if (name !== "settings") return () => {}; mocks.cbs.add(cb); return () => mocks.cbs.delete(cb); },
    handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: vi.fn(), openView: mocks.openView },
  },
}));
import { App } from "../src/App";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
Reflect.deleteProperty(globalThis, "IntersectionObserver"); Reflect.deleteProperty(window, "IntersectionObserver");
const host = document.createElement("div");
document.body.append(host);

/** Mini around the app: what it was asked about the microphone, and its answers. */
const asked: { type: string; id: string; maxMs?: number }[] = [];
let answer: (m: { type: string; id: string }) => void = () => {};
const shell = { postMessage: (m: { type: string; id: string }) => { if (String(m.type).startsWith("mic.")) { asked.push(m); answer(m); } } };
Object.defineProperty(window, "parent", { configurable: true, value: shell });
const say = (m: object) => { const e = new Event("message"); Object.assign(e, { data: { mini: 1, ...m }, source: shell }); window.dispatchEvent(e); };
const working = (ms = 4000) => (m: { type: string; id: string }) => {
  if (m.type === "mic.start") { say({ type: "mic.pending", re: m.id }); say({ type: "mic.started", re: m.id }); say({ type: "mic.level", value: 0.2 }); }
  if (m.type === "mic.stop") say({ type: "mic.clip", re: m.id, mime: "audio/webm;codecs=opus", audio: "AAEC", durationMs: ms, peak: 0.3, reason: "stop" });
};
const NOTE = "# Site visit\n\nThe tiler comes on Tuesday.";
const kept: Args["input"][] = [];
let fail: { code: string } | null = null;
const wait = async (ms = 60) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const button = (name: string | RegExp) => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((b) => { const t = b.getAttribute("aria-label") ?? b.textContent ?? ""; return typeof name === "string" ? t === name : name.test(t); });
const press = async (name: string | RegExp) => { const b = button(name); if (!b) throw new Error(`no "${name}"`); await act(async () => { b.click(); }); await wait(); };
const box = () => host.querySelector("textarea") as HTMLTextAreaElement;
const begin = async () => { await press("More"); if (!button(/^Record your voice/)) await press(/^More…/); await press(/^Record your voice/); };

beforeEach(async () => {
  vi.clearAllMocks(); asked.length = 0; kept.length = 0; fail = null; answer = working();
  mocks.settings = {}; mocks.params = { noteId: "n_1" };
  mocks.cap.mockImplementation(async (cap: string, _op: string, args: Args) => {
    if (cap !== "actions.invoke") return { providers: [] };
    if (args.action === "files.recording.keep.v1") { if (fail) throw Object.assign(new Error(""), fail); kept.push(args.input); return { status: "ok", output: { path: `Recordings/${args.input.name.replace(/:/g, " ")}.webm`, name: "x", bytes: 3 } }; }
    return { status: "ok", output: {} };
  });
  const notes = [{ id: "n_1", text: NOTE, title: "Site visit", pinned: false, createdAt: 1, updatedAt: 5 }, { id: "n_2", text: "Other", title: "Other", pinned: false, createdAt: 1, updatedAt: 4 }];
  mocks.api.list.mockResolvedValue(notes);
  mocks.api.get.mockImplementation(async (id: string) => notes.find((n) => n.id === id));
  mocks.api.update.mockImplementation(async (id: string, p: object) => ({ ...notes.find((n) => n.id === id), updatedAt: 9, ...p }));
  await act(async () => { render(<App />, host); }); await wait(90);
  await act(async () => { box().focus(); box().setSelectionRange(NOTE.length, NOTE.length); });
});
afterEach(async () => { render(null, host); await wait(5); });

describe("a voice recording", () => {
  it("Stop keeps it with Files and puts it where the caret was, with a card to play it", async () => {
    await begin();
    expect(asked.map((m) => m.type)).toEqual(["mic.start"]);
    expect(host.querySelector(".rec-bar")?.textContent).toContain("Stop");
    await press("Stop");
    expect(kept[0]).toMatchObject({ mediaType: "audio/webm", data: "AAEC" });
    expect(box().value).toMatch(/Tuesday\.\n\n!\[Voice, [^\]]+\]\(Recordings\/Voice/);
    expect(host.querySelector(".rec-bar")).toBeNull();
    await wait(400);
    expect(host.querySelector(".note-recs .rec-time")?.textContent).toBe("0:04");
  });
  it("one too short is said and not kept", async () => {
    answer = working(200);
    await begin(); await press("Stop");
    expect(host.querySelector(".rec-bar")?.textContent).toContain("too short");
    expect(kept).toEqual([]);
    expect(box().value).toBe(NOTE);
  });
  it("called off, nothing is kept and the note is as it was", async () => {
    await begin(); await press("Throw away");
    expect(asked.at(-1)?.type).toBe("mic.cancel");
    expect([host.querySelector(".rec-bar"), kept.length, box().value]).toEqual([null, 0, NOTE]);
  });
  it.each([["NotAllowedError", "The microphone is not allowed"], ["NotFoundError", "No microphone was found"], ["NotReadableError", "The microphone is in use"]])("%s is said in plain words, and can be tried again", async (name, title) => {
    answer = (m) => say({ type: "mic.error", re: m.id, name, message: "" });
    await begin();
    expect(host.querySelector(".rec-bar [role=alert]")?.textContent).toContain(title);
    answer = working();
    await press("Try again");
    expect(host.querySelector(".rec-bar")?.textContent).toContain("Stop");
    await press("Throw away");
  });
  it("sound that could not be kept is not lost: Try again keeps the same sound", async () => {
    fail = { code: "timeout" };
    await begin(); await press("Stop");
    expect(host.querySelector(".rec-bar")?.textContent).toContain("not kept");
    fail = null;
    await press("Try again");
    expect(asked.filter((m) => m.type === "mic.start")).toHaveLength(1);
    expect(kept).toHaveLength(1);
    expect(box().value).toContain("](Recordings/");
  });
  it("another note opened meanwhile: it ends, and goes to the end of the note it was made for", async () => {
    await begin();
    await act(async () => { [...host.querySelectorAll<HTMLElement>("[role=option], .row, li button")].find((x) => x.textContent?.startsWith("Other"))?.click(); });
    await wait(500);
    expect(asked.at(-1)?.type).toBe("mic.stop");
    expect(box().value).toBe("Other");
    const last = mocks.api.update.mock.calls.at(-1) as unknown as [string, { text: string }];
    expect(last[0]).toBe("n_1");
    expect(last[1].text).toMatch(/Tuesday\.\n\n!\[Voice/);
  });
});
