// Several people in one live Creative session, end to end through the SDK's own rooms and live layer: joining (some
// late), the host starting, everyone writing at the same moment, voting and reacting on the same card, grouping cards
// into stacks while others move or delete them, someone dropping off the network and coming back, the host leaving and
// someone taking over, and the session ending. Each person has a real collab room; a pretend portal (live/crowd.ts)
// passes writes and heartbeats between them. Every check is the same question: does everyone end up seeing the same
// board, and does what each person sees along the way make sense?
import { liveSession, type CollabRoom, type LiveSession } from "@mini/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  boardOf, reactId, reactionsOf, recapOf, roomOf, stackId, validItem, voteId,
  type Card, type CardReaction, type Item, type Kind, type Stack, type Vote,
} from "../src/model";
import { stacksOf } from "../src/stacks";
import { crowd, type Crowd, type Who } from "./live/crowd";

const KIND: Kind = "brainstorm";
const ROOM = roomOf("offsite");
const T0 = 1_700_000_000_000;

const amy: Who = { id: "amy", name: "Amy" };
const bea: Who = { id: "bea", name: "Bea" };
const cal: Who = { id: "cal", name: "Cal" };
const dev: Who = { id: "dev", name: "Dev" };
const eli: Who = { id: "eli", name: "Eli" };

interface Seat { who: Who; room: CollabRoom<Item, unknown>; live: LiveSession }
let open: Seat[] = [];

async function join(c: Crowd, who: Who, presenceMs = 1_000): Promise<Seat> {
  const room = await c.open<Item>(who, ROOM, { validate: validItem, presenceMs });
  const seat = { who, room, live: liveSession(room) };
  open.push(seat);
  return seat;
}
function leave(s: Seat) {
  s.live.close();
  s.room.close();
  open = open.filter((o) => o !== s);
}
afterEach(() => {
  for (const s of open) { s.live.close(); s.room.close(); }
  open = [];
  vi.useRealTimers();
});

const card = (by: Who, text: string, lane = "ideas", at = T0): Card => ({ t: "card", text, lane, by, at });
const vote = (by: Who, c: string): Vote => ({ t: "vote", card: c, by, at: T0 });
const react = (by: Who, c: string, kind: CardReaction["kind"]): CardReaction => ({ t: "react", card: c, kind, by, at: T0 });
const stack = (by: Who, c: string, onto: string): Stack => ({ t: "stack", card: c, onto, by, at: T0 });

/** What a person's board looks like, in words: lane by lane, each card with its votes. */
const sees = (s: Seat) => boardOf(s.room.entries(), KIND, s.who.id).lanes.map((l) => [l.lane.id, l.cards.map((c) => `${c.card.text}:${c.votes}`)]);
const names = (s: Seat) => s.live.snapshot().people.map((p) => p.name);
const others = (s: Seat) => s.room.presence().map((p) => p.name).sort();

/** Wait until everyone sees the same board; returns it. */
async function agree(seats: Seat[]) {
  await vi.waitFor(() => {
    const first = JSON.stringify(sees(seats[0] as Seat));
    for (const s of seats) expect(JSON.stringify(sees(s)), `${s.who.name}'s board`).toBe(first);
  });
  return sees(seats[0] as Seat);
}

describe("joining a live session", () => {
  it("shows everyone who is already here to each person who joins, the late joiner included", async () => {
    const c = crowd();
    const a = await join(c, amy), b = await join(c, bea), d = await join(c, dev);
    await vi.waitFor(() => {
      expect(others(a)).toEqual(["Bea", "Dev"]);
      expect(others(b)).toEqual(["Amy", "Dev"]);
      expect(others(d)).toEqual(["Amy", "Bea"]);
    });
    // Eli joins after everyone else is settled: the people here show at once, not on their next heartbeat.
    const e = await join(c, eli);
    await vi.waitFor(() => expect(others(e)).toEqual(["Amy", "Bea", "Dev"]));
    await vi.waitFor(() => expect(others(a)).toEqual(["Bea", "Dev", "Eli"]));
  });

  it("starts with one host, whom everyone sees, and refuses a second start", async () => {
    const c = crowd();
    const a = await join(c, amy), b = await join(c, bea), e = await join(c, eli);
    await vi.waitFor(() => expect(others(a)).toHaveLength(2));
    expect(await a.live.start({ title: "Offsite ideas", kind: KIND })).toEqual({ ok: true });
    for (const s of [a, b, e]) {
      await vi.waitFor(() => expect(s.live.snapshot().phase).toBe("live"));
      expect(s.live.snapshot().state?.host.id).toBe("amy");
      expect(s.live.snapshot().hostHere).toBe(true);
      // The host comes first in everyone's list of people.
      expect(names(s)[0]).toBe("Amy");
    }
    expect(a.live.snapshot().canControl).toBe(true);
    expect(b.live.snapshot().canControl).toBe(false);
    expect(await b.live.start({ title: "Mine instead", kind: KIND })).toMatchObject({ ok: false, reason: "already_live" });
    // Someone joining once the session runs lands in it, with the same host.
    const d = await join(c, dev);
    await vi.waitFor(() => expect(d.live.snapshot().phase).toBe("live"));
    expect(d.live.snapshot().state?.host.name).toBe("Amy");
  });
});

