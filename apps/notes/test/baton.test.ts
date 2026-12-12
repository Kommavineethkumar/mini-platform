// Baton (labs): the model (src/baton.ts) and the worker's writer stamp (src/core.ts, src/worker.ts).
import { describe, expect, it } from "vitest";
import worker from "../src/worker";
import { CURRENT_REVISION, HELD_FROM_AGENT, KEY_PREFIX, REV_PREFIX, byAgent, revisionTimeline, stampWriter, type Note, type Revision } from "../src/core";
import {
  BATON_PAUSE_MS, BATON_STATE, HELD_KEPT, HELD_PREFIX, batonSwitch, createBaton, heldFrom, heldKey, heldTexts, holdMore, holderWords,
  likelyBase, lineHunks, markerWords, mergeLine, mergeLines, packHeld, rebase, reviewWords, setAsideWords, takeAllClean, takeItem,
  unpackHeld, withoutIds, wordsOf, type HeldEdit,
} from "../src/baton";
import { batonLab, watchBaton } from "../src/batonLab";
import { fakeCtx } from "./fake-ctx";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const ids = () => { let n = 0; return () => `h${++n}`; };
const NOTE = "Plan\nmilk\neggs\ntea\nbread";
const PLAN_NOTE: Note = { id: "n_1", text: NOTE, pinned: false, createdAt: 1, updatedAt: 1 };

describe("lineHunks: the line changes between two texts", () => {
  it("finds nothing for the same text, and each separate change on its own", () => {
    expect(lineHunks(NOTE, NOTE)).toEqual([]);
    expect(lineHunks(NOTE, "Plan\nmilk\nfree-range eggs\ntea\nbread\njam")).toEqual([
      { start: 2, end: 3, lines: ["free-range eggs"] },
      { start: 5, end: 5, lines: ["jam"] },
    ]);
  });
  it("tells an insertion, a deletion and a replacement apart", () => {
    expect(lineHunks("a\nc", "a\nb\nc")).toEqual([{ start: 1, end: 1, lines: ["b"] }]);
    expect(lineHunks("a\nb\nc", "a\nc")).toEqual([{ start: 1, end: 2, lines: [] }]);
    expect(lineHunks("a\nb\nc", "a\nB\nc")).toEqual([{ start: 1, end: 2, lines: ["B"] }]);
    expect(lineHunks("", "first")).toEqual([{ start: 0, end: 1, lines: ["first"] }]);
  });
  it("rebuilds the new text from the old one and its hunks", () => {
    const before = "one\ntwo\nthree\nfour\nfive\nsix";
    const after = "zero\none\nTWO\nthree\nfive\nsix\nseven";
    const lines = before.split("\n");
    const hunks = lineHunks(before, after);
    for (const h of [...hunks].reverse()) lines.splice(h.start, h.end - h.start, ...h.lines);
    expect(lines.join("\n")).toBe(after);
  });
});

