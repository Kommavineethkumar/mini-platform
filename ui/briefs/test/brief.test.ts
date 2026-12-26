// Conversations as briefs (src/brief.ts): sentences and questions, days named, answers to one line, whose turn, and the days row.
import { describe, expect, it } from "vitest";
import type { Address, ChatMessage, Message } from "@mini/types";
import { answerBody, answersOf, briefOf, dayLabel, daysIn, linesOf, readAnswer, short, standingOf, stopsOf } from "../src/brief";

const ME = "user:me" as Address, PRIYA = "user:priya" as Address, AVA = "user:ava" as Address;
const NAMES = { [ME]: "Vinny", [PRIYA]: "Priya Shah", [AVA]: "Ava Ross" };
const at = (day: string, hour = 10) => new Date(`${day}T${String(hour).padStart(2, "0")}:00:00`).getTime();
let seq = 0;
const msg = (from: Address, body: string, day = "2026-12-20", o: Partial<Message> = {}): Message =>
  ({ id: `m${++seq}`, conversation: "c", seq, from, body, mentions: [], hops: 0, at: at(day), ...o }) as Message;
const read = (items: ChatMessage[]) => briefOf(items, answersOf(items, NAMES));
const line = (m: Message, n: number) => { const l = linesOf(m.body)[n]; if (!l) throw new Error("no line"); return l; };

describe("the lines of a message", () => {
  it("keeps where each sentence stands, and knows a question from a quote and a greeting", () => {
    const body = "Hi both. Can we move it?\n> old question?\nHow are you?\n  Who signs off (Leo?)";
    const lines = linesOf(body);
    expect(lines.map((l) => body.slice(l.start, l.end))).toEqual(lines.map((l) => l.text));
    expect(lines.filter((l) => l.question).map((l) => l.text)).toEqual(["Can we move it?", "Who signs off (Leo?)"]);
    expect(lines.filter((l) => l.quoted).map((l) => l.text)).toEqual(["> old question?"]);
  });
  it("does not take the question mark in an address for a question", () => {
    expect(linesOf("The page is https://example.com/a?b=c and it works.").map((l) => l.question)).toEqual([false]);
  });
  it("leaves a link to an item whole, and does not take it for a question", () => {
    const link = "mini://open?app=dev.mini.canvas&item=Team%2FQ4%20plan.v2&ws=ws1";
    expect(linesOf(`Have a look at ${link}. Is it right?`).map((l) => [l.text, l.question])).toEqual([[`Have a look at ${link}.`, false], ["Is it right?", true]]);
  });
});

describe("the days a line names", () => {
  it("counts from the day it was written", () => {
    expect(daysIn("Creatives final on 27 Jan, live March 3rd 2027", "2026-12-20")).toEqual(["2027-01-27", "2027-03-03"]);
    expect(daysIn("Can you do it by Friday or tomorrow?", "2026-12-22")).toEqual(["2026-12-25", "2026-12-23"]);
  });
  it("leaves out what looks back, habits, and what could be two days", () => {
    for (const s of ["As we said last Friday", "every Monday", "on 5/3", "I sat down", "we may 5 of us", "24/7"]) expect(daysIn(s, "2026-12-20")).toEqual([]);
  });
});

describe("what is still asked", () => {
  const ask = () => msg(PRIYA, "Can we move it to 27 Jan? Who signs off the hero set?");
  it("is every question until someone else writes", () => {
    const q = ask();
    expect(read([q]).open.map((p) => p.line.text)).toEqual(["Can we move it to 27 Jan?", "Who signs off the hero set?"]);
    expect(read([q, msg(PRIYA, "Any news?")]).open).toHaveLength(3);
    expect(read([q, msg(AVA, "Yes to both.")]).open).toEqual([]);
  });
  it("an answer to one line settles that line only, and is found beside it", () => {
    const q = ask();
    const a = msg(ME, answerBody(line(q, 0).text, "Works for me.", NAMES), "2026-12-21", { replyTo: q.id });
    expect(read([q, a]).open.map((p) => p.line.text)).toEqual(["Who signs off the hero set?"]);
    expect([...answersOf([q, a], NAMES)].map(([k, v]) => [k, v.map((x) => x.words)])).toEqual([[`${q.id}:0`, ["Works for me."]]]);
  });
  it("a waiting answer counts too, and one whose line is gone is only a reply", () => {
    const q = ask();
    const pending = { pending: true, clientId: "x", conversation: "c", replyTo: q.id, at: at("2026-12-21"), body: answerBody(line(q, 1).text, "Leo", NAMES) } as ChatMessage;
    expect(read([q, pending]).open).toHaveLength(1);
    expect(answersOf([q, msg(ME, "> Something else?\n\nHm", "2026-12-21", { replyTo: q.id })], NAMES).size).toBe(0);
  });
  it("quotes a person by name, so nobody is mentioned twice", () => {
    const q = msg(PRIYA, `Is @{${ME}} free?`);
    const body = answerBody(line(q, 0).text, "Yes", NAMES);
    expect(body).toBe("> Is @Vinny free?\n\nYes");
    expect(readAnswer({ body, replyTo: q.id })).toEqual({ quote: "Is @Vinny free?", words: "Yes" });
    expect(answersOf([q, msg(ME, body, "2026-12-21", { replyTo: q.id })], NAMES).size).toBe(1);
  });
});

