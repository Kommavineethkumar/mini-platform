// @vitest-environment happy-dom
// "Ask your notes" (labs) in the Notes view, over a stand-in model: off, on and flipped while open; what is sent and when;
// stopping, refusals, another workspace midway; a source and the way back; and a shared, view-only space.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { capabilitiesFor, collabScopeKey, type CollabRole, type CollabScope, type WireOp } from "@mini/types";
import type { Note } from "../src/core";

type Row = Note & { title: string; kind: "note" };
type Chunk = { type: string; text?: string; stopReason?: string; error?: { code?: string; message: string } };
const mocks = vi.hoisted(() => ({
  db: [] as { id: string; text: string; title: string; kind: "note"; pinned: boolean; createdAt: number; updatedAt: number }[],
  settings: {} as Record<string, unknown>, context: { workspace: "local:ws_1" } as Record<string, string>, params: {} as Record<string, unknown>,
  cbs: new Map<string, Set<(v: unknown) => void>>(), collab: undefined as unknown, toast: vi.fn(),
  /** Each prompt, and what answers it: words, or an error to throw. */
  prompts: [] as string[], signals: [] as (AbortSignal | undefined)[],
  answer: (_p: string): string | Error | Chunk[] | Promise<string> => "",
  api: { list: vi.fn(), get: vi.fn(), update: vi.fn(), search: vi.fn(async (_q: string) => [] as unknown[]), create: vi.fn(), remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => []), revisions: vi.fn(async () => []), restoreRevision: vi.fn() },
}));
vi.mock("../src/api", () => ({ api: mocks.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    get context() { return mocks.context; }, get settings() { return mocks.settings; }, view: { get params() { return mocks.params; }, slot: "pane" },
    get collab() { return mocks.collab; }, kv: { get: async () => null, set: async () => {}, list: async () => [] },
    on: (name: string, cb: (v: unknown) => void) => { const s = mocks.cbs.get(name) ?? new Set(); mocks.cbs.set(name, s); s.add(cb); return () => s.delete(cb); },
    handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: mocks.toast, openView: vi.fn() }, updateSettings: vi.fn(),
    model: {
      complete: async function* (req: { messages: { content: string }[] }, opts: { signal?: AbortSignal } = {}) {
        const prompt = req.messages[0]?.content ?? "";
        mocks.prompts.push(prompt); mocks.signals.push(opts.signal);
        const a = await mocks.answer(prompt);
        if (opts.signal?.aborted) throw new DOMException("aborted", "AbortError");
        if (a instanceof Error) throw a;
        if (Array.isArray(a)) { yield* a; return; }
        yield { type: "text", text: a.slice(0, 20) }; yield { type: "text", text: a.slice(20) }; yield { type: "done", stopReason: "end_turn" };
      },
    },
  },
}));
import { createCollabRoom, type CollabDriver, type CollabHost, type CollabRoomOptions } from "@mini/sdk";
import { App } from "../src/App";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (ms = 15) => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms / 4)); }); };
const note = (id: string, text: string, updatedAt: number): Row => ({ id, text, title: (text.split("\n")[0] ?? "").replace(/^# /, ""), kind: "note", pinned: false, createdAt: 1, updatedAt });
const emit = async (name: string, v: unknown) => { await act(async () => { for (const cb of [...(mocks.cbs.get(name) ?? [])]) cb(v); }); await tick(); };
const flip = async (on: boolean) => { mocks.settings = { labsAsk: on }; await emit("settings", mocks.settings); };
const start = async (settings: Record<string, unknown> = { labsAsk: true }) => { mocks.settings = settings; await act(async () => { render(<App />, host); }); await tick(); };
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => host.querySelector<T>(sel);
const all = (sel: string) => [...host.querySelectorAll<HTMLElement>(sel)];
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await tick(); };
const button = (words: string) => all("button").find((b) => b.textContent?.trim() === words);
const type = async (sel: string, text: string) => { const el = $<HTMLInputElement>(sel); if (!el) throw new Error(`no ${sel}`); await act(async () => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); }); await tick(4); };
const askIt = async (q: string) => { await type(".list-head input", q); await press($(".ask-way button")); };
const page = () => $(".ask-page")?.textContent ?? "";
const idOf = (p: string, words: string) => p.split("\n").find((l) => /^L\d+/.test(l) && l.includes(words))?.match(/^L\d+/)?.[0];
const answered = (p: string) => JSON.stringify({ found: "yes", parts: [{ text: "The code is 4411.", lines: [idOf(p, "4411")] }], missing: "" });
const coded = (code: string, message = "") => Object.assign(new Error(message), { code });