describe("rebase: the Agent's held edits against what the person wrote since", () => {
  const held = (before: string, after: string): HeldEdit[] => heldFrom(before, after, ids());

  it("keeps an edit to lines the person left alone clean, placed where those lines are now", () => {
    const h = held(NOTE, "Plan\nmilk\nfree-range eggs\ntea\nbread");
    // The person added two lines above meanwhile.
    const mine = "Plan\nfor Saturday\nat the market\nmilk\neggs\ntea\nbread";
    const { items, already } = rebase(h, mine);
    expect(already).toEqual([]);
    expect(items).toEqual([{ kind: "clean", id: "h1", at: 4, remove: ["eggs"], insert: ["free-range eggs"] }]);
    expect(takeItem(mine, must(items[0]))).toBe("Plan\nfor Saturday\nat the market\nmilk\nfree-range eggs\ntea\nbread");
  });

  it("shows an edit to a line the person changed as a clash with both versions, never merged", () => {
    const h = held(NOTE, "Plan\nmilk\nfree-range eggs\ntea\nbread");
    const mine = "Plan\nmilk\nsix eggs\ntea\nbread";
    const { items } = rebase(h, mine);
    expect(items).toEqual([{ kind: "clash", id: "h1", at: 2, mine: ["six eggs"], theirs: ["free-range eggs"], was: ["eggs"] }]);
    // Keeping the Agent's lines is the person's press, and only replaces that stretch.
    expect(takeItem(mine, must(items[0]))).toBe("Plan\nmilk\nfree-range eggs\ntea\nbread");
  });

  it("calls two insertions at the same place a clash, and an edit next to the person's line clean", () => {
    expect(rebase(held(NOTE, `${NOTE}\njam`), `${NOTE}\nbutter`).items[0]).toMatchObject({ kind: "clash", mine: ["butter"], theirs: ["jam"] });
    expect(rebase(held(NOTE, "Plan\nmilk\nEGGS\ntea\nbread"), "Plan\nmilk\neggs\ntea!\nbread").items[0]).toMatchObject({ kind: "clean", at: 2 });
  });

  it("calls a line the Agent adds right at the edge of a line the person changed a clash: which comes first is theirs to say", () => {
    const item = rebase(held(NOTE, "Plan\nmilk\neggs\ntea\nbread\njam"), "Plan\nmilk\neggs\ntea\nrye bread").items[0];
    expect(item).toMatchObject({ kind: "clash", mine: ["rye bread"], theirs: ["bread", "jam"] });
  });

  it("lists an edit the note already says as already there, not as waiting", () => {
    const h = held(NOTE, "Plan\nmilk\nfree-range eggs\ntea\nbread");
    expect(rebase(h, "Plan\nmilk\nfree-range eggs\ntea\nbread")).toEqual({ items: [], already: ["h1"] });
  });

  it("will not take an edit when the note no longer reads as it was rebased", () => {
    const [item] = rebase(held(NOTE, "Plan\nmilk\nfree-range eggs\ntea\nbread"), NOTE).items;
    expect(takeItem("Plan\nsomething else entirely", must(item))).toBeNull();
  });

  it("does not apply a stale empty-span insertion at a shifted line number", () => {
    const agentText = "Plan\nmilk\neggs\njam\ntea\nbread";
    const [item] = rebase(held(NOTE, agentText), NOTE).items;
    expect(item).toMatchObject({ kind: "clean", remove: [] });
    expect(takeItem(NOTE, must(item))).toBe(agentText);
    expect(takeItem(`New heading\n${NOTE}`, must(item))).toBeNull();
  });

  it("does not use an old clash decision when the person's side was a deletion", () => {
    const agentText = "Plan\nmilk\nfree-range eggs\ntea\nbread";
    const mine = "Plan\nmilk\ntea\nbread";
    const [item] = rebase(held(NOTE, agentText), mine).items;
    expect(item).toMatchObject({ kind: "clash", mine: [] });
    expect(takeItem(mine, must(item))).toBe(agentText);
    expect(takeItem(`New heading\n${mine}`, must(item))).toBeNull();
  });

  it("takes every clean edit in one go and leaves the clashes held", () => {
    const h = held(NOTE, "Plan for Saturday\nmilk\nfree-range eggs\ntea\nbread\njam");
    const mine = "Plan\nmilk\nsix eggs\ntea\nbread";
    const { text, taken } = takeAllClean(h, mine);
    expect(text).toBe("Plan for Saturday\nmilk\nsix eggs\ntea\nbread\njam");
    expect(taken).toEqual(["h1", "h3"]);
    const left = withoutIds(h, taken);
    expect(rebase(left, text).items.map((i) => i.kind)).toEqual(["clash"]);
  });

  it("measures a new write from the text the Agent most likely had", () => {
    const mine = "Plan\nmilk\nsix eggs\ntea\nbread";
    const agentFirst = "Plan\nmilk\nfree-range eggs\ntea\nbread";
    // The Agent built on its own first write, not on the person's text.
    expect(likelyBase([mine, agentFirst], `${agentFirst}\njam`)).toBe(agentFirst);
    // The Agent read the note as the person left it.
    expect(likelyBase([mine, agentFirst], `${mine}\njam`)).toBe(mine);
  });

  it("keeps at most HELD_KEPT edits, the newest", () => {
    const many: HeldEdit[] = Array.from({ length: HELD_KEPT + 5 }, (_, i) => ({ id: `e${i}`, before: "", start: 0, end: 0, lines: [] }));
    const kept = holdMore([], many);
    expect(kept).toHaveLength(HELD_KEPT);
    expect(must(kept[0]).id).toBe("e5");
  });
});

