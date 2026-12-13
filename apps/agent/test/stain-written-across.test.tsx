// @vitest-environment happy-dom
// Labs: Stain, round one hundred and fifty-eight (round one hundred and fifty-five's gap, "runs from other Agent views or
// windows are not heard"). A view's run (or paste) that kept a value which changed storage told only that view's open memory
// sheet. Now it also tells the Agent's other views of the same origin over a BroadcastChannel (`STAIN_KEPT_CHANNEL`) with
// `{v: 1, kind: "stain-kept", workspace}` and nothing else (since round one hundred and sixty-one, a short id too); each
// view hears it through the same `stainKeptHeard` path (lab on, not closed, its own workspace), so its open sheet reads its
// list again 300 ms after. A view never tells on what it heard, ignores a malformed word, and closes the channel when closed.
// Nothing with the lab off.
import { render } from "preact";
import { act } from "preact/test-utils";
import { Sheet } from "@mini/kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clipFlavour } from "../src/core/stain-clipboard";
import { STAIN_CARRY_KEY, type CarriedSpot, type CarriedStain } from "../src/core/stain-carry";
import { Controller, STAIN_KEPT_CHANNEL, stainKeptWord } from "../src/ui/controller";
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
const stainPosts = () => posted.filter((p) => p.name === STAIN_KEPT_CHANNEL).map((p) => p.data);
const open = (name: string) => [...(bus.get(name) ?? [])];

