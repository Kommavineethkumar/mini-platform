// @vitest-environment happy-dom
// Hand-offs on a real board: what Creative or Builder sends with "Put on a board" lands once, as one step of the board's Undo,
// to the right of what is there, selected, with a notice that says where it came from and offers Undo and the way back; a
// view-only board, an old send and the same send again change nothing. With a selection, Make an app from this and Start a
// session about this open Builder or Creative with exactly the words selected. A personal canvas is real; the host is faked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown, kv: undefined as unknown, toast: vi.fn(), params: {} as unknown,
  listeners: new Map<string, Set<(data: unknown) => void>>(), openView: vi.fn(), apps: [] as unknown, send: vi.fn(async (_: unknown) => ({ ok: true })),
}));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    get collab() { return mocks.collab; }, get kv() { return mocks.kv; }, get messages() { return undefined; }, get context() { return { workspace: "local:ws_1" }; },
    get seam() { return undefined; }, get view() { return { params: mocks.params, instance: "v_1" }; }, settings: {}, intents: { send: (r: unknown) => mocks.send(r) },
    on: (event: string, cb: (data: unknown) => void) => {
      const set = mocks.listeners.get(event) ?? new Set();
      set.add(cb); mocks.listeners.set(event, set);
      return () => { set.delete(cb); };
    },
    handle: () => () => {},
    request: async () => mocks.apps,
    ui: { setTitle: vi.fn(), toast: (t: string) => mocks.toast(t), openView: (o: unknown) => mocks.openView(o) },
    activeInterval: () => () => {},
  },
}));
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import { validShape, type BoxShape as Shape } from "../src/model";
import { ARRIVAL_SPACE, HANDOFF_SEEN_KEY } from "../src/handoff";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}
const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? (s: string) => ({ width: s.length * 7 }) : () => {}) })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const shape = (o: Partial<Shape>): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });

function fakeKv() {
  const store = new Map<string, unknown>();
  return {
    store,
    async get(key: string) { const v = store.get(key); return v === undefined ? undefined : copy(v); },
    async set(key: string, value: unknown) { store.set(key, copy(value)); },
    async delete(key: string) { store.delete(key); },
    async list(prefix = "") { return [...store.keys()].filter((k) => k.startsWith(prefix)); },
  };
}
function fakeCollab(scope: CollabScope) {
  const kv = fakeKv();
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => host.scope(), onScope: host.onScope, setMode: vi.fn(), room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"] };
  return { collab, kv, host };
}
const SCOPE = personalCollabScope("local:ws_1", { workspace: "My space" });

const sending = (o: Record<string, unknown> = {}) => ({
  handoff: {
    v: 1, id: "abc12345def", at: Date.now(), from: "creative", title: "Offsite ideas", about: "Brainstorm · 3 cards · 2 votes",
    groups: [{ title: "Ideas", items: ["Idea: Walk and talk\n\n2 votes", "Question: Lunch?"] }, { title: "Decided", items: ["Action: Book the room"] }],
    back: { session: "s1", title: "Offsite ideas", kind: "brainstorm" }, ...o,
  },
});

