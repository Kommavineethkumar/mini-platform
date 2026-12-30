// Team space (Labs), the model: what one quiet read of a session finds, which sessions are going now and who is adding
// to them, who has been around, the four-week pulse, the team's rhythm and the words for each.
import { describe, expect, it } from "vitest";
import { listSessions, voteId, type Entry, type SessionInfo } from "../src/model";
import {
  agoText, comingText, marksOf, namesText, PULSE_DAYS, pulseDayText, rhythmOf, sessionsToRead, startWords, teamSpaceLab, teamView,
  type SessionRead,
} from "../src/teamPulse";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
// A Wednesday, mid-afternoon, local time.
const NOW = new Date(2026, 11, 16, 15, 0).getTime();

const ana = { id: "ana", name: "Ana" };
const ken = { id: "ken", name: "Ken" };
const me = { id: "me", name: "Rico" };

const session = (id: string, title: string, at: number, extra: Partial<SessionInfo> = {}): Entry<SessionInfo> =>
  ({ id, value: { title, kind: "brainstorm", by: ana, at, ...extra } });
const card = (id: string, by: typeof ana, at: number) => ({ id, value: { t: "card", text: `Card ${id}`, lane: "ideas", by, at } });

describe("one quiet read", () => {
  it("counts the cards and keeps who did what, newest first", () => {
    const read = marksOf([
      card("c1", ana, NOW - 30 * MIN),
      card("c2", ken, NOW - 5 * MIN),
      { id: voteId("c1", "ken"), value: { t: "vote", card: "c1", by: ken, at: NOW - 2 * MIN } },
      { id: "r:c1:ana:love", value: { t: "react", card: "c1", kind: "love", by: ana, at: NOW - 1 * MIN } },
      // An app's card counts on the board but is no person's doing.
      { id: "c3", value: { t: "card", text: "What changed", lane: "ideas", at: NOW - 3 * MIN, fromApp: "builder" } },
      // Anything that does not read as a session item is left out.
      { id: "junk", value: { t: "card", text: 42 } },
    ]);
    expect(read.marks.map((m) => [m.by.id, m.what])).toEqual([["ana", "react"], ["ken", "vote"], ["ken", "card"], ["ana", "card"]]);
    expect(read.cards).toBeGreaterThanOrEqual(2);
  });

  it("reads what is on now first, then the most recent, never what is still to come", () => {
    const list = listSessions([
      session("past1", "Old", NOW - 3 * DAY),
      session("past2", "Older", NOW - 5 * DAY),
      session("live", "Live", NOW - HOUR, { starts: NOW - HOUR, ends: NOW + HOUR }),
      session("later", "Later", NOW, { starts: NOW + DAY, ends: NOW + DAY + HOUR }),
    ], NOW);
    expect(sessionsToRead(list)).toEqual(["live", "past1", "past2"]);
    expect(sessionsToRead(list, 2)).toEqual(["live", "past1"]);
  });

  it("is off unless the lab is switched on", () => {
    expect(teamSpaceLab(undefined)).toBe(false);
    expect(teamSpaceLab({})).toBe(false);
    expect(teamSpaceLab({ labsTeamSpace: "yes" })).toBe(false);
    expect(teamSpaceLab({ labsTeamSpace: true })).toBe(true);
  });
});

describe("words", () => {
  it("says how long ago in the fewest clear words", () => {
    expect(agoText(NOW - 20_000, NOW)).toBe("just now");
    expect(agoText(NOW - 4 * MIN, NOW)).toBe("4 min ago");
    expect(agoText(NOW - 2 * HOUR, NOW)).toBe("2 hr ago");
    expect(agoText(NOW - 20 * HOUR, NOW)).toBe("yesterday");
    expect(agoText(NOW - 3 * DAY, NOW, "en-US")).toBe("Sunday");
    expect(agoText(NOW - 12 * DAY, NOW, "en-US")).toBe("Dec 4");
  });

  it("names people the way a person would", () => {
    expect(namesText([])).toBe("");
    expect(namesText(["Ana"])).toBe("Ana");
    expect(namesText(["Ana", "Ken"])).toBe("Ana and Ken");
    expect(namesText(["Ana", "Ken", "Lu"])).toBe("Ana, Ken and Lu");
    expect(namesText(["Ana", "Ken", "Lu", "Mo"])).toBe("Ana, Ken and 2 others");
    expect(namesText(["Ana", "Ana "])).toBe("Ana");
  });

  it("says when a coming session starts", () => {
    expect(comingText(NOW + 2 * HOUR, NOW, "en-US")).toBe("Today at 5:00 PM");
    expect(comingText(NOW + DAY, NOW, "en-US")).toBe("Tomorrow at 3:00 PM");
    expect(comingText(NOW + 2 * DAY, NOW, "en-US")).toBe("Fri, Dec 18 at 3:00 PM");
  });

  it("offers to start a session of a kind in plain words", () => {
    expect(startWords("brainstorm")).toBe("Start a brainstorm");
    expect(startWords("build")).toBe("Start a build session");
  });
});

