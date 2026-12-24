// @vitest-environment happy-dom
// Recent is not emptied by quitting Mini: it goes on from the last 5 transcripts Voice keeps anyway. Any request can be taken out of it,
// and out of what is kept, with Undo. In a team's workspace nothing from before is shown, and with keeping off nothing is read.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { setOverlayHold, setOverlayReady } from "@mini/kit";
import { emptyVoiceSession, type VoiceSessionState } from "@mini/sdk/voice-session";
import { COPIED_START, COPIED } from "../src/core/liveBits";
import type { AskResult } from "../src/core/ownCalls";
import { addRecent, dayOf, findRecent, isKeptRow, RECENT_KEY, recentRows, trimRecent, type RecentTranscript } from "../src/core/recent";
import { initial, reduce, type Event } from "../src/core/session";
import { DEFAULTS } from "../src/core/settings";
import type { VoiceSettings } from "../src/core/types";
import { createHost } from "../src/platform/host";
import { SessionProvider, type SessionSource } from "../src/session/provider";
import { HistoryList } from "../src/ui/LiveBits";
import { useRecent } from "../src/ui/useRecent";

const sdk = vi.hoisted(() => ({ context: { workspace: "local:mine" } as { workspace: string }, kv: new Map<string, unknown>(), reads: 0, on: new Map<string, ((e: unknown) => void)[]>() }));
vi.mock("@mini/sdk", () => ({ mini: {
  get context() { return sdk.context; },
  kv: { get: async (k: string) => { sdk.reads++; return sdk.kv.get(k); } },
  on: (n: string, f: (e: unknown) => void) => { const l = sdk.on.get(n) ?? []; l.push(f); sdk.on.set(n, l); return () => { sdk.on.set(n, (sdk.on.get(n) ?? []).filter((x) => x !== f)); }; },
} }));

const must = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("missing"); return v; };
const flush = async (n = 60) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
const kept = (text: string, at: number, botId = ""): RecentTranscript => ({ text, at, botId });
const row = (text: string, at: number) => ({ id: `h${at}`, text, at, agent: "done", reply: "Yes." });

let root: HTMLDivElement | null = null;
const mount = async (node: preact.ComponentChild) => { const el = root ?? document.body.appendChild(document.createElement("div")); root = el; await act(async () => { render(node, el); await flush(); }); return el; };
afterEach(async () => {
  const el = root; if (el) { await act(() => render(null, el)); el.remove(); root = null; }
  document.getElementById("mini-overlay-root")?.remove(); setOverlayHold(null); setOverlayReady(null);
  sdk.kv.clear(); sdk.on.clear(); sdk.reads = 0; sdk.context = { workspace: "local:mine" };
});

describe("the rows", () => {
  it("are the session's own first, then what is kept from before, each once, newest first, five at most", () => {
    const rows = recentRows([row("new", 50), row("next", 40)], [kept("new", 50), kept("next", 40), kept("old", 30), kept("older", 20), kept("oldest", 10), kept("gone", 5)]);
    expect(rows.map((r) => r.text)).toEqual(["new", "next", "old", "older", "oldest"]);
    expect(rows.map((r) => isKeptRow(r.id))).toEqual([false, false, true, true, true]);
    expect(rows[0]?.reply).toBe("Yes.");
  });
});

describe("what is kept, in the list", () => {
  const List = ({ session = [], keeps = true }: { session?: ReturnType<typeof row>[]; keeps?: boolean }) => <p>{useRecent(session, keeps).map((r) => r.text).join(" | ")}</p>;
  it("shows after Mini was started again, and follows a change", async () => {
    sdk.kv.set(RECENT_KEY, [kept("Call Sam", 10)]);
    const el = await mount(<List />);
    expect(el.textContent).toBe("Call Sam");
    sdk.kv.set(RECENT_KEY, [kept("Book it", 20), kept("Call Sam", 10)]);
    await act(async () => { for (const f of sdk.on.get("storage.changed") ?? []) f({ key: RECENT_KEY }); await flush(); });
    expect(el.textContent).toBe("Book it | Call Sam");
  });
  it("is not read or shown with keeping off, and goes from the list when it is turned off", async () => {
    sdk.kv.set(RECENT_KEY, [kept("Call Sam", 10)]);
    const el = await mount(<List />);
    await mount(<List keeps={false} />);
    expect(el.textContent).toBe("");
    const reads = sdk.reads;
    for (const f of sdk.on.get("storage.changed") ?? []) f({ key: RECENT_KEY });
    expect(sdk.reads).toBe(reads);
  });
  it("is never shown in a team's workspace, where somebody else may be signed in by now", async () => {
    sdk.kv.set(RECENT_KEY, [kept("Ask for a raise", 10)]);
    const el = await mount(<List session={[row("said today", 20)]} />);
    sdk.context = { workspace: "ws_team" };
    await act(async () => { for (const f of sdk.on.get("context") ?? []) f(sdk.context); await flush(); });
    expect(el.textContent).toBe("said today");
  });
});