it("lists what was agreed, not what might be", () => {
  const items = [msg(PRIYA, "We agreed on the hero set. We have not decided the price. If Leo approved it we could start. Let's go with B.")];
  expect(read(items).agreed.map((p) => p.line.text)).toEqual(["We agreed on the hero set.", "Let's go with B."]);
});

describe("whose turn", () => {
  const dm = { kind: "dm" as const, members: [ME, PRIYA] }, channel = { kind: "channel" as const, members: [ME, PRIYA, AVA] }, mail = { kind: "mail" as const, members: [ME, PRIYA, AVA] };
  const turn = (c: typeof dm | typeof channel | typeof mail, ...m: Message[]) => standingOf(c, m, ME, NAMES).turn;
  it("in a pair goes by who asked last", () => {
    expect(turn(dm, msg(PRIYA, "Ping?"))).toBe("yours");
    expect(turn(dm, msg(PRIYA, "Ping?"), msg(ME, "Pong"))).toBeNull();
    expect(turn(dm, msg(ME, "Can you look?"))).toBe("theirs");
    expect(turn(dm, msg(ME, "Can you look?"), msg(PRIYA, "Thanks, all good"))).toBe("settled");
    expect(turn(dm, msg(PRIYA, "I am on the train"))).toBeNull();
    expect(turn(dm)).toBeNull();
  });
  it("in a group only when a mail asks everyone, or the reader is named", () => {
    expect(turn(channel, msg(PRIYA, "Thoughts?"))).toBeNull();
    expect(turn(channel, msg(PRIYA, `@{${ME}} please look`))).toBe("yours");
    expect(turn(mail, msg(PRIYA, "Who can help?"))).toBe("yours");
    expect(turn(mail, msg(PRIYA, `@{${AVA}} can you help?`))).toBeNull();
  });
  it("stays the reader's while others talk on, until the reader writes", () => {
    const ask = msg(PRIYA, `@{${ME}} is that all right with you?`);
    expect(turn(channel, ask, msg(AVA, "I like it"))).toBe("yours");
    expect(turn(channel, ask, msg(AVA, "I like it"), msg(ME, "Fine"))).toBeNull();
  });
  it("stays the reader's while one of several questions has an answer, and says which waits", () => {
    const q = msg(PRIYA, "Can we move it? Who gives the welcome? Do we keep the ferry?");
    const a = msg(AVA, answerBody(line(q, 1).text, "I will", NAMES), "2026-12-21", { replyTo: q.id });
    expect(standingOf(mail, [q, a], ME, NAMES)).toEqual({ turn: "yours", ask: { text: "Can we move it?", from: PRIYA, at: q.at, more: 1, message: q.id, line: { start: 0 } } });
  });
  it("does not read the question an answer quotes", () => {
    const q = msg(ME, "Can you look?");
    expect(turn(dm, q, msg(PRIYA, answerBody("Can you look?", "Done, it is live", NAMES), "2026-12-21", { replyTo: q.id }))).toBe("settled");
  });
  it("says nothing for someone who only reads through a bot", () => {
    expect(turn({ ...dm, members: [PRIYA, AVA] }, msg(PRIYA, "Ping?"))).toBeNull();
  });
});

describe("the days along the foot", () => {
  it("runs from what was said, over today, to what is ahead", () => {
    const items = [msg(PRIYA, "Final on 27 Jan.", "2026-12-20"), msg(AVA, "Fine", "2026-12-20"), msg(ME, "Good", "2026-12-21")];
    const stops = stopsOf(items, read(items).days, "2026-12-24");
    expect(stops.map((s) => [s.kind, s.day, s.count, s.who.length])).toEqual([["said", "2026-12-20", 2, 2], ["said", "2026-12-21", 1, 1], ["today", "2026-12-24", 0, 0], ["coming", "2027-01-27", 0, 0]]);
  });
  it("says nothing when there is one day and none ahead", () => {
    const items = [msg(PRIYA, "Hello")];
    expect(stopsOf(items, read(items).days, "2026-12-20")).toEqual([]);
  });
  it("names days near today in words", () => {
    expect(["2026-12-23", "2026-12-24", "2026-12-25"].map((d) => dayLabel(d, "2026-12-24"))).toEqual(["Yesterday", "Today", "Tomorrow"]);
  });
});

it("cuts long words at a space", () => {
  expect(short("one two three four", 12)).toBe("one two…");
  expect(short("short", 12)).toBe("short");
});
