import { describe, expect, it } from "vitest";
import {
  MAX_LOG, MAX_PASSES, MAX_SNAPSHOT_BYTES, capped, emptyPaper, entryText, giverKeeps, holderMayEdit, holderRoomId, holderSees, isRoomHolder, lendEnd, markCleared, paneStanding,
  parsePaper, passPane, placedLive, revoke, roomHolder, serialisePaper, sweep, undoGive, type PassInput, type PaperState,
  askBack, askPending, canAskBack, holderWindowId, isWindowHolder, keepIt, returnGive, windowHolder, markLanded, onItsWay, rebindWindow,
} from "./passingPaper";

const pane = (key = "v1", title = "Venue shortlist") => ({ key, appId: "dev.mini.notes", viewId: "main", title });
const priya = { userId: "usr_p", name: "Priya Nair" };
const sam = { userId: "usr_s", name: "Sam Ortiz" };
const ids = () => { let n = 0; return () => `id${++n}`; };
const T = 1_000_000;
/** The value, or a failed test: in place of a non-null assertion. */
function must<T>(v: T | null | undefined): T { if (v === null || v === undefined) throw new Error("missing"); return v; }

function pass(s: PaperState, input: Partial<PassInput>, now = T, gen = ids()) {
  const r = passPane(s, { pane: pane(), mode: "lend", holder: priya, ...input }, now, gen);
  if (!r.ok) throw new Error(r.message);
  return r;
}

describe("lend", () => {
  it("the holder sees it until it is revoked, and may edit only with canEdit", () => {
    const r = pass(emptyPaper(), { mode: "lend", canEdit: false });
    expect(holderSees(r.pass, T + 1)).toBe(true);
    expect(holderMayEdit(r.pass, T + 1)).toBe(false);
    expect(giverKeeps(r.pass)).toBe("pane");
    const e = pass(emptyPaper(), { mode: "lend", canEdit: true });
    expect(holderMayEdit(e.pass, T + 1)).toBe(true);
  });

  it("revoking ends a lend and closes its log line", () => {
    const r = pass(emptyPaper(), { mode: "lend", canEdit: true });
    const v = revoke(r.state, r.pass.id, T + 50);
    expect(v.changed).toBe(true);
    const p = must(v.state.passes[0]);
    expect(p.revokedAt).toBe(T + 50);
    expect(holderSees(p, T + 50)).toBe(false);
    expect(holderMayEdit(p, T + 60)).toBe(false);
    expect(lendEnd(p, T + 60)).toEqual({ at: T + 50, why: "ended" });
    expect(v.state.log[0]).toMatchObject({ endedAt: T + 50, ended: "ended" });
    // ending it twice changes nothing
    const again = revoke(v.state, r.pass.id, T + 70);
    expect(again.changed).toBe(false);
    expect(again.state).toBe(v.state);
  });

  it("ends by itself at its end time, and sweep closes the log line then", () => {
    const r = pass(emptyPaper(), { mode: "lend", until: T + 100, canEdit: true });
    expect(holderSees(r.pass, T + 99)).toBe(true);
    expect(holderSees(r.pass, T + 100)).toBe(false);
    expect(holderMayEdit(r.pass, T + 100)).toBe(false);
    expect(sweep(r.state, T + 99)).toBe(r.state);
    const s = sweep(r.state, T + 500);
    expect(s.log[0]).toMatchObject({ endedAt: T + 100, ended: "expired" });
    expect(revoke(s, r.pass.id, T + 600).changed).toBe(false);
  });

  it("refuses an end time in the past and a second lend or give of a lent pane", () => {
    const bad = passPane(emptyPaper(), { pane: pane(), mode: "lend", holder: priya, until: T }, T, ids());
    expect(bad.ok).toBe(false);
    const r = pass(emptyPaper(), { mode: "lend" });
    const gen = ids();
    expect(passPane(r.state, { pane: pane(), mode: "lend", holder: sam }, T + 1, gen)).toMatchObject({ ok: false, message: "Already lent to Priya Nair. End the lend first." });
    expect(passPane(r.state, { pane: pane(), mode: "give", holder: sam }, T + 1, gen).ok).toBe(false);
    expect(passPane(r.state, { pane: pane(), mode: "copy", holder: sam }, T + 1, () => `c${Math.random()}`).ok).toBe(true);
    // once ended, it can be lent again
    const ended = revoke(r.state, r.pass.id, T + 2).state;
    expect(passPane(ended, { pane: pane(), mode: "lend", holder: sam }, T + 3, () => `n${Math.random()}`).ok).toBe(true);
  });
});

