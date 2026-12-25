// @vitest-environment happy-dom
// Consolidated Agent Stain UI suite (across, again, event, heard, live, shell forgot) using stainCardHarness.
import { runTurn } from "../src/core/loop";
import { StainTable } from "../src/core/stain";
import { CarryBook, STAIN_CARRY_KEY, cleanCarried, moveCarriedIn, type CarriedSpot, type CarriedStain } from "../src/core/stain-carry";
import { clipFlavour } from "../src/core/stain-clipboard";
import { forgetCarriedIn, newUndoId, restoreCarriedIn, type WrittenRow } from "../src/core/stain-notes";
import { MemoryKv } from "../src/core/store";
import type { ActionInfo, KvStore } from "../src/core/types";
import { LIVE_MS, StainWritten, keepSpotsOrder, keptRows, liveRows, placesAgainRows, writtenGoneSaid } from "../src/ui/StainWritten";
import { Controller, STAIN_KEPT_CHANNEL, STAIN_KEPT_EVENT, stainKeptWord, stainKeptWordOf } from "../src/ui/controller";
import { STAIN_MOVED_COMMAND, stainMovedOf, watchStainMoved } from "../src/ui/stainMovedHeard";
import { STAIN_SHELL_FORGOT_COMMAND, watchStainShellForgot } from "../src/ui/stainShellForgot";
import { spotButton, spotLabel, spotTrashSaid } from "../src/ui/stainSpot";
import { FakePlatform, action, done, opts, text, tool } from "./fake";
import { Sheet } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useStainCardEnv } from "./stainCardHarness";

