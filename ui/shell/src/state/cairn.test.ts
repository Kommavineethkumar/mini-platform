import { describe, expect, it } from "vitest";
import {
  KEPT_MS, MAX_DRAFTS, UNDO_MS, aboutLine, cleanAddress, dayKey, dissolveStone, draftStone, drafts, dueStones, editAbout, emptyCairn, fadesAt, forgetStone, keepStone, kept,
  liveStones, markRung, notThis, parseCairn, prune, putBack, serializeCairn, setTrigger, timeFor, triggerText, undoable, whereLine,
  type CairnState, type PaneInfo,
} from "./cairn";

// A fixed local morning, so "midnight" and "tomorrow" are predictable whatever the machine's zone.
const at = (h: number, m = 0, dayOffset = 0) => new Date(2026, 11, 9 + dayOffset, h, m, 0, 0).getTime();
const NOW = at(10);
let n = 0;
const rand = () => ((n++ * 7919) % 36) / 36;

const web = (o: Partial<PaneInfo> = {}): PaneInfo => ({ paneId: "v1", appId: "dev.mini.browser", viewId: "main", app: "Browser", title: "Release notes", kind: "web", url: "https://example.com/notes?x=1#top", ...o });
const draftOf = (s: CairnState, p: PaneInfo = web(), now = NOW) => draftStone(s, p, "left", now, { rand });

describe("drafting", () => {
  it("drafts a two line stone from the pane, with the address cut to origin and path", () => {
    const r = draftOf(emptyCairn());
    expect(r.stone).toMatchObject({ state: "draft", app: "Browser", title: "Release notes", where: { url: "https://example.com/notes" }, about: "Finish reading Release notes.", how: "left" });
    expect(whereLine(r.stone!)).toBe("Browser: Release notes · example.com/notes");
    expect(r.state.stones).toHaveLength(1);
  });

  it("never drafts for a private pane", () => {
    const r = draftOf(emptyCairn(), web({ private: true }));
    expect(r.stone).toBeNull();
    expect(r.why).toBe("private");
    expect(r.state.stones).toHaveLength(0);
  });

  it("refreshes a draft for the same app and address instead of repeating it, and keeps an edited line", () => {
    const a = draftOf(emptyCairn());
    const edited = editAbout(a.state, a.stone!.id, "Reply to the second comment");
    const b = draftOf(edited, web({ paneId: "v2" }), NOW + 60_000);
    expect(b.state.stones).toHaveLength(1);
    expect(b.stone).toMatchObject({ id: a.stone!.id, paneId: "v2", about: "Reply to the second comment", edited: true, createdAt: NOW + 60_000 });
  });

  it("does not draft again what you already kept", () => {
    const a = draftOf(emptyCairn());
    const s = keepStone(a.state, a.stone!.id, NOW);
    const b = draftOf(s, web(), NOW + 1000);
    expect(b.stone).toBeNull();
    expect(b.why).toBe("kept-already");
  });

  it("keeps at once with Keep my pane notes on", () => {
    const r = draftStone(emptyCairn(), web(), "closed", NOW, { keepAll: true, rand });
    expect(r.stone).toMatchObject({ state: "kept", keptAt: NOW, how: "closed" });
  });

  it("uses the title when there is no address, and only small params", () => {
    const r = draftOf(emptyCairn(), { paneId: "v3", appId: "dev.mini.editor", viewId: "main", app: "Editor", title: "plan.md", kind: "edit", params: { path: "/plan.md" } });
    expect(r.stone).toMatchObject({ about: "Pick up the edit in plan.md.", where: { params: { path: "/plan.md" } } });
    expect(whereLine(r.stone!)).toBe("Editor: plan.md");
    const big = draftOf(emptyCairn(), web({ params: { blob: "x".repeat(10_000) } }));
    expect(big.stone!.where.params).toBeUndefined();
  });

  it("keeps only web addresses", () => {
    expect(cleanAddress("file:///etc/passwd")).toBeUndefined();
    expect(cleanAddress("javascript:alert(1)")).toBeUndefined();
    expect(cleanAddress("https://a.example/b?c=d")).toBe("https://a.example/b");
  });

  it("writes plain sentences for each kind of app", () => {
    expect(aboutLine("read", "A")).toBe("Keep reading A.");
    expect(aboutLine("terminal", "zsh")).toBe("Check how the last command in zsh went.");
    expect(aboutLine("agent", "Run")).toBe("See how the Agent's run got on.");
    expect(aboutLine("other", "")).toBe("Come back to this.");
    for (const k of ["web", "read", "edit", "terminal", "agent", "other"] as const) expect(aboutLine(k, "x")).not.toMatch(/[—–]/);
  });

  it("caps drafts, newest first", () => {
    let s = emptyCairn();
    for (let i = 0; i < MAX_DRAFTS + 5; i++) s = draftOf(s, web({ url: `https://e.example/${i}`, paneId: `p${i}` }), NOW + i).state;
    expect(drafts(s)).toHaveLength(MAX_DRAFTS);
    expect(drafts(s)[0]!.where.url).toBe(`https://e.example/${MAX_DRAFTS + 4}`);
  });
});