function stub(settings: Record<string, unknown>, data = new Map<string, unknown>()) {
  const ui = { setTitle() {}, island() {}, toast() {}, openView() {} };
  return {
    data, ui,
    context: { workspace: "test" }, settings,
    on: () => () => undefined,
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
  vi.stubGlobal("BroadcastChannel", FakeChannel);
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

/** Two views of one origin, sharing the Agent's storage: `a` runs, `b` shows the memory sheet. */
async function two(aSettings: Record<string, unknown> = { labsStain: true }, bSettings: Record<string, unknown> = { labsStain: true }) {
  const data = new Map<string, unknown>([[STAIN_CARRY_KEY, TWO]]);
  const sa = stub(aSettings, data);
  const sb = stub(bSettings, data);
  const a = new Controller(sa as never, init);
  const b = new Controller(sb as never, init);
  controllers.push(a, b);
  await a.load();
  await b.load();
  const reads = vi.spyOn(b, "stainWrittenList");
  return { a, b, sa, sb, data, reads };
}
const settle = async () => { for (let i = 0; i < 6; i++) await act(() => new Promise<void>((r) => setTimeout(r, 0))); };
const waitLive = async () => { await act(() => new Promise<void>((r) => setTimeout(r, LIVE_MS + 50))); await settle(); };
const show = async (c: Controller) => {
  await act(() => render(<Sheet title="Memory" onClose={() => undefined}><StainWritten c={c} /></Sheet>, root));
  await settle();
};
const values = () => [...root.querySelectorAll("ul.mem-list > li")].map((li) => li.querySelector(".mem-text")?.firstChild?.textContent?.trim());
const write = (data: Map<string, unknown>, list: CarriedStain[]) => data.set(STAIN_CARRY_KEY, list);

describe("the word between views (Labs: Stain)", () => {
  it("is read only as {v: 1, kind: \"stain-kept\", workspace}", () => {
    expect(stainKeptWord({ v: 1, kind: "stain-kept", workspace: "test" })).toBe("test");
    expect(stainKeptWord({ v: 1, kind: "stain-kept", workspace: "" })).toBe("");
    for (const odd of [undefined, null, "test", 1, [], { v: 2, kind: "stain-kept", workspace: "test" }, { v: 1, kind: "other", workspace: "test" },
      { v: 1, kind: "stain-kept" }, { v: 1, kind: "stain-kept", workspace: 5 }, { v: 1, kind: "stain-kept", workspace: "x".repeat(600) }]) {
      expect(stainKeptWord(odd)).toBeUndefined();
    }
  });
});

describe("the memory sheet hears runs in the Agent's other views (Labs: Stain)", () => {
  it("a run in another view tells this view's open sheet, which reads its list again; the word carries only the workspace", async () => {
    const { a, b, data, reads } = await two();
    await show(b);
    expect(reads).toHaveBeenCalledTimes(1);
    write(data, [...TWO, entry(CLAIMS, 0, [FILE_E])]);
    keptOf(a)?.("test");
    await settle();
    expect(stainPosts()).toEqual([{ v: 1, kind: "stain-kept", workspace: "test", id: expect.any(String) }]);
    expect(JSON.stringify(stainPosts())).not.toContain(ADDR);
    expect(JSON.stringify(stainPosts())).not.toContain(SITE);
    await waitLive();
    expect(reads).toHaveBeenCalledTimes(2);
    expect(values()).toEqual([ADDR, DESK, CLAIMS]);
    // The view that heard it told nobody on.
    expect(stainPosts()).toHaveLength(1);
  });

  it("a paste in another view that keeps a value tells this view's sheet too", async () => {
    const { a, b, reads } = await two();
    await show(b);
    a.noteClipboardStain(`Email ${CLAIMS}`, clipFlavour([{ value: CLAIMS, origin: SITE }]) ?? "");
    await settle();
    expect(stainPosts()).toEqual([{ v: 1, kind: "stain-kept", workspace: "test", id: expect.any(String) }]);
    await waitLive();
    expect(reads).toHaveBeenCalledTimes(2);
    expect(values()).toContain(CLAIMS);
  });

  it("ignores a malformed word, and a word for another workspace", async () => {
    const { b, reads } = await two();
    await show(b);
    const other = new FakeChannel(STAIN_KEPT_CHANNEL);
    for (const odd of ["test", null, { v: 2, kind: "stain-kept", workspace: "test" }, { v: 1, kind: "stain", workspace: "test" }, { v: 1, kind: "stain-kept", workspace: 7 }]) {
      other.postMessage(odd);
    }
    other.postMessage({ v: 1, kind: "stain-kept", workspace: "elsewhere" });
    await waitLive();
    expect(reads).toHaveBeenCalledTimes(1);
    other.postMessage({ v: 1, kind: "stain-kept", workspace: "test" });
    await waitLive();
    expect(reads).toHaveBeenCalledTimes(2);
  });

  it("nothing is told with the lab off in the running view, and nothing heard with it off in the other", async () => {
    const offA = await two({ labsStain: true }, { labsStain: true });
    await show(offA.b);
    offA.sa.settings.labsStain = false;
    keptOf(offA.a)?.("test");
    await waitLive();
    expect(stainPosts()).toEqual([]);
    expect(offA.reads).toHaveBeenCalledTimes(1);
    offA.sa.settings.labsStain = true;
    offA.sb.settings.labsStain = false;
    keptOf(offA.a)?.("test");
    await waitLive();
    expect(stainPosts()).toHaveLength(1);
    expect(offA.reads).toHaveBeenCalledTimes(1);
  });

  it("closes the channel when the view closes, and a closed view hears nothing", async () => {
    const { a, b, reads } = await two();
    await show(b);
    expect(open(STAIN_KEPT_CHANNEL)).toHaveLength(2);
    b.dispose();
    expect(open(STAIN_KEPT_CHANNEL)).toHaveLength(1);
    keptOf(a)?.("test");
    await waitLive();
    expect(reads).toHaveBeenCalledTimes(1);
    a.dispose();
    expect(open(STAIN_KEPT_CHANNEL)).toHaveLength(0);
  });

  it("without a BroadcastChannel, or outside an app frame, no word goes out and a view still hears its own runs", async () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    const none = await two();
    await show(none.b);
    keptOf(none.b)?.("test");
    keptOf(none.a)?.("test");
    await waitLive();
    expect(none.reads).toHaveBeenCalledTimes(2);
    await act(() => render(null, root));

    vi.stubGlobal("BroadcastChannel", FakeChannel);
    if (parentWas) Object.defineProperty(window, "parent", parentWas);
    else delete (window as { parent?: unknown }).parent;
    const top = await two();
    expect(open(STAIN_KEPT_CHANNEL)).toEqual([]);
    await show(top.b);
    keptOf(top.a)?.("test");
    await waitLive();
    expect(stainPosts()).toEqual([]);
    expect(top.reads).toHaveBeenCalledTimes(1);
  });
});
