// Who only looks at another app takes neither their timer nor the vote off everyone's board (quietPeers.ts), and who leaves does.
import { describe, expect, it } from "vitest";
import type { CollabPeer } from "@mini/types";
import type { ShapeId } from "../src/model";
import { QUIET_MAX_MS, quietPeers } from "../src/quietPeers";
import { MINUTE, shownTimer } from "../src/timer";
import { runningVote, voteMarks, voters } from "../src/vote";

const A = "a:1" as ShapeId, ROOM = {}, S = 1000;
const peer = (id: string, at: number, live?: unknown, session = `${id}-1`) => ({ id, name: id, hue: 1, role: "member", session, at, ...(live ? { live } : {}) }) as unknown as CollabPeer;

describe("somebody who went quiet", () => {
  it("keeps their timer on everyone's board until it ends", () => {
    const all = quietPeers(), timer = { end: 5 * MINUTE, len: 5 * MINUTE };
    all(ROOM, [peer("ana", 0, { timer })], 0);
    all(ROOM, [peer("ana", 20 * S, { timer })], 20 * S);
    const now = 66 * S, here = all(ROOM, [], now);
    expect(shownTimer(null, here, now)).toMatchObject({ who: "ana", end: 5 * MINUTE });
    // Back again, with a minute more on it: only what they say now counts.
    const back = all(ROOM, [peer("ana", 100 * S, { timer: { ...timer, end: 6 * MINUTE } })], 100 * S);
    expect(back).toHaveLength(1);
    expect(shownTimer(null, back, 100 * S)).toMatchObject({ end: 6 * MINUTE });
  });

  it("keeps the vote they started going, and their dots in the count", () => {
    const all = quietPeers(), vote = { s: 5, dots: 3, shown: false }, key = "ana:5";
    const ben = (at: number) => peer("ben", at, { ballot: { v: key, picks: [A] } });
    all(ROOM, [peer("ana", 0, { vote }), ben(0)], 0);
    all(ROOM, [peer("ana", 20 * S, { vote }), ben(20 * S)], 20 * S);
    // Both look something up, one after the other.
    const run = runningVote(null, { key: "me", hue: 2 }, all(ROOM, [ben(60 * S)], 66 * S));
    expect(run?.key).toBe(key);
    const later = all(ROOM, [peer("ana", 120 * S, { vote: { ...vote, shown: true } })], 120 * S), shown = runningVote(null, { key: "me", hue: 2 }, later);
    if (!shown) throw new Error("no vote");
    expect(voteMarks(shown, voters(shown, { hue: 2, picks: [A] }, later, "me"), () => true)).toMatchObject([{ id: A, count: 2 }]);
  });

  it("is gone when they left, came back another way, or stayed away for long", () => {
    const vote = { s: 5, dots: 3, shown: false }, here = () => { const all = quietPeers(); all(ROOM, [peer("ana", 0, { vote })], 0); return all; };
    // Leaving is said at once, a moment after they were last heard.
    expect(here()(ROOM, [], 15 * S)).toEqual([]);
    const other = here();
    expect(other(ROOM, [], 50 * S)).toHaveLength(1);
    expect(other(ROOM, [peer("ana", 60 * S, undefined, "ana-2")], 60 * S).map((p) => p.session)).toEqual(["ana-2"]);
    const off = here();
    off(ROOM, [], 50 * S);
    expect(off(ROOM, [], 51 * S + QUIET_MAX_MS)).toEqual([]);
    const board = here();
    board(ROOM, [], 50 * S);
    expect(board({}, [], 60 * S)).toEqual([]);
  });

  it("without anything of theirs up is just not there", () => {
    const all = quietPeers();
    all(ROOM, [peer("ana", 0)], 0);
    expect(all(ROOM, [], 50 * S)).toEqual([]);
  });
});