describe("give", () => {
  it("moves ownership: the giver keeps nothing unless they keep a copy", () => {
    const r = pass(emptyPaper(), { mode: "give", canEdit: false });
    expect(r.pass.canEdit).toBe(true);
    expect(giverKeeps(r.pass)).toBe("nothing");
    expect(r.pass.snapshot).toBeUndefined();
    const k = pass(emptyPaper(), { mode: "give", keepCopy: true, params: { doc: "n1" } });
    expect(giverKeeps(k.pass)).toBe("copy");
    expect(k.pass.snapshot).toEqual({ title: "Venue shortlist", params: { doc: "n1" }, at: T });
  });

  it("cannot be revoked, and a given pane cannot be passed again", () => {
    const r = pass(emptyPaper(), { mode: "give" });
    const v = revoke(r.state, r.pass.id, T + 5);
    expect(v.changed).toBe(false);
    expect(v.state).toBe(r.state);
    expect(holderSees(r.pass, T + 10_000)).toBe(true);
    expect(passPane(r.state, { pane: pane(), mode: "copy", holder: sam }, T + 1, ids())).toMatchObject({ ok: false });
  });
});

describe("copy", () => {
  it("is a snapshot that revoke never touches", () => {
    const params = { doc: "n1", scroll: 120 };
    const r = pass(emptyPaper(), { mode: "copy", params });
    params.scroll = 999; // the live pane moves on; the copy does not
    expect(r.pass.snapshot).toEqual({ title: "Venue shortlist", params: { doc: "n1", scroll: 120 }, at: T });
    const before = JSON.stringify(r.state);
    const v = revoke(r.state, r.pass.id, T + 5);
    expect(v.changed).toBe(false);
    expect(v.state).toBe(r.state);
    expect(JSON.stringify(v.state)).toBe(before);
    expect(holderSees(r.pass, T + 1e9)).toBe(true);
    expect(holderMayEdit(r.pass, T + 1e9)).toBe(true);
    expect(sweep(r.state, T + 1e9)).toBe(r.state);
  });

  it("ending a lend of the same pane leaves an earlier copy as it was", () => {
    const c = pass(emptyPaper(), { mode: "copy", holder: sam, params: { a: 1 } });
    const l = passPane(c.state, { pane: pane(), mode: "lend", holder: priya }, T + 1, () => "lend1");
    if (!l.ok) throw new Error(l.message);
    const v = revoke(l.state, "lend1", T + 2);
    expect(v.changed).toBe(true);
    expect(v.state.passes.find((p) => p.id === c.pass.id)).toBe(c.pass);
    expect(must(v.state.log.find((e) => e.passId === c.pass.id)).endedAt).toBeUndefined();
  });

  it("keeps only the title when the params are too large", () => {
    const r = pass(emptyPaper(), { mode: "copy", params: { big: "x".repeat(MAX_SNAPSHOT_BYTES + 1) } });
    expect(r.pass.snapshot).toEqual({ title: "Venue shortlist", at: T });
  });
});

describe("the What crossed log", () => {
  it("records what, to whom, how and when, newest first", () => {
    const gen = ids();
    const a = pass(emptyPaper(), { mode: "lend", canEdit: true }, T, gen);
    const b = pass(a.state, { pane: pane("v2", "Casa Alvor: Events"), mode: "copy", holder: sam }, T + 10, gen);
    expect(b.state.log.map((e) => [e.what, e.to, e.mode, e.at])).toEqual([["Casa Alvor: Events", "Sam Ortiz", "copy", T + 10], ["Venue shortlist", "Priya Nair", "lend", T]]);
    expect(entryText(must(b.state.log[1]))).toBe("Lent Venue shortlist to Priya Nair, may edit");
    expect(entryText(must(b.state.log[0]))).toBe("Sent a copy of Casa Alvor: Events to Sam Ortiz");
  });

  it("needs a person and clips long text", () => {
    expect(passPane(emptyPaper(), { pane: pane(), mode: "lend", holder: { userId: "", name: "" } }, T, ids()).ok).toBe(false);
    expect(passPane(emptyPaper(), { pane: pane(), mode: "nope" as never, holder: priya }, T, ids()).ok).toBe(false);
    const r = pass(emptyPaper(), { pane: pane("k", "t".repeat(500)) });
    expect(r.pass.pane.title.length).toBe(200);
  });
});