describe("finding something said", () => {
  const NOW = new Date(2026, 11, 24, 12).getTime(), H = 3_600_000;
  const many = (n: number, gap = H) => Array.from({ length: n }, (_, i) => ({ id: `h${n - i}`, text: `Request ${n - i}`, at: NOW - i * gap, agent: "done", reply: i === 5 ? "The café is closed on Monday." : "Done." }));
  const list = (history: ReturnType<typeof many>) => mount(<HistoryList s={{ ...emptyVoiceSession(), history }} call={async () => ({ spoken: true })} pill={() => null} onOpenAgent={() => {}} onCopy={async () => true} />);
  const texts = (el: Element) => [...el.querySelectorAll("li .q")].map((x) => x.textContent);
  const type = async (el: Element, v: string) => { const box = must(el.querySelector<HTMLInputElement>('[aria-label="Find something you said"]')); await act(async () => { box.value = v; box.dispatchEvent(new Event("input", { bubbles: true })); await flush(); }); };

  it("says the day as a person would, on this computer's calendar", () => {
    const at = (d: number, h = 9) => new Date(2026, 11, d, h).getTime();
    expect([dayOf(at(24, 0), NOW), dayOf(at(23, 23), NOW), dayOf(at(21), NOW, "en-GB"), dayOf(at(3), NOW, "en-GB"), dayOf(new Date(2025, 0, 5).getTime(), NOW, "en-GB")]).toEqual(["Today", "Yesterday", "Monday", "3 December", "5 January 2025"]);
  });
  it("looks through what was said and what was answered, whatever the case and the accents", () => {
    const rows = [{ text: "Book the Café", reply: "" }, { text: "Call Sam", reply: "Sam is at the cafe on Monday" }, { text: "Milk", reply: "" }];
    expect(findRecent(rows, "CAFE")).toHaveLength(2);
    expect(findRecent(rows, "monday sam")).toEqual([rows[1]]);
    expect(findRecent(rows, "  ")).toHaveLength(3);
  });
  it("offers a box only when there is more than fits, shows the first ones, and all of them on a press", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    try {
      const el = await list(many(8));
      expect(el.querySelector(".hist-find")).toBeNull();
      expect(el.querySelector(".hist-day")).toBeNull();
      await list(many(20));
      expect(texts(el)).toHaveLength(8);
      await act(async () => { must([...el.querySelectorAll("button")].find((b) => b.textContent === "Show 12 more")).click(); await flush(); });
      expect(texts(el)).toHaveLength(20);
      expect([...el.querySelectorAll(".hist-day")].map((x) => x.textContent)).toEqual(["Today", "Yesterday"]);
    } finally { vi.useRealTimers(); }
  });
  it("finds a request by its answer, says when there is none, and Escape shows the list again", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    try {
      const el = await list(many(20));
      await type(el, "cafe");
      expect(texts(el)).toEqual(["Request 15"]);
      expect(el.querySelector(".hist-day")?.textContent).toBe("Today");
      await type(el, "zebra");
      expect(el.textContent).toContain("Nothing here has “zebra”.");
      const box = must(el.querySelector<HTMLInputElement>("input"));
      await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await flush(); });
      expect(texts(el)).toHaveLength(8);
    } finally { vi.useRealTimers(); }
  });
  it("keeps as many as the person chose, and lets the older ones go when they choose fewer", async () => {
    let list: RecentTranscript[] = [];
    for (let i = 1; i <= 25; i++) list = addRecent(list, kept(`r${i}`, i), 20);
    expect([list.length, list[0]?.text, list.at(-1)?.text]).toEqual([20, "r25", "r6"]);
    const data = new Map<string, unknown>([[RECENT_KEY, list]]);
    await trimRecent({ get: async (k: string) => data.get(k) as never, set: async (k, v) => { data.set(k, v); }, delete: async () => {} }, 5);
    expect((data.get(RECENT_KEY) as RecentTranscript[]).map((e) => e.text)).toEqual(["r25", "r24", "r23", "r22", "r21"]);
  });
});