describe("everyone writing at once", () => {
  it("ends with the same cards, in the same order, on every board", async () => {
    const c = crowd();
    const seats = [await join(c, amy), await join(c, bea), await join(c, cal), await join(c, dev), await join(c, eli)];
    // Five people add three cards each, all in the same moment, with the same timestamp.
    await Promise.all(seats.flatMap((s) => [1, 2, 3].map((n) => s.room.update(`c-${s.who.id}-${n}`, card(s.who, `${s.who.name} ${n}`)))));
    const board = await agree(seats);
    expect((board[0] as [string, string[]])[1]).toHaveLength(15);
    expect(c.log(ROOM)).toHaveLength(15);
  });

  it("counts every vote when several people vote for the same card at once, and each takes back only their own", async () => {
    const c = crowd();
    const seats = [await join(c, amy), await join(c, bea), await join(c, cal), await join(c, dev)];
    const [a, b] = seats as [Seat, Seat];
    await a.room.update("idea", card(amy, "Hack week"));
    await agree(seats);
    await Promise.all(seats.map((s) => s.room.update(voteId("idea", s.who.id), vote(s.who, "idea"))));
    expect(await agree(seats)).toEqual([["ideas", ["Hack week:4"]], ["shortlist", []], ["decided", []]]);
    await b.room.remove(voteId("idea", "bea"));
    expect(await agree(seats)).toEqual([["ideas", ["Hack week:3"]], ["shortlist", []], ["decided", []]]);
    const view = boardOf(b.room.entries(), KIND, "bea").lanes[0]?.cards[0];
    expect(view?.mine).toBe(false);
    expect(view?.voters).toEqual(expect.arrayContaining(["Amy", "Cal", "Dev"]));
  });

  it("keeps a card moved by one person and edited by another at the same moment as both", async () => {
    const c = crowd();
    const seats = [await join(c, amy), await join(c, bea)];
    const [a, b] = seats as [Seat, Seat];
    await a.room.update("idea", card(amy, "Hack week"));
    await agree(seats);
    const base = a.room.get("idea")?.value as Card;
    await Promise.all([a.room.patch("idea", { lane: "shortlist" }, base), b.room.patch("idea", { text: "Hack week in March" }, base)]);
    expect(await agree(seats)).toEqual([["ideas", []], ["shortlist", ["Hack week in March:0"]], ["decided", []]]);
  });

  it("shows the same reactions to everyone, one per person and kind", async () => {
    const c = crowd();
    const seats = [await join(c, amy), await join(c, bea), await join(c, cal)];
    const [a, b, k] = seats as [Seat, Seat, Seat];
    await a.room.update("idea", card(amy, "Hack week"));
    await agree(seats);
    await Promise.all([
      a.room.update(reactId("idea", "amy", "love"), react(amy, "idea", "love")),
      b.room.update(reactId("idea", "bea", "love"), react(bea, "idea", "love")),
      k.room.update(reactId("idea", "cal", "laugh"), react(cal, "idea", "laugh")),
      // Bea presses Love twice in a row: still one.
      b.room.update(reactId("idea", "bea", "love"), react(bea, "idea", "love")),
    ]);
    const tally = (s: Seat) => (reactionsOf(s.room.entries(), s.who.id).get("idea") ?? []).map((r) => `${r.kind}:${r.count}:${r.mine}`);
    await vi.waitFor(() => {
      expect(tally(a)).toEqual(expect.arrayContaining(["love:2:true", "laugh:1:false"]));
      expect(tally(b)).toEqual(expect.arrayContaining(["love:2:true", "laugh:1:false"]));
      expect(tally(k)).toEqual(expect.arrayContaining(["love:2:false", "laugh:1:true"]));
    });
  });
});

