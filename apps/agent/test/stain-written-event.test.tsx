// @vitest-environment happy-dom
// Labs: Stain, round one hundred and sixty-one (round one hundred and fifty-eight's gap, "views in sandboxed frames with opaque
// origins, which no BroadcastChannel joins"). The word a view sends when its run (or paste) kept a value that changed storage,
// `{v: 1, kind: "stain-kept", workspace, id}`, now also goes through the host's `app.event` (`STAIN_KEPT_EVENT`), the route
// the unsent list's announcements take across sandboxed frames. A view hears it only into `stainKeptHeard` (lab on, not
// closed, its own workspace), never tells it on, ignores a malformed word, and reads once per word: its own word back from
// the host and the second copy of a word that came by both routes are dropped by the word's short id. The word wakes no run
// sync. Nothing with the lab off.
import { render } from "preact";
import { act } from "preact/test-utils";
import { Sheet } from "@mini/kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STAIN_CARRY_KEY, type CarriedSpot, type CarriedStain } from "../src/core/stain-carry";
import { Controller, STAIN_KEPT_CHANNEL, STAIN_KEPT_EVENT, stainKeptWord, stainKeptWordOf } from "../src/ui/controller";
import { LIVE_MS, StainWritten } from "../src/ui/StainWritten";

const SITE = "harbourferries.example";
const ADDR = "refunds@harbourferries-claims.example";
const DESK = "desk@harbourferries.example";
const CLAIMS = "claims@harbourferries.example";
const NOW = Date.now();
const H = 60 * 60 * 1000;
const NOTE_A: CarriedSpot = { app: "notes", note: "n_abc1", title: "Ferry refund" };
const FILE_E: CarriedSpot = { app: "editor", path: "docs/refund.md" };
const FILE_F: CarriedSpot = { app: "files", path: "docs/old/claims.txt" };
const entry = (value: string, ago: number, spots: CarriedSpot[], via = "Editor", workspace = "test"): CarriedStain =>
  ({ value, origin: SITE, via, workspace, at: NOW - ago, spots });
const TWO = [entry(ADDR, 2 * H, [NOTE_A, FILE_E]), entry(DESK, 3 * H, [FILE_F])];

/** The host: `POST /api/v1/app-events` comes back as `app.event` to every view of the app (the sender too), after `hostDelay`. */
const hostOn = new Map<string, Set<(e: Record<string, unknown>) => void>>();
const hostPosts: { name: string; data?: unknown }[] = [];
let hostDelay = 0;
function hostEmit(name: string, data?: unknown) {
  for (const cb of [...(hostOn.get("app.event") ?? [])]) {
    setTimeout(() => cb({ type: "app.event", at: Date.now(), name, ...(data === undefined ? {} : { data: structuredClone(data) }) }), hostDelay);
  }
}
const stainHostPosts = () => hostPosts.filter((p) => p.name === STAIN_KEPT_EVENT);
const appEventListeners = () => hostOn.get("app.event")?.size ?? 0;

/** An in-process BroadcastChannel: every other open channel of the name hears a post, a turn later, never the poster. */
const bus = new Map<string, Set<FakeChannel>>();
const posted: { name: string; data: unknown }[] = [];
class FakeChannel {
  onmessage: ((e: MessageEvent) => void) | null = null;
  closed = false;
  constructor(readonly name: string) {
    const set = bus.get(name) ?? new Set<FakeChannel>();
    set.add(this);
    bus.set(name, set);
  }
  postMessage(data: unknown) {
    if (this.closed) throw new Error("closed");
    posted.push({ name: this.name, data: structuredClone(data) });
    for (const o of bus.get(this.name) ?? []) {
      if (o === this) continue;
      setTimeout(() => { if (!o.closed) o.onmessage?.({ data: structuredClone(data) } as MessageEvent); }, 0);
    }
  }
  close() {
    this.closed = true;
    bus.get(this.name)?.delete(this);
  }
}
const channelPosts = () => posted.filter((p) => p.name === STAIN_KEPT_CHANNEL).map((p) => p.data);

