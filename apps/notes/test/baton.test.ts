// Baton (labs): the model (src/baton.ts) and the worker's writer stamp (src/core.ts, src/worker.ts).
import { describe, expect, it } from "vitest";
import worker from "../src/worker";
import { KEY_PREFIX, REV_PREFIX, byAgent, stampWriter, type Note, type Revision } from "../src/core";
import {
  BATON_PAUSE_MS, BATON_STATE, HELD_KEPT, batonSwitch, createBaton, heldFrom, holdMore, holderWords, likelyBase, lineHunks,
  markerWords, rebase, reviewWords, takeAllClean, takeItem, withoutIds, type HeldEdit,
} from "../src/baton";
import { batonLab, watchBaton } from "../src/batonLab";
import { fakeCtx } from "./fake-ctx";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const ids = () => { let n = 0; return () => `h${++n}`; };
const NOTE = "Plan\nmilk\neggs\ntea\nbread";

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