describe("caps", () => {
  it("drops ended lends before anything still with someone", () => {
    let s = emptyPaper();
    let n = 0;
    const gen = () => `x${++n}`;
    // one give that must survive, then many lends that end at once
    s = pass(s, { pane: pane("keep"), mode: "give" }, 0, gen).state;
    for (let i = 0; i < MAX_PASSES + 20; i++) {
      const r = pass(s, { pane: pane(`p${i}`), mode: "lend", until: 10 + i }, 1 + i, gen);
      s = r.state;
    }
    const later = capped({ passes: s.passes, log: s.log }, 1e9);
    expect(later.passes.length).toBeLessThanOrEqual(MAX_PASSES);
    expect(later.passes.some((p) => p.mode === "give")).toBe(true);
  });

  it("keeps the log within its cap, oldest ended lines first", () => {
    const log = Array.from({ length: MAX_LOG + 5 }, (_, i) => ({ id: `e${i}`, passId: `p${i}`, what: "w", to: "t", mode: "copy" as const, canEdit: true, at: MAX_LOG + 5 - i }));
    const out = capped({ passes: [], log }, 0);
    expect(out.log.length).toBe(MAX_LOG);
    expect(must(out.log[0]).id).toBe("e0");
  });
});

describe("a give that keeps a real duplicate", () => {
  it("names the duplicate, keeps its view as the snapshot, and leaves the pane the giver's to pass", () => {
    const k = pass(emptyPaper(), { mode: "give", keepCopy: true, params: { doc: "n1" }, keptAs: { title: "  Copy of Venue shortlist ", params: { doc: "n2" } } });
    expect(k.pass).toMatchObject({ keptCopy: true, keptAs: "Copy of Venue shortlist", snapshot: { title: "Copy of Venue shortlist", params: { doc: "n2" }, at: T } });
    expect(giverKeeps(k.pass)).toBe("copy");
    expect(paneStanding(k.state, "v1", T + 1).given).toBeUndefined();
    expect(passPane(k.state, { pane: pane(), mode: "lend", holder: sam }, T + 1, ids())).toMatchObject({ ok: true });
    // A kept copy that opens the same item leaves the pane given away, as before.
    const same = pass(emptyPaper(), { mode: "give", keepCopy: true, params: { doc: "n1" } });
    expect(same.pass.keptAs).toBeUndefined();
    expect(paneStanding(same.state, "v1", T + 1).given?.id).toBe(same.pass.id);
  });

  it("takes a name only with Keep a copy, on a give", () => {
    expect(pass(emptyPaper(), { mode: "give", keptAs: { title: "Copy" } }).pass.keptAs).toBeUndefined();
    expect(pass(emptyPaper(), { mode: "copy", keepCopy: true, keptAs: { title: "Copy" } }).pass.keptAs).toBeUndefined();
    expect(pass(emptyPaper(), { mode: "give", keepCopy: true, keptAs: { title: "  " } }).pass.keptAs).toBeUndefined();
  });

  it("round-trips, and a name on anything but a kept give is dropped when read", () => {
    const k = pass(emptyPaper(), { mode: "give", keepCopy: true, keptAs: { title: "Copy of Venue shortlist", params: { doc: "n2" } } });
    expect(parsePaper(serialisePaper(k.state), T + 1)).toEqual(k.state);
    const raw = JSON.parse(serialisePaper(pass(emptyPaper(), { mode: "give" }).state)) as { passes: Record<string, unknown>[] };
    must(raw.passes[0]).keptAs = "Copy";
    expect(parsePaper(JSON.stringify(raw), T + 1).passes[0]?.keptAs).toBeUndefined();
  });
});

