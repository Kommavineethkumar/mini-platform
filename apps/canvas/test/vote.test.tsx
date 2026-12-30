// @vitest-environment happy-dom
// Dot vote (Labs, vote.ts and VotePill.tsx): the switch, what travels in presence, which vote runs, how a click gives
// or takes back a dot, what each person sees before and after the votes are shown, what is said, and the note.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CollabPeer } from "@mini/types";
import { liveOf } from "../src/collab";
import type { BoxShape, ShapeId } from "../src/model";
import { draw } from "../src/render";
import { Layout } from "../src/spatial";
import { liveBallot, liveVote, newVote, ranking, resultWords, runningVote, togglePick, votable, VOTE_DOTS, VOTE_DOTS_MAX, voteKey, voteLab, votedCount, voteMarks, voters, voteWords, type Running } from "../src/vote";
import { VotePill } from "../src/VotePill";
import { FIXED_PALETTE, recorder, sceneOf } from "./fixtures/boards";

const id = (s: string) => s as ShapeId;
const peer = (o: Partial<CollabPeer> & { live?: unknown }): CollabPeer => ({ id: "u2", name: "Ana", hue: 2, session: "s2", ...o }) as unknown as CollabPeer;
const self = { key: "me", hue: 5 };

describe("Dot vote: rules", () => {
  it("is on only for an explicit true", () => {
    expect(voteLab({ labsVote: true })).toBe(true);
    expect(voteLab({ labsVote: "on" })).toBe(false);
    expect(voteLab(undefined)).toBe(false);
  });

  it("travels in presence with the other live parts, and reads back only when well formed", () => {
    expect(liveOf({ vote: { s: 5, dots: 3, shown: false } })).toEqual({ vote: { s: 5, dots: 3, shown: false } });
    expect(liveOf({ ballot: { v: "u2:5", picks: [id("a:1")] } })).toEqual({ ballot: { v: "u2:5", picks: ["a:1"] } });
    expect(liveOf({ vote: null, ballot: null })).toBeNull();
    expect(liveVote(peer({ live: { vote: { s: 5, dots: 3, shown: true } } }))).toEqual({ s: 5, dots: 3, shown: true });
    expect(liveVote(peer({ live: { vote: { s: 5, dots: VOTE_DOTS_MAX + 1, shown: false } } }))).toBeNull();
    expect(liveVote(peer({ live: { vote: { s: 5, dots: 3 } } }))).toBeNull();
    expect(liveBallot(peer({ live: { ballot: { v: "x", picks: ["a:1", "b:1"] } } }))).toEqual({ v: "x", picks: ["a:1", "b:1"] });
    expect(liveBallot(peer({ live: { ballot: { v: "x", picks: ["a:1", "a:1"] } } }))).toBeNull();
    expect(liveBallot(peer({ live: { ballot: { v: "x", picks: [7] } } }))).toBeNull();
  });

  it("runs the vote started first, mine or anyone's, and names it by its starter and time", () => {
    expect(runningVote(null, self, [])).toBeNull();
    const ana = peer({ live: { vote: { s: 100, dots: 3, shown: false } } });
    const run = runningVote(newVote(200), self, [ana]);
    expect(run).toMatchObject({ key: voteKey("u2", 100), who: "Ana", mine: false, dots: 3 });
    expect(runningVote(newVote(50), self, [ana])).toMatchObject({ key: "me:50", who: "You", mine: true, hue: 5 });
    expect(newVote(10, 40).s).toBe(41);
    expect(newVote(10).dots).toBe(VOTE_DOTS);
  });

  it("gives a dot on a click, takes it back on the next, and stops at the dots a person has", () => {
    expect(togglePick([], id("a:1"), 2)).toEqual({ picks: ["a:1"], given: true, full: false });
    expect(togglePick([id("a:1")], id("a:1"), 2)).toEqual({ picks: [], given: false, full: false });
    expect(togglePick([id("a:1"), id("b:1")], id("c:1"), 2)).toEqual({ picks: ["a:1", "b:1"], given: false, full: true });
    expect(votable("sticky")).toBe(true);
    expect(votable("frame")).toBe(false);
    expect(votable("connector")).toBe(false);
    expect(votable(undefined)).toBe(false);
  });

  it("counts somebody with the board open on two computers as one voter, the same on every screen", () => {
    const run: Running = { key: "u2:1", by: "u2", who: "Ana", hue: 2, mine: false, s: 1, dots: 3, shown: true };
    const ballot = (who: string, picks: string[]) => peer({ id: who, hue: 1, live: { ballot: { v: "u2:1", picks } } });
    const laptop = ["d:1", "a:1", "b:1"], room = ["c:1", "a:1"];
    const seen = [
      voters(run, { hue: 5, picks: [id("a:1")] }, [ballot("ben", laptop), ballot("ben", room)], "me"),
      voters(run, { hue: 5, picks: laptop.map(id) }, [ballot("ben", room), ballot("me", ["a:1"])], "ben"),
      voters(run, { hue: 5, picks: room.map(id) }, [ballot("ben", laptop), ballot("me", ["a:1"])], "ben"),
    ];
    for (const all of seen) {
      expect(votedCount(all)).toBe(2);
      expect(Object.fromEntries(voteMarks(run, all, () => true).map((m) => [m.id, m.count]))).toEqual({ "a:1": 2, "b:1": 1, "c:1": 1 });
    }
  });

  it("shows only my dots until the votes are shown, then everyone's, with counts and the leaders", () => {
    const run = (shown: boolean): Running => ({ key: "u2:1", by: "u2", who: "Ana", hue: 2, mine: false, s: 1, dots: 3, shown });
    const peers = [
      peer({ id: "u2", hue: 2, live: { ballot: { v: "u2:1", picks: ["a:1", "b:1"] } } }),
      peer({ id: "u3", hue: 3, live: { ballot: { v: "u2:1", picks: ["a:1"] } } }),
      peer({ id: "u4", hue: 4, live: { ballot: { v: "old", picks: ["b:1", "c:1"] } } }),
    ];
    const all = voters(run(false), { hue: 5, picks: [id("a:1"), id("g:1")] }, peers);
    expect(all.map((v) => v.hue)).toEqual([5, 2, 3]);
    expect(votedCount(all)).toBe(3);
    const exists = (k: ShapeId) => k !== id("g:1");
    expect(voteMarks(run(false), all, exists)).toEqual([{ id: "a:1", hues: [5], count: 1, lead: false }]);
    const shown = voteMarks(run(true), all, exists);
    expect(shown).toEqual([{ id: "a:1", hues: [5, 2, 3], count: 3, lead: true }, { id: "b:1", hues: [2], count: 1, lead: false }]);
    expect(ranking(shown).map((m) => m.id)).toEqual(["a:1", "b:1"]);
    expect(resultWords(shown, (k) => (k === id("a:1") ? "Ship it" : "Wait"))).toBe("Votes shown. Ship it, 3 dots; Wait, 1 dot.");
    expect(resultWords([], String)).toBe("Votes shown. Nobody gave a dot.");
  });

  it("says how many dots are left and how many have voted", () => {
    const run: Running = { key: "k", by: "me", who: "You", hue: 0, mine: true, s: 1, dots: 3, shown: false };
    expect(voteWords(run, 1, 2)).toBe("2 dots left · 2 people voted");
    expect(voteWords(run, 2, 1)).toBe("1 dot left · 1 person voted");
    expect(voteWords(run, 3, 4)).toBe("No dots left · 4 people voted");
    expect(voteWords({ ...run, shown: true }, 3, 4)).toBe("4 people voted");
  });

  it("draws each voter's dot in their colour, and the count once there is more than one", () => {
    const shape = (o: Partial<BoxShape>): BoxShape => ({ kind: "sticky", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 200, h: 200, rot: 0, fill: "accent", stroke: "accent", ...o }) as BoxShape;
    const layout = new Layout(new Map([[id("a:1"), shape({})]]));
    const pal = { ...FIXED_PALETTE, peers: ["p0", "p1", "p2", "p3", "p4", "p5", "p6", "p7"] };
    const r = recorder();
    draw(r.g, sceneOf(layout, { votes: [{ id: id("a:1"), hues: [1, 2], count: 2, lead: true }] }), { x: 0, y: 0, zoom: 1 }, { w: 800, h: 400, dpr: 1 }, pal);
    const fills = r.calls.filter((c) => c.op === "=fillStyle").map((c) => c.args[0]);
    expect(fills).toContain("p1");
    expect(fills).toContain("p2");
    expect(r.calls.some((c) => c.op === "fillText" && c.args[0] === "2")).toBe(true);
    const none = recorder();
    draw(none.g, sceneOf(layout), { x: 0, y: 0, zoom: 1 }, { w: 800, h: 400, dpr: 1 }, FIXED_PALETTE);
    expect(none.calls.some((c) => c.op === "fillText" && c.args[0] === "2")).toBe(false);
  });
});