describe("grouping cards while others change them", () => {
  async function three(c: Crowd) {
    const seats = [await join(c, amy), await join(c, bea), await join(c, cal)];
    const a = seats[0] as Seat;
    for (const [id, text] of [["x", "Onboarding"], ["y", "First run"], ["z", "Welcome email"], ["w", "Pricing"]]) await a.room.update(id as string, card(amy, text as string));
    await agree(seats);
    return seats as [Seat, Seat, Seat];
  }
  const piles = (s: Seat) => {
    const entries = s.room.entries();
    return [...stacksOf(entries, boardOf(entries, KIND, s.who.id)).piles].map(([top, under]) => `${top}<${[...under].sort().join(",")}`).sort();
  };

  it("builds one stack when two people drop cards onto the same card at once", async () => {
    const c = crowd();
    const [a, b, k] = await three(c);
    await Promise.all([a.room.update(stackId("y"), stack(amy, "y", "x")), b.room.update(stackId("z"), stack(bea, "z", "x"))]);
    await vi.waitFor(() => { for (const s of [a, b, k]) expect(piles(s)).toEqual(["x<y,z"]); });
  });

  it("makes no stack of either card when two people stack two cards on each other at once", async () => {
    const c = crowd();
    const [a, b, k] = await three(c);
    await Promise.all([a.room.update(stackId("x"), stack(amy, "x", "y")), b.room.update(stackId("y"), stack(bea, "y", "x"))]);
    await vi.waitFor(() => expect(c.log(ROOM).filter((o) => o.op === "set" && o.id.startsWith("s:"))).toHaveLength(2));
    await vi.waitFor(() => { for (const s of [a, b, k]) expect(s.room.entries().filter((e) => e.value.t === "stack")).toHaveLength(2); });
    for (const s of [a, b, k]) expect(piles(s)).toEqual([]);
  });

  it("lets the stacked cards stand alone again when someone deletes the top card meanwhile", async () => {
    const c = crowd();
    const [a, b, k] = await three(c);
    await Promise.all([a.room.update(stackId("y"), stack(amy, "y", "x")), b.room.remove("x")]);
    await vi.waitFor(() => { for (const s of [a, b, k]) expect(sees(s)[0]?.[1]).toHaveLength(3); });
    for (const s of [a, b, k]) expect(piles(s)).toEqual([]);
  });

  it("takes a card out of its stack for everyone when someone moves it to another lane", async () => {
    const c = crowd();
    const [a, b, k] = await three(c);
    await a.room.update(stackId("y"), stack(amy, "y", "x"));
    await vi.waitFor(() => { for (const s of [a, b, k]) expect(piles(s)).toEqual(["x<y"]); });
    await b.room.patch("y", { lane: "shortlist" }, b.room.get("y")?.value as Card);
    await vi.waitFor(() => { for (const s of [a, b, k]) expect(piles(s)).toEqual([]); });
  });
});

