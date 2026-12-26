// @vitest-environment happy-dom
// Code kept from the Editor, in the note's preview: the card, what it says of the file, taking the file's version and its Undo,
// where Open in Editor goes, and everything that must stay quiet. Beside it, the "Save to Notes" sheet for code.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const LOOK = "editor.code.look.v1";
const m = vi.hoisted(() => ({
  params: {} as Record<string, unknown>, collab: undefined as unknown, openView: vi.fn(), toast: vi.fn(), toastError: vi.fn(), call: vi.fn(), cap: vi.fn(), request: vi.fn(),
  active: new Set<(a: boolean) => void>(), command: new Set<(c: { name: string; args?: unknown }) => void>(),
  api: { list: vi.fn(), update: vi.fn(), search: vi.fn(async () => []), trash: vi.fn(async () => []), revisions: vi.fn(async () => []) },
}));
vi.mock("../src/api", () => ({ api: m.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async (real) => ({
  ...(await real<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "local:ws_1", account: "acc_1", org: "org_1" }, get collab() { return m.collab; }, settings: {}, kv: { get: async () => undefined, list: async () => [], set: async () => {}, delete: async () => {} }, view: { get params() { return m.params; }, slot: "pane" }, request: m.request, call: m.call, cap: m.cap,
    onActive: (cb: (a: boolean) => void) => { m.active.add(cb); cb(true); return () => { m.active.delete(cb); }; },
    on: (name: string, cb: (c: { name: string }) => void) => { if (name === "command") m.command.add(cb); return () => m.command.delete(cb); },
    handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: m.toast, toastError: m.toastError, openView: m.openView },
  },
}));
import { createCollabRoom, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import type { Note } from "../src/core";
import { CaptureView } from "../src/capture/CaptureView";
import { Markdown } from "../src/markdown";
import { note, noteScope, sharedNotes } from "./shared-portal";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.body.appendChild(document.createElement("div"));
const piece = (code: string, what: string) => `> \`\`\`ts\n${code.split("\n").map((l) => `> ${l}`.trimEnd()).join("\n")}\n> \`\`\`\n>\n> — Source: ${what} · via Editor`;
const OLD = "function a() {\n  one();\n  two();\n}", NEW = "function a() {\n  one();\n  TWO();\n  three();\n}";
const A = piece(OLD, "a · src/a.ts, lines 3–6"), NOTE = `Plan\n\n${A}\n\nmine`, TAKEN = `Plan\n\n${piece(NEW, "a · src/a.ts, lines 5–9")}\n\nmine`;
const CHANGED = { state: "changed", line: 5, to: 9, text: NEW };
let clock = 0;

const tick = async (n = 12) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const wait = async (ms: number) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await tick(); };
const answer = (...items: unknown[]) => m.call.mockResolvedValue({ items });
const start = async (text = NOTE, mode = "preview", more: object = {}) => {
  m.params = { noteId: "n_1", mode };
  m.api.list.mockResolvedValue([{ id: "n_1", text, title: "Plan", pinned: false, createdAt: 1, updatedAt: 5, ...more }]);
  await act(async () => { render(<App />, host); }); await tick();
};
/** Back to Notes, later than the last look. */
const back = async () => { clock += 5_000; await act(async () => { for (const cb of [...m.active]) { cb(false); cb(true); } window.dispatchEvent(new Event("focus")); }); await tick(); };
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("it is not there"); return v; };
const press = async (el: Element | null | undefined) => { await act(async () => { (must(el) as HTMLElement).click(); }); await tick(); };
const cards = () => [...host.querySelectorAll<HTMLElement>(".code-card")];
const card = () => must(cards()[0]);
const button = (name: string) => [...card().querySelectorAll("button")].find((b) => b.textContent === name);
const state = () => card().querySelector(".code-state")?.textContent;
const lines = () => [...card().querySelectorAll(".code-line")].map((l) => `${l.querySelector("[role=img]")?.textContent ?? " "}${l.querySelector("code")?.textContent}`);
const looked = () => m.call.mock.calls.filter(([a]) => a === LOOK).map(([, input]) => (input as { items: { path: string }[] }).items);
const saved = () => m.api.update.mock.calls.at(-1)?.[1]?.text;
const undo = async () => { await act(async () => { for (const cb of [...m.command]) cb({ name: "toast.action", args: { action: "Undo" } }); }); await tick(); };