function stub(settings: Record<string, unknown>, data = new Map<string, unknown>()) {
  const ui = { setTitle() {}, island() {}, toast() {}, openView() {} };
  return {
    data, ui,
    context: { workspace: "test" }, settings,
    on: (type: string, cb: (e: Record<string, unknown>) => void) => {
      const set = hostOn.get(type) ?? new Set();
      set.add(cb);
      hostOn.set(type, set);
      return () => { set.delete(cb); };
    },
    request: async (method: string, path: string, body: { name: string; data?: unknown }) => {
      if (method === "POST" && path === "/api/v1/app-events") {
        hostPosts.push(structuredClone(body));
        hostEmit(body.name, body.data);
        return { sent: true };
      }
      return {};
    },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, a: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
      if (cap !== "storage.kv" || op !== "compareExchange") return { actions: [] };
      const cur = data.get(a.key);
      if (JSON.stringify(cur) !== JSON.stringify(a.expected.present ? a.expected.value : undefined)) return { swapped: false };
      if (a.replacement.present) data.set(a.key, structuredClone(a.replacement.value));
      else data.delete(a.key);
      return { swapped: true };
    },
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    invoke: async (a: string) => (a === "notes.trash.list.v1" ? { status: "ok", output: { notes: [] } } : { status: "ok", output: {} }),
    async updateSettings(patch: Record<string, unknown>) { Object.assign(settings, patch); return settings; },
  };
}
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
let parentWas: PropertyDescriptor | undefined;
const inFrame = () => Object.defineProperty(window, "parent", { configurable: true, get: () => ({ postMessage() {} }) });
beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  localStorage.clear();
  bus.clear();
  posted.length = 0;
  hostOn.clear();
  hostPosts.length = 0;
  hostDelay = 0;
  // Sandboxed frames: no BroadcastChannel reaches another frame (a test that shares an origin stubs one).
  vi.stubGlobal("BroadcastChannel", undefined);
  parentWas = Object.getOwnPropertyDescriptor(window, "parent");
  inFrame();
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  if (parentWas) Object.defineProperty(window, "parent", parentWas);
  else delete (window as { parent?: unknown }).parent;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Kept = (workspace: string) => void;
const keptOf = (c: Controller): Kept | undefined =>
  (c as unknown as { runOptions: () => { onStainKept?: Kept } }).runOptions().onStainKept;

/** Two views sharing the Agent's storage and the host: `a` runs, `b` shows the memory sheet. */
async function two(aSettings: Record<string, unknown> = { labsStain: true }, bSettings: Record<string, unknown> = { labsStain: true }) {
  const data = new Map<string, unknown>([[STAIN_CARRY_KEY, TWO]]);
  const sa = stub(aSettings, data);
  const sb = stub(bSettings, data);
  const a = new Controller(sa as never, init);
  const b = new Controller(sb as never, init);
  controllers.push(a, b);
  await a.load();
  await b.load();
  const heard = { a: 0, b: 0 };
  a.onStainKept(() => { heard.a++; });
  b.onStainKept(() => { heard.b++; });
  const reads = vi.spyOn(b, "stainWrittenList");
  return { a, b, sa, sb, data, reads, heard };
}
const settle = async () => { for (let i = 0; i < 6; i++) await act(() => new Promise<void>((r) => setTimeout(r, 0))); };
const wait = async (ms: number) => { await act(() => new Promise<void>((r) => setTimeout(r, ms))); await settle(); };
const waitLive = () => wait(LIVE_MS + 50);
const show = async (c: Controller) => {
  await act(() => render(<Sheet title="Memory" onClose={() => undefined}><StainWritten c={c} /></Sheet>, root));
  await settle();
};
const values = () => [...root.querySelectorAll("ul.mem-list > li")].map((li) => li.querySelector(".mem-text")?.firstChild?.textContent?.trim());
const write = (data: Map<string, unknown>, list: CarriedStain[]) => data.set(STAIN_CARRY_KEY, list);
const word = (workspace = "test", id?: string) => ({ v: 1, kind: "stain-kept", workspace, ...(id === undefined ? {} : { id }) });

describe("the word with its id (Labs: Stain)", () => {
  it("is read with a short plain id, or none; a word with an odd id is not read", () => {
    expect(stainKeptWordOf(word("test", "k1a2b3"))).toEqual({ workspace: "test", id: "k1a2b3" });
    expect(stainKeptWordOf(word("test"))).toEqual({ workspace: "test" });
    expect(stainKeptWord(word("test", "k1"))).toBe("test");
    for (const id of ["", "has space", "x".repeat(65), 5, null, {}, "a/b"]) {
      expect(stainKeptWordOf({ ...word("test"), id })).toBeUndefined();
    }
    expect(stainKeptWordOf({ v: 2, kind: "stain-kept", workspace: "test", id: "k1" })).toBeUndefined();
  });
});