describe("taking one out", () => {
  function rig(o: { settings?: Partial<VoiceSettings>; fail?: () => boolean } = {}) {
    const data = new Map<string, unknown>();
    const settings: VoiceSettings = { ...DEFAULTS, ...o.settings };
    const kv = {
      get: async (k: string) => data.get(k),
      set: async (k: string, v: unknown) => { if (o.fail?.()) throw new Error("storage is busy"); data.set(k, v); },
      delete: async (k: string) => { if (o.fail?.()) throw new Error("storage is busy"); data.delete(k); },
    };
    const host = createHost({ kv } as unknown as Mini, () => settings);
    const subs = new Set<() => void>();
    const ctl = { s: initial(), heardAt: 0, choice: { engine: "server", label: "x" }, speaking: false, levelSink: null, face: "off", subscribe: (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; } };
    let onCall: ((n: string, a: unknown, from: { appId: string }) => unknown) | undefined;
    const published: VoiceSessionState[] = [];
    new SessionProvider({
      ctl: ctl as unknown as SessionSource, activities: null, settings: () => settings, now: () => 1, shortcut: () => ({ accelerator: "", supported: true, registered: false }),
      kept: { forget: host.forgetOne, putBack: host.putBackOne },
      provide: (_l, x) => { onCall = x.onCall; return { publish(d) { published.push(d as VoiceSessionState); }, signal() {}, close() {} }; },
    });
    const dispatch = (e: Event) => { ctl.s = reduce(ctl.s, e); for (const f of subs) f(); };
    const say = (text: string, at: number, keep = true) => { ctl.heardAt = at; dispatch({ type: "open", source: "t" }); dispatch({ type: "listening", engine: "server", mode: "toggle" }); dispatch({ type: "heard", text }); if (keep) host.platform.remember?.({ text, at, botId: "" }); };
    return { data, settings, host, dispatch, say, call: async (n: string, a?: unknown) => must(onCall)(n, a ?? null, { appId: "dev.mini.voice" }), rows: () => (published.at(-1)?.history ?? []).map((h) => h.text), stored: () => (data.get(RECENT_KEY) as RecentTranscript[] | undefined)?.map((e) => e.text) };
  }

  it("sends every presenter the newest five and gives Voice's own view the ones before them, none with keeping off", async () => {
    const r = rig();
    for (let i = 1; i <= 9; i++) r.say(`Request ${i}`, i * 10, false);
    expect(r.rows()).toHaveLength(5);
    const earlier = async () => ((await r.call("earlier")) as { rows: { text: string }[] }).rows.map((x) => x.text);
    expect(await earlier()).toEqual(["Request 4", "Request 3", "Request 2", "Request 1"]);
    r.settings.keepRecent = false;
    expect(await earlier()).toEqual([]);
  });

  it("takes it out of the list and out of what is kept, and Undo puts both back in their place", async () => {
    const r = rig();
    r.say("Call Sam", 10); r.say("Ask for a raise", 20); r.say("Book it", 30);
    await flush();
    expect(await r.call("forget", { id: "h2", at: 20 })).toEqual({ ok: true });
    expect(r.rows()).toEqual(["Book it", "Call Sam"]);
    expect(r.stored()).toEqual(["Book it", "Call Sam"]);
    expect(await r.call("putBack")).toEqual({ ok: true });
    expect(r.rows()).toEqual(["Book it", "Ask for a raise", "Call Sam"]);
    expect(r.stored()).toEqual(["Book it", "Ask for a raise", "Call Sam"]);
    expect(await r.call("putBack")).toEqual({ ok: false }); // once
  });
  it("does not come back while its turn is still under way, in the list or in what is kept", async () => {
    const r = rig();
    r.say("Ask for a raise", 20, false);
    await r.call("forget", { id: "h1", at: 20 });
    r.host.platform.remember?.({ text: "Ask for a raise", at: 20, botId: "" }); // the write that was still to come
    r.dispatch({ type: "answer", text: "Done.", kind: "reply" });
    await flush();
    expect(r.rows()).toEqual([]);
    expect(r.stored()).toBeUndefined();
  });
  it("takes out one from before Mini was started, which the session does not know, and leaves no empty list behind", async () => {
    const r = rig();
    r.data.set(RECENT_KEY, [kept("Call Sam", 10)]);
    expect(await r.call("forget", { id: "kept10", at: 10 })).toEqual({ ok: true });
    expect(r.data.has(RECENT_KEY)).toBe(false);
    await r.call("putBack");
    expect(r.stored()).toEqual(["Call Sam"]);
  });
  it("keeps the row when what is kept could not be changed, and works on the next try", async () => {
    let broken = false;
    const r = rig({ fail: () => broken });
    r.say("Ask for a raise", 20);
    await flush();
    broken = true;
    await expect(r.call("forget", { id: "h1", at: 20 })).rejects.toThrow();
    expect(r.rows()).toEqual(["Ask for a raise"]);
    broken = false;
    expect(await r.call("forget", { id: "h1", at: 20 })).toEqual({ ok: true });
    expect(r.stored()).toBeUndefined();
    expect(await r.call("forget", { id: "h1" })).toEqual({ ok: false });
  });
  it("Undo writes nothing once keeping was turned off", async () => {
    const r = rig();
    r.say("Call Sam", 10);
    await flush();
    await r.call("forget", { id: "h1", at: 10 });
    r.settings.keepRecent = false;
    await r.call("putBack");
    expect(r.rows()).toEqual(["Call Sam"]);
    expect(r.stored()).toBeUndefined();
  });
});