describe("serialisation", () => {
  it("round-trips", () => {
    const gen = ids();
    let s = pass(emptyPaper(), { mode: "lend", canEdit: true, until: T + 100 }, T, gen).state;
    s = pass(s, { pane: pane("v2"), mode: "copy", params: { q: 1 } }, T + 1, gen).state;
    s = pass(s, { pane: pane("v3"), mode: "give", keepCopy: true }, T + 2, gen).state;
    s = revoke(s, "id1", T + 3).state;
    expect(parsePaper(serialisePaper(s), T + 4)).toEqual(s);
  });

  it("reads anything malformed as nothing, line by line", () => {
    expect(parsePaper(null)).toEqual(emptyPaper());
    expect(parsePaper("{")).toEqual(emptyPaper());
    expect(parsePaper(JSON.stringify({ v: 99, passes: [], log: [] }))).toEqual(emptyPaper());
    const good = pass(emptyPaper(), { mode: "copy" }).state;
    const raw = JSON.parse(serialisePaper(good)) as { passes: unknown[]; log: unknown[] };
    raw.passes.push({ id: "bad", mode: "steal" }, null, 3);
    raw.log.push({ id: 1 });
    // a stored give that claims to be revocable or view-only still reads as theirs
    raw.passes.push({ id: "g", mode: "give", at: 1, canEdit: false, revokedAt: 5, pane: pane("g"), holder: priya });
    const back = parsePaper(JSON.stringify(raw));
    expect(back.passes.map((p) => p.id)).toEqual([must(good.passes[0]).id, "g"]);
    expect(back.passes[1]).toMatchObject({ canEdit: true });
    expect(must(back.passes[1]).revokedAt).toBeUndefined();
    expect(back.log).toHaveLength(1);
  });
});

describe("on this device (a pass to a room)", () => {
  const room = roomHolder({ id: "rm_bbbb2222", name: "Client Birch" });
  const place = { roomId: "rm_bbbb2222", key: "c1", appId: "dev.mini.notes", viewId: "main", grew: true as const };
  const from = { name: "Research", roomId: "rm_aaaa1111", key: "c0" };

  it("names a room as a holder", () => {
    expect(room).toEqual({ userId: "room:rm_bbbb2222", name: "Client Birch" });
    expect(isRoomHolder(room)).toBe(true);
    expect(isRoomHolder(priya)).toBe(false);
    expect(holderRoomId(room)).toBe("rm_bbbb2222");
    expect(holderRoomId(priya)).toBeNull();
  });

  it("keeps where the pane went and came from, and stays placed while the lend lasts", () => {
    const r = pass(emptyPaper(), { mode: "lend", holder: room, place, from });
    expect(r.pass.place).toEqual(place);
    expect(r.pass.from).toEqual(from);
    expect(placedLive(r.pass, T + 1)).toBe(true);
    const v = revoke(r.state, r.pass.id, T + 5);
    expect(placedLive(must(v.state.passes[0]), T + 6)).toBe(false);
    // a pass to a person has no place
    expect(placedLive(pass(emptyPaper(), { mode: "copy" }).pass, T)).toBe(false);
  });

  it("a lend given back by the holder ends as given back", () => {
    const r = pass(emptyPaper(), { mode: "lend", holder: room, place, from });
    const v = revoke(r.state, r.pass.id, T + 9, "holder");
    expect(v.changed).toBe(true);
    const p = must(v.state.passes[0]);
    expect(p).toMatchObject({ revokedAt: T + 9, returned: true });
    expect(lendEnd(p, T + 10)).toEqual({ at: T + 9, why: "returned" });
    expect(v.state.log[0]).toMatchObject({ endedAt: T + 9, ended: "returned" });
  });

  it("a give can be undone once; then the pane is yours to pass again", () => {
    const r = pass(emptyPaper(), { mode: "give", holder: room, place, from });
    expect(paneStanding(r.state, "v1", T + 1).given).toBeDefined();
    expect(revoke(r.state, r.pass.id, T + 2).changed).toBe(false);
    const u = undoGive(r.state, r.pass.id, T + 3);
    expect(u.changed).toBe(true);
    const p = must(u.state.passes[0]);
    expect(p.undoneAt).toBe(T + 3);
    expect(holderSees(p, T + 4)).toBe(false);
    expect(holderMayEdit(p, T + 4)).toBe(false);
    expect(placedLive(p, T + 4)).toBe(false);
    expect(u.state.log[0]).toMatchObject({ ended: "undone", endedAt: T + 3 });
    expect(paneStanding(u.state, "v1", T + 4).given).toBeUndefined();
    expect(undoGive(u.state, r.pass.id, T + 5).changed).toBe(false);
    // a lend or a copy has no undo
    const c = pass(emptyPaper(), { mode: "copy", holder: room, place });
    expect(undoGive(c.state, c.pass.id, T + 1).changed).toBe(false);
  });

  it("marks a place cleared once", () => {
    const r = pass(emptyPaper(), { mode: "lend", holder: room, place });
    const m = markCleared(r.state, r.pass.id);
    expect(must(m.passes[0]).place).toMatchObject({ cleared: true });
    expect(markCleared(m, r.pass.id)).toBe(m);
    expect(markCleared(m, "nope")).toBe(m);
  });

  it("stores and reads back place, from, given back and undone, and drops a malformed place", () => {
    const g = ids();
    let s = pass(emptyPaper(), { mode: "lend", holder: room, place, from }, T, g).state;
    s = revoke(s, must(s.passes[0]).id, T + 1, "holder").state;
    const give = passPane(s, { pane: pane("v2"), mode: "give", holder: room, place: { ...place, key: "dock", newDock: true }, from: { name: "your panes outside a room" } }, T + 2, g);
    if (!give.ok) throw new Error(give.message);
    s = undoGive(give.state, give.pass.id, T + 3).state;
    expect(parsePaper(serialisePaper(s), T + 4)).toEqual(s);
    const raw = JSON.parse(serialisePaper(s)) as { passes: Record<string, unknown>[] };
    raw.passes[0]!.place = { roomId: "rm_x", key: 3 };
    raw.passes[0]!.from = { roomId: "rm_x" };
    const back = parsePaper(JSON.stringify(raw), T + 4);
    expect(must(back.passes[0]).place).toBeUndefined();
    expect(must(back.passes[0]).from).toBeUndefined();
  });
});

