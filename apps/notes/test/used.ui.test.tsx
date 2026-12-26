// @vitest-environment happy-dom
// "Used in": Notes' panel about a page or PDF once boards and chats used it too. The real panel, lookup and client over fake
// apps (test/kept-contract.ts): the count, the order, and what is said when an app is slow, off or stopped early.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { createKeptClient, type KeptClient } from "../src/kept/client";
import { fakeHost, replying, type FakeProvider } from "./kept-contract";

const note = (id: string, title: string) => ({ id, title, kind: "note", pinned: false, createdAt: 1, updatedAt: 1, snippet: "words" });
const OWN = [{ id: "cites", title: "Notes that cite it", total: 2, notes: [note("n_1", "Reading list"), note("n_2", "Plan")] }, { id: "site", title: "From this site", total: 4, notes: [note("n_3", "Another page")] }];
const state = vi.hoisted(() => ({
  client: null as KeptClient | null, own: [] as unknown[], params: {} as unknown,
  listeners: new Map<string, (a: unknown) => void>(), ui: { setTitle: (_a: string, _b?: string) => {}, toast: () => {}, openView: (_o: unknown) => {} },
}));
vi.mock("../src/kept/host", () => ({ keptClient: () => state.client }));
vi.mock("../src/api", () => ({ api: {}, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, hostUrl: "", view: { id: "about", slot: "sidebar-panel", get params() { return state.params; } },
    on: (name: string, cb: (a: unknown) => void) => { state.listeners.set(name, cb); return () => {}; },
    typed: () => ({ call: async () => ({ subject: null, sections: state.own }) }), call: async () => ({}), ui: state.ui,
  },
}));
import { AboutPanel } from "../src/about/AboutPanel";

const item = (id: string, source: string, title: string, params: Record<string, unknown>) => ({ id, source, title, snippet: "The spring tide", open: { view: "main", params } });
const BOARDS = { sections: [{ id: "boards", label: "Boards", total: 1, uses: true, items: [item("shared", "boards", "Personal canvas", { go: "a:1" })] }] };
const CHATS = { sections: [
  { id: "chats", label: "Chats", total: 7, uses: true, items: [item("c1", "chats", "Harbour research", { conversationId: "c1", answer: "i_1" })] },
  { id: "memory-site", label: "Memory learned on this site", total: 1, items: [item("m1", "memory", "Tides are at noon", { memory: "m1" })] },
] };
const LIST = { sources: [], items: [] };
const canvas = (x: Partial<FakeProvider> = {}, about: unknown = BOARDS) => replying({ appId: "dev.mini.canvas", appName: "Canvas", ns: "canvas" }, { about, list: LIST }, x);
const agent = (x: Partial<FakeProvider> = {}, about: unknown = CHATS) => replying({ appId: "dev.mini.agent", appName: "Agent", ns: "agent" }, { about, list: LIST }, x);

const host = document.createElement("div");
document.body.append(host);
let calls: { action: string; input: unknown }[] = [];
const openView = vi.spyOn(state.ui, "openView"), setTitle = vi.spyOn(state.ui, "setTitle");
const use = (...providers: FakeProvider[]) => { const f = fakeHost(providers); calls = f.calls; state.client = createKeptClient({ ...f.deps, timeoutMs: 60 }); };
beforeEach(() => { openView.mockClear(); setTitle.mockClear(); state.own = OWN; state.params = { url: "https://www.example.com/tides?id=2", title: "Tides" }; });
afterEach(() => { render(null, host); });
const show = async (ms = 90) => {
  await act(async () => { render(<AboutPanel />, host); });
  await act(async () => { await new Promise((r) => setTimeout(r, ms)); });
};
const sourceOf = (action: string) => (calls.find((c) => c.action === action)?.input as { source?: string } | undefined)?.source;
const text = (sel: string) => [...host.querySelectorAll(sel)].map((el) => el.textContent?.replace(/\s+/g, " ").trim());