const Q = "What is the code of the gate?";
beforeEach(() => {
  vi.clearAllMocks();
  mocks.collab = undefined; mocks.context = { workspace: "local:ws_1" }; mocks.params = {}; mocks.prompts = []; mocks.signals = []; mocks.answer = answered;
  mocks.db = [note("n_1", "# Garden\n\nThe code of the gate is 4411\n\nTomatoes in May", 10), note("n_2", "# Secret plans\n\nNobody is to know", 9)];
  mocks.api.list.mockImplementation(async () => [...mocks.db].sort((a, b) => b.updatedAt - a.updatedAt));
  mocks.api.get.mockImplementation(async (id: string) => mocks.db.find((x) => x.id === id));
  mocks.api.update.mockImplementation(async (id: string, patch: { text?: string }) => { mocks.db = mocks.db.map((x) => (x.id === id ? { ...x, ...patch, updatedAt: x.updatedAt + 100 } : x)); return mocks.db.find((x) => x.id === id); });
  mocks.api.create.mockImplementation(async (text: string) => { const n = note(`n_${mocks.db.length + 1}`, text, 500); mocks.db.push(n); return { id: n.id, note: n }; });
});
afterEach(() => { render(null, host); });

describe("the switch", () => {
  it("off: the search is as it was, nothing is drawn, read or sent, and view params do nothing", async () => {
    mocks.params = { ask: Q };
    await start({});
    expect($(".list-head input")?.getAttribute("placeholder")).toBe("Search notes");
    await type(".list-head input", Q);
    await act(async () => { $(".list-head input")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true })); });
    await tick();
    expect($(".ask-way")).toBeNull();
    expect($(".ask-page")).toBeNull();
    expect(mocks.prompts).toEqual([]);
    expect(mocks.api.list.mock.calls.every((c) => c.length === 0)).toBe(true);
  });
  it("flipped off while it waits: the page goes, the call is dropped and its answer is not shown", async () => {
    let go = (_: string) => {};
    mocks.answer = () => new Promise<string>((ok) => { go = ok; });
    await start(); await askIt(Q);
    expect(page()).toContain("Your model is reading");
    await flip(false);
    expect($(".ask-page")).toBeNull();
    expect(mocks.signals[0]?.aborted).toBe(true);
    go(answered(mocks.prompts[0] ?? "")); await tick();
    await flip(true);
    expect($(".ask-way")).toBeNull();
  });
});