describe("the baton: who writes", () => {
  it("the person holds it by default and gets it back the moment they type", () => {
    let t = 0;
    const b = createBaton(() => t);
    expect(b.holder).toBe("you");
    expect(b.typing()).toBe(false);
    b.handToAgent();
    expect(b.holder).toBe("agent");
    expect(b.straightIn(true)).toBe(true);
    expect(b.straightIn(false)).toBe(false);
    t = 10; b.typed();
    expect(b.holder).toBe("you");
    expect(b.typing()).toBe(true);
    expect(b.straightIn(true)).toBe(false);
    t = 10 + BATON_PAUSE_MS;
    expect(b.typing()).toBe(false);
    b.handToAgent(); b.takeBack();
    expect(b.holder).toBe("you");
  });

  it("says it in plain words", () => {
    expect(markerWords(1)).toBe("1 Agent edit waiting");
    expect(markerWords(3)).toBe("3 Agent edits waiting");
    expect(holderWords("you")).toMatch(/You have the pen/);
    expect(holderWords("agent")).toMatch(/Type to take it back/);
    expect(reviewWords([])).toBe("Nothing is waiting.");
    expect(reviewWords([
      { kind: "clean", id: "a", at: 0, remove: [], insert: ["x"] },
      { kind: "clash", id: "b", at: 1, mine: ["y"], theirs: ["z"], was: [] },
    ])).toBe("The Agent changed this note while you were writing. 1 edit fits what you wrote; 1 clashes with lines you changed.");
  });

  it("follows the shell's switch, and nothing else", () => {
    expect(batonSwitch({ on: true })).toBe(true);
    expect(batonSwitch({ on: "yes" })).toBeNull();
    expect(batonSwitch(null)).toBeNull();
    type Cb = (v: { name: string; args?: unknown }) => void;
    const box: { cb: Cb | null } = { cb: null };
    const stop = watchBaton({ on: ((_e: string, cb: Cb) => { box.cb = cb; return () => { box.cb = null; }; }) as never });
    const listener = (v: { name: string; args?: unknown }) => must(box.cb, "listener")(v);
    const seen: boolean[] = [];
    const off = batonLab.subscribe((v) => seen.push(v));
    listener({ name: "toast.action", args: { on: true } });
    expect(batonLab.on).toBe(false);
    listener({ name: BATON_STATE, args: { on: true } });
    listener({ name: BATON_STATE, args: { on: true } });
    listener({ name: BATON_STATE, args: { on: false } });
    expect(seen).toEqual([true, false]);
    off(); stop();
    expect(box.cb).toBeNull();
  });
});

describe("the worker stamps who wrote a note last", () => {
  it("reads an agent from ctx.actor", () => {
    expect(byAgent({ kind: "agent", runId: "r1", appId: "dev.mini.agent" })).toBe(true);
    expect(byAgent({ kind: "external", agentId: "x", name: "X" })).toBe(true);
    expect(byAgent({ kind: "user" })).toBe(false);
    expect(byAgent({ kind: "app", appId: "dev.mini.notes" })).toBe(false);
    expect(byAgent(undefined)).toBe(false);
  });

  it("stamps an agent's text, clears it for anyone else's, and keeps it on a pin", () => {
    const cur: Note = { id: "n_1", text: "a", pinned: false, createdAt: 1, updatedAt: 1 };
    expect(stampWriter(cur, { ...cur, text: "b" }, true).editedBy).toBe("agent");
    const stamped = { ...cur, editedBy: "agent" as const };
    expect("editedBy" in stampWriter(stamped, { ...stamped, text: "c" }, false)).toBe(false);
    expect(stampWriter(stamped, { ...stamped, pinned: true }, false).editedBy).toBe("agent");
  });

  it("an agent's update is stamped, and a person's write over it always keeps the Agent's text in History", async () => {
    const { ctx, store } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: NOTE }, ctx);
    const agentCtx = { ...ctx, actor: { kind: "agent" as const, runId: "r1", appId: "dev.mini.agent" } };
    await worker["notes.update.v1"]({ id, text: `${NOTE}\njam` }, agentCtx);
    expect((store.get(KEY_PREFIX + id) as Note).editedBy).toBe("agent");
    // Straight after, inside the gap that usually keeps one revision per burst.
    await worker["notes.update.v1"]({ id, text: `${NOTE}\nbutter` }, ctx);
    const saved = store.get(KEY_PREFIX + id) as Note;
    expect(saved.editedBy).toBeUndefined();
    expect(saved.text).toBe(`${NOTE}\nbutter`);
    const revs = store.get(REV_PREFIX + id) as Revision[];
    expect(revs.map((r) => r.text)).toContain(`${NOTE}\njam`);
  });
});