describe("asking for it back, and lending to a window (on this device)", () => {
  const birch = roomHolder({ id: "rm_b", name: "Client Birch" });
  const place = { roomId: "rm_b", key: "c1", appId: "dev.mini.notes", viewId: "main" };
  const from = { name: "Research", roomId: "rm_r", key: "c0" };
  const back = { roomId: "rm_r", key: "c1", appId: "dev.mini.notes", viewId: "main" };

  it("a lend can be asked back once; the holder keeps it for now or gives it back, and nothing changes until then", () => {
    const r = pass(emptyPaper(), { mode: "lend", holder: birch, place, from });
    expect(canAskBack(r.pass, T)).toBe(true);
    const a = askBack(r.state, r.pass.id, T + 1);
    if (!a.changed) throw new Error(a.message);
    const p = must(a.state.passes[0]);
    expect(p.askedAt).toBe(T + 1);
    expect(askPending(p, T + 2)).toBe(true);
    expect(holderSees(p, T + 2)).toBe(true);
    expect(canAskBack(p, T + 2)).toBe(false);
    expect(askBack(a.state, r.pass.id, T + 3)).toMatchObject({ changed: false, message: "You already asked Client Birch. It is their answer now." });
    const k = keepIt(a.state, r.pass.id, T + 4);
    if (!k.changed) throw new Error(k.message);
    expect(askPending(must(k.state.passes[0]), T + 5)).toBe(false);
    expect(canAskBack(must(k.state.passes[0]), T + 5)).toBe(true);
    expect(keepIt(k.state, r.pass.id, T + 6).changed).toBe(false);
    // The owner's End lend still ends it at once, ask or no ask.
    const again = askBack(k.state, r.pass.id, T + 7);
    if (!again.changed) throw new Error(again.message);
    const e = revoke(again.state, r.pass.id, T + 8);
    expect(e.changed).toBe(true);
    expect(askPending(must(e.state.passes[0]), T + 9)).toBe(false);
  });

  it("is never asked of a copy, a person (no network) or a give from no room", () => {
    const c = pass(emptyPaper(), { mode: "copy", holder: birch, place, from });
    expect(askBack(c.state, c.pass.id, T + 1)).toMatchObject({ changed: false, message: "A copy is Client Birch's own. Nothing stays linked, so it cannot be asked back." });
    const person = pass(emptyPaper(), { mode: "lend" });
    expect(canAskBack(person.pass, T)).toBe(false);
    expect(askBack(person.state, person.pass.id, T + 1)).toMatchObject({ changed: false, message: "Asking a person for it back needs a network. Nothing was sent." });
    const loose = pass(emptyPaper(), { mode: "give", holder: birch, place, from: { name: "your panes outside a room" } });
    expect(canAskBack(loose.pass, T)).toBe(false);
    expect(askBack(loose.state, loose.pass.id, T + 1).changed).toBe(false);
  });

  it("a give goes back only when the holder hands it back, and then ends as given back", () => {
    const g = pass(emptyPaper(), { mode: "give", holder: birch, place, from });
    expect(revoke(g.state, g.pass.id, T + 1).changed).toBe(false);
    const a = askBack(g.state, g.pass.id, T + 1);
    if (!a.changed) throw new Error(a.message);
    expect(holderSees(must(a.state.passes[0]), T + 2)).toBe(true);
    const b = returnGive(a.state, g.pass.id, T + 3, back);
    if (!b.changed) throw new Error(b.message);
    const p = must(b.state.passes[0]);
    expect(p).toMatchObject({ givenBackAt: T + 3, back });
    expect(holderSees(p, T + 3)).toBe(false);
    expect(placedLive(p, T + 3)).toBe(false);
    expect(askPending(p, T + 4)).toBe(false);
    expect(b.state.log[0]).toMatchObject({ endedAt: T + 3, ended: "returned" });
    expect(returnGive(b.state, g.pass.id, T + 5, back).changed).toBe(false);
    // given back, the pane is yours to pass again
    expect(passPane(b.state, { pane: pane(), mode: "lend", holder: priya }, T + 6, ids()).ok).toBe(true);
  });

  it("names a window as a holder, and a lend, a give or a copy can go to a window", () => {
    const w = windowHolder({ windowId: "win_2", name: "Notes window" });
    expect(w).toEqual({ userId: "win:win_2", name: "Notes window" });
    expect(isWindowHolder(w)).toBe(true);
    expect(holderWindowId(w)).toBe("win_2");
    expect(holderRoomId(w)).toBeNull();
    const win = { windowId: "win_2", appId: "dev.mini.notes", viewId: "main" };
    const r = pass(emptyPaper(), { mode: "lend", holder: w, window: win });
    expect(r.pass.window).toEqual(win);
    // a lend carries no params of its own (it follows its owner); a give or a copy carries the view as it was
    expect(pass(emptyPaper(), { mode: "lend", holder: w, window: win, params: { note: "venues" } }).pass.window).toEqual(win);
    const g = pass(emptyPaper(), { mode: "give", holder: w, window: { ...win, landedAt: T - 5 }, params: { note: "venues" } });
    expect(g.pass.window).toEqual({ ...win, params: { note: "venues" } });
    expect(onItsWay(g.pass, T)).toBe(true);
    const c = pass(emptyPaper(), { mode: "copy", holder: w, window: win, params: { note: "x".repeat(MAX_SNAPSHOT_BYTES) } });
    expect(c.pass.window).toEqual(win);
    expect(onItsWay(c.pass, T)).toBe(true);
  });

  it("marks a give or a copy opened there, and a called-off one never opens", () => {
    const w = windowHolder({ windowId: "win_2", name: "Notes window" });
    const win = { windowId: "win_2", appId: "dev.mini.notes", viewId: "main" };
    const g = pass(emptyPaper(), { mode: "give", holder: w, window: win });
    const landed = markLanded(g.state, g.pass.id, T + 1);
    expect(must(landed.passes[0]).window?.landedAt).toBe(T + 1);
    expect(onItsWay(must(landed.passes[0]), T + 2)).toBe(false);
    expect(markLanded(landed, g.pass.id, T + 3)).toBe(landed);
    // a lend is never marked
    const l = pass(emptyPaper(), { mode: "lend", holder: w, window: win });
    expect(markLanded(l.state, l.pass.id, T + 1)).toBe(l.state);
    // a copy on its way can be called off; it then never opens, and once opened it cannot be
    const c = pass(emptyPaper(), { mode: "copy", holder: w, window: win });
    const off = undoGive(c.state, c.pass.id, T + 1);
    if (!off.changed) throw new Error(off.message);
    expect(holderSees(must(off.state.passes[0]), T + 2)).toBe(false);
    expect(markLanded(off.state, c.pass.id, T + 2)).toBe(off.state);
    expect(must(off.state.log[0]).ended).toBe("undone");
    expect(undoGive(off.state, c.pass.id, T + 3)).toMatchObject({ changed: false, message: "That copy was already called off." });
    const opened = markLanded(c.state, c.pass.id, T + 1);
    expect(undoGive(opened, c.pass.id, T + 2)).toMatchObject({ changed: false, message: "It already opened in Notes window. It is theirs now." });
    // a copy that went nowhere on this device was never on its way
    const q = pass(emptyPaper(), { mode: "copy" });
    expect(undoGive(q.state, q.pass.id, T + 1)).toMatchObject({ changed: false, message: "A copy is theirs. It cannot be undone." });
  });

  it("follows a browser tab to its new window id after a reload", () => {
    const w = windowHolder({ windowId: "browser:old", name: "Notes window" });
    const win = { windowId: "browser:old", appId: "dev.mini.notes", viewId: "main", tab: "tab_x" };
    const l = pass(emptyPaper(), { mode: "lend", holder: w, window: win });
    const s = rebindWindow(l.state, l.pass.id, "browser:new");
    expect(must(s.passes[0])).toMatchObject({ holder: { userId: "win:browser:new", name: "Notes window" }, window: { windowId: "browser:new", tab: "tab_x" } });
    expect(rebindWindow(s, l.pass.id, "browser:new")).toBe(s);
    expect(rebindWindow(s, "nope", "x")).toBe(s);
  });

  it("stores and reads back an ask, a kept answer, a give handed back and a window", () => {
    const win = { windowId: "win_2", appId: "dev.mini.notes", viewId: "main" };
    let s = pass(emptyPaper(), { mode: "lend", holder: windowHolder({ windowId: "win_2", name: "Notes window" }), window: win, from }).state;
    const lendId = must(s.passes[0]).id;
    s = (askBack(s, lendId, T + 1) as { state: PaperState }).state;
    s = (keepIt(s, lendId, T + 2) as { state: PaperState }).state;
    const g = passPane(s, { pane: pane("v2"), mode: "give", holder: birch, place, from }, T + 3, () => `g${Math.random()}`);
    if (!g.ok) throw new Error(g.message);
    s = (returnGive(g.state, g.pass.id, T + 4, back) as { state: PaperState }).state;
    const read = parsePaper(serialisePaper(s), T + 5);
    expect(read.passes[0]).toMatchObject({ window: win, askedAt: T + 1, keptAt: T + 2 });
    // a give to a window keeps its tab, where it came from, its view and when it opened there; a lend keeps no view of its own
    const gw = { windowId: "browser:a", appId: "dev.mini.notes", viewId: "main", tab: "tab_a", from: "win_1", fromTab: "tab_b", params: { note: "v" }, landedAt: T + 9 };
    const raw2 = JSON.parse(serialisePaper(s)) as { passes: Record<string, unknown>[] };
    raw2.passes.push({ ...raw2.passes[1], id: "gw", window: gw }, { ...raw2.passes[0], id: "lw", window: gw });
    const read2 = parsePaper(JSON.stringify(raw2), T + 10);
    expect(read2.passes.find((p) => p.id === "gw")?.window).toEqual(gw);
    expect(read2.passes.find((p) => p.id === "lw")?.window).toEqual({ windowId: "browser:a", appId: "dev.mini.notes", viewId: "main", tab: "tab_a", from: "win_1", fromTab: "tab_b" });
    expect(read.passes[1]).toMatchObject({ givenBackAt: T + 4, back });
    // a malformed window or a give handed back with nowhere to go are dropped
    const raw = JSON.parse(serialisePaper(s)) as { passes: Record<string, unknown>[] };
    raw.passes[0]!.window = { windowId: "", appId: "x" };
    raw.passes[1]!.back = { roomId: "rm_r" };
    const bad = parsePaper(JSON.stringify(raw), T + 5);
    expect(bad.passes[0]?.window).toBeUndefined();
    expect(bad.passes[1]?.givenBackAt).toBeUndefined();
  });
});