beforeEach(() => {
  vi.clearAllMocks(); m.collab = undefined;
  m.cap.mockResolvedValue({ actions: [{ id: LOOK }] });
  m.request.mockResolvedValue([{ id: "dev.mini.editor" }]);
  m.api.update.mockImplementation(async (id: string, p: object) => ({ id, title: "Plan", pinned: false, createdAt: 1, updatedAt: 9, ...p }));
  answer({ state: "same" });
  clock = Date.now(); vi.spyOn(Date, "now").mockImplementation(() => clock);
});
afterEach(() => { render(null, host); });

describe("beside the Editor", () => {
  it("asks again now and then while another pane has the keyboard, slower while nothing changes, and not while it has it itself", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const has = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const on = async (ms: number) => { clock += ms; await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); await tick(); };
    try {
      await start();
      await on(20_000);
      expect(looked()).toHaveLength(1);
      has.mockReturnValue(false);
      window.dispatchEvent(new Event("blur"));
      answer(CHANGED);
      await on(4_100);
      expect(looked()).toHaveLength(2);
      expect(state()).toContain("Changed since you kept it");
      for (let i = 0; i < 60; i++) await on(2_000);
      expect(looked().length).toBeGreaterThan(5);
      expect(looked().length).toBeLessThan(12);
    } finally { has.mockRestore(); vi.useRealTimers(); }
  });
});