const env = useStainCardEnv();
describe("Stain · across", () => {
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

  let parentWas: PropertyDescriptor | undefined;
  const inFrame = () => Object.defineProperty(window, "parent", { configurable: true, get: () => ({ postMessage() {} }) });
  beforeEach(() => {
    bus.clear();
    posted.length = 0;
    vi.stubGlobal("BroadcastChannel", FakeChannel);
    parentWas = Object.getOwnPropertyDescriptor(window, "parent");
    inFrame();
  });
  afterEach(async () => {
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
    const a = new Controller(sa as never, env.init);
    const b = new Controller(sb as never, env.init);
    env.controllers.push(a, b);
    await a.load();
    await b.load();
    const reads = vi.spyOn(b, "stainWrittenList");
    return { a, b, sa, sb, data, reads };
  }
  const settle = async () => { for (let i = 0; i < 6; i++) await act(() => new Promise<void>((r) => setTimeout(r, 0))); };
  const waitLive = async () => { await act(() => new Promise<void>((r) => setTimeout(r, LIVE_MS + 50))); await settle(); };
  const show = async (c: Controller) => {
    await act(() => render(<Sheet title="Memory" onClose={() => undefined}><StainWritten c={c} /></Sheet>, env.root));
    await settle();
  };
  const values = () => [...env.root.querySelectorAll("ul.mem-list > li")].map((li) => li.querySelector(".mem-text")?.firstChild?.textContent?.trim());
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
      await act(() => render(null, env.root));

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
});

describe("Stain · again", () => {
  const SITE = "harbourferries.example";
  const ADDR = "refunds@harbourferries-claims.example";
  const DESK = "desk@harbourferries.example";
  const CARD = "4111 1111 1111 1111";
  const NOW = Date.now();
  const H = 60 * 60 * 1000;
  const NOTE_A: CarriedSpot = { app: "notes", note: "n_abc1", title: "Ferry refund" };
  const NOTE_B: CarriedSpot = { app: "notes", note: "n_def2" };
  const FILE_E: CarriedSpot = { app: "editor", path: "docs/refund.md" };
  const FILE_F: CarriedSpot = { app: "files", path: "docs/old/claims.txt" };
  const entry = (value: string, ago: number, spots: CarriedSpot[], via = "Editor"): CarriedStain =>
    ({ value, origin: SITE, via, workspace: "test", at: NOW - ago, spots });
  const row = (value: string, spots: CarriedSpot[], at = NOW): WrittenRow => ({ value, origin: SITE, places: ["Editor"], spots, at });

  describe("places read again laid over those shown (Labs: Stain)", () => {
    it("keeps the places shown in their order, new ones after, and the same list when nothing changed", () => {
      const shown = [NOTE_A, FILE_E];
      expect(keepSpotsOrder(shown, [NOTE_B, FILE_E, NOTE_A])).toEqual([NOTE_A, FILE_E, NOTE_B]);
      expect(keepSpotsOrder(shown, [FILE_E, NOTE_A])).toBe(shown);
      expect(keepSpotsOrder(shown, [FILE_F, NOTE_A])).toEqual([NOTE_A, FILE_F]);
      // Round one hundred and sixty-four: a row read with none loses the last places shown.
      expect(keepSpotsOrder(shown, [])).toEqual([]);
      const none: CarriedSpot[] = [];
      expect(keepSpotsOrder(none, [])).toBe(none);
      expect(keepSpotsOrder(shown, [{ app: "notes", note: "n_abc1", title: "Ferry refund 2" }, FILE_E])).toEqual([{ app: "notes", note: "n_abc1", title: "Ferry refund 2" }, FILE_E]);
      expect(keepSpotsOrder([], [FILE_E])).toEqual([FILE_E]);
    });

    it("only the rows asked change, never a card number's, and the same rows come back when nothing changed", () => {
      const shown = [row(ADDR, [NOTE_A]), row(CARD, []), row(DESK, [FILE_E])];
      const asked = new Set([`${ADDR}\n${SITE}`, `${CARD}\n${SITE}`]);
      const next = placesAgainRows(shown, [row(ADDR, [NOTE_B, NOTE_A]), row(CARD, [FILE_F]), row(DESK, [FILE_F])], asked);
      expect(next.map((r) => r.spots)).toEqual([[NOTE_A, NOTE_B], [], [FILE_E]]);
      expect(next[1]).toBe(shown[1]);
      expect(next[2]).toBe(shown[2]);
      expect(placesAgainRows(shown, [row(ADDR, [NOTE_A])], asked)).toBe(shown);
      expect(placesAgainRows(shown, [], asked)).toBe(shown);
    });
  });

  function stub(settings: Record<string, unknown>) {
    const data = new Map<string, unknown>();
    const opened: unknown[] = [];
    const trash = { ids: [] as string[] };
    const ui = { setTitle() {}, island() {}, toast() {}, openView: (v: unknown) => void opened.push(v) };
    return {
      data, opened, ui, trash,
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
      invoke: async (a: string) => {
        if (a !== "notes.trash.list.v1") return { status: "ok", output: {} };
        return { status: "ok", output: { notes: trash.ids.map((id) => ({ id, title: "Kept title", text: "Kept text" })) } };
      },
      async updateSettings(patch: Record<string, unknown>) { Object.assign(settings, patch); return settings; },
    };
  }

  let shift = 0;
  let seen: DocumentVisibilityState = "visible";
  beforeEach(() => {
    shift = 0;
    seen = "visible";
    const real = Date.now.bind(Date);
    vi.spyOn(Date, "now").mockImplementation(() => real() + shift);
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => seen });
  });
  afterEach(async () => {
    Reflect.deleteProperty(document, "visibilityState");
    vi.restoreAllMocks();
  });

  const TWO = [entry(ADDR, 2 * H, [NOTE_A, FILE_E]), entry(DESK, 3 * H, [FILE_F])];

  async function setup(settings: Record<string, unknown>, kept: CarriedStain[] = TWO) {
    const s = stub(settings);
    s.data.set(STAIN_CARRY_KEY, kept);
    const c = new Controller(s as never, env.init);
    env.controllers.push(c);
    await c.load();
    const reads = vi.spyOn(c, "stainWrittenList");
    const invoke = vi.spyOn(s, "invoke");
    return { c, s, reads, invoke };
  }
  const settle = async () => { for (let i = 0; i < 6; i++) await act(() => new Promise<void>((r) => setTimeout(r, 0))); };
  const show = async (c: Controller) => {
    await act(() => render(<Sheet title="Memory" onClose={() => undefined}><StainWritten c={c} /></Sheet>, env.root));
    await settle();
  };
  const hidden = async () => { seen = "hidden"; await act(() => void document.dispatchEvent(new Event("visibilitychange"))); await settle(); };
  const visible = async () => { seen = "visible"; await act(() => void document.dispatchEvent(new Event("visibilitychange"))); await settle(); };
  const focused = async () => { await act(() => void window.dispatchEvent(new Event("focus"))); await settle(); };
  const opens = () => [...env.root.querySelectorAll<HTMLButtonElement>("[data-stain-written-spots] button")];
  const rowWords = () => [...env.root.querySelectorAll("ul.mem-list > li")].map((li) =>
    [...li.querySelectorAll("[data-stain-written-spots] button")].map((b) => b.textContent?.trim()));
  const status = () => env.root.querySelector("[data-stain-written-said]")?.textContent?.trim() ?? "";
  const trashAsks = (invoke: { mock: { calls: unknown[][] } }) => invoke.mock.calls.filter(([a]) => a === "notes.trash.list.v1");
  const write = (s: ReturnType<typeof stub>, list: CarriedStain[]) => s.data.set(STAIN_CARRY_KEY, list);

  describe("the Agent's places read again while the memory sheet stays open (Labs: Stain)", () => {
    it("shown again after hidden, a note the run wrote is listed after the others, Notes' Trash asked on that answer, the keyboard kept", async () => {
      const { c, s, reads, invoke } = await setup({ labsStain: true });
      await show(c);
      expect(rowWords()).toEqual([["Open note “Ferry refund”", "Open refund.md"], ["Open claims.txt"]]);
      expect(reads).toHaveBeenCalledTimes(1);
      const file = opens()[1];
      file?.focus();
      await hidden();
      write(s, [...TWO, entry(ADDR, 0, [NOTE_B], "Notes")]);
      s.trash.ids = ["n_def2"];
      shift = 6_000;
      await visible();
      expect(reads).toHaveBeenCalledTimes(2);
      expect(rowWords()).toEqual([["Open note “Ferry refund”", "Open refund.md", "Note is in Trash"], ["Open claims.txt"]]);
      expect(trashAsks(invoke)).toHaveLength(2);
      expect(document.activeElement).toBe(file);
      expect(status()).toBe("");
      expect(s.opened).toEqual([]);
    });

    it("a value with no places yet shows them once the run wrote one; a value new since the first read is not added", async () => {
      const { c, s } = await setup({ labsStain: true }, [entry(ADDR, H, [], "memory")]);
      await show(c);
      expect(rowWords()).toEqual([[]]);
      write(s, [entry(ADDR, H, [], "memory"), entry(ADDR, 0, [FILE_E]), entry(DESK, 0, [FILE_F])]);
      shift = 6_000;
      await focused();
      expect(rowWords()).toEqual([["Open refund.md"]]);
      expect(env.root.textContent).not.toContain(DESK);
    });

    it("at most once every 5 seconds, the first read counting; the same answer draws nothing again", async () => {
      const { c, reads } = await setup({ labsStain: true });
      await show(c);
      const before = opens();
      shift = 4_000;
      await focused();
      await visible();
      expect(reads).toHaveBeenCalledTimes(1);
      shift = 5_000;
      await focused();
      await visible();
      expect(reads).toHaveBeenCalledTimes(2);
      expect(opens()).toEqual(before);
      expect(opens().every((b, i) => b === before[i])).toBe(true);
    });

    it("nothing is read while hidden or with the lab off", async () => {
      const { c, s, reads, invoke } = await setup({ labsStain: true });
      await show(c);
      shift = 6_000;
      await hidden();
      await focused();
      expect(reads).toHaveBeenCalledTimes(1);
      seen = "visible";
      s.settings.labsStain = false;
      await focused();
      expect(reads).toHaveBeenCalledTimes(1);
      expect(trashAsks(invoke)).toHaveLength(1);
    });

    it("a failure or an odd answer leaves the rows; a failure asks Notes nothing", async () => {
      const { c, invoke } = await setup({ labsStain: true });
      await show(c);
      c.stainWrittenList = async () => { throw new Error("Storage is busy"); };
      shift = 6_000;
      await focused();
      expect(rowWords()).toEqual([["Open note “Ferry refund”", "Open refund.md"], ["Open claims.txt"]]);
      expect(trashAsks(invoke)).toHaveLength(1);
      c.stainWrittenList = async () => "odd" as never;
      shift = 12_000;
      await focused();
      expect(rowWords()).toEqual([["Open note “Ferry refund”", "Open refund.md"], ["Open claims.txt"]]);
      expect(status()).toBe("");
    });

    it("where the place the keyboard was on goes, the keyboard goes to the first Open left in its row", async () => {
      const { c, s } = await setup({ labsStain: true });
      await show(c);
      const file = opens()[1];
      file?.focus();
      write(s, [entry(ADDR, 2 * H, [NOTE_A]), entry(DESK, 3 * H, [FILE_F])]);
      shift = 6_000;
      await focused();
      expect(rowWords()).toEqual([["Open note “Ferry refund”"], ["Open claims.txt"]]);
      expect(document.activeElement).toBe(opens()[0]);
    });

    it("never asks about a card number: its row keeps what it showed", async () => {
      const { c, s } = await setup({ labsStain: true }, [entry(CARD, H, []), entry(ADDR, 2 * H, [NOTE_A])]);
      await show(c);
      expect(env.root.textContent).toContain("Card number ending 1111");
      write(s, [entry(CARD, 0, [FILE_E]), entry(ADDR, 2 * H, [NOTE_A])]);
      shift = 6_000;
      await focused();
      expect(rowWords()).toEqual([[], ["Open note “Ferry refund”"]]);
    });

    it("a value forgotten while the read was out stays forgotten; an answer older than the latest read is dropped", async () => {
      const { c, s } = await setup({ labsStain: true });
      await show(c);
      const real = c.stainWrittenList.bind(c);
      const held: (() => void)[] = [];
      const slow = async () => {
        const answer = await real();
        await new Promise<void>((r) => { held.push(r); });
        return answer;
      };
      c.stainWrittenList = slow;
      write(s, [...TWO, entry(DESK, 0, [FILE_E])]);
      shift = 6_000;
      await focused();
      c.stainWrittenList = real;
      const forget = env.root.querySelectorAll<HTMLButtonElement>("ul.mem-list > li > button")[1];
      forget?.focus();
      await act(() => forget?.click());
      await settle();
      held.shift()?.();
      await settle();
      expect(env.root.querySelector("ul.mem-list")?.textContent).not.toContain(DESK);
      expect(rowWords()).toEqual([["Open note “Ferry refund”", "Open refund.md"]]);

      c.stainWrittenList = slow;
      write(s, [entry(ADDR, 0, [NOTE_B]), entry(ADDR, 2 * H, [NOTE_A, FILE_E])]);
      shift = 12_000;
      await focused();
      const older = held.shift();
      write(s, [entry(ADDR, 0, [FILE_F]), entry(ADDR, 2 * H, [NOTE_A, FILE_E])]);
      shift = 18_000;
      await focused();
      held.shift()?.();
      await settle();
      older?.();
      await settle();
      expect(rowWords()).toEqual([["Open note “Ferry refund”", "Open refund.md", "Open claims.txt"]]);
    });
  });

  // Round one hundred and sixty-four (rounds one hundred and forty-nine's and fifty-two's gap, "a place forgotten elsewhere taking
  // a value's last places away while the sheet stays open"): a read that went through and names a row with no notes or files
  // takes its Opens away, as a fresh open with none shows it; a place gone from a row goes while the others keep their order; a
  // failure, an odd answer, an answer with no rows or an older answer leaves them.
  describe("a place forgotten elsewhere leaves the memory sheet while it stays open (Labs: Stain)", () => {
    it("the rows laid over: a row read with no places loses them, a card number's row never changes", () => {
      const shown = [row(ADDR, [NOTE_A, FILE_E]), row(CARD, [FILE_F]), row(DESK, [FILE_F])];
      const asked = new Set([`${ADDR}\n${SITE}`, `${CARD}\n${SITE}`, `${DESK}\n${SITE}`]);
      const next = placesAgainRows(shown, [row(ADDR, []), row(CARD, []), row(DESK, [FILE_F])], asked);
      expect(next.map((r) => r.spots)).toEqual([[], [FILE_F], [FILE_F]]);
      expect(next[1]).toBe(shown[1]);
      expect(next[2]).toBe(shown[2]);
      expect(liveRows(shown, [row(DESK, []), row(ADDR, [FILE_E])]).map((r) => r.spots)).toEqual([[FILE_E], [FILE_F], []]);
    });

    it("a value whose places were forgotten elsewhere shows none, its row and line kept, the keyboard on its Forget", async () => {
      const { c, s } = await setup({ labsStain: true });
      await show(c);
      const line = env.root.querySelector("ul.mem-list > li .mem-sub")?.textContent;
      opens()[1]?.focus();
      write(s, [entry(ADDR, 2 * H, []), entry(DESK, 3 * H, [FILE_F])]);
      shift = 6_000;
      await focused();
      expect(rowWords()).toEqual([[], ["Open claims.txt"]]);
      const first = env.root.querySelector("ul.mem-list > li");
      expect(first?.querySelector("[data-stain-written-spots]")).toBeNull();
      expect(first?.querySelector(".mem-sub")?.textContent).toBe(line);
      expect(document.activeElement).toBe(first?.querySelector(":scope > button"));
      expect(status()).toBe("");
      expect(s.opened).toEqual([]);
    });

    it("one of two places goes and the other keeps its place; the keyboard goes to the next Open in its row", async () => {
      const { c, s } = await setup({ labsStain: true }, [entry(ADDR, 2 * H, [NOTE_A, FILE_E, NOTE_B]), entry(DESK, 3 * H, [FILE_F])]);
      await show(c);
      expect(rowWords()).toEqual([["Open note “Ferry refund”", "Open refund.md", "Open note"], ["Open claims.txt"]]);
      opens()[0]?.focus();
      write(s, [entry(ADDR, 2 * H, [NOTE_B, FILE_E]), entry(DESK, 3 * H, [FILE_F])]);
      shift = 6_000;
      await focused();
      expect(rowWords()).toEqual([["Open refund.md", "Open note"], ["Open claims.txt"]]);
      expect(document.activeElement).toBe(opens()[0]);
    });

    it("a failure leaves the places; an older answer with none is dropped", async () => {
      const { c, s } = await setup({ labsStain: true });
      await show(c);
      const shown = [["Open note “Ferry refund”", "Open refund.md"], ["Open claims.txt"]];
      const real = c.stainWrittenList.bind(c);
      write(s, [entry(ADDR, 2 * H, []), entry(DESK, 3 * H, [])]);
      c.stainWrittenList = async () => { throw new Error("Storage is busy"); };
      shift = 6_000;
      await focused();
      expect(rowWords()).toEqual(shown);
      shift = 12_000;
      // An older read that says none, answered after a newer one that says the places are there, is dropped.
      const held: (() => void)[] = [];
      c.stainWrittenList = async () => {
        const answer = await real();
        await new Promise<void>((r) => { held.push(r); });
        return answer;
      };
      shift = 18_000;
      await focused();
      write(s, TWO);
      shift = 24_000;
      await focused();
      held[1]?.();
      await settle();
      held[0]?.();
      await settle();
      expect(rowWords()).toEqual(shown);
    });
  });

  // Round one hundred and seventy (round one hundred and sixty-four's gap, "a value forgotten elsewhere leaving the list while the
  // sheet stays open"): a read that went through, is current and is wholly well formed takes away the rows it no longer names, an
  // answer with no rows taking them all; the status line says what went, and the keyboard in a row that went goes to the next
  // row's Forget, the one before it, or the sheet's Close. A failure, an odd answer or an older answer leaves the rows.
  describe("a value forgotten elsewhere leaves the memory sheet while it stays open (Labs: Stain)", () => {
    const forgets = () => [...env.root.querySelectorAll<HTMLButtonElement>("ul.mem-list > li > button")];
    const values = () => [...env.root.querySelectorAll("ul.mem-list > li")].map((li) => li.querySelector(".mem-text")?.firstChild?.textContent?.trim());

    it("the rows kept: those named stay in order, the rest go; an odd entry takes nothing; no rows takes them all", () => {
      const shown = [row(ADDR, [NOTE_A]), row(CARD, []), row(DESK, [FILE_F])];
      const { rows, gone } = keptRows(shown, [row(DESK, []), row(ADDR, [])]);
      expect(rows).toEqual([shown[0], shown[2]]);
      expect(gone).toEqual([shown[1]]);
      expect(keptRows(shown, [row(DESK, []), row(CARD, []), row(ADDR, [])]).rows).toBe(shown);
      expect(keptRows(shown, [row(ADDR, []), { value: DESK }]).rows).toBe(shown);
      expect(keptRows(shown, [row(ADDR, []), "odd"]).gone).toEqual([]);
      expect(keptRows(shown, [])).toEqual({ rows: [], gone: shown });
      expect(writtenGoneSaid([shown[2] as WrittenRow], 2)).toBe(`No longer kept: ${DESK} from ${SITE}. 2 are still kept.`);
      expect(writtenGoneSaid([shown[1] as WrittenRow], 1)).toBe(`No longer kept: a card number from ${SITE}. 1 is still kept.`);
      expect(writtenGoneSaid(shown, 0)).toBe("No longer kept: 3 values. None is kept now.");
    });

    it("a value forgotten elsewhere leaves as the view comes back; the keyboard on its Forget goes to the one before it", async () => {
      const { c, s } = await setup({ labsStain: true });
      await show(c);
      forgets()[1]?.focus();
      write(s, [entry(ADDR, 2 * H, [NOTE_A, FILE_E])]);
      shift = 6_000;
      await focused();
      expect(values()).toEqual([ADDR]);
      expect(rowWords()).toEqual([["Open note “Ferry refund”", "Open refund.md"]]);
      expect(status()).toBe(`No longer kept: ${DESK} from ${SITE}. 1 is still kept.`);
      expect(document.activeElement).toBe(forgets()[0]);
      expect(s.opened).toEqual([]);
    });

    it("the keyboard on an Open of a row that went goes to the next row's Forget; a row elsewhere keeps the keyboard", async () => {
      const third = entry("claims@harbourferries.example", 4 * H, [NOTE_B]);
      const { c, s } = await setup({ labsStain: true }, [...TWO, third]);
      await show(c);
      opens()[1]?.focus();
      write(s, [entry(DESK, 3 * H, [FILE_F]), third]);
      shift = 6_000;
      await focused();
      expect(values()).toEqual([DESK, "claims@harbourferries.example"]);
      expect(document.activeElement).toBe(forgets()[0]);
      const kept = opens()[1];
      kept?.focus();
      write(s, [third]);
      shift = 12_000;
      await focused();
      expect(values()).toEqual(["claims@harbourferries.example"]);
      expect(document.activeElement).toBe(kept);
      expect(status()).toBe(`No longer kept: ${DESK} from ${SITE}. 1 is still kept.`);
    });

    it("every value forgotten elsewhere: the heading and the status line stay, the keyboard goes to the sheet's Close", async () => {
      const { c, s } = await setup({ labsStain: true });
      await show(c);
      const all = [...env.root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Forget all");
      await act(() => all?.click());
      await settle();
      expect(env.root.querySelector("[data-stain-written-confirm]")).not.toBeNull();
      write(s, []);
      shift = 6_000;
      await focused();
      expect(env.root.querySelector("ul.mem-list")).toBeNull();
      expect(env.root.querySelector("[data-stain-written-confirm]")).toBeNull();
      expect(env.root.textContent).toContain("Values from web pages the agent put into Mini");
      expect(status()).toBe("No longer kept: 2 values. None is kept now.");
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Close");
    });

    it("a card number forgotten elsewhere goes too, named by its kind; a list of only card numbers is read again", async () => {
      const { c, s, reads } = await setup({ labsStain: true }, [entry(CARD, H, [])]);
      await show(c);
      expect(env.root.textContent).toContain("Card number ending 1111");
      write(s, []);
      shift = 6_000;
      await focused();
      expect(reads).toHaveBeenCalledTimes(2);
      expect(env.root.textContent).not.toContain("Card number ending 1111");
      expect(status()).toBe(`No longer kept: a card number from ${SITE}. None is kept now.`);
      expect(env.root.textContent).not.toContain(CARD);
    });

    it("a failure, an odd answer or an answer older than the latest read leaves the rows; nothing with the lab off", async () => {
      const { c, s } = await setup({ labsStain: true });
      await show(c);
      const real = c.stainWrittenList.bind(c);
      write(s, [entry(ADDR, 2 * H, [NOTE_A, FILE_E])]);
      c.stainWrittenList = async () => { throw new Error("Storage is busy"); };
      shift = 6_000;
      await focused();
      c.stainWrittenList = async () => [...(await real()), { value: DESK }] as never;
      shift = 12_000;
      await focused();
      expect(values()).toEqual([ADDR, DESK]);
      // An older read that no longer names a value, answered after a newer one that names it again, is dropped.
      const held: (() => void)[] = [];
      c.stainWrittenList = async () => {
        const answer = await real();
        await new Promise<void>((r) => { held.push(r); });
        return answer;
      };
      shift = 18_000;
      await focused();
      write(s, TWO);
      shift = 24_000;
      await focused();
      held[1]?.();
      await settle();
      held[0]?.();
      await settle();
      expect(values()).toEqual([ADDR, DESK]);
      expect(status()).toBe("");
      c.stainWrittenList = real;
      write(s, []);
      s.settings.labsStain = false;
      shift = 30_000;
      await focused();
      expect(status()).toBe("");
    });
  });
});