describe("Put on a board, arriving in Canvas", () => {
  const host = document.createElement("div");
  document.body.append(host);
  let roomKv: ReturnType<typeof fakeKv>;
  let appKv: ReturnType<typeof fakeKv>;
  const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const canvas = () => must(host.querySelector("canvas"), "canvas");
  const shapes = (): Shape[] => {
    const out: Shape[] = [];
    const walk = (v: unknown) => {
      if (!v || typeof v !== "object") return;
      const o = v as Record<string, unknown>;
      if (typeof o.kind === "string" && typeof o.parent === "object" && typeof o.x === "number") { out.push(o as unknown as Shape); return; }
      for (const x of Object.values(o)) walk(x);
    };
    for (const v of roomKv.store.values()) walk(v);
    return out;
  };
  const viewParams = async (args: unknown) => {
    await act(async () => { for (const cb of mocks.listeners.get("command") ?? []) cb({ name: "view.params", args }); });
    await tick(60);
  };
  const button = (name: string, within: ParentNode = host) => [...within.querySelectorAll("button")].find((b) => b.textContent?.trim() === name || b.getAttribute("aria-label") === name);
  const mount = async (readOnly = false) => {
    const f = fakeCollab(SCOPE);
    roomKv = f.kv;
    const r = await f.collab.room<Shape, never>("canvas", { validate: validShape });
    await r.batch([{ op: "set", id: "abc:1", value: shape({ x: 100, y: 100, w: 300, h: 200 }), ifSeq: 0 }]);
    r.close();
    // The same board, opened by someone who can only read it.
    if (readOnly) f.host.scope = () => ({ ...SCOPE, capabilities: { ...SCOPE.capabilities, canWrite: false, canArrange: false } });
    mocks.collab = f.collab; appKv = fakeKv(); mocks.kv = appKv;
    await act(async () => { render(<App />, host); });
    await tick(60);
  };

  beforeEach(() => { mocks.toast.mockReset(); mocks.openView.mockReset(); mocks.send.mockClear(); mocks.listeners.clear(); mocks.params = {}; mocks.apps = [{ id: "dev.mini.builder", enabled: true }, { id: "dev.mini.creative", enabled: true }]; });
  afterEach(() => { render(null, host); });

  it("puts the session on the board as one frame per lane beside what is there, selected, with where it came from", async () => {
    await mount();
    await viewParams(sending());
    const all = shapes();
    // What was there, the title, the line under it (where it came from and what it is), a frame per lane and a note per card.
    expect(all.length).toBe(1 + 2 + 2 + 3);
    const frames = all.filter((s) => s.kind === "frame");
    expect(frames.map((f) => f.text)).toEqual(["Ideas", "Decided"]);
    expect(all.filter((s) => s.kind === "sticky").map((s) => s.text)).toEqual(["Idea: Walk and talk\n\n2 votes", "Question: Lunch?", "Action: Book the room"]);
    expect(all.filter((s) => s.kind === "text").map((s) => s.text)[0]).toBe("Offsite ideas");
    const placed = all.filter((s) => s.parent.id === "root" && s.kind !== "rect");
    expect(placed.every((s) => s.x >= 100 + 300 + ARRIVAL_SPACE)).toBe(true);
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 8 shapes, 4 selected");
    const notice = must(host.querySelector(".toast-wrap:not([data-leaving]) .handoff-notice"), "notice");
    expect(notice.getAttribute("role")).toBe("status");
    expect(notice.textContent).toContain("From Creative: Offsite ideas");
    expect(notice.textContent).toContain("2 frames and 3 sticky notes are on the board.");
    expect(button("Open in Creative")).toBeTruthy();
    expect(appKv.store.get(HANDOFF_SEEN_KEY)).toEqual(["abc12345def"]);
  });

  it("takes it all back off in one step with the notice's Undo", async () => {
    await mount();
    await viewParams(sending());
    await act(async () => { must(button("Undo", must(host.querySelector(".toast-wrap:not([data-leaving]) .handoff-notice"), "notice")), "Undo").click(); });
    await tick(60);
    expect(shapes().length).toBe(1);
    expect(host.querySelector(".toast-wrap:not([data-leaving]) .handoff-notice")).toBeNull();
  });

  it("describes the source session on the keyboard return action", async () => {
    await mount();
    await viewParams(sending());
    const back = must(button("Open in Creative"), "return action");
    const sourceId = must(back.getAttribute("aria-describedby"), "source description");
    expect(document.getElementById(sourceId)?.textContent).toBe("From Creative: Offsite ideas");
    expect(mocks.openView).not.toHaveBeenCalled();
  });

  it("opens the session it came from on Open in Creative, with only the params Creative opens it with", async () => {
    await mount();
    await viewParams(sending());
    await act(async () => { must(button("Open in Creative"), "back").click(); });
    await tick(20);
    expect(mocks.openView).toHaveBeenCalledWith({ app: "dev.mini.creative", view: "main", params: { session: "s1", title: "Offsite ideas", kind: "brainstorm" } });
  });

  it("puts the same send down once, even when the view params come back", async () => {
    await mount();
    await viewParams(sending());
    await viewParams(sending());
    expect(shapes().length).toBe(8);
    render(null, host);
    mocks.params = sending();
    await act(async () => { render(<App />, host); });
    await tick(80);
    expect(shapes().length).toBe(8);
  });

  it("lands what the Canvas was opened with", async () => {
    mocks.params = sending({ id: "first0001" });
    await mount();
    await tick(60);
    expect(shapes().filter((s) => s.kind === "frame").length).toBe(2);
  });

  it("says so and adds nothing on a view-only board, or for an old send", async () => {
    await mount(true);
    await viewParams(sending());
    expect(shapes().length).toBe(1);
    expect(mocks.toast).not.toHaveBeenCalled();
    expect(host.textContent).toContain("This board is view only, so what Creative sent was not added. Ask for edit access, or put it on a board of your own.");
    render(null, host);
    await mount();
    await viewParams(sending({ id: "old000001", at: Date.now() - 60 * 60_000 }));
    expect(shapes().length).toBe(1);
    expect(host.textContent).toContain("That was sent a while ago, so Canvas left the board as it is. Try again from Creative.");
  });

  it("leaves params without a hand-off alone", async () => {
    await mount();
    await viewParams({ chat: "1" });
    expect(shapes().length).toBe(1);
    expect(host.querySelector(".toast-wrap:not([data-leaving]) .handoff-notice")).toBeNull();
  });

  it("sends the selection's words to Creative or Builder from More, with exactly the keys each takes", async () => {
    await mount();
    await viewParams(sending());
    const pick = async (label: string) => {
      await act(async () => { must(host.querySelector<HTMLButtonElement>('.bar button[aria-label="More"]'), "More").click(); });
      await tick(20);
      const row = must([...document.querySelectorAll<HTMLElement>("[role=menuitem], [role=menuitemcheckbox]")].find((b) => b.textContent?.includes(label)), label);
      await act(async () => { row.click(); });
      await tick(40);
    };
    await pick("Start a session about this");
    const toCreative = mocks.openView.mock.calls.at(-1)?.[0] as { app: string; view: string; params: { handoff: Record<string, unknown> } };
    expect(toCreative.app).toBe("dev.mini.creative");
    expect(Object.keys(toCreative.params)).toEqual(["handoff"]);
    expect(Object.keys(toCreative.params.handoff)).toEqual(["v", "id", "at", "from", "title", "kind", "cards", "back"]);
    expect(toCreative.params.handoff).toMatchObject({ v: 1, from: "canvas", title: "Offsite ideas", kind: "brainstorm" });
    // The ideas only: no vote count, and none of the heading (its title, where it came from, what it was).
    expect([...(toCreative.params.handoff.cards as string[])].sort()).toEqual(["Action: Book the room", "Idea: Walk and talk", "Question: Lunch?"]);
    expect(Object.keys(toCreative.params.handoff.back as object)).toEqual(["go"]);
    await pick("Make an app from this");
    const toBuilder = mocks.openView.mock.calls.at(-1)?.[0] as { app: string; params: { handoff: Record<string, unknown> } };
    expect(toBuilder.app).toBe("dev.mini.builder");
    expect(Object.keys(toBuilder.params.handoff)).toEqual(["v", "id", "at", "from", "title", "prefill", "back"]);
    expect(String(toBuilder.params.handoff.prefill)).toMatch(/^Make an app for "Offsite ideas"\. It should cover:\n- /);
  });

  it("offers those only with a selection, and says so when the other app is not installed", async () => {
    await mount();
    await act(async () => { must(host.querySelector<HTMLButtonElement>('.bar button[aria-label="More"]'), "More").click(); });
    await tick(20);
    expect(document.body.textContent).not.toContain("Make an app from this");
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    mocks.apps = [];
    await viewParams(sending());
    await act(async () => { must(host.querySelector<HTMLButtonElement>('.bar button[aria-label="More"]'), "More").click(); });
    await tick(20);
    const row = must([...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((b) => b.textContent?.includes("Make an app from this")), "row");
    await act(async () => { row.click(); });
    await tick(40);
    expect(mocks.openView).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Builder is not installed here. Install it from the Library, then try again.");
  });

  // -------------------------------------------------------- words and pages from any app (sentBoard.ts)
  const note = (o: Record<string, unknown> = {}, from = "dev.mini.notes") => ({ intent: "share.text", from, data: { title: "Launch plan", text: "- Pick a date\n- Book the room", back: { view: "main", params: { noteId: "n1" } }, ...o } });
  const notice = () => host.querySelector<HTMLElement>(".toast-wrap:not([data-leaving]) .handoff-notice");
  const press = async (label: string, within: ParentNode = host) => { await act(async () => { must(button(label, within), label).click(); }); await tick(60); };

  it("puts words from any app on the board, says who sent them, and leads back to them", async () => {
    await mount();
    await viewParams(note());
    await tick(60);
    expect(shapes().filter((s) => s.kind === "sticky").map((s) => s.text)).toEqual(["Pick a date", "Book the room"]);
    // Each note keeps the way back to the note it came from, as everything put on a board from Notes does (shapeSource.ts).
    expect(shapes().filter((s) => s.kind === "sticky").map((s) => s.source)).toEqual(Array(2).fill({ kind: "note", id: "n1", title: "Launch plan" }));
    expect(notice()?.textContent).toContain("From Notes: Launch plan");
    expect(notice()?.textContent).toContain("2 sticky notes are on the board.");
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 5 shapes, 4 selected");
    await press("Open in Notes");
    expect(mocks.openView).toHaveBeenCalledWith({ app: "dev.mini.notes", view: "main", params: { noteId: "n1" } });
    await press("Undo", must(notice(), "notice"));
    expect(shapes().length).toBe(1);
  });

  it("puts a page on the board as the card a pasted link makes, with the board's own way back to it", async () => {
    await mount();
    await viewParams({ intent: "share.url", from: "acme.crm", data: { url: "https://example.com/post", title: "A post" } });
    await tick(60);
    expect(shapes().filter((s) => s.source).map((s) => [s.kind, s.text, s.source])).toEqual([["sticky", "A post\nexample.com", { kind: "page", url: "https://example.com/post", title: "A post" }]]);
    expect(notice()?.textContent).toContain("From another app: A post");
    expect([...must(notice(), "notice").querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Undo", ""]);
    await press("Open example.com", must(host.querySelector(".source-way"), "the card's own button"));
    expect(mocks.openView).toHaveBeenCalledWith({ app: "dev.mini.browser", view: "main", slot: "pane", params: { url: "https://example.com/post" } });
  });

  it("names an app from the installed ones", async () => {
    mocks.apps = [{ id: "acme.crm", name: "Acme CRM", enabled: true }];
    await mount();
    await viewParams(note({ back: undefined }, "acme.crm"));
    await tick(60);
    expect(notice()?.textContent).toContain("From Acme CRM: Launch plan");
    expect(button("Open in Acme CRM")).toBeUndefined();
  });

  it("lands once when a restored layout brings the same params back, and again when the person sends again", async () => {
    mocks.params = note();
    await mount();
    await tick(60);
    expect(shapes().length).toBe(5);
    render(null, host);
    await act(async () => { render(<App />, host); });
    await tick(560);
    expect(shapes().length).toBe(5);
    await viewParams(note());
    await tick(60);
    expect(shapes().length).toBe(9);
  });

  it("waits for a yes on a board other people see, and Dismiss leaves the board alone", async () => {
    await mount();
    const collab = mocks.collab as MiniCollab, open = collab.room.bind(collab);
    // The same board as a workspace's: only what the room says of its scope matters here.
    mocks.collab = { ...collab, room: async (...a: Parameters<MiniCollab["room"]>) => { const r = await open(...a); return new Proxy(r, { get: (t, k) => { const v = k === "scope" ? { ...t.scope, kind: "workspace" } : Reflect.get(t, k, t); return typeof v === "function" ? v.bind(t) : v; } }); } };
    render(null, host);
    await act(async () => { render(<App />, host); });
    await tick(60);
    await viewParams(note());
    await tick(60);
    expect(shapes().length).toBe(1);
    expect(notice()?.textContent).toContain("From Notes: Launch plan");
    expect(notice()?.textContent).toContain("Everyone on this board will see it.");
    expect(button("Undo", must(notice(), "notice"))).toBeUndefined();
    await press("Dismiss", must(notice(), "notice"));
    expect(shapes().length).toBe(1);
    await viewParams(note({ title: "Again" }));
    await tick(60);
    await press("Put on this board", must(notice(), "notice"));
    expect(shapes().length).toBe(5);
    expect(notice()?.textContent).toContain("2 sticky notes are on the board.");
  });

  it("changes nothing for a send it cannot use, in words", async () => {
    await mount();
    await viewParams({ intent: "share.url", from: "dev.mini.notes", data: { url: "javascript:alert(1)" } });
    await tick(60);
    expect(host.textContent).toContain("Canvas takes web pages only, so what Notes sent was not added.");
    render(null, host);
    await mount(true);
    await viewParams(note());
    await tick(60);
    expect(host.textContent).toContain("This board is view only, so what Notes sent was not added.");
    expect(shapes().length).toBe(1);
  });

  it("sends a selection's words to an app the person picks, from More", async () => {
    await mount();
    await viewParams(note());
    await tick(60);
    await act(async () => { must(host.querySelector<HTMLButtonElement>('.bar button[aria-label="More"]'), "More").click(); });
    await tick(20);
    const rows = [...document.querySelectorAll<HTMLElement>("[role=menuitem], [role=menuitemcheckbox]")];
    expect(rows.length).toBeLessThanOrEqual(10);
    expect(rows.slice(0, 4).map((r) => r.textContent?.trim())).toEqual(["Make an app from this", "Start a session about this", "Ask the Agent about this", "Send to…"]);
    await act(async () => { rows[3]?.click(); });
    await tick(20);
    expect(mocks.send).toHaveBeenCalledWith({ intent: "share.text", choose: true, data: { text: "- Pick a date\n- Book the room", title: "Launch plan", back: { view: "main", params: { go: expect.stringMatching(/^[a-z0-9:,]+$/) } } } });
  });
});