describe("dropping off and coming back", () => {
  it("keeps what someone writes while cut off, and everyone has it once they are back", async () => {
    const c = crowd();
    const seats = [await join(c, amy), await join(c, bea), await join(c, cal)];
    const [a, b, k] = seats as [Seat, Seat, Seat];
    await a.room.update("idea", card(amy, "Hack week"));
    await agree(seats);

    c.drop(bea);
    await vi.waitFor(() => expect(b.room.status).toBe("offline"));
    // Bea keeps working: a card and a vote. Bea sees them at once; nobody else does yet.
    await b.room.update("c-bea", card(bea, "Pairing day", "ideas", T0 + 1));
    await b.room.update(voteId("idea", "bea"), vote(bea, "idea"));
    expect(sees(b)[0]?.[1]).toEqual(["Hack week:1", "Pairing day:0"]);
    // Meanwhile the others carry on.
    await k.room.update("c-cal", card(cal, "Demo Friday", "ideas", T0 + 2));
    await a.room.update(voteId("idea", "amy"), vote(amy, "idea"));
    await vi.waitFor(() => expect(sees(a)[0]?.[1]).toEqual(["Hack week:1", "Demo Friday:0"]));
    expect(sees(a)[0]?.[1]).not.toContain("Pairing day:0");

    await c.restore(bea);
    await vi.waitFor(() => expect(b.room.status).toBe("live"));
    const board = await agree(seats);
    expect(board[0]).toEqual(["ideas", ["Hack week:2", "Pairing day:0", "Demo Friday:0"]]);
    // Nothing was written twice and nothing is left waiting on Bea's side.
    expect(c.log(ROOM).filter((o) => o.op === "set" && o.id === "c-bea")).toHaveLength(1);
    expect(b.room.entries().some((e) => (e as { pending?: boolean }).pending)).toBe(false);
  });

  it("sees someone who drops off leave once their silence runs out, and come back when they do", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    const c = crowd();
    const a = await join(c, amy, 20_000), b = await join(c, bea, 20_000);
    await vi.advanceTimersByTimeAsync(10);
    expect(others(a)).toEqual(["Bea"]);
    c.drop(bea);
    // Shorter than the silence a person is allowed: Bea is still shown, as a brief hiccup should not make Bea vanish.
    await vi.advanceTimersByTimeAsync(30_000);
    expect(others(a)).toEqual(["Bea"]);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(others(a)).toEqual([]);
    await c.restore(bea);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(others(a)).toEqual(["Bea"]);
    expect(others(b)).toEqual(["Amy"]);
  });

  it("lets someone take over when the host drops off, and only once the host is really gone", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    const c = crowd();
    const a = await join(c, amy, 20_000), b = await join(c, bea, 20_000), k = await join(c, cal, 20_000);
    await vi.advanceTimersByTimeAsync(10);
    expect((await a.live.start({ title: "Offsite ideas", kind: KIND })).ok).toBe(true);
    await vi.advanceTimersByTimeAsync(10);
    expect(b.live.snapshot().hostHere).toBe(true);
    expect(b.live.snapshot().canTakeOver).toBe(false);
    c.drop(amy);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(b.live.snapshot().hostHere).toBe(false);
    expect(b.live.snapshot().canTakeOver).toBe(true);
    expect(await b.live.takeOver()).toEqual({ ok: true });
    await vi.advanceTimersByTimeAsync(10);
    expect(k.live.snapshot().state?.host.name).toBe("Bea");
    expect(k.live.snapshot().canTakeOver).toBe(false);
    // Amy comes back as a guest: Bea runs it now.
    await c.restore(amy);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(a.live.snapshot().state?.host.name).toBe("Bea");
    expect(a.live.snapshot().canControl).toBe(false);
  });

  it("closing the window is a goodbye the others see at once", async () => {
    const c = crowd();
    const a = await join(c, amy), b = await join(c, bea), k = await join(c, cal);
    await vi.waitFor(() => expect(others(a)).toEqual(["Bea", "Cal"]));
    leave(b);
    await vi.waitFor(() => expect(others(a)).toEqual(["Cal"]));
    expect(others(k)).toEqual(["Amy"]);
    expect(c.openLines(ROOM)).toBe(2);
  });
});

describe("ending the session", () => {
  it("ends for everyone at once, and everyone's recap is the same", async () => {
    const c = crowd();
    const seats = [await join(c, amy), await join(c, bea), await join(c, cal)];
    const [a, b, k] = seats as [Seat, Seat, Seat];
    await vi.waitFor(() => expect(others(a)).toHaveLength(2));
    await a.live.start({ title: "Offsite ideas", kind: KIND });
    await Promise.all([
      a.room.update("one", card(amy, "Hack week")),
      b.room.update("two", card(bea, "Pairing day")),
      k.room.update("three", card(cal, "Demo Friday")),
    ]);
    await agree(seats);
    await Promise.all([b.room.update(voteId("two", "bea"), vote(bea, "two")), k.room.update(voteId("two", "cal"), vote(cal, "two")), a.room.update(voteId("one", "amy"), vote(amy, "one"))]);
    await agree(seats);
    // A guest cannot end it; the host can.
    expect(await b.live.end()).toMatchObject({ ok: false, reason: "not_host" });
    expect(await a.live.end()).toEqual({ ok: true });
    for (const s of seats) await vi.waitFor(() => expect(s.live.snapshot().phase).toBe("ended"));
    const recap = (s: Seat) => recapOf(boardOf(s.room.entries(), KIND, s.who.id)).top.map((t) => `${t.text}:${t.votes}`);
    expect(recap(a)).toEqual(["Pairing day:2", "Hack week:1"]);
    expect(recap(b)).toEqual(recap(a));
    expect(recap(k)).toEqual(recap(a));
    // Signals stop with the session: a reaction after the end does nothing.
    expect(b.live.react("applause")).toBe(false);
  });
});