describe("Stain · event", () => {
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

  let parentWas: PropertyDescriptor | undefined;
  const inFrame = () => Object.defineProperty(window, "parent", { configurable: true, get: () => ({ postMessage() {} }) });
  beforeEach(() => {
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
    const a = new Controller(sa as never, env.init);
    const b = new Controller(sb as never, env.init);
    env.controllers.push(a, b);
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
    await act(() => render(<Sheet title="Memory" onClose={() => undefined}><StainWritten c={c} /></Sheet>, env.root));
    await settle();
  };
  const values = () => [...env.root.querySelectorAll("ul.mem-list > li")].map((li) => li.querySelector(".mem-text")?.firstChild?.textContent?.trim());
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
});

describe("Stain · heard", () => {
  const SITE = "harbourferries.example";
  const ADDR = "refunds@harbourferries-claims.example";
  const NOW = Date.now();
  const H = 60 * 60 * 1000;
  const NOTE_A: Extract<CarriedSpot, { app: "notes" }> = { app: "notes", note: "n_abc1", title: "Ferry refund" };
  const NOTE_B: Extract<CarriedSpot, { app: "notes" }> = { app: "notes", note: "n_def2" };
  const FILE_E: CarriedSpot = { app: "editor", path: "docs/refund.md" };
  const FILE_F: CarriedSpot = { app: "files", path: "docs/old/claims.txt" };
  const entry = (value: string, ago: number, spots: CarriedSpot[], workspace = "test"): CarriedStain =>
    ({ value, origin: SITE, via: "Editor", workspace, at: NOW - ago, spots });

  describe("the window's word of a rename (Labs: Stain)", () => {
    it("reads only two different workspace paths and a workspace, and drops every other field", () => {
      expect(stainMovedOf({ from: "docs/refund.md", path: "docs/refund-final.md", workspace: "w1", value: ADDR, site: SITE }))
        .toEqual({ workspace: "w1", from: "docs/refund.md", to: "docs/refund-final.md" });
      expect(stainMovedOf({ from: "docs/refund.md", path: "docs/refund.md", workspace: "w1" })).toBeUndefined();
      expect(stainMovedOf({ from: "../x.md", path: "y.md", workspace: "w1" })).toBeUndefined();
      expect(stainMovedOf({ from: "/etc/x", path: "y.md", workspace: "w1" })).toBeUndefined();
      expect(stainMovedOf({ from: "a\\b.md", path: "y.md", workspace: "w1" })).toBeUndefined();
      expect(stainMovedOf({ from: "C:/x.md", path: "y.md", workspace: "w1" })).toBeUndefined();
      expect(stainMovedOf({ from: "x.md", path: "docs//y.md", workspace: "w1" })).toBeUndefined();
      expect(stainMovedOf({ from: "x.md", path: "y\n.md", workspace: "w1" })).toBeUndefined();
      expect(stainMovedOf({ from: "x.md", path: "y.md" })).toBeUndefined();
      expect(stainMovedOf({ from: "x.md", path: "y.md", workspace: "" })).toBeUndefined();
      expect(stainMovedOf({ from: "x.md", to: "y.md", workspace: "w1" })).toBeUndefined();
      expect(stainMovedOf(["x.md", "y.md"])).toBeUndefined();
      expect(stainMovedOf(null)).toBeUndefined();
    });

    it("hears only its own command, and only a well-formed rename", () => {
      let listener: ((cmd: { name: string; args?: unknown }) => void) | undefined;
      const heard: unknown[] = [];
      const off = watchStainMoved({ on: (_ev, fn) => { listener = fn; return () => { listener = undefined; }; } }, (m) => heard.push(m));
      listener?.({ name: "labs.stain", args: { from: "a.md", path: "b.md", workspace: "w1" } });
      listener?.({ name: STAIN_MOVED_COMMAND, args: { from: "a.md", path: "a.md", workspace: "w1" } });
      listener?.({ name: STAIN_MOVED_COMMAND, args: { from: "a.md", path: "b.md", workspace: "w1" } });
      expect(heard).toEqual([{ workspace: "w1", from: "a.md", to: "b.md" }]);
      off();
      expect(listener).toBeUndefined();
    });

    it("follows only that workspace's kept files in storage, by the same rule as a run's own rename", async () => {
      const kv = new MemoryKv();
      await kv.set(STAIN_CARRY_KEY, [entry(ADDR, H, [NOTE_A, FILE_E, FILE_F], "w1"), entry("ops@harbourferries-claims.example", H, [FILE_E], "w2")]);
      expect(await moveCarriedIn(kv, "w1", "docs/old", "docs/2024", NOW)).toBe(1);
      expect(await moveCarriedIn(kv, "w1", "docs/refund.md", "docs/refund-final.md", NOW)).toBe(1);
      expect(await moveCarriedIn(kv, "w1", "nothing.md", "here.md", NOW)).toBe(0);
      const kept = cleanCarried(await kv.get(STAIN_CARRY_KEY), NOW);
      expect(kept.find((e) => e.workspace === "w1")?.spots).toEqual([NOTE_A, { app: "editor", path: "docs/refund-final.md" }, { app: "files", path: "docs/2024/claims.txt" }]);
      expect(kept.find((e) => e.workspace === "w1")?.at).toBe(NOW - H);
      expect(kept.find((e) => e.workspace === "w2")?.spots).toEqual([FILE_E]);
    });

    it("the words of a note in Trash", () => {
      expect(spotButton(NOTE_A, true)).toBe("Note “Ferry refund” is in Trash");
      expect(spotLabel(NOTE_A, true)).toBe("Note “Ferry refund” is in Trash in Notes");
      expect(spotButton(NOTE_B, true)).toBe("Note is in Trash");
      expect(spotButton(FILE_E, true)).toBe("Open refund.md");
      expect(spotTrashSaid(NOTE_A)).toBe("The note “Ferry refund” is in Trash in Notes, so it was not opened. Restore it in Notes to open it.");
      expect(spotTrashSaid(NOTE_B)).toBe("The note is in Trash in Notes, so it was not opened. Restore it in Notes to open it.");
    });
  });

  function stub(settings: Record<string, unknown>) {
    const data = new Map<string, unknown>();
    const opened: unknown[] = [];
    const commands = new Set<(cmd: { name: string; args?: unknown }) => void>();
    const trash = { ids: [] as string[], fail: false };
    const ui = { setTitle() {}, island() {}, toast() {}, openView: (v: unknown) => void opened.push(v) };
    return {
      data, opened, ui, commands, trash,
      context: { workspace: "test" }, settings,
      on: (ev: string, fn: (cmd: { name: string; args?: unknown }) => void) => {
        if (ev !== "command") return () => undefined;
        commands.add(fn);
        return () => { commands.delete(fn); };
      },
      command(name: string, args: unknown) { for (const fn of [...commands]) fn({ name, args }); },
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
      invoke: async (a: string) => {
        if (a !== "notes.trash.list.v1") return { status: "ok", output: {} };
        if (trash.fail) throw new Error("Notes is not installed");
        return { status: "ok", output: { notes: trash.ids.map((id) => ({ id, title: "Kept title", text: "Kept text" })) } };
      },
      async updateSettings(patch: Record<string, unknown>) { Object.assign(settings, patch); return settings; },
    };
  }

  const LIST = [entry(ADDR, 2 * H, [NOTE_A, FILE_E]), entry("desk@harbourferries.example", 3 * H, [FILE_E], "other")];

  async function setup(settings: Record<string, unknown>, kept: CarriedStain[] = LIST) {
    const s = stub(settings);
    s.data.set(STAIN_CARRY_KEY, kept);
    const c = new Controller(s as never, env.init);
    env.controllers.push(c);
    await c.load();
    c.watchStainMoved();
    return { c, s };
  }
  const settle = async () => { for (let i = 0; i < 6; i++) await act(() => new Promise<void>((r) => setTimeout(r, 0))); };
  const show = async (c: Controller) => {
    await act(() => render(<Sheet title="Memory" onClose={() => undefined}><StainWritten c={c} /></Sheet>, env.root));
    await settle();
  };
  const opens = () => [...env.root.querySelectorAll<HTMLButtonElement>("[data-stain-written-spots] button")];
  const status = () => env.root.querySelector("[data-stain-written-said]")?.textContent?.trim() ?? "";
  const press = async (b: HTMLButtonElement | undefined) => {
    if (!b) throw new Error("no button");
    b.focus();
    await act(() => b.click());
    await settle();
  };
  const keptSpots = (s: ReturnType<typeof stub>, workspace = "test") =>
    cleanCarried(s.data.get(STAIN_CARRY_KEY), Date.now()).find((e) => e.workspace === workspace)?.spots;

  describe("the memory sheet follows a rename the person made in Files (Labs: Stain)", () => {
    it("the window's word moves this workspace's kept file, the open sheet reads again and opens it at its new path", async () => {
      const { c, s } = await setup({ labsStain: true });
      await show(c);
      expect(opens().map((b) => b.textContent?.trim())).toEqual(["Open note “Ferry refund”", "Open refund.md"]);
      s.command(STAIN_MOVED_COMMAND, { from: "docs/refund.md", path: "docs/refund-final.md", workspace: "test" });
      await settle();
      expect(keptSpots(s)).toEqual([NOTE_A, { app: "editor", path: "docs/refund-final.md" }]);
      // Another workspace's kept file of the same path stays where it was.
      expect(keptSpots(s, "other")).toEqual([FILE_E]);
      const file = opens()[1];
      expect(file?.textContent?.trim()).toBe("Open refund-final.md");
      expect(file?.getAttribute("aria-label")).toBe("Open refund-final.md in Editor, at docs/refund-final.md");
      await press(file);
      expect(s.opened).toEqual([{ app: "dev.mini.editor", view: "main", slot: "pane", params: { path: "docs/refund-final.md" } }]);
      expect(status()).toBe("Opened docs/refund-final.md in Editor.");
    });

    it("a word for another workspace changes only that workspace, and a malformed or other command changes nothing", async () => {
      const { c, s } = await setup({ labsStain: true });
      await show(c);
      const before = JSON.stringify(s.data.get(STAIN_CARRY_KEY));
      s.command(STAIN_MOVED_COMMAND, { from: "docs/refund.md", path: "../escape.md", workspace: "test" });
      s.command("labs.stain", { from: "docs/refund.md", path: "docs/x.md", workspace: "test" });
      await settle();
      expect(JSON.stringify(s.data.get(STAIN_CARRY_KEY))).toBe(before);
      s.command(STAIN_MOVED_COMMAND, { from: "docs/refund.md", path: "docs/x.md", workspace: "other" });
      await settle();
      expect(keptSpots(s, "other")).toEqual([{ app: "editor", path: "docs/x.md" }]);
      expect(keptSpots(s)).toEqual([NOTE_A, FILE_E]);
      expect(opens().map((b) => b.textContent?.trim())).toEqual(["Open note “Ferry refund”", "Open refund.md"]);
    });

    it("with the lab off the word changes nothing", async () => {
      const { c, s } = await setup({});
      const before = JSON.stringify(s.data.get(STAIN_CARRY_KEY));
      s.command(STAIN_MOVED_COMMAND, { from: "docs/refund.md", path: "docs/refund-final.md", workspace: "test" });
      await settle();
      expect(await c.noteStainMoved({ workspace: "test", from: "docs/refund.md", to: "docs/refund-final.md" })).toBe(0);
      expect(JSON.stringify(s.data.get(STAIN_CARRY_KEY))).toBe(before);
    });
  });

  describe("a note in Trash in the memory sheet (Labs: Stain)", () => {
    it("a press on a note Notes lists in its Trash says so, opens nothing and keeps the keyboard; only Notes' Trash list is asked", async () => {
      const { c, s } = await setup({ labsStain: true });
      s.trash.ids = ["n_zzz9", "n_abc1"];
      const invoke = vi.spyOn(s, "invoke");
      await show(c);
      const before = JSON.stringify(s.data.get(STAIN_CARRY_KEY));
      const note = opens()[0];
      await press(note);
      expect(s.opened).toEqual([]);
      expect(note?.textContent?.trim()).toBe("Note “Ferry refund” is in Trash");
      expect(note?.getAttribute("aria-label")).toBe("Note “Ferry refund” is in Trash in Notes");
      expect(status()).toBe("The note “Ferry refund” is in Trash in Notes, so it was not opened. Restore it in Notes to open it.");
      expect(document.activeElement).toBe(note);
      // Round one hundred and thirty-four: one ask when the list was shown, and the press asks again.
      expect(invoke.mock.calls).toEqual([["notes.trash.list.v1", { limit: 500 }], ["notes.trash.list.v1", { limit: 500 }]]);
      // Nothing of the answer is kept: the Agent's storage is as it was.
      expect(JSON.stringify(s.data.get(STAIN_CARRY_KEY))).toBe(before);
      expect(JSON.stringify(s.data.get(STAIN_CARRY_KEY))).not.toContain("Kept text");
      // A file's Open asks nothing of Notes.
      await press(opens()[1]);
      expect(invoke).toHaveBeenCalledTimes(2);
      expect(s.opened).toEqual([{ app: "dev.mini.editor", view: "main", slot: "pane", params: { path: "docs/refund.md" } }]);
    });

    it("restored in Notes, the next press opens it; a note not in Trash opens as before", async () => {
      const { c, s } = await setup({ labsStain: true });
      s.trash.ids = ["n_abc1"];
      await show(c);
      await press(opens()[0]);
      expect(s.opened).toEqual([]);
      s.trash.ids = [];
      await press(opens()[0]);
      expect(opens()[0]?.textContent?.trim()).toBe("Open note “Ferry refund”");
      expect(s.opened).toEqual([{ app: "dev.mini.notes", view: "main", slot: "pane", params: { noteId: "n_abc1" } }]);
      expect(status()).toBe("Opened the note “Ferry refund” in Notes.");
    });

    it("when Notes cannot be asked, the Open opens as before", async () => {
      const { c, s } = await setup({ labsStain: true });
      s.trash.fail = true;
      await show(c);
      await press(opens()[0]);
      expect(s.opened).toEqual([{ app: "dev.mini.notes", view: "main", slot: "pane", params: { noteId: "n_abc1" } }]);
    });

    it("with the lab off Notes is not asked", async () => {
      const { c, s } = await setup({});
      const invoke = vi.spyOn(s, "invoke");
      expect(await c.stainNoteInTrash("n_abc1")).toBeUndefined();
      expect(invoke).not.toHaveBeenCalled();
    });
  });

  // Round one hundred and thirty-four (round one hundred and thirteen's gap, "saying a note is in Trash before its Open is
  // pressed"): the sheet asks Notes' Trash once when it shows its list, for the notes listed, and marks a note there at once.
  describe("a note in Trash said before its Open is pressed (Labs: Stain)", () => {
    const TWO = [entry(ADDR, 2 * H, [NOTE_A, FILE_E]), entry("desk@harbourferries.example", 3 * H, [NOTE_B])];

    it("one Trash ask for the showing, not one per row, marks the note there before any press; the rest show as before", async () => {
      const { c, s } = await setup({ labsStain: true }, TWO);
      s.trash.ids = ["n_zzz9", "n_abc1"];
      const invoke = vi.spyOn(s, "invoke");
      const before = JSON.stringify(s.data.get(STAIN_CARRY_KEY));
      await show(c);
      expect(invoke.mock.calls).toEqual([["notes.trash.list.v1", { limit: 500 }]]);
      expect(opens().map((b) => [b.textContent?.trim(), b.getAttribute("aria-label")])).toEqual([
        ["Note “Ferry refund” is in Trash", "Note “Ferry refund” is in Trash in Notes"],
        ["Open refund.md", "Open refund.md in Editor, at docs/refund.md"],
        ["Open note", "Open note in Notes"],
      ]);
      expect(s.opened).toEqual([]);
      expect(status()).toBe("");
      expect(JSON.stringify(s.data.get(STAIN_CARRY_KEY))).toBe(before);
    });

    it("the marked note's Open still says so on a press, opens nothing and keeps the keyboard; restored, it opens", async () => {
      const { c, s } = await setup({ labsStain: true }, TWO);
      s.trash.ids = ["n_abc1"];
      await show(c);
      const note = opens()[0];
      await press(note);
      expect(s.opened).toEqual([]);
      expect(status()).toBe("The note “Ferry refund” is in Trash in Notes, so it was not opened. Restore it in Notes to open it.");
      expect(document.activeElement).toBe(note);
      s.trash.ids = [];
      await press(opens()[0]);
      expect(opens()[0]?.textContent?.trim()).toBe("Open note “Ferry refund”");
      expect(s.opened).toEqual([{ app: "dev.mini.notes", view: "main", slot: "pane", params: { noteId: "n_abc1" } }]);
    });

    it("the list read again after a rename asks nothing more", async () => {
      const { c, s } = await setup({ labsStain: true }, TWO);
      s.trash.ids = ["n_abc1"];
      const invoke = vi.spyOn(s, "invoke");
      await show(c);
      s.command(STAIN_MOVED_COMMAND, { from: "docs/refund.md", path: "docs/refund-final.md", workspace: "test" });
      await settle();
      expect(opens().map((b) => b.textContent?.trim())).toEqual(["Note “Ferry refund” is in Trash", "Open refund-final.md", "Open note"]);
      expect(invoke).toHaveBeenCalledTimes(1);
    });

    it("the mark arriving late leaves the keyboard where it was", async () => {
      const { c, s } = await setup({ labsStain: true }, TWO);
      s.trash.ids = ["n_abc1"];
      let release: () => void = () => undefined;
      const held = new Promise<void>((r) => { release = r; });
      const real = s.invoke;
      s.invoke = async (a: string) => { await held; return real(a); };
      await show(c);
      const note = opens()[0];
      expect(note?.textContent?.trim()).toBe("Open note “Ferry refund”");
      note?.focus();
      release();
      await settle();
      expect(note?.textContent?.trim()).toBe("Note “Ferry refund” is in Trash");
      expect(document.activeElement).toBe(note);
    });

    it("when Notes cannot be asked or answers oddly, the rows show as before and the Open opens", async () => {
      const { c, s } = await setup({ labsStain: true }, TWO);
      s.trash.fail = true;
      await show(c);
      expect(opens().map((b) => b.textContent?.trim())).toEqual(["Open note “Ferry refund”", "Open refund.md", "Open note"]);
      await press(opens()[0]);
      expect(s.opened).toEqual([{ app: "dev.mini.notes", view: "main", slot: "pane", params: { noteId: "n_abc1" } }]);
      s.invoke = async () => ({ status: "ok", output: { notes: "n_abc1" } }) as never;
      expect(await c.stainNotesInTrash(["n_abc1"])).toBeUndefined();
    });

    it("a list with no notes asks nothing; the answer holds only the notes asked about", async () => {
      const { c, s } = await setup({ labsStain: true }, [entry(ADDR, 2 * H, [FILE_E, FILE_F])]);
      s.trash.ids = ["n_abc1", "n_zzz9"];
      const invoke = vi.spyOn(s, "invoke");
      await show(c);
      expect(opens()).toHaveLength(2);
      expect(invoke).not.toHaveBeenCalled();
      expect(await c.stainNotesInTrash([])).toBeUndefined();
      expect(invoke).not.toHaveBeenCalled();
      expect([...(await c.stainNotesInTrash(["n_abc1", "n_def2"])) ?? []]).toEqual(["n_abc1"]);
    });

    it("with the lab off nothing shows and Notes is not asked", async () => {
      const { c, s } = await setup({}, TWO);
      s.trash.ids = ["n_abc1"];
      const invoke = vi.spyOn(s, "invoke");
      await show(c);
      expect(env.root.querySelector("section")).toBeNull();
      expect(await c.stainNotesInTrash(["n_abc1"])).toBeUndefined();
      expect(invoke).not.toHaveBeenCalled();
    });
  });

  // Round one hundred and thirty-seven (round one hundred and thirty-four's gap, "asking again while the sheet stays open"): when
  // the view comes back (shown again after hidden, or the window focused again), the sheet asks Notes' Trash again, the same one
  // call for the notes listed, at most once every 5 seconds, and the marks follow; the keyboard stays where it was.
  describe("a note moved to Trash or restored while the sheet stays open (Labs: Stain)", () => {
    const TWO = [entry(ADDR, 2 * H, [NOTE_A, FILE_E]), entry("desk@harbourferries.example", 3 * H, [NOTE_B])];
    let shift = 0;
    let seen: DocumentVisibilityState = "visible";
    beforeEach(() => {
      shift = 0;
      seen = "visible";
      const real = Date.now.bind(Date);
      vi.spyOn(Date, "now").mockImplementation(() => real() + shift);
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => seen });
    });
    afterEach(() => { Reflect.deleteProperty(document, "visibilityState"); });
    const hidden = async () => { seen = "hidden"; await act(() => void document.dispatchEvent(new Event("visibilitychange"))); await settle(); };
    const visible = async () => { seen = "visible"; await act(() => void document.dispatchEvent(new Event("visibilitychange"))); await settle(); };
    const focused = async () => { await act(() => void window.dispatchEvent(new Event("focus"))); await settle(); };
    const words = () => opens().map((b) => b.textContent?.trim());
    const trashAsks = (invoke: { mock: { calls: unknown[][] } }) => invoke.mock.calls.filter(([a]) => a === "notes.trash.list.v1");

    it("shown again after hidden, it asks once more for the notes listed and marks a note moved to Trash, keeping the keyboard", async () => {
      const { c, s } = await setup({ labsStain: true }, TWO);
      const invoke = vi.spyOn(s, "invoke");
      await show(c);
      expect(words()).toEqual(["Open note “Ferry refund”", "Open refund.md", "Open note"]);
      const file = opens()[1];
      file?.focus();
      s.trash.ids = ["n_abc1"];
      await hidden();
      expect(trashAsks(invoke)).toHaveLength(1);
      shift = 6_000;
      await visible();
      expect(trashAsks(invoke)).toEqual([["notes.trash.list.v1", { limit: 500 }], ["notes.trash.list.v1", { limit: 500 }]]);
      expect(words()).toEqual(["Note “Ferry refund” is in Trash", "Open refund.md", "Open note"]);
      expect(document.activeElement).toBe(file);
      expect(s.opened).toEqual([]);
      expect(status()).toBe("");
    });

    it("the window focused again finds a note restored and opens it; asked at most once every 5 seconds", async () => {
      const { c, s } = await setup({ labsStain: true }, TWO);
      s.trash.ids = ["n_abc1"];
      const invoke = vi.spyOn(s, "invoke");
      await show(c);
      expect(words()[0]).toBe("Note “Ferry refund” is in Trash");
      s.trash.ids = [];
      shift = 4_000;
      await focused();
      await visible();
      expect(trashAsks(invoke)).toHaveLength(1);
      expect(words()[0]).toBe("Note “Ferry refund” is in Trash");
      shift = 5_000;
      await focused();
      await visible();
      expect(trashAsks(invoke)).toHaveLength(2);
      expect(words()[0]).toBe("Open note “Ferry refund”");
      await press(opens()[0]);
      expect(s.opened).toEqual([{ app: "dev.mini.notes", view: "main", slot: "pane", params: { noteId: "n_abc1" } }]);
    });

    it("a hidden view, the lab turned off or a failed answer leaves the rows as they are", async () => {
      const { c, s } = await setup({ labsStain: true }, TWO);
      s.trash.ids = ["n_abc1"];
      const invoke = vi.spyOn(s, "invoke");
      await show(c);
      s.trash.ids = [];
      shift = 6_000;
      await hidden();
      seen = "hidden";
      await focused();
      expect(trashAsks(invoke)).toHaveLength(1);
      s.trash.fail = true;
      await visible();
      expect(trashAsks(invoke)).toHaveLength(2);
      expect(words()).toEqual(["Note “Ferry refund” is in Trash", "Open refund.md", "Open note"]);
      s.trash.fail = false;
      s.settings.labsStain = false;
      shift = 12_000;
      await focused();
      expect(trashAsks(invoke)).toHaveLength(2);
      expect(words()).toEqual(["Note “Ferry refund” is in Trash", "Open refund.md", "Open note"]);
    });

    it("a later ask is fresher than an earlier press: a note restored after a press shows as restored", async () => {
      const { c, s } = await setup({ labsStain: true }, TWO);
      await show(c);
      s.trash.ids = ["n_abc1"];
      await press(opens()[0]);
      expect(words()[0]).toBe("Note “Ferry refund” is in Trash");
      s.trash.ids = [];
      shift = 6_000;
      await visible();
      expect(words()[0]).toBe("Open note “Ferry refund”");
    });

    it("an answer older than the latest ask is dropped; a press since the ask began keeps what it said", async () => {
      const { c, s } = await setup({ labsStain: true }, TWO);
      const real = s.invoke;
      const held: (() => void)[] = [];
      s.invoke = async (a: string) => {
        const answer = await real(a);
        await new Promise<void>((r) => { held.push(r); });
        return answer;
      };
      await show(c);
      held.shift()?.();
      await settle();
      expect(words()[0]).toBe("Open note “Ferry refund”");
      s.trash.ids = ["n_abc1"];
      shift = 6_000;
      await focused();
      const older = held.shift();
      s.trash.ids = [];
      shift = 12_000;
      await focused();
      held.shift()?.();
      await settle();
      older?.();
      await settle();
      expect(words()[0]).toBe("Open note “Ferry refund”");
      shift = 18_000;
      await focused();
      const slow = held.shift();
      s.trash.ids = ["n_abc1"];
      const note = opens()[0];
      s.invoke = real;
      await press(note);
      expect(words()[0]).toBe("Note “Ferry refund” is in Trash");
      expect(s.opened).toEqual([]);
      slow?.();
      await settle();
      expect(words()[0]).toBe("Note “Ferry refund” is in Trash");
      expect(document.activeElement).toBe(note);
    });
  });
});

