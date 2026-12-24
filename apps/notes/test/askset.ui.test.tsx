// @vitest-environment happy-dom
// "Ask about these" in the real Notes view: from "Sources in this note" to the Agent, and an answer back in the note where the person
// was writing, once, with Undo; and a view that cannot take it says so.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const PDF = "> — Source: Attention · papers/attention.pdf, page 3 · via Reader";
const NOTE = `Reading\n\n> one\n\n> — Source: [Ring buffers](https://docs.example/ring) · via Browser\n\nmine\n\n> the passage\n\n${PDF}\n\nAfter`;
const mocks = vi.hoisted(() => ({
  params: {} as Record<string, unknown>, openView: vi.fn(), toast: vi.fn(), toastError: vi.fn(), kv: new Map<string, unknown>(), heard: [] as ((c: { name: string; args?: unknown }) => void)[],
  api: { list: vi.fn(), get: vi.fn(), update: vi.fn(), create: vi.fn(), search: vi.fn(async () => []), remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async (): Promise<unknown[]> => []), revisions: vi.fn(async () => []), restoreRevision: vi.fn() },
}));
vi.mock("../src/api", () => ({ api: mocks.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async (real) => ({
  ...(await real<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { get params() { return mocks.params; }, slot: "pane" }, request: vi.fn(async () => [{ id: "dev.mini.agent" }]), intents: { send: vi.fn() },
    kv: { get: async (k: string) => mocks.kv.get(k), set: async (k: string, v: unknown) => void mocks.kv.set(k, v) },
    on: (e: string, f: never) => { if (e === "command") mocks.heard.push(f); return () => {}; }, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: mocks.toast, toastError: mocks.toastError, openView: mocks.openView },
  },
}));
import { App } from "../src/App";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 12) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const wait = async (ms = 40) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await tick(); };
const must = <T,>(v: T | null | undefined, what = "it"): T => { if (v === null || v === undefined) throw new Error(`${what} is not there`); return v; };
const box = () => must(host.querySelector<HTMLTextAreaElement>("textarea.body"), "the text");
const press = async (el: Element | null | undefined) => { await act(async () => { (must(el, "what to press") as HTMLElement).click(); }); await wait(5); };
const button = (name: string) => [...document.querySelectorAll("button")].find((b) => (b.textContent ?? "").trim() === name);
const command = async (name: string, args: unknown) => { await act(async () => { for (const f of [...mocks.heard]) f({ name, args }); }); await wait(); };
const start = async (mode = "write") => {
  mocks.params = { noteId: "n_1", mode };
  let text = NOTE;
  mocks.api.update.mockImplementation(async (id: string, p: { text?: string }) => { text = p.text ?? text; return { id, text, title: "Reading", pinned: false, createdAt: 1, updatedAt: 9 }; });
  mocks.api.list.mockImplementation(async () => [{ id: "n_1", text, title: "Reading", pinned: false, createdAt: 1, updatedAt: 5 }]);
  await act(async () => { render(<App />, host); }); await tick();
};
const answer = (id: string, o: object = {}) => ({ noteId: "n_1", kinFrom: { id: "c_1", appId: "dev.mini.agent" }, answer: { v: 1, id, at: Date.now(), text: "Both agree.", sources: [{ kind: "document", path: "papers/attention.pdf", page: 3, title: "Attention" }], ...o } });
const PUT = `Both agree.\n\n${PDF}`;

beforeEach(() => {
  vi.clearAllMocks(); mocks.kv.clear(); mocks.heard.length = 0;
});
afterEach(() => { render(null, host); });

describe("asking", () => {
  it("opens the Agent with the note's sources, and the sheet makes room for the note", async () => {
    await start();
    await press(host.querySelector('.editor .bar [aria-label="More"]'));
    await press([...document.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent === "Sources in this note"));
    await press(button("Ask about these"));
    const o = mocks.openView.mock.calls[0]?.[0];
    expect([o.app, o.params.askedIn, o.params.attachments.length]).toEqual(["dev.mini.agent", { app: "notes", id: "n_1", title: "Reading" }, 2]);
    expect(document.querySelector(".mini-sheet")).toBeNull();
    expect(box().value).toBe(NOTE);
  });
});

describe("an answer coming back", () => {
  it("goes in where the person was writing, once, and Undo takes it out", async () => {
    await start();
    const at = NOTE.indexOf("mine") + 2;
    await act(async () => { box().focus(); box().setSelectionRange(at, at); box().blur(); });
    await command("view.params", answer("aaaaaaaaaaaaaaaa"));
    expect(box().value).toBe(NOTE.replace("mine\n\n", `mine\n\n${PUT}\n\n`));
    expect(mocks.toast).toHaveBeenLastCalledWith("Answer added to the note with its sources", "Undo");
    expect(box().selectionStart).toBe(box().selectionEnd);
    await command("view.params", answer("aaaaaaaaaaaaaaaa"));
    expect(box().value.split("Both agree.")).toHaveLength(2);
    await command("toast.action", { action: "Undo" });
    expect(box().value).toBe(NOTE);
    // Taken out, the same press come back with a restored window does not bring it in again.
    await act(async () => { render(null, host); }); await start();
    await command("view.params", answer("aaaaaaaaaaaaaaaa"));
    expect(box().value).toBe(NOTE);
  });
  it("goes to the end when the person was not in the text, and says when it is there already", async () => {
    await start();
    await command("view.params", answer("bbbbbbbbbbbbbbbb"));
    expect(box().value.trimEnd()).toBe(`${NOTE}\n\n${PUT}`);
    await command("view.params", answer("cccccccccccccccc"));
    expect(mocks.toast).toHaveBeenLastCalledWith("This answer is in the note already.");
    expect(box().value.trimEnd()).toBe(`${NOTE}\n\n${PUT}`);
  });
  it("goes in from Preview too, and another app's is left alone", async () => {
    await start("preview");
    await command("view.params", { ...answer("dddddddddddddddd"), kinFrom: { id: "x", appId: "dev.mini.browser" } });
    expect(host.textContent).not.toContain("Both agree.");
    await command("view.params", answer("eeeeeeeeeeeeeeee"));
    expect(host.textContent).toContain("Both agree.");
  });
});
