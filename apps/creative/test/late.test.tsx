// What came in late (late.ts): cards, votes and answers written while their writer was offline reach the session after this person
// looked, with a time from before it. They are new to them all the same.
// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { beforeEach, describe, expect, it } from "vitest";
import type { MiniCollab } from "@mini/sdk";
import { answerId } from "../src/answers";
import { catchUpOf } from "../src/catchUp";
import { lateIn, lookedTo, markLookedTo, newestOf, numbered } from "../src/late";
import { boardOf, type Card, type Entry, type Item } from "../src/model";
import { useLooked } from "../src/WaitingLine";
import { markLooked, readWaiting } from "../src/waitingFor";
import { sharedRoom } from "./support/sharedRoom";

const ME = { id: "u_me", name: "Me" }, BEN = { id: "u_ben", name: "Ben" };
const card = (id: string, at: number, o: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text: id, lane: "good", by: BEN, at, ...o } });
const answer = (to: string, at: number, by = BEN): Entry<Item> => ({ id: answerId(to, by.id), value: { t: "answer", card: to, text: "Yes", by, at } });
const set = (e: Entry<Item>) => ({ op: "set" as const, id: e.id, value: e.value });
const row = { session: "s1", kind: "review" as const };

/** A session this person left at 1000, with what was in it then. */
function left(entries: Entry<Item>[]) {
  const shared = sharedRoom(entries, "team"), mine = shared.as(ME);
  markLooked("team", "s1", 1000);
  markLookedTo("team", "s1", newestOf(mine.entries()));
  const collab = { room: async () => shared.as(ME) } as unknown as MiniCollab;
  return { ...shared, line: async () => (await readWaiting([row], { collab, scope: "team", pins: false, stop: () => false }, () => 5000)).get("s1") };
}

beforeEach(() => { localStorage.clear(); });

describe("written offline before the last look, joined after it", () => {
  it("counts the card in the list of sessions, and only it", async () => {
    const s = left([card("a", 10), card("b", 20)]);
    expect(await s.line()).toMatchObject({ quiet: true });
    await s.write([set(card("train", 500))]);
    expect(await s.line()).toEqual({ text: "1 new card since you looked" });
  });
  it("does not take a change to an older card for a new card", async () => {
    const s = left([card("a", 10), card("b", 20)]);
    await s.write([set(card("a", 10, { lane: "change" }))]);
    expect(await s.line()).toMatchObject({ quiet: true });
  });
  it("says that a question was answered", async () => {
    const s = left([card("q", 10, { lane: "question", by: ME })]);
    await s.write([set(answer("q", 600))]);
    expect(await s.line()).toEqual({ text: "Your question was answered", to: { card: "q" } });
  });
  it("is not new to somebody who wrote in the session since, on another device", async () => {
    const s = left([card("a", 10)]);
    await s.write([set(card("train", 500))]);
    await s.write([set(card("mine", 2000, { by: ME }))]);
    expect(await s.line()).toMatchObject({ quiet: true });
  });
  it("is in what Catch up says", () => {
    const s = sharedRoom([card("a", 10)]), mine = s.as(ME), to = newestOf(mine.entries());
    void s.write([set(card("train", 500)), set({ id: "v:a:u_ben", value: { t: "vote", card: "a", by: BEN, at: 400 } })]);
    return Promise.resolve().then(() => Promise.resolve()).then(() => {
      const now = mine.entries(), late = lateIn(numbered(now, mine), to, ME.id), of = (l?: ReadonlySet<string>) => catchUpOf(now, boardOf(now, "review", ME.id), ME.id, 1000, false, undefined, l);
      expect(of()).toBeNull();
      expect([of(late)?.steps.sort(), of(late)?.voteCount, of(late)?.people]).toEqual([["a", "train"], 1, ["Ben"]]);
    });
  });
});

it("what was before this person is kept as they leave, and is not known while they are in", async () => {
  markLookedTo("team", "s1", 4);
  const root = document.body.appendChild(document.createElement("div"));
  const View = ({ seqs }: { seqs: number[] }) => { useLooked("team", "s1", seqs.map((seq) => ({ seq }))); return null; };
  await act(() => { render(<View seqs={[1, 7]} />, root); });
  expect(lookedTo("team", "s1")).toBeNull();
  await act(() => { render(<View seqs={[1, 9, 9.5]} />, root); });
  await act(() => { render(null, root); });
  expect(lookedTo("team", "s1")).toBe(9);
  root.remove();
});
