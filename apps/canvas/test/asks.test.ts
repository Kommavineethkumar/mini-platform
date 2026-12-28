// Asking a teammate to look (asks.ts): who can be asked, whom a text asks, where a thread says it stands, the words of the notice,
// and a Canvas from before asks, which keeps working with threads that have one.
import { describe, expect, it } from "vitest";
import { askable, askedIn, askState, askWords, forMe, insertName, noticeOf, openWords, readMembers, suggestPeople } from "../src/asks";
import { taggedBots, type BoardBot } from "../src/boardBots";
import { newReply, newThread, resolution, threads, validNote, type Ask, type Note, type Thread, type ThreadId } from "../src/feedback";

const ASHA = { id: "u_asha", name: "Asha" }, BEN = { id: "u_ben", name: "Ben Okafor" }, F = "fa:1" as const;
const T = "t:aaaaaaaaaaaa" as ThreadId, NOTE = "11111111-2222-4333-8444-555555555555";
const ask = (o: Partial<Ask> = {}): Ask => ({ to: BEN, by: ASHA, at: 100, note: NOTE, ...o });
const thread = (o: Partial<Thread> = {}): Thread => ({ ...newThread(F, ASHA, "Is this right?", 50), ask: ask(), ...o });
const view = (t: Thread, ...replies: { id: string; value: ReturnType<typeof newReply> }[]) => {
  const v = threads([{ id: T, value: t, seq: 1 }, ...replies.map((r, i) => ({ ...r, seq: 10 + i }))], () => true)[0];
  if (!v) throw new Error("no thread");
  return v;
};
const reply = (n: number, by: { id: string; name: string }, at = 200) => ({ id: `r:${String(n).repeat(10)}`, value: newReply(T, by, "Yes", at) });

describe("who can be asked", () => {
  it("lists the people who can answer: not me, not those who may only look", () => {
    // A workspace calls a guest of the organisation a member: the list of guests says who they are.
    expect(readMembers({ members: [{ userId: "u_gus", name: "Gus", role: "member" }, { userId: "u_ben", name: "Ben", role: "member" }] }, "me", { members: [{ userId: "u_gus", name: "Gus", role: "guest" }, { userId: "u_ben", name: "Ben", role: "owner" }] })).toEqual([{ id: "u_ben", name: "Ben" }]);
    const got = readMembers({ members: [
      { userId: "u_ben", name: "Ben Okafor", email: "ben@acme.test", role: "member" }, { userId: "u_asha", name: "Asha", email: "a@acme.test", role: "manager" },
      { userId: "u_vic", name: "Vic", email: "v@acme.test", role: "viewer" }, { userId: "u_g", name: "Guest", role: "guest" }, { userId: "u_x", name: " ", email: "x@acme.test", role: "member" }, null, { name: "No id" },
    ] }, "u_asha");
    expect(got?.map((p) => [p.id, p.name])).toEqual([["u_ben", "Ben Okafor"], ["u_x", "x@acme.test"]]);
    expect(readMembers({ error: "no" }, "u_asha")).toBeNull();
  });
  it("calls two people of one name, and a person with a bot's name, by their address", () => {
    const people = [{ id: "1", name: "Ben", email: "ben.a@x.test" }, { id: "2", name: "Ben", email: "ben.b@x.test" }, { id: "3", name: "Reviewer", email: "r@x.test" }, { id: "4", name: "Cleo" }];
    expect(askable(people, ["Reviewer"]).map((p) => p.label)).toEqual(["ben.a@x.test", "ben.b@x.test", "r@x.test", "Cleo"]);
  });
});

describe("whom a text asks", () => {
  const people = askable([{ id: "u_ben", name: "Ben Okafor", email: "ben@x.test" }, { id: "u_b", name: "Ben" }, { id: "u_c", name: "Cleo" }]);
  const who = (text: string, bots: string[] = []) => { const a = askedIn(text, people, bots); return a && [a.who.person.id, ...a.others.map((o) => o.person.id)]; };
  it("is the first person named, by their whole name, in any case", () => {
    expect(who("@Ben Okafor is this right?")).toEqual(["u_ben"]);
    expect(who("hey @ben, look")).toEqual(["u_b"]);
    expect(who("@Cleo and @Ben Okafor")).toEqual(["u_c", "u_ben"]);
  });
  it("is nobody for an address, a longer word, a name without its sign, or a bot's tag", () => {
    for (const text of ["mail me@Ben", "@Benny", "Ben Okafor", "@", ""]) expect(who(text)).toBeNull();
    expect(who("@Ben Reviewer please", ["Ben Reviewer"])).toBeNull();
  });
  it("suggests by any word of the name, and writes the whole name", () => {
    expect(suggestPeople(people, "ok").map((p) => p.label)).toEqual(["Ben Okafor"]);
    expect(insertName("see @ok", { start: 4, query: "ok" }, "Ben Okafor")).toEqual({ text: "see @Ben Okafor ", caret: 16 });
  });
  it("a bot called Ben is not started by a question to Ben Okafor", () => {
    const bot: BoardBot = { key: "k", botId: "b", title: "Ben", added: 1 };
    expect(taggedBots("@Ben Okafor look", [bot])).toEqual([bot]);
    expect(taggedBots("@Ben Okafor look", [bot], ["Ben Okafor"])).toEqual([]);
    expect(taggedBots("@Ben look", [bot], ["Ben Okafor"])).toEqual([bot]);
  });
});