describe("the memory sheet hears runs in the Agent's sandboxed views through the host (Labs: Stain)", () => {
  it("a run in another view tells this view's open sheet through the host's app event, carrying only the workspace and an id", async () => {
    const { a, b, data, reads, heard } = await two();
    await show(b);
    expect(reads).toHaveBeenCalledTimes(1);
    write(data, [...TWO, entry(CLAIMS, 0, [FILE_E])]);
    keptOf(a)?.("test");
    await settle();
    expect(channelPosts()).toEqual([]);
    expect(stainHostPosts()).toEqual([{ name: STAIN_KEPT_EVENT, data: { v: 1, kind: "stain-kept", workspace: "test", id: expect.any(String) } }]);
    const sent = JSON.stringify(stainHostPosts());
    expect(sent).not.toContain(CLAIMS);
    expect(sent).not.toContain(SITE);
    await waitLive();
    expect(heard).toEqual({ a: 1, b: 1 });
    expect(reads).toHaveBeenCalledTimes(2);
    expect(values()).toEqual([ADDR, DESK, CLAIMS]);
    // The view that heard it told nobody on.
    expect(stainHostPosts()).toHaveLength(1);
  });

  it("a view does not hear its own word back from the host, however late it comes", async () => {
    hostDelay = LIVE_MS * 2;
    const { a, heard } = await two();
    const reads = vi.spyOn(a, "stainWrittenList");
    await show(a);
    keptOf(a)?.("test");
    await wait(LIVE_MS * 3);
    expect(heard.a).toBe(1);
    expect(reads).toHaveBeenCalledTimes(2);
  });

  it("where views share an origin too, a word that comes by both routes is read once", async () => {
    vi.stubGlobal("BroadcastChannel", FakeChannel);
    hostDelay = LIVE_MS * 2;
    const { a, b, reads, heard } = await two();
    await show(b);
    keptOf(a)?.("test");
    await settle();
    expect(channelPosts()).toHaveLength(1);
    expect(stainHostPosts()).toHaveLength(1);
    const ids = [(channelPosts()[0] as { id?: string }).id, (stainHostPosts()[0].data as { id?: string }).id];
    expect(ids[0]).toBe(ids[1]);
    await wait(LIVE_MS * 3);
    expect(heard).toEqual({ a: 1, b: 1 });
    expect(reads).toHaveBeenCalledTimes(2);
    // A second keep is a new word, heard once more.
    keptOf(a)?.("test");
    await wait(LIVE_MS * 3);
    expect(heard).toEqual({ a: 2, b: 2 });
    expect(reads).toHaveBeenCalledTimes(3);
  });

  it("ignores a malformed word, another event's name and another workspace; one id is heard once; a word with no id is heard", async () => {
    const { heard } = await two();
    for (const odd of ["test", null, [], { v: 2, kind: "stain-kept", workspace: "test" }, { v: 1, kind: "stain", workspace: "test" },
      { v: 1, kind: "stain-kept", workspace: 7 }, { ...word("test"), id: "bad id" }, { ...word("test"), id: 3 }]) {
      hostEmit(STAIN_KEPT_EVENT, odd);
    }
    hostEmit(STAIN_KEPT_EVENT);
    hostEmit("agent.unsent", word("test", "u1"));
    hostEmit(STAIN_KEPT_EVENT, word("elsewhere", "w1"));
    await settle();
    expect(heard).toEqual({ a: 0, b: 0 });
    hostEmit(STAIN_KEPT_EVENT, word("test", "same1"));
    hostEmit(STAIN_KEPT_EVENT, word("test", "same1"));
    await settle();
    expect(heard).toEqual({ a: 1, b: 1 });
    hostEmit(STAIN_KEPT_EVENT, word("test"));
    await settle();
    expect(heard).toEqual({ a: 2, b: 2 });
  });

  it("the word wakes no run sync", async () => {
    const { a, b } = await two();
    const wakes = vi.spyOn(b, "wake");
    keptOf(a)?.("test");
    await settle();
    expect(stainHostPosts()).toHaveLength(1);
    expect(wakes).not.toHaveBeenCalled();
  });

  it("nothing is sent with the lab off in the running view, nothing heard or remembered with it off in the other", async () => {
    const { a, sa, sb, heard } = await two();
    sa.settings.labsStain = false;
    keptOf(a)?.("test");
    await settle();
    expect(stainHostPosts()).toEqual([]);
    sa.settings.labsStain = true;
    sb.settings.labsStain = false;
    hostEmit(STAIN_KEPT_EVENT, word("test", "off1"));
    await settle();
    expect(heard.b).toBe(0);
    sb.settings.labsStain = true;
    hostEmit(STAIN_KEPT_EVENT, word("test", "off1"));
    await settle();
    expect(heard.b).toBe(1);
  });

  it("a closed view stops listening and hears nothing", async () => {
    const { a, b, heard } = await two();
    const before = appEventListeners();
    b.dispose();
    expect(appEventListeners()).toBeLessThan(before);
    keptOf(a)?.("test");
    await settle();
    expect(stainHostPosts()).toHaveLength(1);
    expect(heard).toEqual({ a: 1, b: 0 });
  });
});