describe("the card", () => {
  it("has the part, the path and the lines, the code as code, and one way to the Editor", async () => {
    await start();
    expect(card().getAttribute("aria-label")).toBe("Code: a, src/a.ts, lines 3–6");
    expect([".code-name", ".code-where", "pre.md-code"].map((s) => card().querySelector(s)?.textContent)).toEqual(["a", "src/a.ts, lines 3–6", OLD]);
    expect(host.querySelector(".preview blockquote")).toBeNull();
    expect(host.querySelector(".preview .md")?.lastElementChild?.textContent).toBe("mine");
    await press(button("Open in Editor"));
    expect(m.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.editor", view: "main", slot: "pane", params: { path: "src/a.ts", line: 3, to: 6 } });
  });
  it("stays the quote it is where a note is only shown, and for a quote with a word of the person's own in it", async () => {
    await act(async () => { render(<Markdown text={NOTE} readOnly />, host); });
    expect(cards()).toHaveLength(0);
    expect(host.querySelector("blockquote pre")?.textContent).toBe(OLD);
    await start(NOTE.replace("> ```ts", "> see\n> ```ts"));
    expect(cards()).toHaveLength(0);
    expect(host.querySelector(".md-source")?.textContent).toBe("Open in Editor · lines 3–6");
    expect(m.call).not.toHaveBeenCalledWith(LOOK, expect.anything());
  });
  it("says so when the Editor is off or not installed", async () => {
    await start();
    m.request.mockResolvedValue([{ id: "dev.mini.editor", enabled: false }]);
    await press(button("Open in Editor"));
    m.request.mockResolvedValue([]);
    await press(button("Open in Editor"));
    expect(m.toastError.mock.calls.map(([t]) => t)).toEqual(["The Editor is turned off. Turn it on in the Library, then try again.", "The Editor is not installed here. Install it from the Library, then try again."]);
    expect(m.openView).not.toHaveBeenCalled();
  });
});

describe("what it says of the file", () => {
  it("asks once for all the code of the note, and again each time the person is back, never in the write view", async () => {
    const two = `${NOTE}\n\n${piece("b();", "src/b.ts, line 9")}\n\n${A}`;
    answer({ state: "same" }, { state: "gone" });
    await start(two);
    expect(looked()).toEqual([[{ path: "src/a.ts", line: 3, to: 6, text: OLD }, { path: "src/b.ts", line: 9, to: 9, text: "b();" }]]);
    expect(cards().map((c) => c.querySelector(".code-state")?.textContent)).toEqual(["Up to date", "No longer in the file", "Up to date"]);
    answer(CHANGED, { state: "nofile" });
    await back();
    expect(looked()).toHaveLength(2);
    expect(cards().map((c) => c.querySelector(".code-state")?.textContent)).toEqual(["Changed since you kept it", "The file is gone", "Changed since you kept it"]);
    expect(cards()[1]?.querySelector(".code-open")).toBeNull();
    await act(async () => { render(null, host); });
    m.call.mockClear();
    await start(two, "write"); await back();
    expect(looked()).toHaveLength(0);
  });
  it("asks about twenty pieces at most", async () => {
    await start(`N\n\n${Array.from({ length: 25 }, (_, i) => piece(`a${i}();`, `src/a.ts, line ${i + 1}`)).join("\n\n")}`);
    expect(looked().map((i) => i.length)).toEqual([20]);
    expect(cards()).toHaveLength(25);
  });
  it("shows the lines as they are now when the code moved, and goes there, from the write view too", async () => {
    answer({ state: "moved", line: 30, to: 33 });
    await start();
    expect([state(), card().querySelector(".code-where")?.textContent, card().querySelector(".code-where")?.getAttribute("title")]).toEqual(["Up to date", "src/a.ts, lines 30–33", "src/a.ts, lines 3–6 when it was kept"]);
    await press(button("Open in Editor"));
    await press([...host.querySelectorAll("button, [role=tab], [role=radio]")].find((b) => b.textContent === "Write"));
    const ta = must(host.querySelector<HTMLTextAreaElement>("textarea.body")), at = ta.value.indexOf("one()");
    await act(async () => { ta.focus(); ta.setSelectionRange(at, at); document.dispatchEvent(new Event("selectionchange")); }); await tick();
    await press(document.querySelector(".source-bar button"));
    expect(m.openView.mock.calls.map(([o]) => o.params)).toEqual([{ path: "src/a.ts", line: 30, to: 33 }, { path: "src/a.ts", line: 30, to: 33 }]);
    expect(m.api.update).not.toHaveBeenCalled();
  });
  it("goes to the file alone when the lines are no longer in it", async () => {
    answer({ state: "gone" });
    await start();
    await press(button("Open in Editor"));
    expect(m.openView.mock.calls[0]?.[0].params).toEqual({ path: "src/a.ts" });
  });
  it("says nothing while it is asked, when nobody answers, and once an answer it had is no longer given", async () => {
    let say: (v: unknown) => void = () => {};
    m.call.mockReturnValue(new Promise((r) => { say = r; }));
    await start();
    expect(state()).toBeUndefined();
    await act(async () => { say({ items: [CHANGED] }); }); await tick();
    expect(state()).toBe("Changed since you kept it");
    for (const bad of [null, {}, { items: [] }, { items: [{ state: "unread" }] }, new Error("forbidden")]) {
      if (bad instanceof Error) m.call.mockRejectedValue(bad); else m.call.mockResolvedValue(bad);
      await back();
      expect([state(), !!button("Open in Editor")]).toEqual([undefined, true]);
    }
    m.call.mockClear(); m.cap.mockResolvedValue({ actions: [{ id: "editor.read.v1" }] });
    await back();
    expect(m.call).not.toHaveBeenCalled();
    expect(state()).toBeUndefined();
  });
});

describe("code that has changed", () => {
  beforeEach(() => { answer(CHANGED); });
  it("unfolds what changed in the code's place, by sign and in words, and folds with the keyboard back on the word", async () => {
    await start();
    const word = must(card().querySelector<HTMLButtonElement>(".code-changed"));
    expect([word.tagName, word.getAttribute("aria-expanded"), lines()]).toEqual(["BUTTON", "false", []]);
    await press(word);
    expect(word.getAttribute("aria-expanded")).toBe("true");
    expect(document.getElementById(word.getAttribute("aria-controls") ?? "")?.getAttribute("aria-label")).toBe("What changed");
    expect(lines()).toEqual([" function a() {", "   one();", "−  two();", "+  TWO();", "+  three();", " }"]);
    expect([...card().querySelectorAll(".code-line [role=img]")].map((s) => s.getAttribute("aria-label"))).toEqual(["In the note", "In the file now", "In the file now"]);
    expect(card().querySelector("pre")).toBeNull();
    await press(button("Keep mine"));
    expect([lines(), state(), document.activeElement === word, card().querySelector("pre")?.textContent]).toEqual([[], "Changed since you kept it", true, OLD]);
    expect(m.api.update).not.toHaveBeenCalled();
  });
  it("takes the new version: the block and its lines, nothing else, and one Undo puts the note back", async () => {
    await start();
    await press(card().querySelector(".code-changed"));
    await press(button("Take the new version"));
    expect(saved()).toBe(TAKEN);
    expect(m.toast).toHaveBeenLastCalledWith("The note has the new version", "Undo");
    // The lines settle where they are: the old ones are gone, no sign is left, then it is plain code again.
    expect([state(), lines(), card().querySelector(".code-where")?.textContent]).toEqual(["Up to date", NEW.split("\n").map((l) => ` ${l}`), "src/a.ts, lines 5–9"]);
    expect(document.activeElement).toBe(button("Open in Editor"));
    await wait(480);
    expect(card().querySelector("pre")?.textContent).toBe(NEW);
    await undo();
    expect(saved()).toBe(NOTE);
    expect(m.toast).toHaveBeenLastCalledWith("The note has its own version back");
    expect(state()).toBe("Changed since you kept it");
  });
  it("in Split it goes through the text box, as one step there, and takes the piece from the text as it is typed now", async () => {
    await start(NOTE, "split");
    await press(card().querySelector(".code-changed"));
    const ta = must(host.querySelector<HTMLTextAreaElement>("textarea.body")), heard = vi.fn();
    await act(async () => { ta.value = ta.value.replace("Plan", "Plan\n\nmore words"); ta.dispatchEvent(new Event("input", { bubbles: true })); });
    ta.addEventListener("input", heard);
    await press(button("Take the new version"));
    expect(ta.value).toBe(TAKEN.replace("Plan", "Plan\n\nmore words"));
    expect(heard).toHaveBeenCalledTimes(1);
    await undo();
    expect(ta.value).toBe(NOTE.replace("Plan", "Plan\n\nmore words"));
  });
  it("does not take lines it was not given whole", async () => {
    answer({ ...CHANGED, to: 900 });
    await start();
    await press(card().querySelector(".code-changed"));
    expect(button("Take the new version")).toBeUndefined();
    expect(card().querySelector(".code-acts")?.textContent).toContain("over 5 lines now, too long to take here");
    expect(button("Keep mine")).toBeDefined();
  });
  it("is all buttons, in the order they are read", async () => {
    await start();
    await press(card().querySelector(".code-changed"));
    expect([...card().querySelectorAll<HTMLElement>("button, [tabindex='0']")].map((e) => (e.tagName === "BUTTON" ? e.textContent : e.getAttribute("aria-label")))).toEqual(["Changed since you kept it", "Open in Editor", "What changed", "Take the new version", "Keep mine"]);
  });
});

it("in a team's note nothing is said of a file that is not on this computer, and one that is view only can only be looked at", async () => {
  const net = sharedNotes(), scope = noteScope("viewer"), device = net.device(scope);
  net.portal.set("n_1", note("n_1", `${NOTE}\n\n${piece("b();", "src/b.ts, line 9")}`));
  let room: { close(): void } | undefined;
  m.collab = {
    scope: () => scope, teamScope: () => scope, onScope: () => () => {}, setMode: () => {},
    room: async (name: string, opts: object) => { const r = await createCollabRoom<Note>(device.host, name, { ...opts, presenceMs: 0 }); room = r; return r; },
  } as unknown as MiniCollab;
  answer(CHANGED, { state: "nofile" });
  await start(); await wait(20);
  if (!cards().length) await press([...host.querySelectorAll(".item")].find((r) => r.textContent?.includes("Plan")));
  await wait(20);
  if (!cards().length) await press([...host.querySelectorAll("button, [role=tab], [role=radio]")].find((b) => b.textContent === "Preview"));
  await wait(20);
  expect(cards().map((c) => c.querySelector(".code-state")?.textContent)).toEqual(["Changed since you kept it", undefined]);
  await press(card().querySelector(".code-changed"));
  expect([...card().querySelectorAll(".code-acts button")].map((b) => b.textContent)).toEqual(["Close"]);
  expect(card().querySelector(".code-acts")?.textContent).toContain("This note can't be changed here now");
  await act(async () => { render(null, host); });
  room?.close();
});

it("the Save to Notes sheet shows the code as code, with where it is from, and saves nothing before Save", async () => {
  m.params = { capture: { title: "a in a.ts", selection: "  one();\n  two();", source: { kind: "file", path: "src/a.ts", line: 4, to: 5, title: "a" }, lang: "ts", app: "Editor" } };
  m.call.mockResolvedValue({ id: "n_9", note: { title: "a in a.ts" } });
  await act(async () => { render(<CaptureView />, host); }); await tick();
  expect([".capture-from", ".capture-title", ".capture-one", ".capture-code code"].map((s) => host.querySelector(s)?.textContent)).toEqual(["From Editor · src/a.ts, lines 4–5", "a in a.ts", "Code The lines as they read now", "  one();\n  two();"]);
  expect(m.call).not.toHaveBeenCalled();
  await press([...host.querySelectorAll("button")].find((b) => b.textContent === "Save"));
  expect(m.call.mock.calls).toEqual([["notes.create.v1", { text: `a in a.ts\n\n${piece("  one();\n  two();", "a · src/a.ts, lines 4–5")}`, kind: "note", expectedWorkspace: "local:ws_1" }]]);
});