describe("the team view", () => {
  const reads = (m: Record<string, ReturnType<typeof card>[]>) => new Map<string, SessionRead>(Object.entries(m).map(([k, v]) => [k, marksOf(v)]));

  it("shows a session as going while people are adding to it, with who is", () => {
    const list = listSessions([session("plan", "Spring planning", NOW - HOUR), session("old", "Retro", NOW - 2 * DAY)], NOW);
    const view = teamView({
      list, now: NOW, self: "me", here: [],
      reads: reads({ plan: [card("a", ana, NOW - 2 * MIN), card("b", ken, NOW - 4 * MIN), card("c", me, NOW - 6 * MIN)], old: [card("d", ana, NOW - 2 * DAY)] }),
    });
    expect(view.going.map((g) => g.row.session)).toEqual(["plan"]);
    expect(view.going[0].line).toBe("Ana and Ken are adding ideas");
    expect(view.going[0].writers.map((w) => w.id)).toEqual(["ana", "ken", "me"]);
    expect(view.lately.map((l) => l.row.session)).toEqual(["old"]);
  });

  it("goes quiet once nothing has landed for a while, unless it is on by its time", () => {
    const list = listSessions([
      session("plan", "Spring planning", NOW - HOUR),
      session("live", "Standup", NOW - 10 * MIN, { kind: "meeting", starts: NOW - 10 * MIN, ends: NOW + 20 * MIN }),
    ], NOW);
    const view = teamView({ list, now: NOW, here: [], reads: reads({ plan: [card("a", ana, NOW - 40 * MIN)] }) });
    expect(view.going.map((g) => [g.row.session, g.line])).toEqual([["live", "On now · 20 min left"]]);
  });

  it("does not take the cards a remix brought along for something done there", () => {
    const from = { session: "plan", title: "Spring planning", kind: "brainstorm" as const, makers: [me], people: 1, cards: 1 };
    const list = listSessions([session("remix", "Remix of Spring planning", NOW - MIN, { by: ken, from })], NOW);
    const carried = teamView({ list, now: NOW, self: "me", here: [], reads: reads({ remix: [card("a", me, NOW - 3 * MIN)] }) });
    expect(carried.going).toEqual([]);
    const added = teamView({ list, now: NOW, self: "me", here: [], reads: reads({ remix: [card("a", me, NOW - 3 * MIN), card("b", ken, NOW)] }) });
    expect(added.going.map((g) => g.line)).toEqual(["Ken is adding ideas"]);
  });

  it("says what I was doing when only I have been adding", () => {
    const list = listSessions([session("plan", "Spring planning", NOW - HOUR)], NOW);
    const view = teamView({ list, now: NOW, self: "me", here: [], reads: reads({ plan: [card("a", me, NOW - 3 * MIN)] }) });
    expect(view.going[0].line).toBe("You were adding ideas 3 min ago");
  });

  it("puts the people here first, then who did something last, and leaves me out", () => {
    const list = listSessions([session("plan", "Spring planning", NOW - 3 * HOUR, { by: me })], NOW);
    const view = teamView({
      list, now: NOW, self: "me",
      here: [{ id: "lu", name: "Lu", hue: 2 }, { id: "me", name: "Rico" }],
      reads: reads({ plan: [card("a", ana, NOW - 2 * HOUR), card("b", ana, NOW - 2 * HOUR - MIN), card("c", ken, NOW - HOUR)] }),
    });
    expect(view.people.map((p) => [p.name, p.here, p.did ?? null])).toEqual([
      ["Lu", true, null],
      ["Ken", false, "Added 1 card to Spring planning"],
      ["Ana", false, "Added 2 cards to Spring planning"],
    ]);
    expect(view.people[0].hue).toBe(2);
  });

  it("draws four weeks of pulse, busiest day tallest, and says it in words", () => {
    const list = listSessions([
      session("a", "A", NOW - HOUR),
      session("b", "B", NOW - 2 * DAY),
      session("c", "C", NOW - 40 * DAY),
    ], NOW);
    const view = teamView({ list, now: NOW, here: [], reads: reads({ a: [card("1", ana, NOW - HOUR), card("2", ken, NOW - HOUR)] }) });
    expect(view.pulse).toHaveLength(PULSE_DAYS);
    expect(view.pulse.at(-1)).toMatchObject({ today: true, sessions: 1, marks: 2, level: 4 });
    expect(view.pulse.at(-3)).toMatchObject({ sessions: 1, marks: 0 });
    expect(view.pulse.at(-3)!.level).toBeGreaterThan(0);
    expect(view.pulse.at(-3)!.level).toBeLessThan(4);
    expect(view.pulse.at(-2)!.level).toBe(0);
    expect(view.summary).toBe("2 sessions in the last 4 weeks.");
    expect(pulseDayText(view.pulse.at(-1)!, "en-US")).toBe("Wed, Dec 16: 1 session, 2 cards, votes and reactions");
    expect(pulseDayText(view.pulse.at(-2)!, "en-US")).toBe("Tue, Dec 15: quiet");
  });

  it("compares this week with the weeks before it", () => {
    const at = (days: number) => NOW - days * DAY;
    const quiet = listSessions([session("a", "A", at(1)), session("b", "B", at(8)), session("c", "C", at(9)), session("d", "D", at(15)), session("e", "E", at(16)), session("f", "F", at(22)), session("g", "G", at(23))], NOW);
    expect(teamView({ list: quiet, now: NOW, here: [], reads: new Map() }).week).toBe("This week: 1 session, quieter than usual.");
    const busy = listSessions([session("a", "A", at(1)), session("b", "B", at(2)), session("c", "C", at(3)), session("d", "D", at(9)), session("e", "E", at(16)), session("f", "F", at(23))], NOW);
    expect(teamView({ list: busy, now: NOW, here: [], reads: new Map() }).week).toBe("This week: 3 sessions, busier than usual.");
    expect(teamView({ list: listSessions([], NOW), now: NOW, here: [], reads: new Map() }).week).toBe("Nothing yet this week.");
  });

  it("finds the team's rhythm, and offers to start when it is that time and nothing is going", () => {
    // Four Wednesday afternoons in a row.
    const weds = [7, 14, 21, 28].map((d) => session(`w${d}`, `Week ${d}`, NOW - d * DAY + HOUR / 2));
    const view = teamView({ list: listSessions(weds, NOW), now: NOW, here: [], reads: new Map() });
    expect(view.rhythm?.text).toBe("The team mostly gathers on Wednesdays, in the afternoon.");
    expect(view.nudge).toEqual({ kind: "brainstorm", text: "Your team often gathers around now." });
    // Not on a Thursday, and not once something has happened today.
    expect(teamView({ list: listSessions(weds, NOW + DAY), now: NOW + DAY, here: [], reads: new Map() }).nudge).toBeNull();
    const today = [...weds, session("t", "Today", NOW - HOUR)];
    expect(teamView({ list: listSessions(today, NOW), now: NOW, here: [], reads: new Map() }).nudge).toBeNull();
  });

  it("says nothing about a rhythm until there is one", () => {
    expect(rhythmOf([NOW, NOW - DAY, NOW - 2 * DAY])).toBeNull();
    const scattered = [0, 1, 2, 3, 4, 5].map((d) => new Date(2026, 11, 7 + d, d % 2 === 0 ? 9 : 19).getTime());
    expect(rhythmOf(scattered)).toBeNull();
  });
});