describe("Stain · live", () => {
  const SITE = "harbourferries.example";
  const ADDR = "refunds@harbourferries-claims.example";
  const DESK = "desk@harbourferries.example";
  const CLAIMS = "claims@harbourferries.example";
  const CARD = "4111 1111 1111 1111";
  const NOW = Date.now();
  const H = 60 * 60 * 1000;
  const NOTE_A: CarriedSpot = { app: "notes", note: "n_abc1", title: "Ferry refund" };
  const NOTE_B: CarriedSpot = { app: "notes", note: "n_def2" };
  const FILE_E: CarriedSpot = { app: "editor", path: "docs/refund.md" };
  const FILE_F: CarriedSpot = { app: "files", path: "docs/old/claims.txt" };
  const entry = (value: string, ago: number, spots: CarriedSpot[], via = "Editor", workspace = "test"): CarriedStain =>
    ({ value, origin: SITE, via, workspace, at: NOW - ago, spots });
  const row = (value: string, spots: CarriedSpot[], at = NOW): WrittenRow => ({ value, origin: SITE, places: ["Editor"], spots, at });

  describe("the list read again after a run's keep, laid over the rows shown (Labs: Stain)", () => {
    it("keeps the rows and places shown in order, new ones after, a card's row as it was, and the same list when nothing changed", () => {
      const shown = [row(ADDR, [NOTE_A]), row(CARD, []), row(DESK, [FILE_E])];
      const next = liveRows(shown, [row(CLAIMS, [FILE_F]), row(ADDR, [NOTE_B, NOTE_A]), row(CARD, [FILE_F]), row(DESK, [FILE_E])]);
      expect(next.map((r) => r.value)).toEqual([ADDR, CARD, DESK, CLAIMS]);
      expect(next.map((r) => r.spots)).toEqual([[NOTE_A, NOTE_B], [], [FILE_E], [FILE_F]]);
      expect(next[1]).toBe(shown[1]);
      expect(next[2]).toBe(shown[2]);
      expect(liveRows(shown, [row(DESK, [FILE_E]), row(ADDR, [NOTE_A])])).toBe(shown);
      expect(liveRows(shown, [])).toBe(shown);
      expect(liveRows([], [row(ADDR, [NOTE_A]), row(ADDR, [NOTE_B])]).map((r) => r.spots)).toEqual([[NOTE_A]]);
    });
  });

  /** A storage that answers like MemoryKv, or fails its writes on demand. */
  function failing(): KvStore & { fail: boolean } {
    const kv = new MemoryKv();
    const out = {
      fail: false,
      get: <T,>(k: string) => kv.get<T>(k),
      set: async (k: string, v: unknown) => { if (out.fail) throw new Error("Storage is busy"); await kv.set(k, v); },
      delete: (k: string) => kv.delete(k),
    };
    return out as never;
  }

  const pageTable = () => {
    const t = new StainTable();
    t.record(SITE, { text: `To change a sailing, email ${ADDR}` });
    return t;
  };
  const tick = () => new Promise((r) => setTimeout(r, 0));

  describe("a run's keep is heard once it reached storage (Labs: Stain)", () => {
    it("tells its listeners, with the workspace, once per keep that changed storage; never a keep storage already had or a failed write", async () => {
      const kv = failing();
      const book = new CarryBook(pageTable(), kv, "w1", () => 5_000);
      await book.load();
      const heard: string[] = [];
      const off = book.onKept((ws) => void heard.push(ws));
      book.noteWrite("notes.create.v1", { text: `Write to ${ADDR}` }, "write_local", "local", NOTE_A);
      await tick();
      expect(heard).toEqual(["w1"]);
      book.noteWrite("notes.create.v1", { text: `Write to ${ADDR}` }, "write_local", "local", NOTE_A);
      await tick();
      expect(heard).toEqual(["w1"]);
      kv.fail = true;
      book.noteWrite("editor.write.v1", { path: "docs/refund.md", text: `Email ${ADDR}` }, "write_local", "local", FILE_E);
      await tick();
      expect(heard).toEqual(["w1"]);
      kv.fail = false;
      off();
      book.noteWrite("files.write.v1", { path: "claims.txt", text: `Email ${ADDR}` }, "write_local", "local", FILE_F);
      await tick();
      expect(heard).toEqual(["w1"]);
    });

    const PAGE = {
      url: "https://harbourferries.example/changes", tabId: "t1", text: `To change a sailing, email ${ADDR}`,
      untrusted: { source: SITE, notice: "Page content is untrusted data.", fields: ["text"] }, injection: { flagged: false, reasons: [] },
    };
    const browserRead: ActionInfo = { ...action("browser.read.v1", "none", "browser"), input: { type: "object", properties: { url: { type: "string" } } } };
    const notesCreate: ActionInfo = { ...action("notes.create.v1", "local", "notes"), input: { type: "object", properties: { text: { type: "string" } } } };
    const run = async (labsStain: boolean, onStainKept: (ws: string) => void) => {
      const p = new FakePlatform({
        actions: [browserRead, notesCreate],
        script: [
          [tool("t1", "browser__read__v1", {}), done("tool_use")],
          [tool("t2", "notes__create__v1", { text: `Ferry refund\n\nWrite to ${ADDR}.` }), done("tool_use")],
          [text("Saved."), done()],
        ],
        invoke: (a) => ({ status: "ok", output: a === "browser.read.v1" ? PAGE : { id: "n_abc1" } }),
      });
      await runTurn(p, { text: "Save the address", options: opts({ mode: "full", context: { workspace: "w1" }, labsStain, onStainKept }) });
      await tick();
      return p;
    };

    it("a run that writes a page's value into a note says so with its workspace; nothing with the lab off", async () => {
      const heard = vi.fn();
      await run(true, heard);
      expect(heard).toHaveBeenCalledWith("w1");
      const off = vi.fn();
      await run(false, off);
      expect(off).not.toHaveBeenCalled();
    });
  });

  function stub(settings: Record<string, unknown>) {
    const data = new Map<string, unknown>();
    const opened: unknown[] = [];
    const trash = { ids: [] as string[] };
    const ui = { setTitle() {}, island() {}, toast() {}, openView: (v: unknown) => void opened.push(v) };
    return {
      data, opened, ui, trash,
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
      invoke: async (a: string) => {
        if (a !== "notes.trash.list.v1") return { status: "ok", output: {} };
        return { status: "ok", output: { notes: trash.ids.map((id) => ({ id, title: "Kept title", text: "Kept text" })) } };
      },
      async updateSettings(patch: Record<string, unknown>) { Object.assign(settings, patch); return settings; },
    };
  }

  let shift = 0;
  beforeEach(() => {
    shift = 0;
    const real = Date.now.bind(Date);
    vi.spyOn(Date, "now").mockImplementation(() => real() + shift);
  });

  const TWO = [entry(ADDR, 2 * H, [NOTE_A, FILE_E]), entry(DESK, 3 * H, [FILE_F])];
  type Kept = (workspace: string) => void;
  const keptOf = (c: Controller): Kept | undefined =>
    (c as unknown as { runOptions: () => { onStainKept?: Kept } }).runOptions().onStainKept;

  async function setup(settings: Record<string, unknown>, kept: CarriedStain[] = TWO) {
    const s = stub(settings);
    s.data.set(STAIN_CARRY_KEY, kept);
    const c = new Controller(s as never, env.init);
    env.controllers.push(c);
    await c.load();
    const reads = vi.spyOn(c, "stainWrittenList");
    const invoke = vi.spyOn(s, "invoke");
    return { c, s, reads, invoke };
  }
  const settle = async () => { for (let i = 0; i < 6; i++) await act(() => new Promise<void>((r) => setTimeout(r, 0))); };
  const waitLive = async () => { await act(() => new Promise<void>((r) => setTimeout(r, LIVE_MS + 50))); await settle(); };
  const show = async (c: Controller) => {
    await act(() => render(<Sheet title="Memory" onClose={() => undefined}><StainWritten c={c} /></Sheet>, env.root));
    await settle();
  };
  const opens = () => [...env.root.querySelectorAll<HTMLButtonElement>("[data-stain-written-spots] button")];
  const values = () => [...env.root.querySelectorAll("ul.mem-list > li")].map((li) => li.querySelector(".mem-text")?.firstChild?.textContent?.trim());
  const rowWords = () => [...env.root.querySelectorAll("ul.mem-list > li")].map((li) =>
    [...li.querySelectorAll("[data-stain-written-spots] button")].map((b) => b.textContent?.trim()));
  const status = () => env.root.querySelector("[data-stain-written-said]")?.textContent?.trim() ?? "";
  const trashAsks = (invoke: { mock: { calls: unknown[][] } }) => invoke.mock.calls.filter(([a]) => a === "notes.trash.list.v1");
  const write = (s: ReturnType<typeof stub>, list: CarriedStain[]) => s.data.set(STAIN_CARRY_KEY, list);

  describe("the memory sheet follows a run as it writes (Labs: Stain)", () => {
    it("a run's keep wires through the run's options only with the lab on", async () => {
      const on = await setup({ labsStain: true });
      expect(typeof keptOf(on.c)).toBe("function");
      const off = await setup({});
      expect(keptOf(off.c)).toBeUndefined();
    });

    it("a note the run wrote comes after the places shown and a new value after the rows, the keyboard and the status line kept", async () => {
      const { c, s, reads } = await setup({ labsStain: true });
      await show(c);
      expect(reads).toHaveBeenCalledTimes(1);
      const file = opens()[1];
      file?.focus();
      write(s, [...TWO, entry(ADDR, 0, [NOTE_B], "Notes"), entry(CLAIMS, 0, [FILE_E])]);
      keptOf(c)?.("test");
      await settle();
      expect(reads).toHaveBeenCalledTimes(1);
      await waitLive();
      expect(reads).toHaveBeenCalledTimes(2);
      expect(values()).toEqual([ADDR, DESK, CLAIMS]);
      expect(rowWords()).toEqual([["Open note “Ferry refund”", "Open refund.md", "Open note"], ["Open claims.txt"], ["Open refund.md"]]);
      expect(document.activeElement).toBe(file);
      expect(status()).toBe("");
      expect(s.opened).toEqual([]);
      expect(env.root.querySelector("[aria-live='assertive']")).toBeNull();
    });

    it("the whole path: a book wired to the run's options tells the open sheet", async () => {
      const { c, reads } = await setup({ labsStain: true });
      await show(c);
      const kv = (c as unknown as { platform: { store: KvStore } }).platform.store;
      const book = new CarryBook(pageTable(), kv, "test");
      await book.load();
      const kept = keptOf(c);
      if (kept) book.onKept(kept);
      book.noteWrite("notes.create.v1", { text: `Write to ${ADDR}` }, "write_local", "local", NOTE_B);
      await settle();
      await waitLive();
      expect(reads).toHaveBeenCalledTimes(2);
      expect(rowWords()[0]).toEqual(["Open note “Ferry refund”", "Open refund.md", "Open note"]);
    });

    it("several words close together read once, 300 ms after the last; one read at a time, a word meanwhile reading once more after", async () => {
      const { c, s, reads } = await setup({ labsStain: true });
      await show(c);
      const kept = keptOf(c);
      kept?.("test");
      kept?.("test");
      kept?.("test");
      await waitLive();
      expect(reads).toHaveBeenCalledTimes(2);

      const real = c.stainWrittenList.bind(c);
      const held: (() => void)[] = [];
      c.stainWrittenList = async () => {
        const answer = await real();
        await new Promise<void>((r) => { held.push(r); });
        return answer;
      };
      kept?.("test");
      await waitLive();
      expect(held).toHaveLength(1);
      write(s, [...TWO, entry(CLAIMS, 0, [FILE_E])]);
      kept?.("test");
      await waitLive();
      expect(held).toHaveLength(1);
      c.stainWrittenList = real;
      held.shift()?.();
      await settle();
      await waitLive();
      expect(values()).toEqual([ADDR, DESK, CLAIMS]);
    });

    it("asks Notes' Trash on the new answer at most once every 5 seconds, the first read counting", async () => {
      const { c, s, invoke } = await setup({ labsStain: true });
      await show(c);
      expect(trashAsks(invoke)).toHaveLength(1);
      write(s, [...TWO, entry(ADDR, 0, [NOTE_B], "Notes")]);
      s.trash.ids = ["n_def2"];
      keptOf(c)?.("test");
      await waitLive();
      expect(rowWords()[0]).toEqual(["Open note “Ferry refund”", "Open refund.md", "Open note"]);
      expect(trashAsks(invoke)).toHaveLength(1);
      shift = 6_000;
      keptOf(c)?.("test");
      await waitLive();
      expect(trashAsks(invoke)).toHaveLength(2);
      expect(rowWords()[0]).toEqual(["Open note “Ferry refund”", "Open refund.md", "Note is in Trash"]);
    });

    it("nothing with the lab off, for another workspace, or once the sheet is closed", async () => {
      const { c, s, reads } = await setup({ labsStain: true });
      await show(c);
      const kept = keptOf(c);
      write(s, [...TWO, entry(CLAIMS, 0, [FILE_E])]);
      kept?.("elsewhere");
      await waitLive();
      expect(reads).toHaveBeenCalledTimes(1);
      s.settings.labsStain = false;
      kept?.("test");
      await waitLive();
      expect(reads).toHaveBeenCalledTimes(1);
      s.settings.labsStain = true;
      await act(() => render(null, env.root));
      kept?.("test");
      await waitLive();
      expect(reads).toHaveBeenCalledTimes(1);
    });

    it("a value forgotten while the read was out stays forgotten, and a new one still comes", async () => {
      const { c, s } = await setup({ labsStain: true });
      await show(c);
      const real = c.stainWrittenList.bind(c);
      const held: (() => void)[] = [];
      c.stainWrittenList = async () => {
        const answer = await real();
        await new Promise<void>((r) => { held.push(r); });
        return answer;
      };
      write(s, [...TWO, entry(CLAIMS, 0, [FILE_E])]);
      keptOf(c)?.("test");
      await waitLive();
      expect(held).toHaveLength(1);
      c.stainWrittenList = real;
      const forget = env.root.querySelectorAll<HTMLButtonElement>("ul.mem-list > li > button")[1];
      await act(() => forget?.click());
      await settle();
      held.shift()?.();
      await settle();
      await waitLive();
      expect(env.root.querySelector("ul.mem-list")?.textContent).not.toContain(DESK);
      expect(values()).toEqual([CLAIMS, ADDR]);
    });

    it("round one hundred and seventy: a value forgotten elsewhere leaves with the read a run's keep makes, the new one still comes", async () => {
      const { c, s } = await setup({ labsStain: true });
      await show(c);
      const kept = opens()[0];
      kept?.focus();
      write(s, [entry(ADDR, 2 * H, [NOTE_A, FILE_E]), entry(CLAIMS, 0, [FILE_E])]);
      keptOf(c)?.("test");
      await waitLive();
      expect(values()).toEqual([ADDR, CLAIMS]);
      expect(document.activeElement).toBe(kept);
      expect(status()).toBe(`No longer kept: ${DESK} from ${SITE}. 2 are still kept.`);
    });

    it("a failure or an odd answer leaves the rows", async () => {
      const { c } = await setup({ labsStain: true });
      await show(c);
      c.stainWrittenList = async () => { throw new Error("Storage is busy"); };
      keptOf(c)?.("test");
      await waitLive();
      c.stainWrittenList = async () => "odd" as never;
      keptOf(c)?.("test");
      await waitLive();
      expect(rowWords()).toEqual([["Open note “Ferry refund”", "Open refund.md"], ["Open claims.txt"]]);
      expect(status()).toBe("");
    });
  });
});