describe("where it stands", () => {
  it("waits, is taken on, is answered by the one asked, and is finished when resolved", () => {
    expect(askState(view(thread()))).toBe("waiting");
    expect(askState(view(thread(), reply(1, ASHA)))).toBe("waiting");
    expect(askState(view(thread({ ask: ask({ on: 150 }) })))).toBe("on");
    expect(askState(view(thread(), reply(1, BEN)))).toBe("answered");
    expect(askState(view(thread(resolution(ASHA, 300))))).toBeNull();
    expect(askState(view(thread({ ask: null })))).toBeNull();
  });
  it("asked in a reply, only what they write after it answers, whatever their clock says", () => {
    const before = reply(1, BEN, 9_999), asking = reply(2, ASHA, 60), after = reply(3, BEN, 1), t = thread({ ask: ask({ after: "r:2222222222" }) });
    expect(askState(view(t, before, asking))).toBe("waiting");
    expect(askState(view(t, before, asking, after))).toBe("answered");
    // The reply it was asked in has not come yet: an old answer is still not one.
    expect(askState(view(t, reply(1, BEN, 90)))).toBe("waiting");
  });
  it("says it to each of them in words, and counts what waits for me", () => {
    expect((["waiting", "on", "answered"] as const).map((s) => askWords(ask(), s, "u_x"))).toEqual(["Waiting for Ben Okafor", "Ben Okafor is on it", "Ben Okafor answered"]);
    expect((["waiting", "on", "answered"] as const).map((s) => askWords(ask(), s, BEN.id))).toEqual(["Asha asked you", "You are on it", "You answered"]);
    expect(forMe([view(thread())], BEN.id).size).toBe(1);
    expect(forMe([view(thread()), view(thread(), reply(1, BEN))], ASHA.id).size).toBe(0);
    expect(forMe([view(thread(), reply(1, BEN))], BEN.id).size).toBe(0);
    expect([openWords(5, 2), openWords(0, 2), openWords(5, 0)]).toEqual(["5 open, 2 for you", "2 for you", "5 open"]);
  });
});

describe("the notice", () => {
  const notice = (text: string) => noticeOf({ to: BEN, label: "Ben Okafor", board: "Launch", frame: "Pricing", text });
  it("mentions one person, names the board, the frame and the question", () => {
    expect(notice("@Ben Okafor is this right?")).toBe("@{user:u_ben} Question on the Launch board, about Pricing: is this right?");
    expect(notice("Is this right? @Ben Okafor")).toBe("@{user:u_ben} Question on the Launch board, about Pricing: Is this right?");
    expect(notice("@Ben Okafor")).toBe("@{user:u_ben} Question on the Launch board, about Pricing.");
  });
  it("tells nobody else, however they are written", () => {
    const body = notice("@Ben Okafor ask @Cleo, @{user:u_c} or cleo@x.test @cleo@x.test") ?? "";
    expect(body.match(/@/g)).toHaveLength(1);
  });
});

describe("the field on a thread", () => {
  it("is optional and checked", () => {
    expect(validNote(T, newThread(F, ASHA, "Hi", 1))).toBeNull();
    expect(validNote(T, thread())).toBeNull();
    expect(validNote(T, thread({ ask: null }))).toBeNull();
    expect(validNote(T, thread({ ask: ask({ on: 2, after: "r:aaaaaaaaaa" }) }))).toBeNull();
    // A later Canvas may add to it: the thread is still shown here.
    expect(validNote(T, { ...thread(), ask: { ...ask(), more: 1 } })).toBeNull();
    for (const bad of [1, {}, ask({ to: { id: "", name: "" } }), ask({ note: "x" }), ask({ on: "now" as never }), ask({ after: T as never })]) expect(validNote(T, { ...thread(), ask: bad })).not.toBeNull();
  });
  it("a Canvas from before asks shows the thread, answers it with an ordinary reply and resolves it without losing the ask", () => {
    // Its check, word for word where a thread is concerned: it looks at the keys it knows and lets others be.
    const older = (id: string, value: unknown): boolean => {
      const v = value as Record<string, unknown>, a = v.author as Record<string, unknown>;
      return /^t:[a-z0-9]{8,32}$/.test(id) && v.kind === "thread" && typeof a.id === "string" && typeof v.text === "string" && typeof v.created === "number" && typeof v.frame === "string" && (v.resolved === null || typeof v.resolved === "object");
    };
    expect(older(T, thread())).toBe(true);
    const answered: Note = newReply(T, BEN, "Yes, it is", 200);
    expect(askState(view(thread(), { id: "r:bbbbbbbbbb", value: answered }))).toBe("answered");
    // It resolves by writing the thread it read with one field changed.
    const closed = { ...thread(), ...resolution(BEN, 300) };
    expect(validNote(T, closed)).toBeNull();
    expect(closed.ask).toEqual(ask());
    expect(askState(view({ ...closed, ...resolution(null, 0) }))).toBe("waiting");
  });
});