describe("used in more than notes", () => {
  it("is named by how many places used it, with those first and what is only kept beside it after", async () => {
    use(agent(), canvas());
    await show();
    // Two notes, a board and seven chats; the notes from the same site and what the Agent remembers are not uses.
    expect(text("h2")).toEqual(["Used in 10 places"]);
    expect(setTitle).toHaveBeenLastCalledWith("Used in 10 places", "Tides");
    expect(text(".about-body h3:not(.about-app-head), .about-body h4, .about-app-head")).toEqual(["Notes that cite it 2", "Agent", "Chats 7", "Canvas", "Boards 1", "From this site 4", "Agent", "Memory learned on this site 1"]);
    expect(text(".about-missing")).toEqual([]);
    const headed = [...host.querySelectorAll("[id]")].map((e) => e.id);
    expect(new Set(headed).size).toBe(headed.length);
  });

  it("asks each app with the place itself, and opens a row exactly there", async () => {
    use(agent(), canvas());
    await show();
    expect(calls.filter((c) => c.action.endsWith("about.v1")).map((c) => (c.input as { source?: string }).source)).toEqual(["page:example.com/tides?id=2", "page:example.com/tides?id=2"]);
    const row = [...host.querySelectorAll<HTMLElement>(".kept-item")].find((r) => r.textContent?.includes("Harbour research"));
    await act(async () => { row?.click(); });
    expect(openView).toHaveBeenCalledWith({ app: "dev.mini.agent", view: "main", params: { conversationId: "c1", answer: "i_1" } });
  });

  it("says one place as one, and asks about a PDF by its path", async () => {
    state.own = []; state.params = { path: "papers/tides.pdf", page: 2 };
    use(agent({}, { sections: [] }), canvas());
    await show();
    expect(text("h2")).toEqual(["Used in 1 place"]);
    expect(sourceOf("canvas.kept.about.v1")).toBe("document:papers/tides.pdf");
  });

  it("keeps its plain name while only notes used it", async () => {
    use(agent({}, { sections: [CHATS.sections[1]] }), canvas({}, { sections: [] }));
    await show();
    expect(text("h2")).toEqual(["Kept about this"]);
  });
});

describe("what is missing is said, and what arrived stays", () => {
  it.each([
    ["slow", [agent(), canvas({ delayMs: 400 })], "Canvas did not answer in time, so boards may be missing.", true],
    ["off here", [agent()], "Canvas is not on in this workspace, so boards are not listed.", false],
    ["held by a rule", [agent(), canvas({ rule: "ask" })], "Canvas is waiting for your answer in Requests, so boards are not listed yet.", false],
    ["refused by a rule", [agent(), canvas({ rule: "deny" })], "A rule for Canvas says no to this, so boards are not listed.", false],
    ["stopped early", [agent({}, { ...CHATS, partial: true }), canvas()], "Agent looked at your newest chats only, so older ones may be missing.", false],
  ] as const)("an app that is %s", async (_n, providers, words, retry) => {
    use(...providers);
    await show(120);
    expect(text(".about-missing p")).toEqual([words]);
    expect(host.querySelector(".about-missing button") !== null).toBe(retry);
    expect(text(".about-app-head")).toContain("Agent");
  });

  it("asks again on a press, and the boards join the rest", async () => {
    let slow = true;
    use(agent(), { ...canvas(), get delayMs() { return slow ? 400 : 0; } } as FakeProvider);
    await show(120);
    slow = false;
    await act(async () => { host.querySelector<HTMLElement>(".about-missing button")?.click(); await new Promise((r) => setTimeout(r, 60)); });
    expect(text(".about-missing")).toEqual([]);
    expect(text("h2")).toEqual(["Used in 10 places"]);
  });

  it("names both apps in one line when neither is on, and says nothing of them about a chat or when no app is listed", async () => {
    const browser = replying({ appId: "dev.mini.browser", appName: "Browser", ns: "browser" }, { about: { sections: [] }, list: LIST });
    use(browser);
    await show();
    expect(text(".about-missing p")).toEqual(["Canvas and Agent are not on in this workspace, so boards and chats are not listed."]);
    render(null, host);
    use();
    await show();
    expect(text(".about-missing")).toEqual([]);
  });
});