describe("editing and keeping", () => {
  it("edits the about line, and an empty edit puts the drafted line back", () => {
    const a = draftOf(emptyCairn());
    const s1 = editAbout(a.state, a.stone!.id, "  Compare   the two tables ");
    expect(s1.stones[0]).toMatchObject({ about: "Compare the two tables", edited: true });
    const s2 = editAbout(s1, a.stone!.id, "   ");
    expect(s2.stones[0]!.about).toBe("Finish reading Release notes.");
    expect(s2.stones[0]!.edited).toBeUndefined();
  });

  it("keeps a draft with one press, and only a draft", () => {
    const a = draftOf(emptyCairn());
    const s = keepStone(a.state, a.stone!.id, NOW + 5);
    expect(kept(s)).toHaveLength(1);
    expect(kept(s)[0]!.keptAt).toBe(NOW + 5);
    expect(keepStone(s, a.stone!.id, NOW + 9)).toBe(s);
  });

  it("a time keeps the stone, rings once, and can be taken off", () => {
    const a = draftOf(emptyCairn());
    const when = timeFor("tomorrow9", NOW);
    expect(when).toBe(at(9, 0, 1));
    const s = setTrigger(a.state, a.stone!.id, { kind: "time", at: when }, NOW);
    expect(s.stones[0]).toMatchObject({ state: "kept", keptAt: NOW, trigger: { kind: "time", at: when } });
    expect(dueStones(s, when - 1)).toHaveLength(0);
    expect(dueStones(s, when)).toHaveLength(1);
    const rung = markRung(s, [a.stone!.id], when);
    expect(dueStones(rung, when + 1)).toHaveLength(0);
    const off = setTrigger(rung, a.stone!.id, undefined, when);
    expect(off.stones[0]!.trigger).toBeUndefined();
    expect(off.stones[0]!.rungAt).toBeUndefined();
    expect(off.stones[0]!.state).toBe("kept");
  });

  it("offers times in words", () => {
    expect(timeFor("hour", NOW)).toBe(NOW + 3_600_000);
    expect(timeFor("evening", NOW)).toBe(at(18));
    expect(timeFor("evening", at(19))).toBe(at(18, 0, 1));
    const clock = (t: number) => `${new Date(t).getHours()}:00`;
    expect(triggerText({ kind: "time", at: at(18) }, NOW, clock)).toBe("at 18:00 today");
    expect(triggerText({ kind: "time", at: at(9, 0, 1) }, NOW, clock)).toBe("at 9:00 tomorrow");
  });
});