describe("Dot vote: the note", () => {
  let host: HTMLDivElement | null = null;
  afterEach(() => { if (host) { render(null, host); host.remove(); host = null; } });
  const show = (props: Parameters<typeof VotePill>[0]) => {
    host = document.createElement("div");
    document.body.append(host);
    act(() => { render(h(VotePill, props), host as HTMLDivElement); });
    return host;
  };
  const run: Running = { key: "k", by: "me", who: "You", hue: 9, mine: true, s: 1, dots: 3, shown: false };
  const buttons = (el: HTMLElement) => [...el.querySelectorAll("button")].map((b) => b.textContent);

  it("gives the starter Show votes and End, and says what to do", () => {
    const onShow = vi.fn(), onEnd = vi.fn();
    const el = show({ run, mine: 1, voted: 2, onShow, onEnd, onClear: () => {} });
    expect(el.querySelector(".vote-title")?.textContent).toBe("Your dot vote");
    expect(el.querySelector(".vote-words")?.textContent).toBe("Click a note to give it a dot. 2 dots left · 2 people voted");
    expect(el.querySelector(".vote-dot")?.getAttribute("data-peer-hue")).toBe("1");
    expect(buttons(el)).toEqual(["Show votes", "End"]);
    act(() => { el.querySelector<HTMLButtonElement>(".vote-show")?.click(); });
    expect(onShow).toHaveBeenCalledTimes(1);
  });

  it("gives everyone else Clear once they have a dot, and only End to the starter once shown", () => {
    const onClear = vi.fn();
    const theirs = { ...run, mine: false, who: "Ana" };
    const el = show({ run: theirs, mine: 1, voted: 2, onShow: () => {}, onEnd: () => {}, onClear });
    expect(el.querySelector(".vote-title")?.textContent).toBe("Ana's dot vote");
    expect(buttons(el)).toEqual(["Clear"]);
    act(() => { el.querySelector<HTMLButtonElement>("button")?.click(); });
    expect(onClear).toHaveBeenCalledTimes(1);
    act(() => { render(h(VotePill, { run: { ...theirs }, mine: 0, voted: 2, onShow: () => {}, onEnd: () => {}, onClear }), el); });
    expect(buttons(el)).toEqual([]);
    act(() => { render(h(VotePill, { run: { ...run, shown: true }, mine: 1, voted: 2, onShow: () => {}, onEnd: () => {}, onClear }), el); });
    expect(el.querySelector(".vote-title")?.textContent).toBe("Votes shown");
    expect(buttons(el)).toEqual(["End"]);
  });
});