describe("asking", () => {
  it("sends the question and the lines that may answer it, once, and shows the answer with its line", async () => {
    await start();
    await type(".list-head input", Q);
    expect($(".ask-way")?.textContent).toContain(Q);
    expect(mocks.prompts).toEqual([]);
    await act(async () => { $(".list-head input")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true })); });
    await tick(40);
    expect(mocks.prompts).toHaveLength(1);
    expect(mocks.prompts[0]).toContain("The code of the gate is 4411");
    expect(mocks.prompts[0]).not.toContain("Nobody is to know");
    expect($(".ask-say")?.textContent).toBe("The code is 4411.");
    expect($(".ask-src")?.textContent).toContain("The code of the gate is 4411Garden");
    expect($(".ask-sent summary")?.textContent).toMatch(/^\d lines? from 1 note (was|were) sent to your model$/);
    expect($<HTMLInputElement>(".list-head input")?.value).toBe("");
  });
  it("Enter asks where the search has nothing, also when it was pressed first; typing alone, a match or a filter sends nothing", async () => {
    const enter = async (sel = ".list-head input") => { await act(async () => { $(sel)?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); await tick(); };
    mocks.api.search.mockImplementation(async (q: string) => mocks.db.filter((n) => n.text.toLowerCase().includes(q.toLowerCase())));
    await start({ labsAsk: true, labsKeptLists: true });
    // Words that a note has: the list is the answer, and Enter leaves it so.
    await type(".list-head input", "tomatoes"); await enter(); await tick(260);
    expect(all(".item")).toHaveLength(1); await enter();
    expect(button("Keep this list")).toBeTruthy();
    // None has them: one button, which says what it sends, in place of the row over the list; and no empty list to keep.
    await type(".list-head input", Q); await tick(260);
    expect($(".ask-way")).toBeNull();
    expect(all(".no-match button").map((b) => b.textContent)).toEqual(["Ask your notes"]);
    expect($(".no-match .ask-sends")?.textContent).toContain("to the model you chose");
    expect(button("Keep this list")).toBeUndefined();
    // The button that clears the search is in the box too, and Enter on it is its own.
    await enter('.list-head [aria-label="Clear search"]');
    expect(mocks.prompts).toEqual([]);
    await enter(); await tick(40);
    expect(mocks.prompts).toHaveLength(1);
    expect($(".ask-say")?.textContent).toBe("The code is 4411.");
    // Pressed before the search has answered, it counts for those words and no others.
    await type(".list-head input", "Where is the gate?"); await enter(); await tick(300);
    expect(mocks.prompts).toHaveLength(2);
    await type(".list-head input", "Where is"); await enter(); await type(".list-head input", "Where is it now?"); await tick(300);
    expect(mocks.prompts).toHaveLength(2);
  });
  it("opens the line in its note; the row in the list is the way back, without asking again", async () => {
    await start(); await askIt(Q);
    // Outside `act`, which would hold the drawing of the note back until after the line is looked for.
    $(".ask-src")?.click();
    await vi.waitFor(() => {
      const ta = $<HTMLTextAreaElement>("textarea.body");
      expect(ta?.value.slice(0, ta.selectionStart).endsWith("The code of the gate is 4411")).toBe(true);
    }, 3000);
    expect($(".ask-page")).toBeNull();
    await press($(".ask-way button"));
    expect($(".ask-say")?.textContent).toBe("The code is 4411.");
    expect(document.activeElement?.className).toContain("ask-src");
    expect(mocks.prompts).toHaveLength(1);
  });
  it("says so when the line has changed or its note is gone, and never points at another line", async () => {
    await start(); await askIt(Q);
    mocks.db = mocks.db.map((n) => (n.id === "n_1" ? { ...n, text: "# Garden\n\nThe code of the gate is 9999", updatedAt: 90 } : n));
    await emit("visibility", true);
    expect($(".ask-since")?.textContent).toBe("This line has changed since");
    await press($(".ask-src"));
    expect(mocks.toast.mock.calls.flat().join(" ")).toContain("has changed since you asked");
    await press($(".ask-way button"));
    mocks.db = mocks.db.filter((n) => n.id !== "n_1");
    await emit("visibility", true);
    expect($(".ask-since")?.textContent).toBe("This note is not in your notes any more");
    await press($(".ask-src"));
    expect(page()).toContain("“Garden” could not be opened");
  });
  it("Stop drops the call and leaves the lines; the late answer is not shown", async () => {
    let go = (_: string) => {};
    mocks.answer = () => new Promise<string>((ok) => { go = ok; });
    await start(); await askIt(Q);
    await press(button("Stop"));
    expect(mocks.signals[0]?.aborted).toBe(true);
    expect(page()).toContain("Stopped. These lines from your notes may answer it.");
    expect($(".ask-lines .ask-src")?.textContent).toContain("4411");
    go(answered(mocks.prompts[0] ?? "")); await tick();
    expect($(".ask-parts")).toBeNull();
    // The press of Stop did not go on to ask again.
    expect(mocks.prompts).toHaveLength(1);
  });
  it("an open note is saved first; when it cannot be, it stays and nothing is asked", async () => {
    await start(); await press(all(".item").find((r) => r.textContent?.includes("Secret")));
    await type("textarea.body", "# Secret plans\n\nThe code of the gate is on the wall");
    mocks.api.update.mockRejectedValueOnce(new Error("Disk full"));
    await askIt(Q);
    expect($("textarea.body")).not.toBeNull();
    expect(mocks.prompts).toEqual([]);
    await askIt(Q);
    expect(mocks.prompts[0]).toContain("on the wall");
  });
  it("another workspace midway takes the answer away and drops the call", async () => {
    let go = (_: string) => {};
    mocks.answer = () => new Promise<string>((ok) => { go = ok; });
    await start(); await askIt(Q);
    mocks.context = { workspace: "local:ws_2" }; mocks.db = [note("n_9", "Other", 1)];
    await emit("context", mocks.context);
    go(answered(mocks.prompts[0] ?? "")); await tick();
    expect($(".ask-page")).toBeNull();
    expect($(".ask-way")).toBeNull();
  });
  it("asks for other words once when little is found, with the question alone; two calls at the most", async () => {
    mocks.answer = (p) => (p.includes('"words"') ? '{"words":["gate","entry"]}' : answered(p));
    await start(); await askIt("How do I open the driveway?");
    expect(mocks.prompts).toHaveLength(2);
    expect(mocks.prompts[0]).not.toContain("4411");
    expect(page()).toContain("Also looked for: gate, entry");
    expect($(".ask-say")?.textContent).toBe("The code is 4411.");
  });
  it("the notes don't say: a note to write about it", async () => {
    mocks.answer = () => '{"words":[]}';
    await start(); await askIt("Eiffel tower height?");
    expect(mocks.prompts).toHaveLength(1);
    expect(page()).toContain("Your notes don't say");
    expect($(".ask-sent")).toBeNull();
    await press(button("Write a note about this"));
    expect($<HTMLTextAreaElement>("textarea.body")?.value).toBe("Eiffel tower height?\n\n");
  });
  it.each([
    [coded("not_found", "no model provider is set up yet"), "No model is set up yet, so nothing was sent.", false],
    [coded("capability_not_granted"), "Notes is not allowed to use your model, so nothing was sent.", false],
    [coded("denied_by_rule", "Your organization doesn't allow openai models here."), "Your organization doesn't allow openai models here. Nothing was sent.", false],
    [coded("upstream_error", "could not reach the openai provider `x`"), "Your model could not be reached.", false],
    [coded("upstream_error", "HTTP 500: {\"trace\":\"abc\"}"), "Your model could not answer.", true],
    [[{ type: "text", text: '{"found":"yes","parts":[{"te' }, { type: "done", stopReason: "max_tokens" }], "cut off before it was finished", true],
    [[{ type: "error", error: { message: "overloaded" } }], "Your model could not answer.", true],
  ] as const)("%s: the lines stay, with one sentence", async (reply, words, sent) => {
    mocks.answer = () => reply as Error | Chunk[];
    await start(); await askIt(Q);
    expect($(".ask-why")?.textContent).toContain(words);
    expect($(".ask-why")?.textContent).not.toContain("trace");
    expect($(".ask-lines .ask-src")?.textContent).toContain("4411");
    expect(!!$(".ask-sent")).toBe(sent);
    mocks.answer = answered;
    await press(button("Ask again"));
    expect($(".ask-say")?.textContent).toBe("The code is 4411.");
  });
  it("saves the answer as a note that is not its own source, and keeps the answer to go back to", async () => {
    await start(); await askIt(Q);
    await press(button("Save as a note"));
    const text = $<HTMLTextAreaElement>("textarea.body")?.value ?? "";
    expect(text).toMatch(/^What is the code of the gate\?\n\nThe code is 4411\. \[\[Garden\]\]\n\nMade with Ask your notes on /);
    mocks.db.push(note("n_3", text, 99));
    await emit("visibility", true);
    await askIt(Q);
    expect(mocks.prompts.at(-1)).not.toContain("The code is 4411.");
  });
  it("what a model wrote is text: no element, link or picture comes of it", async () => {
    mocks.answer = (p) => JSON.stringify({ found: "yes", parts: [{ text: "<img src=x onerror=alert(1)><b>4411</b> [x](https://evil.example)", lines: [idOf(p, "4411")] }], missing: "" });
    await start(); await askIt(Q);
    expect($(".ask-say p")?.innerHTML).toBe("4411 x");
  });
  it("looks past the 200 listed notes and the 500 that can be read", async () => {
    mocks.db = Array.from({ length: 200 }, (_, i) => note(`n_${i}`, `Note ${i}`, 1000 - i));
    mocks.api.list.mockImplementation(async (_k?: string, limit?: number) => (limit ? [...mocks.db, ...Array.from({ length: 300 }, (_, i) => note(`o_${i}`, `Old ${i}`, 1))] : mocks.db));
    mocks.api.search.mockImplementation(async (q: string) => (q === "gate" ? [note("n_far", "Far back\n\nThe code of the gate is 4411", 0)] : []));
    await start(); await askIt(Q); await tick(60);
    expect($(".ask-src")?.textContent).toContain("Far back");
  });
});