describe("dissolving and putting back", () => {
  it("reopening dissolves a stone, and it can be put back for ten minutes", () => {
    const a = draftOf(emptyCairn());
    const s = keepStone(a.state, a.stone!.id, NOW);
    const d = dissolveStone(s, a.stone!.id, NOW + 1000);
    expect(liveStones(d)).toHaveLength(0);
    expect(undoable(d, NOW + 1000)?.id).toBe(a.stone!.id);
    const back = putBack(d, NOW + 2000);
    expect(back.stone).toMatchObject({ state: "kept" });
    expect(back.state.stones[0]!.ended).toBeUndefined();
    expect(undoable(d, NOW + 1000 + UNDO_MS)).toBeUndefined();
    expect(putBack(d, NOW + 1000 + UNDO_MS).stone).toBeNull();
  });

  it("Not what I was doing removes the stone and drafts nothing more for it today", () => {
    const a = draftOf(emptyCairn());
    const s = notThis(a.state, a.stone!.id, NOW);
    expect(liveStones(s)).toHaveLength(0);
    expect(draftOf(s, web(), NOW + 60_000).why).toBe("not-this");
    // Another address in the same app still drafts.
    expect(draftOf(s, web({ url: "https://example.com/other" }), NOW + 60_000).stone).not.toBeNull();
    // Tomorrow it drafts again.
    expect(draftOf(s, web(), at(9, 0, 1)).stone).not.toBeNull();
    // Putting it back forgets the "not today".
    const back = putBack(s, NOW + 1000);
    expect(back.stone?.state).toBe("draft");
    expect(back.state.notThis).toHaveLength(0);
  });

  it("forgets a stone outright", () => {
    const a = draftOf(emptyCairn());
    expect(forgetStone(a.state, a.stone!.id).stones).toHaveLength(0);
  });
});

describe("fading", () => {
  it("a draft fades at midnight unless kept", () => {
    const a = draftOf(emptyCairn());
    expect(fadesAt(a.stone!)).toBe(at(0, 0, 1));
    expect(liveStones(prune(a.state, at(23, 59)))).toHaveLength(1);
    expect(liveStones(prune(a.state, at(0, 1, 1)))).toHaveLength(0);
    const k = keepStone(a.state, a.stone!.id, NOW);
    expect(liveStones(prune(k, at(0, 1, 1)))).toHaveLength(1);
  });

  it("a kept stone fades after a day, and a time holds it until a day after it", () => {
    const a = draftOf(emptyCairn());
    const k = keepStone(a.state, a.stone!.id, NOW);
    expect(liveStones(prune(k, NOW + KEPT_MS - 1))).toHaveLength(1);
    expect(liveStones(prune(k, NOW + KEPT_MS))).toHaveLength(0);
    const t = setTrigger(k, a.stone!.id, { kind: "time", at: NOW + 2 * KEPT_MS }, NOW);
    expect(liveStones(prune(t, NOW + 2.5 * KEPT_MS))).toHaveLength(1);
    expect(liveStones(prune(t, NOW + 3 * KEPT_MS))).toHaveLength(0);
  });

  it("prune returns the same object when nothing ran out", () => {
    const a = draftOf(emptyCairn());
    expect(prune(a.state, NOW + 1)).toBe(a.state);
  });

  it("drops yesterday's Not what I was doing", () => {
    const a = draftOf(emptyCairn());
    const s = notThis(a.state, a.stone!.id, NOW);
    expect(prune(s, at(9, 0, 1)).notThis).toHaveLength(0);
    expect(dayKey(NOW)).toBe("2026-12-09");
  });
});

describe("storage", () => {
  it("round trips and drops anything malformed", () => {
    const a = draftOf(emptyCairn());
    const s = setTrigger(a.state, a.stone!.id, { kind: "time", at: NOW + 5 }, NOW);
    expect(parseCairn(serializeCairn(s))).toEqual(s);
    expect(parseCairn(null)).toEqual(emptyCairn());
    expect(parseCairn("{nope")).toEqual(emptyCairn());
    expect(parseCairn(JSON.stringify({ v: 2, stones: [] }))).toEqual(emptyCairn());
    const bad = parseCairn(JSON.stringify({ v: 1, stones: [{ id: 1 }, { ...s.stones[0], where: { url: "file:///x" }, state: "nope" }, { ...s.stones[0], where: { url: "javascript:x" } }], notThis: [{ key: 3 }] }));
    expect(bad.stones).toHaveLength(1);
    expect(bad.stones[0]!.where.url).toBeUndefined();
    expect(bad.notThis).toHaveLength(0);
  });

  it("a dissolved stone without its end time is dropped", () => {
    const a = draftOf(emptyCairn());
    const raw = JSON.stringify({ v: 1, stones: [{ ...a.stone, state: "dissolved" }], notThis: [] });
    expect(parseCairn(raw).stones).toHaveLength(0);
  });
});
