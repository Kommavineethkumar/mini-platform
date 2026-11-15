import { describe, expect, it, vi } from "vitest";
import { LEGACY_MOVE_ERROR, MAX_POP_HANDOFFS, OVERFLOW_ERROR, PopHandoff, STARTING_MOVE_ERROR, STORAGE_ERROR, urlPopParams, withoutMove, type HandoffSnapshot, type HandoffStore } from "./popHandoff";

const memory = (): HandoffStore & { saved: HandoffSnapshot | null; fail: boolean } => {
  const m = {
    saved: null as HandoffSnapshot | null,
    fail: false,
    load: () => (m.saved ? JSON.parse(JSON.stringify(m.saved)) : null),
    save: (s: HandoffSnapshot) => { if (m.fail) throw new Error("QuotaExceededError"); m.saved = JSON.parse(JSON.stringify(s)); },
  };
  return m;
};
/** Deterministic handoff ids: h1 (the cold params), h2, … */
const ids = () => { let n = 0; return () => `h${++n}`; };
const params = (d: { entries: { params: unknown }[] }) => d.entries.map((e) => e.params);
const CAP = true, LEGACY = false;

describe("pop-out handoff controller", () => {
  it("resumes a capable document only from a completed state, and keeps handing an uncompleted init to each new one", () => {
    const h = new PopHandoff({ tabId: "cold", moveTab: true }, memory(), { newId: ids() });
    expect(h.begin(CAP)).toEqual({ seq: 1, params: { tabId: "cold", moveTab: true }, resume: false, doc: 1, handoff: "h1" });
    // The document reloads before its app finished the move: the next one must apply it (idempotently), not skip it.
    expect(h.begin(CAP)).toEqual({ seq: 1, params: { tabId: "cold", moveTab: true }, resume: false, doc: 2, handoff: "h1" });
    h.done("nope"); // an id that is not the init's changes nothing
    expect(h.stateApplied).toBe(false);
    h.done("h1");
    expect(h.begin(CAP)).toEqual({ seq: 1, params: { tabId: "cold", moveTab: true }, resume: true, doc: 3 });
  });

  it("folds an event into the state only on an answer, and carries its id", () => {
    const h = new PopHandoff({ tabId: "cold" }, memory(), { newId: ids() });
    h.begin(CAP); h.done("h1");
    expect(h.accept({ tabId: "a" })).toEqual({ ok: true, seq: 2, id: "h2" });
    const d = h.drain();
    expect(d).toEqual({ doc: 1, entries: [{ seq: 2, id: "h2", params: { tabId: "a" } }] });
    h.settle(2, d.doc, "applied");
    expect(h.begin(CAP)).toEqual({ seq: 2, params: { tabId: "a" }, resume: true, doc: 2 });
    expect(h.drain().entries).toEqual([]);
    expect(h.confirmed).toBe(2);
  });

  it("keeps handoffs that arrive while the view loads in order, after the cold init, each posted once per document", () => {
    const h = new PopHandoff({ tabId: "cold" }, memory(), { newId: ids() });
    h.accept({ tabId: "1" }); h.accept({ tabId: "2" }); h.accept({ tabId: "2" });
    expect(h.drain().entries).toEqual([]); // no document has had its init yet
    expect(h.begin(CAP).params).toEqual({ tabId: "cold" });
    expect(h.drain().entries.map((e) => [e.seq, e.id, e.params])).toEqual([[2, "h2", { tabId: "1" }], [3, "h3", { tabId: "2" }], [4, "h4", { tabId: "2" }]]);
    expect(h.drain().entries).toEqual([]);
  });

  it("an unanswered event to a capable document stays in flight and is redelivered to the next document (timeout, then reload)", () => {
    const h = new PopHandoff(undefined, memory(), { newId: ids() });
    const { doc } = h.begin(CAP);
    h.accept({ tabId: "A", moveTab: true });
    h.drain();
    h.settle(2, doc, "unanswered"); // 15 s, 10 min: no answer is not an answer
    expect(h.unanswered).toBe(1);
    expect(h.confirmed).toBe(0);
    // The document reloads: the move is not folded into a resume state the new document would skip.
    expect(h.begin(CAP)).toMatchObject({ params: undefined, resume: false });
    expect(h.drain().entries).toEqual([{ seq: 2, id: "h2", params: { tabId: "A", moveTab: true }, redelivered: true }]);
  });

  it("re-posts events a reloading document never answered, ahead of newer ones; a late answer from it is ignored", () => {
    const h = new PopHandoff({ tabId: "cold" }, memory(), { newId: ids() });
    h.begin(CAP); h.done("h1");
    h.accept({ tabId: "A", moveTab: true });
    const departing = h.drain();
    expect(params(departing)).toEqual([{ tabId: "A", moveTab: true }]);
    h.accept({ tabId: "B", moveTab: true });
    expect(h.begin(CAP)).toEqual({ seq: 1, params: { tabId: "cold" }, resume: true, doc: 2 });
    const next = h.drain();
    expect(next.entries.map((e) => [e.seq, e.redelivered === true])).toEqual([[2, true], [3, false]]);
    h.settle(2, departing.doc, "applied");
    expect(h.unanswered).toBe(2);
    h.settle(2, next.doc, "applied"); h.settle(3, next.doc, "applied");
    expect(h.begin(CAP).params).toEqual({ tabId: "B", moveTab: true });
  });

  it("gives a legacy document at-most-once delivery and never a one-time move twice", () => {
    const h = new PopHandoff({ tabId: "cold", moveTab: true, adoptFrom: "main" }, memory(), { newId: ids() });
    // The very first document of the window gets the cold move, whatever it is.
    expect(h.begin(LEGACY)).toEqual({ seq: 1, params: { tabId: "cold", moveTab: true, adoptFrom: "main" }, resume: false, doc: 1 });
    // A legacy document cannot complete and may repeat `hello` without a token: the next one resumes, without move keys.
    expect(h.begin(LEGACY)).toEqual({ seq: 1, params: { tabId: "cold" }, resume: true, doc: 2 });
    // A warm move into a window whose document is known to be legacy is refused; other handoffs still go through.
    expect(h.accept({ tabId: "x", moveTab: true })).toEqual({ ok: false, error: LEGACY_MOVE_ERROR });
    expect(h.accept({ url: "https://a.example/" }).ok).toBe(true);
    const d = h.drain();
    h.settle(2, d.doc, "unanswered"); // a legacy event is handed out after its wait …
    expect(h.unanswered).toBe(0);
    expect(h.begin(LEGACY).params).toEqual({ url: "https://a.example/" });
    expect(h.drain().entries).toEqual([]); // … and never posted to a legacy document again
  });

  it("refuses a move before any document said hello: it cannot know whether the move could be completed", () => {
    const h = new PopHandoff(undefined, memory(), { newId: ids() });
    expect(h.accept({ tabId: "m", moveTab: true })).toEqual({ ok: false, error: STARTING_MOVE_ERROR });
    expect(h.accept({ tabId: "m", adoptFrom: "main" })).toEqual({ ok: false, error: STARTING_MOVE_ERROR });
    expect(h.accept({ tabId: "show" }).ok).toBe(true); // not a move: accepted, delivered after the init
    h.begin(LEGACY);
    expect(params(h.drain())).toEqual([{ tabId: "show" }]);
    expect(h.accept({ tabId: "m", moveTab: true })).toEqual({ ok: false, error: LEGACY_MOVE_ERROR });
    h.begin(CAP);
    expect(h.accept({ tabId: "m", moveTab: true }).ok).toBe(true);
    expect(withoutMove({ tabId: "t", adoptFrom: "x" })).toEqual({ tabId: "t" });
  });

  it("keeps what the document's hello said across a shell reload, so a move is judged by it before the next hello", () => {
    const store = memory();
    const a = new PopHandoff(undefined, store, { newId: ids() });
    a.begin(CAP);
    const b = new PopHandoff(undefined, store, { newId: ids(), reloaded: true });
    expect(b.capable).toBe(true);
    expect(b.accept({ tabId: "m", moveTab: true }).ok).toBe(true);
    const legacyStore = memory();
    new PopHandoff(undefined, legacyStore, { newId: ids() }).begin(LEGACY);
    expect(new PopHandoff(undefined, legacyStore, { newId: ids(), reloaded: true }).accept({ tabId: "m", moveTab: true })).toEqual({ ok: false, error: LEGACY_MOVE_ERROR });
  });

  it("never posts a move accepted for a capable document to a legacy successor: it waits, in order, for a capable one", () => {
    const h = new PopHandoff(undefined, memory(), { newId: ids() });
    h.begin(CAP);
    expect(h.accept({ tabId: "show-1" }).ok).toBe(true);
    expect(h.accept({ tabId: "m", moveTab: true }).ok).toBe(true);
    expect(h.accept({ tabId: "show-2" }).ok).toBe(true);
    h.begin(LEGACY); // the app was downgraded before anything was posted
    expect(params(h.drain())).toEqual([{ tabId: "show-1" }]); // ahead of the move: delivered (at most once)
    expect(h.drain().entries).toEqual([]); // the move, and what is behind it, wait
    expect(h.pending).toBe(2);
    h.begin(LEGACY);
    expect(h.drain().entries).toEqual([]);
    h.begin(CAP); // updated again: the move is applied, then what came after it
    expect(params(h.drain())).toEqual([{ tabId: "m", moveTab: true }, { tabId: "show-2" }]);
  });

  it("capable-to-legacy reload: an accepted move left unanswered by the capable document is not folded away", () => {
    const store = memory();
    const a = new PopHandoff(undefined, store, { newId: ids() });
    a.begin(CAP);
    expect(a.accept({ tabId: "m", moveTab: true, adoptFrom: "main" }).ok).toBe(true);
    expect(params(a.drain())).toEqual([{ tabId: "m", moveTab: true, adoptFrom: "main" }]); // posted, never answered
    // The document reloads into an older app (same shell) ...
    expect(a.begin(LEGACY)).toMatchObject({ seq: 1, resume: true });
    expect(a.drain().entries).toEqual([]);
    expect(a.unanswered + a.pending).toBe(1);
    // ... and the shell reloads too: the move is still owed, and still not given to the legacy document.
    const b = new PopHandoff(undefined, store, { newId: ids(), reloaded: true });
    b.begin(LEGACY);
    expect(b.drain().entries).toEqual([]);
    b.begin(CAP);
    expect(b.drain().entries).toEqual([{ seq: 2, id: "h2", params: { tabId: "m", moveTab: true, adoptFrom: "main" }, redelivered: true }]);
  });

  it("an uncompleted init move is not given to a legacy document again, and holds back what came after it", () => {
    const h = new PopHandoff({ tabId: "cold", moveTab: true }, memory(), { newId: ids() });
    expect(h.begin(CAP)).toMatchObject({ resume: false, handoff: "h1" }); // the capable document reloads before it finished
    expect(h.begin(LEGACY)).toMatchObject({ params: { tabId: "cold" }, resume: true }); // into an older app: keys withheld
    expect(h.accept({ tabId: "show" }).ok).toBe(true);
    expect(h.drain().entries).toEqual([]);
    expect(h.begin(CAP)).toMatchObject({ params: { tabId: "cold", moveTab: true }, resume: false, handoff: "h1" });
    expect(params(h.drain())).toEqual([{ tabId: "show" }]);
  });

  it("a legacy document's events are at most once across a shell reload too", () => {
    const store = memory();
    const a = new PopHandoff(undefined, store, { newId: ids() });
    a.begin(LEGACY);
    a.accept({ tabId: "show" });
    expect(params(a.drain())).toEqual([{ tabId: "show" }]); // posted, the shell reloads before its wait ran out
    const b = new PopHandoff(undefined, store, { newId: ids(), reloaded: true });
    expect(b.begin(LEGACY).params).toEqual({ tabId: "show" }); // handed out: folded, not posted again
    expect(b.drain().entries).toEqual([]);
  });

  it("a failed init handoff is not overwritten by a later event the same document completes: the next document gets it", () => {
    const store = memory();
    const h = new PopHandoff({ tabId: "cold", moveTab: true, adoptFrom: "main" }, store, { newId: ids() });
    const { doc } = h.begin(CAP);
    h.done("h1", false); // the cold move failed (the page could not be created)
    h.accept({ tabId: "b", moveTab: true, adoptFrom: "main" });
    h.drain();
    h.settle(2, doc, "applied"); // a warm move then succeeded in the same document
    expect(h.stateApplied).toBe(true); // the state moved on ...
    expect(h.unanswered).toBe(1); // ... and the failed cold move is still owed, in flight to the document that failed it
    expect(h.drain().entries).toEqual([]); // not posted to that document again
    // A shell reload in between keeps it too.
    const b = new PopHandoff(undefined, store, { newId: ids(), reloaded: true });
    expect(b.begin(CAP)).toMatchObject({ seq: 2, resume: true });
    expect(b.drain().entries).toEqual([{ seq: 1, id: "h1", params: { tabId: "cold", moveTab: true, adoptFrom: "main" }, redelivered: true }]);
    b.settle(1, 1, "applied");
    expect(b.unanswered).toBe(0);
    expect(b.begin(CAP)).toMatchObject({ seq: 2, params: { tabId: "b", moveTab: true, adoptFrom: "main" }, resume: true });
  });

  it("an init handoff that only looked overtaken (done ok arrives late) is settled, not redelivered", () => {
    const h = new PopHandoff({ tabId: "cold", moveTab: true }, memory(), { newId: ids() });
    const { doc } = h.begin(CAP);
    h.done("h1", false);
    h.accept({ tabId: "b" }); h.drain();
    h.settle(2, doc, "applied");
    expect(h.unanswered).toBe(1);
    h.done("h1", true);
    expect(h.unanswered).toBe(0);
    expect(h.begin(CAP).resume).toBe(true);
    expect(h.drain().entries).toEqual([]);
  });

  it("does not complete an event the app failed: it stays in flight, is not re-posted to that document, and the next one gets it", () => {
    const h = new PopHandoff(undefined, memory(), { newId: ids() });
    const { doc } = h.begin(CAP);
    h.accept({ tabId: "A", moveTab: true });
    h.drain();
    h.settle(2, doc, "failed");
    expect(h.unanswered).toBe(1);
    expect(h.confirmed).toBe(0);
    expect(h.drain().entries).toEqual([]);
    expect(h.begin(CAP)).toMatchObject({ seq: 1, resume: false }); // not folded into the state
    expect(h.drain().entries).toEqual([{ seq: 2, id: "h2", params: { tabId: "A", moveTab: true }, redelivered: true }]);
  });

  it("does not complete an init handoff the app reported failed (handoff.done ok:false)", () => {
    const h = new PopHandoff({ tabId: "cold", moveTab: true }, memory(), { newId: ids() });
    expect(h.begin(CAP)).toMatchObject({ resume: false, handoff: "h1" });
    h.done("h1", false);
    expect(h.stateApplied).toBe(false);
    expect(h.begin(CAP)).toMatchObject({ resume: false, handoff: "h1" });
    h.done("h1", true);
    expect(h.begin(CAP)).toMatchObject({ resume: true });
  });

  it("an unanswered init handoff is not overwritten by a later receipt or completion: a late done settles it, else the next document gets it", () => {
    for (const how of ["received", "applied"] as const) {
      const h = new PopHandoff({ tabId: "cold", moveTab: true }, memory(), { newId: ids() });
      const first = h.begin(CAP);
      expect(first.handoff).toBe("h1"); // the document's app is still applying it (no handoff.done yet)
      h.accept({ url: "https://later.example" });
      const d = h.drain();
      h.settle(2, d.doc, how); // a later event answered first
      expect(h.stateApplied).toBe(true); // the state moved on to the event ...
      expect(h.unanswered).toBe(1); // ... and the init handoff is still owed, in flight to that document
      // The document goes away without finishing it: the next one gets the init handoff again, under its id.
      expect(h.begin(CAP)).toMatchObject({ seq: 2, params: { url: "https://later.example" }, resume: true });
      expect(h.drain().entries).toEqual([{ seq: 1, id: "h1", params: { tabId: "cold", moveTab: true }, redelivered: true }]);
    }
    // A late handoff.done from the document that owed it settles it instead.
    const h = new PopHandoff({ tabId: "cold", moveTab: true }, memory(), { newId: ids() });
    h.begin(CAP);
    h.accept({ url: "https://later.example" });
    h.settle(2, h.drain().doc, "received");
    h.done("h1");
    expect(h.unanswered).toBe(0);
    h.begin(CAP);
    expect(h.drain().entries).toEqual([]);
  });

  it("a receipt never completes a move: it stays in flight and the next document gets it", () => {
    const h = new PopHandoff({ tabId: "cold" }, memory(), { newId: ids() });
    h.begin(CAP); h.done("h1");
    h.accept({ tabId: "A", moveTab: true });
    const d = h.drain();
    h.settle(2, d.doc, "received"); // the document had no consumer for it after all
    expect(h.unanswered).toBe(1);
    expect(h.stateApplied).toBe(true);
    expect(h.begin(CAP).params).toEqual({ tabId: "cold" }); // not folded into the state
    expect(h.drain().entries).toEqual([{ seq: 2, id: "h2", params: { tabId: "A", moveTab: true }, redelivered: true }]);
  });

  it("a completion consumer announced after hello (handoff.mode) changes what later events are judged by, and survives a shell reload", () => {
    const store = memory();
    const h = new PopHandoff({ tabId: "cold" }, store, { newId: ids() });
    expect(h.begin(LEGACY)).toMatchObject({ resume: false }); // no consumer at hello: receipt-only, no handoff id
    expect(h.begin(LEGACY).handoff).toBeUndefined();
    expect(h.accept({ tabId: "A", moveTab: true })).toEqual({ ok: false, error: LEGACY_MOVE_ERROR });
    h.mode(true); // the app subscribed `mini.onViewParams`
    expect(h.capable).toBe(true);
    expect(h.accept({ tabId: "A", moveTab: true })).toMatchObject({ ok: true });
    expect(params(h.drain())).toEqual([{ tabId: "A", moveTab: true }]);
    expect(new PopHandoff({ tabId: "cold" }, store).capable).toBe(true);
    h.mode(false); // and unsubscribed again
    expect(h.accept({ tabId: "B", moveTab: true })).toEqual({ ok: false, error: LEGACY_MOVE_ERROR });
  });

  it("refuses an overflow at intake, counting events still in flight, and keeps what it accepted", () => {
    const h = new PopHandoff(undefined, memory(), { newId: ids() });
    for (let i = 0; i < MAX_POP_HANDOFFS; i++) expect(h.accept(i).ok).toBe(true);
    expect(h.accept("over")).toEqual({ ok: false, error: OVERFLOW_ERROR });
    expect(h.latest).toBe(MAX_POP_HANDOFFS - 1);
    const { doc } = h.begin(CAP);
    expect(h.drain().entries).toHaveLength(MAX_POP_HANDOFFS);
    expect(h.accept("still in flight").ok).toBe(false);
    h.settle(2, doc, "unanswered"); // a capable document's silence frees nothing (fail closed)
    expect(h.accept("still in flight").ok).toBe(false);
    h.settle(2, doc, "applied");
    expect(h.accept("retry")).toMatchObject({ ok: true, seq: MAX_POP_HANDOFFS + 2 });
  });

  it("survives a shell reload through its store: cold params are not replayed once completed, ids are kept", () => {
    const store = memory();
    const a = new PopHandoff({ tabId: "cold", moveTab: true }, store, { newId: ids() });
    const { doc } = a.begin(CAP);
    a.done("h1");
    a.accept({ tabId: "b" });
    a.drain();
    a.settle(2, doc, "applied");
    const b = new PopHandoff({ tabId: "cold", moveTab: true }, store, { newId: () => "fresh" });
    expect(b.begin(CAP)).toEqual({ seq: 2, params: { tabId: "b" }, resume: true, doc: 1 });
    expect(b.drain().entries).toEqual([]);
    expect(b.confirmed).toBe(2);
    expect(b.accept({ tabId: "c" })).toEqual({ ok: true, seq: 3, id: "fresh" });
  });

  it("a reloaded shell hands an uncompleted cold move to the next document under the same id", () => {
    const store = memory();
    const a = new PopHandoff({ tabId: "cold", moveTab: true }, store, { newId: ids() });
    expect(a.begin(CAP).handoff).toBe("h1");
    // The shell reloads (a reload navigation) before the app finished: the move is still owed, under its id.
    const b = new PopHandoff({ tabId: "cold", moveTab: true }, store, { reloaded: true, newId: () => "other" });
    expect(b.begin(CAP)).toEqual({ seq: 1, params: { tabId: "cold", moveTab: true }, resume: false, doc: 1, handoff: "h1" });
  });

  it("a reloaded shell redelivers what its old documents never answered", () => {
    const store = memory();
    const a = new PopHandoff({ tabId: "cold" }, store, { newId: ids() });
    a.accept({ tabId: "q" });
    const b = new PopHandoff({ tabId: "cold" }, store);
    expect(b.begin(CAP)).toEqual({ seq: 1, params: { tabId: "cold" }, resume: false, doc: 1, handoff: "h1" });
    expect(b.drain().entries).toEqual([{ seq: 2, id: "h2", params: { tabId: "q" } }]);
    const c = new PopHandoff({ tabId: "cold" }, store);
    c.begin(CAP);
    expect(c.drain().entries).toEqual([{ seq: 2, id: "h2", params: { tabId: "q" }, redelivered: true }]);
  });

  it("a settlement it could not save is redelivered (flagged) after a shell reload, so the app's id check decides", () => {
    const store = memory();
    const a = new PopHandoff(undefined, store, { newId: ids() });
    const { doc } = a.begin(CAP);
    a.accept({ tabId: "A", moveTab: true });
    a.drain();
    store.fail = true;
    a.settle(2, doc, "applied"); // applied by the app, but the store still says in flight
    expect(a.unanswered).toBe(0);
    expect(a.accept("x").ok).toBe(false); // intake stops
    store.fail = false;
    const b = new PopHandoff(undefined, store);
    b.begin(CAP);
    expect(b.drain().entries).toEqual([{ seq: 2, id: "h2", params: { tabId: "A", moveTab: true }, redelivered: true }]);
  });

  it("fails closed when its store cannot save: refuses intake instead of acknowledging work it could lose", () => {
    const store = memory();
    const errors = vi.fn();
    const h = new PopHandoff({ tabId: "cold" }, store, { onStoreError: errors });
    h.begin(CAP);
    store.fail = true;
    expect(h.accept({ tabId: "lost?" })).toEqual({ ok: false, error: STORAGE_ERROR });
    expect(h.pending).toBe(0);
    expect(h.latest).toEqual({ tabId: "cold" });
    expect(errors).toHaveBeenCalledWith("accept");
    store.fail = false;
    expect(h.accept({ tabId: "x" }).ok).toBe(false);
    expect(new PopHandoff({ tabId: "cold" }, store).accept({ tabId: "x" }).ok).toBe(true);
  });

  it("does not hand out an event it could not record as posted (it stays queued, nothing is lost)", () => {
    const store = memory();
    const h = new PopHandoff(undefined, store, { newId: ids() });
    h.begin(CAP);
    expect(h.accept("kept").ok).toBe(true);
    store.fail = true;
    expect(h.drain().entries).toEqual([]);
    expect(h.pending).toBe(1);
    store.fail = false;
    expect(h.drain().entries).toEqual([{ seq: 2, id: "h2", params: "kept" }]);
  });

  it("takes no warm handoff without a store, and never replays the cold open after a reload it cannot see past", () => {
    const none = new PopHandoff({ tabId: "cold" });
    expect(none.accept({ tabId: "a" })).toEqual({ ok: false, error: STORAGE_ERROR });
    expect(none.begin(CAP).resume).toBe(false);
    expect(new PopHandoff({ tabId: "cold", moveTab: true }, undefined, { reloaded: true }).begin(CAP).resume).toBe(true);
    expect(new PopHandoff({ tabId: "cold", moveTab: true }, memory(), { reloaded: true }).begin(CAP).resume).toBe(true);
  });

  it("resumes (fails closed) on a corrupt, foreign, older or unreadable snapshot", () => {
    const foreign = new PopHandoff({ tabId: "cold" }, { load: () => ({ v: 9, junk: true }), save: () => {} });
    expect(foreign.begin(CAP)).toMatchObject({ params: { tabId: "cold" }, resume: true });
    const v2 = new PopHandoff({ tabId: "cold" }, { load: () => ({ v: 2, last: 1, started: false, confirmed: 0, state: { seq: 1, params: {} }, queue: [], inflight: [] }), save: () => {} });
    expect(v2.begin(CAP).resume).toBe(true);
    const blocked = new PopHandoff("c", { load: () => { throw new Error("blocked"); }, save: () => { throw new Error("full"); } });
    expect(blocked.begin(CAP).resume).toBe(true);
    expect(blocked.accept("x")).toEqual({ ok: false, error: STORAGE_ERROR });
  });

  it("reads the cold params from the address", () => {
    expect(urlPopParams(`?pop=a/main&params=${encodeURIComponent(JSON.stringify({ tabId: "t" }))}`)).toEqual({ tabId: "t" });
    expect(urlPopParams("?pop=a/main&params=%7Bbad")).toBeUndefined();
    expect(urlPopParams("?pop=a/main")).toBeUndefined();
  });
});