describe("view params", () => {
  it("fill the box and send nothing until the person asks", async () => {
    mocks.params = { ask: `${Q}\n` };
    await start();
    expect($<HTMLTextAreaElement>(".ask-q textarea")?.value).toBe(Q);
    expect(mocks.prompts).toEqual([]);
    await press(button("Ask"));
    expect(mocks.prompts).toHaveLength(1);
  });
  it("handed to the open view later: an answer that is up is not asked over", async () => {
    await start(); await askIt(Q);
    await emit("command", { name: "view.params", args: { ask: "Who is Lars?" } });
    expect(mocks.prompts).toHaveLength(1);
    expect(page()).toContain(`Below is what was found for “${Q}”.`);
    await emit("command", { name: "view.params", args: { ask: { evil: 1 } } });
    expect(mocks.prompts).toHaveLength(1);
  });
});

describe("with To-dos on as well", () => {
  it("one page at a time", async () => {
    await start({ labsAsk: true, labsTodos: true });
    await press($(".todo-way button"));
    await askIt(Q);
    expect([!!$(".todo-page"), !!$(".ask-page")]).toEqual([false, true]);
    await press($(".todo-way button"));
    expect([!!$(".todo-page"), !!$(".ask-page")]).toEqual([true, false]);
    await press($(".ask-way button"));
    expect([!!$(".todo-page"), !!$(".ask-page")]).toEqual([false, true]);
  });
});

