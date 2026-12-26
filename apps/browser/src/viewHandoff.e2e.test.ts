// End to end: a pop-out window's handoff controller (the shell's real `PopHandoff`), the real SDK in each document of
// the pop-out Browser, and the Browser's real hand-off logic (`viewHandoff.ts`, wired as main.tsx wires it). Documents are
// reloaded mid-move, answers are lost, the shell's store fails, and an older SDK is in the window.
//
// What is faked: the Browser's page layer (`takePageCommitted` moves ownership, or hangs to model a document that dies
// mid-move), the tab list, and app KV (with the host's atomic compareExchange). Each document gets a fresh copy of the
// Browser modules, as a reloaded iframe does.
import { beforeEach, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { createMini, type BridgeEnv, type ViewHandoff } from "@mini/sdk";
import { asHostRead } from "./test-support/hostJson";
import { PopHandoff, type HandoffSnapshot, type HandoffStore } from "../../../ui/shell/src/state/popHandoff";

const ME = "pop_win_2";
const tabs = signal<any>({ tabs: ["a", "b", "c"].map((id) => ({ id, url: `https://${id}.example/` })) });
const owners = signal<Record<string, { instance: string; at: number }>>({});
const pages = signal<any>({});
const kv = new Map<string, unknown>();
const taken: string[] = [];
/** While set, `takePage` never finishes (the document dies before the move completes). */
let hang = false;
const takePage = vi.fn(async (id: string, o?: { txn?: { commit(): Promise<boolean> } }) => {
  if (hang) return new Promise<void>(() => {});
  if (o?.txn && !(await o.txn.commit())) throw new Error("fenced"); // the owner record's exchange decides (pages.ts)
  taken.push(id);
  owners.value = { ...owners.value, [id]: { instance: ME, at: Date.now() } };
  pages.value = { ...pages.value, [id]: { wvId: `wv_${id}` } }; // this view now holds the page
});
const openBrowserView = vi.fn();
/** What the Browser says to the person (main.tsx passes its quiet toast). */
const say = vi.fn();
vi.mock("./pages", () => ({ owners, pages, takePageCommitted: takePage }));
vi.mock("./state", () => ({ tabs, refreshTabs: async () => {} }));
const activate = vi.fn(async (_id: string) => {});
vi.mock("./tabActions", () => ({ activate, openTab: vi.fn(async () => {}), switchableTabs: () => tabs.value.tabs }));
/** While set, app KV fails (storage offline). */
let kvDown = false;
const kvGet = async (k: string) => {
  if (kvDown) throw new Error("storage offline");
  return asHostRead(k === "browser.owners" ? structuredClone(owners.value) : structuredClone(kv.get(k)));
};
vi.mock("./mini", () => ({
  openBrowserView, viewInstance: () => ME,
  mini: {
    kv: { get: kvGet, set: async (k: string, v: unknown) => { if (kvDown) throw new Error("storage offline"); kv.set(k, structuredClone(v)); } },
    // The host's `storage.kv compareExchange` (crates/mini-store: structural equality inside one transaction).
    cap: async (cap: string, op: string, a: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
      if (cap !== "storage.kv" || op !== "compareExchange") throw new Error(`unexpected ${cap}.${op}`);
      if (kvDown) throw new Error("storage offline");
      const current = kv.has(a.key) ? JSON.stringify(asHostRead(kv.get(a.key))) : undefined;
      const expected = a.expected.present ? JSON.stringify(asHostRead(a.expected.value)) : undefined;
      if (current !== expected) return { swapped: false };
      if (a.replacement.present) kv.set(a.key, structuredClone(a.replacement.value)); else kv.delete(a.key);
      return { swapped: true };
    },
  },
}));

const INIT = {
  hostUrl: "http://127.0.0.1:7410", token: "tok_0123456789abcdef", app: { id: "dev.mini.browser", version: "1.0.0" },
  context: { workspace: "local:ws_1" }, theme: "dark", settings: {},
};
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const root = { classList: { toggle() {} } };
/** `instance` holds the tab (a page held here is let go, as the Browser's ownership beat does). */
const own = (id: string, instance: string) => {
  owners.value = { ...owners.value, [id]: { instance, at: Date.now() } };
  if (instance !== ME) { const { [id]: _gone, ...rest } = pages.value; pages.value = rest; }
};
const ownerOfTab = (id: string) => owners.value[id]?.instance;

function memoryStore(): HandoffStore & { saved: HandoffSnapshot | null; failWhen: ((s: HandoffSnapshot) => boolean) | null } {
  const m = {
    saved: null as HandoffSnapshot | null, failWhen: null as ((s: HandoffSnapshot) => boolean) | null,
    load: () => (m.saved ? structuredClone(m.saved) : null),
    save: (s: HandoffSnapshot) => { if (m.failWhen?.(s)) throw new Error("QuotaExceededError"); m.saved = structuredClone(s); },
  };
  return m;
}

/**
 * The pop-out shell's side of one window, as store.ts and AppFrame drive it: `hello` → `begin` → `init`, then `drain`
 * as `view.params` commands; `commandResult` settles; `handoff.done` completes the init's hand-off.
 */
function popWindow(cold: unknown, store = memoryStore()) {
  let h = new PopHandoff(cold, store);
  let live: { close(): void } | undefined;
  /** Commands posted to the current document and not answered: `seq` by command id. */
  let posted = new Map<string, { seq: number; doc: number }>();
  const inits: { params?: unknown; resume?: boolean; handoff?: string }[] = [];
  /** Posts what is queued to the current document (store.ts does it when the frame is ready, or its consumer arrives). */
  let flushLive: (() => void) | undefined;

  /**
   * A new document of the view: a fresh Browser (its modules), the real SDK. `legacy`: an older SDK's hello. `late`: the
   * current SDK, with the Browser's old wiring (its consumer subscribes after the handshake). `receiptOnly`: the current
   * SDK in an app that only listens for `params` (no completion consumer).
   */
  async function load(o: { legacy?: boolean; late?: boolean; receiptOnly?: boolean } = {}) {
    live?.close();
    posted = new Map();
    const ch = new MessageChannel();
    let docNo = 0;
    let started: ReturnType<PopHandoff["begin"]> | undefined;
    const post = (m: Record<string, unknown>) => ch.port2.postMessage({ mini: 1, ...m });
    const flush = () => {
      const { doc, entries } = h.drain();
      for (const e of entries) {
        const id = `cmd${doc}_${e.seq}`;
        posted.set(id, { seq: e.seq, doc });
        post({ type: "command", name: "view.params", id, args: { ...(e.params as object), params: e.params, handoffId: e.id, ...(e.redelivered ? { redelivered: true } : {}) } });
      }
    };
    ch.port2.onmessage = (ev) => {
      const m = ev.data as Record<string, any>;
      if (m.type === "hello") {
        if (started) return; // a repeat of this document's hello
        const capable = !o.legacy && m.handoff === 1 && typeof m.doc === "string";
        started = h.begin(capable);
        docNo = started.doc;
        inits.push({ params: started.params, resume: started.resume, ...(started.handoff ? { handoff: started.handoff } : {}) });
        post({ type: "init", ...INIT, view: { id: "main", instance: ME, slot: "window", params: started.params, resume: started.resume, ...(started.handoff ? { handoff: started.handoff } : {}) } });
        flush();
      } else if (m.type === "commandResult") {
        const p = posted.get(m.re);
        if (!p) return;
        posted.delete(m.re);
        const applied = m.output?.applied;
        h.settle(p.seq, p.doc, applied === true ? "applied" : applied === false ? "failed" : "received");
      } else if (m.type === "handoff.done" && started?.handoff === m.handoff) h.done(m.handoff, m.ok !== false);
      else if (m.type === "handoff.mode" && started) { h.mode(m.complete === true); flush(); }
    };
    const listeners = new Set<(d: unknown, fromParent: boolean) => void>();
    ch.port1.onmessage = (e) => listeners.forEach((cb) => cb(e.data, true));
    const bridge: BridgeEnv = {
      parent: { postMessage: (msg) => ch.port1.postMessage(o.legacy ? { ...(msg as object), doc: undefined, handoff: undefined } : msg) },
      isTop: false, listen(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
    };
    // A reloaded iframe: its old Browser and SDK are gone with it (their pending work never answers).
    live = { close: () => { ch.port1.close(); ch.port2.close(); listeners.clear(); } };
    vi.resetModules();
    const { handleViewParams } = await import("./viewHandoff");
    const mini = createMini({ bridge, fetch: (async () => new Response("{}")) as typeof fetch, root } as never);
    flushLive = flush;
    const consume = (p: Record<string, unknown>, ho: ViewHandoff) => handleViewParams(p, { resume: ho.resume, id: ho.id, redelivered: ho.redelivered, say });
    // As main.tsx wires it: the completion consumer subscribes before the handshake, so the hello advertises it.
    if (!o.legacy && !o.late && !o.receiptOnly) mini.onViewParams(consume);
    await mini.ready();
    if (o.late) mini.onViewParams(consume);
    if (o.receiptOnly) mini.on("params", (p) => { void handleViewParams(p).catch(() => {}); });
    if (o.legacy) {
      // An older Browser on an older SDK: it reads the init params once and ignores `resume`.
      void handleViewParams(mini.view.params as Record<string, unknown>).catch(() => {});
      mini.on("params", (p) => { void handleViewParams(p).catch(() => {}); });
    }
    await tick(20);
    return { doc: () => docNo };
  }

  return {
    load, inits, store,
    get h() { return h; },
    /** The opener hands this window a warm hand-off (`__MINI_SHELL__.popParams`). */
    deliver(params: unknown) {
      const r = h.accept(params);
      return r;
    },
    /** Post what was accepted to the current document now (store.ts does this as soon as it accepted it). */
    postQueued() { flushLive?.(); },
    /** Post what is queued to the current document (store.ts does this at once when the frame is ready). */
    flushNow() {
      const { doc, entries } = h.drain();
      return { doc, entries };
    },
    /** The shell's wait for an answer ran out for every command posted to the current document. */
    timeOutAll() { for (const [id, p] of posted) { posted.delete(id); h.settle(p.seq, p.doc, "unanswered"); } },
    /** The window's shell reloads: a new controller from what it saved. */
    reloadShell() { h = new PopHandoff(cold, store, { reloaded: true }); },
  };
}

beforeEach(() => {
  kv.clear(); taken.length = 0; hang = false; kvDown = false; vi.clearAllMocks();
  owners.value = {}; pages.value = {};
  own("a", "main"); own("b", "main"); own("c", "main");
});

it("does not tell the shell a missing explicit pop-out tab was moved", async () => {
  const before = tabs.peek();
  const url = "https://same-address.fixture.invalid/";
  const other = { id: "b", url };
  const w = popWindow({ tabId: "a", url, moveTab: true, reportMissingMove: true, adoptFrom: "main" });
  tabs.value = { tabs: [other] }; // The original tab closed before the destination document read the list.
  const beforeOwners = owners.peek();
  try {
    await w.load();
    expect(w.inits[0]).toMatchObject({ resume: false, handoff: expect.any(String) });
    expect(w.h.stateApplied).toBe(false);
    expect(kv.has(`browser.handoffs.${ME}`)).toBe(false);
    expect(takePage).not.toHaveBeenCalled();
    expect(tabs.peek().tabs).toEqual([other]);
    expect(owners.peek()).toEqual(beforeOwners);
  } finally { tabs.value = before; }
});

it("asynchronous application: a document that dies before its cold move finished does not lose it", async () => {
  const w = popWindow({ tabId: "a", moveTab: true, adoptFrom: "main" });
  hang = true;
  await w.load();
  expect(w.inits[0]).toMatchObject({ resume: false, handoff: expect.any(String) });
  expect(ownerOfTab("a")).toBe("main"); // the SDK heard it, the move has not happened
  hang = false;
  await w.load(); // iframe reload mid-move
  // Before: the second document resumed (skip one-time effects) and the tab stayed behind. Now it is still owed.
  expect(w.inits[1]).toMatchObject({ resume: false, handoff: w.inits[0].handoff });
  expect(taken).toEqual(["a"]);
  expect(ownerOfTab("a")).toBe(ME);
  expect(w.h.stateApplied).toBe(true); // `handoff.done` came after the move
  await w.load();
  expect(w.inits[2]).toMatchObject({ resume: true });
  expect(taken).toEqual(["a"]); // applied once
});

it("an unanswered warm move (the shell's wait runs out) still reaches the next document after a reload", async () => {
  const w = popWindow(undefined);
  await w.load();
  hang = true;
  expect(w.deliver({ tabId: "b", moveTab: true, adoptFrom: "main" }).ok).toBe(true);
  await w.load(); // re-post: in a live shell store.ts posts at once; here the next load posts it
  w.timeOutAll(); // 15 s or 10 min: no answer is not an answer
  expect(w.h.unanswered).toBe(1);
  hang = false;
  await w.load();
  expect(taken).toEqual(["b"]);
  expect(ownerOfTab("b")).toBe(ME);
  expect(w.h.unanswered).toBe(0);
});

it("storage settlement failure: a move the app already applied is redelivered after a shell reload but not applied again", async () => {
  const w = popWindow(undefined);
  await w.load();
  expect(w.deliver({ tabId: "b", moveTab: true, adoptFrom: "main" }).ok).toBe(true);
  // The save that would record the settlement fails (quota): the store keeps saying the move is in flight.
  w.store.failWhen = (snap) => snap.inflight.length === 0 && snap.state.seq === 2;
  await w.load(); // the move is posted and applied; its settlement cannot be saved
  expect(taken).toEqual(["b"]);
  expect(w.store.saved!.inflight.map((e) => e.seq)).toEqual([2]);
  expect(w.deliver({ url: "https://x.example/" }).ok).toBe(false); // the shell stops taking new hand-offs
  // The person moves the tab back to the main window, then this window's shell reloads.
  own("b", "main");
  w.store.failWhen = null;
  w.reloadShell();
  await w.load();
  // Redelivered (the store said in flight), but the Browser's applied-id ledger says done: it does not take it back,
  // even though the owner matches the move's `adoptFrom` again.
  expect(taken).toEqual(["b"]);
  expect(ownerOfTab("b")).toBe("main");
});

it("a redelivered move whose record was lost is a compare-and-set on the owner: a tab that moved on stays where it went", async () => {
  const w = popWindow(undefined);
  await w.load();
  expect(w.deliver({ tabId: "c", moveTab: true, adoptFrom: "main" }).ok).toBe(true);
  await w.load();
  expect(taken).toEqual(["c"]);
  kv.clear(); // the ledger was lost (app KV unavailable when it was written)
  own("c", "pop_win_9"); // the person moved the tab to another window since
  // The shell's settlement was lost too: hand the same move to a new document.
  w.store.saved!.inflight.push({ seq: 99, id: w.store.saved!.state.id, params: { tabId: "c", moveTab: true, adoptFrom: "main" } });
  w.reloadShell();
  await w.load();
  expect(taken).toEqual(["c"]);
  expect(ownerOfTab("c")).toBe("pop_win_9");
});

it("legacy startup: a warm move before any hello is refused (not accepted, then stripped); a legacy window gets only its cold move", async () => {
  const w = popWindow({ tabId: "a", moveTab: true, adoptFrom: "main" });
  expect(w.deliver({ tabId: "b", moveTab: true, adoptFrom: "main" })).toMatchObject({ ok: false }); // still starting
  expect(w.deliver({ tabId: "c" }).ok).toBe(true); // showing a tab is not a move: queued for after the init
  await w.load({ legacy: true });
  expect(taken).toEqual(["a"]);
  expect(ownerOfTab("b")).toBe("main"); // the refused move left the source owning its tab
  expect(w.deliver({ tabId: "b", moveTab: true, adoptFrom: "main" })).toMatchObject({ ok: false });
});

it("legacy SDK: a warm move is refused, and a reloaded legacy document never re-applies the cold move", async () => {
  const w = popWindow({ tabId: "a", moveTab: true, adoptFrom: "main" });
  await w.load({ legacy: true });
  expect(taken).toEqual(["a"]); // the window's first document gets the cold move
  expect(w.inits[0]).not.toHaveProperty("handoff");
  expect(w.deliver({ tabId: "b", moveTab: true, adoptFrom: "main" })).toMatchObject({ ok: false });
  own("a", "pop_win_9"); // moved on
  await w.load({ legacy: true }); // a tokenless hello: a new document (or a repeat; either way)
  expect(w.inits[1]).toEqual({ params: { tabId: "a" }, resume: true }); // no move keys for a document that ignores `resume`
  expect(taken).toEqual(["a"]);
  expect(ownerOfTab("a")).toBe("pop_win_9");
});

it("a failed apply (the page could not be created) is not counted done: the next document applies it, once", async () => {
  const w = popWindow({ tabId: "a", moveTab: true, adoptFrom: "main" });
  takePage.mockImplementationOnce(async () => { throw new Error("The page could not be created."); });
  await w.load(); // the cold move fails
  expect(w.h.stateApplied).toBe(false);
  expect(ownerOfTab("a")).toBe("main");
  await w.load(); // the next document gets it again under the same id, and applies it
  expect(w.inits.at(-1)).toMatchObject({ resume: false, handoff: w.inits[0].handoff });
  expect(taken).toEqual(["a"]);
  expect(w.h.stateApplied).toBe(true);
  expect(w.deliver({ tabId: "b", moveTab: true, adoptFrom: "main" }).ok).toBe(true);
  takePage.mockImplementationOnce(async () => { throw new Error("The page could not be created."); });
  await w.load(); // a warm move fails: it stays in flight, not folded into the state
  expect(w.h.unanswered).toBe(1);
  expect(ownerOfTab("b")).toBe("main");
  await w.load();
  expect(taken).toEqual(["a", "b"]);
  expect(w.h.unanswered).toBe(0);
  await w.load();
  expect(taken).toEqual(["a", "b"]); // applied once each
});

it("a lost view ledger plus a tab that went back to its source: the redelivered move does not take it back", async () => {
  const w = popWindow(undefined);
  await w.load();
  expect(w.deliver({ tabId: "b", moveTab: true, adoptFrom: "main" }).ok).toBe(true);
  w.store.failWhen = (snap) => snap.inflight.length === 0 && snap.state.seq === 2; // the settlement is not saved
  await w.load();
  expect(taken).toEqual(["b"]);
  kv.delete(`browser.handoffs.${ME}`); // the view's own ledger is gone too
  own("b", "main"); // and the person moved the tab back to the main window
  w.store.failWhen = null;
  w.reloadShell();
  await w.load(); // redelivered: the tab's hand-off record says applied
  expect(taken).toEqual(["b"]);
  expect(ownerOfTab("b")).toBe("main");
});

it("storage loss while applying fails closed: nothing moves, the hand-off stays owed, and applies once storage is back", async () => {
  const w = popWindow(undefined);
  await w.load();
  expect(w.deliver({ tabId: "c", moveTab: true, adoptFrom: "main" }).ok).toBe(true);
  kvDown = true;
  await w.load();
  expect(taken).toEqual([]);
  expect(ownerOfTab("c")).toBe("main");
  expect(w.h.unanswered).toBe(1);
  kvDown = false;
  await w.load();
  expect(taken).toEqual(["c"]);
  expect(w.h.unanswered).toBe(0);
});

it("old listener wiring: a consumer that subscribes after the handshake is negotiated, and moves are taken only from then on", async () => {
  const w = popWindow({ tabId: "a", moveTab: true, adoptFrom: "main" });
  await w.load({ late: true });
  expect(w.inits[0]).not.toHaveProperty("handoff"); // its hello did not claim a consumer it did not have yet
  expect(taken).toEqual(["a"]); // the init still reached the late consumer, once
  expect(w.h.capable).toBe(true); // announced with handoff.mode
  expect(w.deliver({ tabId: "b", moveTab: true, adoptFrom: "main" }).ok).toBe(true);
  w.postQueued();
  await tick(20);
  expect(taken).toEqual(["a", "b"]);
  expect(w.h.unanswered).toBe(0);
  expect(w.h.confirmed).toBe(2);
});

it("an app with only a params listener is receipt-only: a move is refused at intake, a receipt settles only what it can", async () => {
  const w = popWindow(undefined);
  await w.load({ receiptOnly: true });
  expect(w.inits[0]).not.toHaveProperty("handoff");
  expect(w.h.capable).toBe(false);
  expect(w.deliver({ tabId: "b", moveTab: true, adoptFrom: "main" }).ok).toBe(false); // it could never say it applied it
  expect(w.deliver({ tabId: "c" }).ok).toBe(true);
  w.postQueued();
  await tick(20);
  expect(w.h.unanswered).toBe(0); // received: best effort, and no move rides on it
  expect(taken).toEqual([]);
  expect(ownerOfTab("b")).toBe("main");
});

// Reopen closed window (reopenClosedWindow in tabActions.ts): a new pop-out window takes the front tab of the window that
// closed, naming that window (which no longer runs) as `adoptFrom`. The move is the one "Move to new window" uses.
it("a_window_reopened_for_a_tab_nobody_holds_takes_it", async () => {
  delete owners.value.a; owners.value = { ...owners.value }; // the closed window's claim has run out
  const w = popWindow({ tabId: "a", adoptFrom: "pop_win_1", moveTab: true, reportMissingMove: true });
  await w.load();
  expect(w.inits[0]).toMatchObject({ resume: false, handoff: expect.any(String) });
  expect(taken).toEqual(["a"]);
  expect(ownerOfTab("a")).toBe(ME);
  expect(w.h.stateApplied).toBe(true);
  expect(ownerOfTab("b")).toBe("main"); // the others stay where they are
});

it("a_dead_adoptFrom_is_accepted_as_a_holder_that_is_not_running", async () => {
  // Closed a moment ago: its claim on the tab has not run out yet, and it is the window the move names.
  owners.value = { ...owners.value, a: { instance: "pop_win_1", at: Date.now() - 1000 } };
  const w = popWindow({ tabId: "a", adoptFrom: "pop_win_1", moveTab: true, reportMissingMove: true });
  await w.load();
  expect(taken).toEqual(["a"]);
  expect(ownerOfTab("a")).toBe(ME);
  expect(w.h.stateApplied).toBe(true);
});

it("a reopened window does not take a tab another window opened since", async () => {
  // The closed window's tab was moved on to a running window: the reopen finds it held by someone else and leaves it there.
  owners.value = { ...owners.value, a: { instance: "pop_win_3", at: Date.now() } };
  const w = popWindow({ tabId: "a", adoptFrom: "pop_win_1", moveTab: true, reportMissingMove: true });
  await w.load();
  expect(taken).toEqual([]);
  expect(ownerOfTab("a")).toBe("pop_win_3");
});

// A link clicked outside Mini (Raycast, `open mini://open?app=dev.mini.browser&view=main&tab=<id>`): the shell lets only `tab` through,
// and the Browser (core/outsideTab.ts) turns it into the plain `{ tabId }` hand-off, or says why it will not.
it("an_outside_tab_link_activates_the_tab_it_names", async () => {
  const w = popWindow({ tab: "b" });
  await w.load();
  expect(activate).toHaveBeenCalledTimes(1);
  expect(activate).toHaveBeenCalledWith("b");
  expect(say).not.toHaveBeenCalled();
  expect(w.h.stateApplied).toBe(true);
});

it("an_outside_tab_link_for_a_tab_another_window_holds_is_routed_to_that_window", async () => {
  owners.value = { ...owners.value, b: { instance: "pop_win_3", at: Date.now() } };
  const w = popWindow({ tab: "b" });
  await w.load();
  expect(openBrowserView).toHaveBeenCalledWith({ view: "main", params: { tabId: "b", routedTo: "pop_win_3" }, instance: "pop_win_3" });
  expect(taken).toEqual([]);
  expect(ownerOfTab("b")).toBe("pop_win_3");
});

it("the_closed_tab_notice_offers_the_tab_the_person_was_in_before_this_one", async () => {
  const before = tabs.peek();
  // "c" is open now; "a" was in front a minute ago and "b" an hour ago.
  tabs.value = { activeId: "c", tabs: [["a", 60_000], ["b", 3_600_000], ["c", 0]].map(([id, ago]) => ({ id, url: `https://${id}.example/`, lastActive: Date.now() - (ago as number) })) };
  try {
    const w = popWindow({ tab: "t_closed" });
    await w.load();
    expect(say).toHaveBeenCalledTimes(1);
    say.mock.calls[0][1].run();
    expect(activate).toHaveBeenCalledTimes(1);
    expect(activate).toHaveBeenCalledWith("a"); // never the tab that is already open
  } finally { tabs.value = before; }
});

it("an_outside_tab_link_for_a_closed_tab_says_so_and_still_answers_the_hand_off", async () => {
  const w = popWindow({ tab: "t_closed" });
  await w.load();
  expect(say).toHaveBeenCalledTimes(1);
  expect(say).toHaveBeenCalledWith("That tab is closed.", expect.objectContaining({ label: "Go to my last tab" }));
  say.mock.calls[0][1].run(); // the one next step goes to the tab the person was last in
  expect(activate).toHaveBeenCalledTimes(1);
  expect(activate).not.toHaveBeenCalledWith("t_closed");
  expect(w.h.stateApplied).toBe(true); // answered, so the shell does not hand it over again
  await w.load();
  expect(w.inits[1]).toMatchObject({ resume: true });
  expect(say).toHaveBeenCalledTimes(1);
});

it("an_outside_tab_link_on_resume_does_not_say_it_again", async () => {
  const w = popWindow({ tab: "t_closed" });
  await w.load();
  await w.load();
  await w.load();
  expect(w.inits[2]).toMatchObject({ resume: true });
  expect(say).toHaveBeenCalledTimes(1);
});

it("moveTab_and_adoptFrom_sent_beside_tab_do_not_move_anything", async () => {
  const w = popWindow({ tab: "a", moveTab: true, adoptFrom: "main", reportMissingMove: true, url: "https://elsewhere.example/" });
  await w.load();
  expect(taken).toEqual([]);
  expect(ownerOfTab("a")).toBe("main");
  expect(activate).toHaveBeenCalledWith("a");
  expect(openBrowserView).toHaveBeenCalledWith({ view: "main", params: { tabId: "a", routedTo: "main" }, instance: "main" });
});