describe("the Recent list", () => {
  const long = "word ".repeat(40);
  const list = (o: { history: VoiceSessionState["history"]; onRemove?: (r: { id: string; at: number }) => Promise<boolean>; onPutBack?: () => Promise<boolean>; onCopy?: (t: string) => Promise<boolean> }) =>
    <HistoryList s={{ ...emptyVoiceSession(), history: o.history }} call={vi.fn() as never} pill={() => null} onOpenAgent={vi.fn()} wordsOf={async () => ""} fix={{ who: "Mini", send: async (): Promise<AskResult> => ({ sent: true }) }} onRemove={o.onRemove} onPutBack={o.onPutBack} onCopy={o.onCopy} empty />;
  const pick = async (el: HTMLElement, text: string, label: string) => {
    await act(async () => { must(el.querySelector<HTMLButtonElement>(`button[aria-label="More for “${text}”"]`)).click(); await flush(); });
    await act(async () => { must([...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.trim() === label)).click(); await flush(); });
  };
  const line = (el: HTMLElement) => [...el.querySelectorAll("li")].map((li) => (li.classList.contains("msg-gone") ? "removed" : li.querySelector(".q")?.textContent));

  it("offers Undo where the row was, also when it was the only one", async () => {
    const onRemove = vi.fn(async () => true), onPutBack = vi.fn(async () => true);
    const history = [row("c", 30), row("b", 20), row("a", 10)];
    const el = await mount(list({ history, onRemove, onPutBack }));
    await pick(el, "b", "Remove from Recent");
    expect(onRemove).toHaveBeenCalledWith(expect.objectContaining({ id: "h20", at: 20 }));
    expect(line(el)).toEqual(["c", "removed", "a"]);
    expect(el.querySelector('[role="status"]')?.textContent).toContain("Removed from Recent");
    await act(async () => { must([...el.querySelectorAll("button")].find((b) => b.textContent === "Undo")).click(); await flush(); });
    expect(onPutBack).toHaveBeenCalledTimes(1);
    expect(line(el)).toEqual(["c", "b", "a"]);
    await act(() => render(null, el));
    await mount(list({ history: [row("a", 10)], onRemove, onPutBack }));
    await pick(el, "a", "Remove from Recent");
    await mount(list({ history: [], onRemove, onPutBack }));
    expect(line(el)).toEqual(["removed"]);
  });
  it("says so and keeps the row when it could not be removed", async () => {
    const el = await mount(list({ history: [row("a", 10)], onRemove: async () => { throw new Error("no"); } }));
    await pick(el, "a", "Remove from Recent");
    expect(line(el)).toEqual(["a"]);
    expect(el.querySelector(".hist-status")?.textContent).toMatch(/could not be removed/);
  });
  it("says that only the start of a long one from before is there, when it is copied or corrected", async () => {
    const onCopy = vi.fn(async () => true);
    const el = await mount(list({ history: [{ id: "kept10", text: long, at: 10, agent: null, reply: "" }, { id: "h5", text: "short", at: 5, agent: null, reply: "" }], onCopy }));
    await pick(el, long, "Copy words");
    expect(el.querySelector(".hist-status")?.textContent).toBe(COPIED_START);
    await pick(el, "short", "Copy words");
    expect(el.querySelector(".hist-status")?.textContent).toBe(COPIED);
    await pick(el, long, "Fix and send again");
    expect(el.textContent).toContain("Voice kept only the start of this");
  });
});