describe("word by word: one line both changed", () => {
  it("splits a line into words, spaces and marks that join back into the line", () => {
    expect(wordsOf("Buy 6 free-range eggs, don't forget!")).toEqual(["Buy", " ", "6", " ", "free-range", " ", "eggs", ",", " ", "don't", " ", "forget", "!"]);
    for (const line of ["", "  lead and trail  ", "naïve café — 3.5 €", "tabs\tand  runs", "emoji 🙂 here"]) expect(wordsOf(line).join("")).toBe(line);
  });

  it("lays the person's words and the Agent's together when they changed different words", () => {
    expect(mergeLine("buy eggs and tea", "buy six eggs and tea", "buy eggs and mint tea")).toBe("buy six eggs and mint tea");
    expect(mergeLine("milk, eggs, tea", "milk, eggs, tea, bread", "oat milk, eggs, tea")).toBe("oat milk, eggs, tea, bread");
    // One side left the line alone, or both made the same change: no merge needed.
    expect(mergeLine("a b", "a b", "a c")).toBe("a c");
    expect(mergeLine("a b", "a c", "a b")).toBe("a c");
    expect(mergeLine("a b", "a c", "a c")).toBe("a c");
    // The same change to one word, and different changes to others: the shared one counts once.
    expect(mergeLine("one two three", "ONE two THREE", "ONE TWO three")).toBe("ONE TWO THREE");
  });

  it("is a clash when both changed the same word, or one added words right beside the other's change", () => {
    expect(mergeLine("buy eggs", "buy six eggs", "buy free-range eggs")).toBeNull();
    expect(mergeLine("tea", "green tea", "mint tea")).toBeNull();
    expect(mergeLine("call Sam today", "call Sam tomorrow", "call Sam now")).toBeNull();
    expect(mergeLine("call Sam", "call Sammy", "call Sam!")).toBeNull();
  });

  it("merges a stretch only line for line: a line added or removed there is left to the person", () => {
    expect(mergeLines(["a b", "c d"], ["A b", "c d"], ["a b", "c D"])).toEqual(["A b", "c D"]);
    expect(mergeLines(["a b"], ["A b", "new"], ["a B"])).toBeNull();
    expect(mergeLines([], [""], ["jam"])).toBeNull();
    expect(mergeLines(["a b"], ["A b"], ["A c"])).toEqual(["A c"]);
    expect(mergeLines(["a b"], ["A b"], ["Z b"])).toBeNull();
  });
});