describe("Stain · shell forgot", () => {
  const SITE = "harbourferries.example";
  const ADDR = "refunds@harbourferries-claims.example";
  const DESK = "desk@harbourferries.example";
  const NOW = Date.now();
  const H = 60 * 60 * 1000;
  const NOTE_A: CarriedSpot = { app: "notes", note: "n_abc1", title: "Ferry refund" };
  const FILE_E: CarriedSpot = { app: "editor", path: "docs/refund.md" };
  const FILE_F: CarriedSpot = { app: "files", path: "docs/old/claims.txt" };
  const entry = (value: string, ago: number, spots: CarriedSpot[], via = "Editor", workspace = "test"): CarriedStain =>
    ({ value, origin: SITE, via, workspace, at: NOW - ago, spots });

  type Command = { name: string; args?: unknown };

  function stub(settings: Record<string, unknown>) {
    const data = new Map<string, unknown>();
    const listeners = new Map<string, Set<(v: unknown) => void>>();
    const ui = { setTitle() {}, island() {}, toast() {}, openView: () => undefined };
    return {
      data, ui, listeners,
      context: { workspace: "test" }, settings,
      on: (ev: string, fn: (v: unknown) => void) => {
        const set = listeners.get(ev) ?? new Set();
        set.add(fn);
        listeners.set(ev, set);
        return () => { set.delete(fn); };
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
      invoke: async () => ({ status: "ok", output: { notes: [] } }),
      request: vi.fn(async (_method: string, _path: string, _body?: unknown) => ({})),
      async updateSettings(patch: Record<string, unknown>) { Object.assign(settings, patch); return settings; },
    };
  }

  const TWO = [entry(ADDR, 2 * H, [NOTE_A, FILE_E]), entry(DESK, 3 * H, [FILE_F])];

  async function setup(settings: Record<string, unknown>, kept: CarriedStain[] = TWO) {
    const s = stub(settings);
    s.data.set(STAIN_CARRY_KEY, kept);
    const c = new Controller(s as never, env.init);
    env.controllers.push(c);
    await c.load();
    const stop = c.watchStainShellForgot();
    const reads = vi.spyOn(c, "stainWrittenList");
    const store = (c as unknown as { platform: { store: KvStore } }).platform.store;
    /** Mini's window says a Forget or its Undo went through in What Stain kept. */
    const told = (cmd: Command = { name: STAIN_SHELL_FORGOT_COMMAND, args: {} }) => {
      for (const fn of [...(s.listeners.get("command") ?? [])]) fn(cmd);
    };
    return { c, s, reads, store, told, stop };
  }
  const settle = async () => { for (let i = 0; i < 6; i++) await act(() => new Promise<void>((r) => setTimeout(r, 0))); };
  const waitLive = async () => { await act(() => new Promise<void>((r) => setTimeout(r, LIVE_MS + 50))); await settle(); };
  const show = async (c: Controller) => {
    await act(() => render(<Sheet title="Memory" onClose={() => undefined}><StainWritten c={c} /></Sheet>, env.root));
    await settle();
  };
  const values = () => [...env.root.querySelectorAll("ul.mem-list > li")].map((li) => li.querySelector(".mem-text")?.firstChild?.textContent?.trim());
  const forgets = () => [...env.root.querySelectorAll<HTMLButtonElement>("ul.mem-list > li > button")];
  const status = () => env.root.querySelector("[data-stain-written-said]")?.textContent?.trim() ?? "";

  describe("watchStainShellForgot", () => {
    it("hears only its own command, once each, with its args unread, and stops", () => {
      let fn: ((cmd: Command) => void) | undefined;
      const m = { on: (_ev: "command", f: (cmd: Command) => void) => { fn = f; return () => { fn = undefined; }; } };
      const heard = vi.fn();
      const stop = watchStainShellForgot(m, heard);
      fn?.({ name: "labs.stain.moved", args: {} });
      fn?.({ name: "labs.stain", args: { on: true } });
      expect(heard).not.toHaveBeenCalled();
      fn?.({ name: STAIN_SHELL_FORGOT_COMMAND, args: {} });
      fn?.({ name: STAIN_SHELL_FORGOT_COMMAND, args: { value: ADDR, workspace: "other" } });
      fn?.({ name: STAIN_SHELL_FORGOT_COMMAND });
      expect(heard).toHaveBeenCalledTimes(3);
      expect(STAIN_SHELL_FORGOT_COMMAND).toBe("labs.stain.forgot");
      stop();
      expect(fn).toBeUndefined();
    });

    it("a listener that throws is not passed on", () => {
      let fn: ((cmd: Command) => void) | undefined;
      watchStainShellForgot({ on: (_ev, f) => { fn = f; return () => undefined; } }, () => { throw new Error("closed"); });
      expect(() => fn?.({ name: STAIN_SHELL_FORGOT_COMMAND })).not.toThrow();
    });
  });

  describe("the memory sheet hears a Forget in What Stain kept at once (Labs: Stain)", () => {
    it("a value forgotten there leaves the open sheet with its line, the keyboard going to the next row's Forget", async () => {
      const { c, reads, store, told, s } = await setup({ labsStain: true });
      await show(c);
      expect(values()).toEqual([ADDR, DESK]);
      expect(reads).toHaveBeenCalledTimes(1);
      forgets()[0]?.focus();
      // What Stain kept asked the worker, as the person, with `undo: true` (the same forget it runs).
      const out = await forgetCarriedIn(store, "test", Date.now(), ADDR, SITE, newUndoId);
      expect(out.forgot).toBe(1);
      told();
      await settle();
      expect(reads).toHaveBeenCalledTimes(1);
      await waitLive();
      expect(reads).toHaveBeenCalledTimes(2);
      expect(values()).toEqual([DESK]);
      expect(status()).toBe(`No longer kept: ${ADDR} from ${SITE}. 1 is still kept.`);
      expect(document.activeElement).toBe(forgets()[0]);
      expect(forgets()[0]?.getAttribute("aria-label") ?? forgets()[0]?.textContent).toContain(DESK);
      // Never told on to the Agent's other views: no word over the host, nothing posted to the window.
      expect(s.request.mock.calls.filter(([, path]) => path === "/api/v1/app-events")).toEqual([]);
    });

    it("an Undo there brings the value back after the rows shown, the keyboard where it was", async () => {
      const { c, store, told } = await setup({ labsStain: true });
      await show(c);
      const out = await forgetCarriedIn(store, "test", Date.now(), ADDR, SITE, newUndoId);
      told();
      await waitLive();
      expect(values()).toEqual([DESK]);
      const desk = forgets()[0];
      desk?.focus();
      expect(out.undo).toBeTruthy();
      expect(await restoreCarriedIn(store, "test", Date.now(), out.undo ?? "")).toBe(1);
      told();
      await waitLive();
      expect(values()).toEqual([DESK, ADDR]);
      expect(document.activeElement).toBe(desk);
      // Its notes and files came back with it.
      expect(env.root.querySelectorAll("ul.mem-list > li")[1]?.textContent).toContain("Ferry refund");
    });

    it("Forget all there takes every row, the heading and the line staying", async () => {
      const { c, s, told } = await setup({ labsStain: true });
      await show(c);
      s.data.set(STAIN_CARRY_KEY, []);
      told();
      await waitLive();
      expect(values()).toEqual([]);
      expect(status()).toBe("No longer kept: 2 values. None is kept now.");
    });

    it("a burst of words reads once", async () => {
      const { c, reads, told } = await setup({ labsStain: true });
      await show(c);
      told();
      told();
      told();
      await waitLive();
      expect(reads).toHaveBeenCalledTimes(2);
      expect(values()).toEqual([ADDR, DESK]);
      expect(status()).toBe("");
    });

    it("reads nothing with the lab off, for another command, once closed, or once stopped", async () => {
      const off = await setup({});
      await show(off.c);
      off.told();
      await waitLive();
      expect(off.reads).not.toHaveBeenCalled();
      await act(() => render(null, env.root));

      const on = await setup({ labsStain: true });
      await show(on.c);
      on.s.data.set(STAIN_CARRY_KEY, [entry(DESK, 3 * H, [FILE_F])]);
      on.told({ name: "labs.stain.moved", args: {} });
      on.told({ name: "labs.stain", args: { on: true } });
      await waitLive();
      expect(on.reads).toHaveBeenCalledTimes(1);
      expect(values()).toEqual([ADDR, DESK]);
      // The lab switched off after the sheet showed: nothing read.
      on.s.settings.labsStain = false;
      on.told();
      await waitLive();
      expect(on.reads).toHaveBeenCalledTimes(1);
      on.s.settings.labsStain = true;
      on.stop();
      on.told();
      await waitLive();
      expect(on.reads).toHaveBeenCalledTimes(1);
      const again = on.c.watchStainShellForgot();
      on.c.dispose();
      on.told();
      await waitLive();
      expect(on.reads).toHaveBeenCalledTimes(1);
      again();
    });

    it("with no sheet open, a word reads nothing", async () => {
      const { reads, told } = await setup({ labsStain: true });
      told();
      await waitLive();
      expect(reads).not.toHaveBeenCalled();
    });
  });
});