describe("a shared space", () => {
  const share = (role: CollabRole) => {
    const ids = { account: "acc_1", orgId: "org_1", workspaceId: "ws_t" };
    mocks.context = { workspace: "ws_t", account: "acc_1", org: "org_1" };
    const scope: CollabScope = { kind: "workspace", key: collabScopeKey("workspace", ids), ...ids, label: { workspace: "Design", org: "Acme" }, role, capabilities: capabilitiesFor(role, "workspace"), self: { id: "usr_me", name: "Me" } };
    const ops = [{ op: "set", id: "n_t", value: note("n_t", "# Studio\n\nThe code of the gate is 4411", 5), seq: 1, by: "usr_a" }] as unknown as WireOp[];
    const driver = (): CollabDriver => ({ load: async () => ({ ops, head: 1 }), send: async () => ({ head: 1, applied: [], rejected: [] }), presence() {}, listen: () => () => {}, close() {} });
    const kv = { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [] };
    const chost = { kv, scope: () => scope, onScope: () => () => {}, workspace: () => "ws_t", appId: () => "dev.mini.notes" } as unknown as CollabHost;
    mocks.collab = { scope: () => scope, teamScope: () => scope, onScope: () => () => {}, room: (name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(chost, name, { ...opts, driver }), setMode: vi.fn() };
  };
  it("view only: asks over the shared notes alone, and offers nothing that writes", async () => {
    share("viewer");
    await start(); await tick(40); await askIt(Q);
    expect(mocks.prompts[0]).toContain('Note "Studio"');
    expect(mocks.prompts[0]).not.toContain("Garden");
    expect($(".ask-say")?.textContent).toBe("The code is 4411.");
    expect(button("Save as a note")).toBeUndefined();
    expect(button("Copy")).toBeTruthy();
    mocks.answer = () => '{"found":"no","parts":[],"missing":"It is not there."}';
    await press(button("Ask again"));
    expect(page()).toContain("It is not there.");
    expect(button("Write a note about this")).toBeUndefined();
  });
});