describe("rebase, word by word", () => {
  const held = (before: string, after: string, next = ids()): HeldEdit[] => heldFrom(before, after, next);
  const LIST = "Plan\nbuy eggs and tea\nbread";

  it("takes an Agent edit to words the person did not touch, on a line they did change, as one that fits", () => {
    const h = held(LIST, "Plan\nbuy eggs and mint tea\nbread");
    const mine = "Plan\nbuy six eggs and tea\nbread";
    const { items, already } = rebase(h, mine);
    expect(already).toEqual([]);
    expect(items).toEqual([{ kind: "clean", id: "h1", at: 1, remove: ["buy six eggs and tea"], insert: ["buy six eggs and mint tea"], words: true }]);
    expect(takeItem(mine, must(items[0]))).toBe("Plan\nbuy six eggs and mint tea\nbread");
  });

  it("takes two Agent edits to different words of one line one after the other, and all at once", () => {
    const next = ids();
    // Both writes were made on the note as the person left it (the pane puts their text back after each).
    const h = [...held(LIST, "Plan\nbuy brown eggs and tea\nbread", next), ...held(LIST, "Plan\nbuy eggs and green tea\nbread", next)];
    const first = rebase(h, LIST).items;
    expect(first.map((i) => i.kind)).toEqual(["clean", "clean"]);
    const once = must(takeItem(LIST, must(first[0])));
    expect(once).toBe("Plan\nbuy brown eggs and tea\nbread");
    // Before word by word this was a clash: the first take changed the same line.
    const [second] = rebase(withoutIds(h, ["h1"]), once).items;
    expect(second).toMatchObject({ kind: "clean", id: "h2", words: true, insert: ["buy brown eggs and green tea"] });
    expect(takeAllClean(h, LIST)).toEqual({ text: "Plan\nbuy brown eggs and green tea\nbread", taken: ["h1", "h2"] });
  });

  it("still shows a real clash (both changed the same words) with both versions, and never takes it on its own", () => {
    const h = held(LIST, "Plan\nbuy eggs and mint tea\nbread");
    const mine = "Plan\nbuy eggs and green tea\nbread";
    expect(rebase(h, mine).items).toEqual([{ kind: "clash", id: "h1", at: 1, mine: ["buy eggs and green tea"], theirs: ["buy eggs and mint tea"], was: ["buy eggs and tea"] }]);
    expect(takeAllClean(h, mine)).toEqual({ text: mine, taken: [] });
  });

  it("lists an edit whose words the person already wrote as already there", () => {
    const h = held(LIST, "Plan\nbuy eggs and mint tea\nbread");
    expect(rebase(h, "Plan\nbuy six eggs and mint tea\nbread")).toEqual({ items: [], already: ["h1"] });
  });

  it("sees the same added words as one change however the spaces around them line up, and never adds them twice", () => {
    expect(mergeLine("buy eggs and tea", "buy six eggs and mint tea", "buy eggs and mint tea")).toBe("buy six eggs and mint tea");
    expect(mergeLine("a b c", "a b c d", "a x b c d")).toBe("a x b c d");
    // The same word added by both in two places is left to the person, not doubled.
    expect(mergeLine("one two three four", "one very two three four", "one two three very four")).toBeNull();
  });

  it("gives the same answer every time", () => {
    const h = held(LIST, "Plan\nbuy eggs and mint tea\nbread");
    const mine = "Plan\nbuy six eggs and tea\nbread";
    expect(rebase(h, mine)).toEqual(rebase(h, mine));
  });
});

describe("the held list, kept on this device beside the note", () => {
  const next = ids();
  const h = [...heldFrom(NOTE, "Plan\nmilk\nfree-range eggs\ntea\nbread\njam", next), ...heldFrom(NOTE, "Plan for Saturday\nmilk\neggs\ntea\nbread", next)];

  it("keys each note on its own", () => {
    expect(heldKey("n_1")).toBe(`${HELD_PREFIX}n_1`);
    expect(HELD_PREFIX).not.toBe(KEY_PREFIX);
  });

  it("keeps each text once and reads back the same edits and the Agent's last write", () => {
    const kept = must(packHeld(h, "Plan for Saturday\nmilk\neggs\ntea\nbread", 7));
    expect(kept.v).toBe(1);
    expect(kept.at).toBe(7);
    // The base, two Agent texts; the second is also the last write.
    expect(kept.texts).toHaveLength(3);
    const back = must(unpackHeld(JSON.parse(JSON.stringify(kept))));
    expect(back.held).toEqual(h);
    expect(back.agentLast).toBe("Plan for Saturday\nmilk\neggs\ntea\nbread");
    // Read back, the edits rebase as before.
    expect(rebase(back.held, NOTE)).toEqual(rebase(h, NOTE));
  });

  it("keeps nothing when nothing waits, and leaves out the oldest edits past the size it may take", () => {
    expect(packHeld([], null)).toBeNull();
    const size = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;
    const full = must(packHeld(h, null, 1));
    const small = must(packHeld(h, null, 1, size(full) - 1));
    // The first write's two edits share one text: leaving out the oldest edit saves only that edit's own entry.
    expect(small.edits.map((e) => e.id)).toEqual(["h2", "h3"]);
    expect(packHeld(h, null, 1, 10)).toBeNull();
    const many: HeldEdit[] = Array.from({ length: HELD_KEPT + 3 }, (_, i) => ({ id: `e${i}`, before: "a", start: 0, end: 1, lines: [`${i}`] }));
    expect(must(packHeld(many, null)).edits).toHaveLength(HELD_KEPT);
  });

  it("reads back only what it wrote: anything else is not a held list, and an edit that does not fit its text is left out", () => {
    for (const v of [undefined, null, "x", { v: 2, texts: [], edits: [] }, { v: 1, texts: [1], edits: [] }, { ...PLAN_NOTE }]) expect(unpackHeld(v)).toBeNull();
    const back = must(unpackHeld({
      v: 1, texts: ["a\nb"], at: 1, agentLast: 9,
      edits: [
        { id: "ok", b: 0, start: 1, end: 2, lines: ["B"] },
        { id: "bad text", b: 0, start: 0, end: 0, lines: [] },
        { id: "far", b: 0, start: 1, end: 5, lines: [] },
        { id: "nobase", b: 3, start: 0, end: 0, lines: [] },
        { id: "lines", b: 0, start: 0, end: 0, lines: [1] },
        { id: "ok", b: 0, start: 0, end: 1, lines: ["A"] },
      ],
    }));
    expect(back).toEqual({ held: [{ id: "ok", before: "a\nb", start: 1, end: 2, lines: ["B"] }], agentLast: null });
  });

  it("names the Agent's texts that still wait, for History", () => {
    expect([...heldTexts(h)].sort()).toEqual(["Plan for Saturday\nmilk\neggs\ntea\nbread", "Plan\nmilk\nfree-range eggs\ntea\nbread\njam"].sort());
    expect(heldTexts([{ id: "x", before: "", start: 0, end: 0, lines: [] }]).size).toBe(0);
    expect(setAsideWords(2)).toBe("2 Agent edits were set aside, not put in. They wait with that note on this device, and are in its History.");
  });
});

describe("History names an Agent's text Baton holds", () => {
  it("says \"held, from the Agent\" on that version only", () => {
    const revs: Revision[] = [
      { id: "r_a", text: "Plan\nmilk", at: 1, savedAt: 2 },
      { id: "r_b", text: "Plan\nmilk\njam", at: 3, savedAt: 4 },
    ];
    const items = revisionTimeline(revs, { text: "Plan\nmilk!", updatedAt: 5 }, new Set(["Plan\nmilk\njam"]));
    expect(items.map((i) => i.id)).toEqual(["r_a", "r_b", CURRENT_REVISION]);
    expect(items[1]?.summary).toBe(`3 words · 1 word more than now · ${HELD_FROM_AGENT}`);
    expect(HELD_FROM_AGENT).toBe("held, from the Agent");
    expect(items[0]?.summary).not.toContain(HELD_FROM_AGENT);
    expect(items[2]?.summary).not.toContain(HELD_FROM_AGENT);
    expect(revisionTimeline(revs, { text: "x", updatedAt: 5 }).some((i) => i.summary?.includes(HELD_FROM_AGENT))).toBe(false);
  });

  it("a note deleted for good takes its held list with it", async () => {
    const { ctx, store } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: NOTE }, ctx);
    store.set(heldKey(id), { v: 1, texts: [], edits: [], at: 1 });
    await worker["notes.delete.v1"]({ id, permanent: true }, ctx);
    expect(store.has(heldKey(id))).toBe(false);
  });
});
