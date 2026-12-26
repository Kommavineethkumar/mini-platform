// What a phrase about the team is read as, on a fixed clock (Thursday 24 December 2026, 11:20 on the wall), and what it finds.
import { describe, expect, it } from "vitest";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { findByTeam, inWhatWasSaid, mayMiss, readByTeam, widerTeam, type ByTeam, type TeamKnown, type TeamWho } from "./byTeam";
import type { ByTimeReading } from "./byTime";
import type { DiscussionEntry } from "./itemDiscussionsLogic";
import type { ActivityEntry } from "./teamActivityLogic";
import { teamIndex, type TeamSources } from "./teamFind";
import type { ShelfEntry } from "./teamShelfLogic";

const at = (d: number, h = 0, min = 0) => new Date(2026, 11, d, h, min).getTime();
const NOW = at(24, 11, 20), HOUR = 3_600_000;
const r: ByTimeReading = { now: NOW, order: "dmy", weekStart: 1 };
const CANVAS = "dev.mini.canvas", NOTES = "dev.mini.notes";
const priya = { id: "u_priya", name: "Priya Nair" }, sam = { id: "u_sam", name: "Sam" }, me = { id: "u_me", name: "Asha" };
const known: TeamKnown = { people: new Map([priya, sam, me].map((p) => [p.id, p.name])), apps: [{ id: CANVAS, name: "Canvas" }, { id: NOTES, name: "Notes" }, { id: "dev.mini.trips", name: "Trips" }], me: me.id };

const who = (w: TeamWho) => (w.who === "people" ? w.names.join("+") : w.who);
const day = (t: number) => new Date(t).getDate();
/** "Priya Nair shared [budget] in Canvas 14-21 to me +quiet" */
const said = (b: ByTeam | null) => b && [who(b.by), b.what, b.words && `[${b.words}]`, b.app && `in ${b.app.name}`, b.span && `${day(b.span.from)}-${day(b.span.to)}`, b.to && `to ${who(b.to)}`, b.quiet && "+quiet", b.each && "+each"].filter(Boolean).join(" ");
const read = (typed: string) => said(readByTeam(typed, r, known));

describe("a phrase about what the team did", () => {
  it.each([
    ["what Priya shared last week", "Priya Nair shared 14-21"],
    ["What did Priya share last week?", "Priya Nair shared 14-21"],
    ["show me everything Priya Nair has shared", "Priya Nair shared"],
    ["things sam shared with me", "Sam shared"],
    ["what priya shared in canvas yesterday", "Priya Nair shared in Canvas 23-24"],
    ["canvases priya shared", "Priya Nair shared in Canvas"],
    ["shared with me", "others shared"],
    ["shared with us this week", "others shared 21-28"],
    ["recently shared", "others shared"],
    ["shared by the team last week", "others shared 14-21"],
    ["shared by priya", "Priya Nair shared"],
    ["what have I shared", "me shared"],
    ["what sam kept", "Sam shared"],
    ["put on the shelf by priya", "Priya Nair shared"],
    ["what the team changed today", "others changed 24-25"],
    ["what has the team changed today", "others changed 24-25"],
    ["what changed today", "others changed 24-25"],
    ["what did sam work on yesterday", "Sam any 23-24"],
    ["what has sam been up to", "Sam any"],
    ["what is the team doing", "others any"],
    ["what did I miss?", "others any"],
    ["what have I missed since yesterday", "others any 23-24"],
    ["catch me up on canvas", "others any in Canvas"],
    ["what's new from Priya", "Priya Nair any"],
    ["any news from the team this week", "others any 21-28"],
    ["what happened to the launch plan", "others any [launch plan]"],
    ["what's happening in notes today", "others any in Notes 24-25"],
    ["notes changed by sam", "Sam changed in Notes"],
    ["handed to me", "others handed to me"],
    ["what priya gave me", "Priya Nair handed to me"],
    ["handed to me by priya last week", "Priya Nair handed 14-21 to me"],
    ["what did I hand to sam", "me handed to Sam"],
    ["what did we decide about pricing", "all decided [pricing]"],
    ["what did we decide last week", "all decided 14-21"],
    ["what did Priya say about pricing", "Priya Nair said [pricing]"],
    ["what did priya say about the launch last week", "Priya Nair said [the launch] 14-21"],
    ["what has the team said about pricing", "others said [pricing]"],
    ["what did we discuss yesterday", "all said 23-24"],
    ["who said ship it", "all said [ship it]"],
    ["who asked about pricing last week", "all said [pricing] 14-21"],
    ["where did we decide on the logo", "all said [the logo]"],
    ["has anyone mentioned the budget?", "all said [the budget]"],
    ["did anyone say anything about pricing", "all said [pricing]"],
    ["comments about pricing", "all said [pricing]"],
    ["comments about pricing in notes", "all said [pricing] in Notes"],
    ["who said beta in the canvas last week", "all said [beta] in Canvas 14-21"],
    ["what did priya say about launch in notes", "Priya Nair said [launch] in Notes"],
    ["who said beta in berlin", "all said [beta in berlin]"],
    ["who changed the launch plan?", "all changed [launch plan] +each"],
    ["who has been working on launch plan this week", "all any [launch plan] 21-28 +each"],
    ["who do I ask about the launch plan?", "all any [launch plan] +each"],
    ["who changed the logo in canvas", "all changed [logo] in Canvas +each"],
    ["who knows about pricing", "all any [pricing] +each"],
    ["who should we talk to about pricing in notes", "all any [pricing] in Notes +each"],
    ["who shared the logo with me", "all shared [logo] +each"],
    ["who changed canvases today", "all changed in Canvas 24-25 +each"],
    ["decisions about pricing", "all decided [pricing]"],
    ["team discussions this week", "all said 21-28"],
    ["priya's comments", "Priya Nair said"],
    ["what did we decide about pricing last week", "all decided [pricing] 14-21"],
    ["what was decided about the launch", "all decided [the launch]"],
    ["decided by priya", "Priya Nair decided"],
    ["team decisions", "all decided"],
    ["decisions last week", "all decided 14-21"],
    ["priya's decisions", "Priya Nair decided"],
    ["from priya", "Priya Nair any"],
    ["from the team since monday", "others any 21-24"],
    ["canvas from priya", "Priya Nair any in Canvas"],
    ["canvas items from priya yesterday", "Priya Nair any in Canvas 23-24"],
    ["priya's canvases", "Priya Nair any in Canvas"],
    ["sam's changes today", "Sam changed 24-25"],
    ["budget from priya", "Priya Nair any [budget] +quiet"],
    ["priya's launch plan", "Priya Nair any [launch plan] +quiet"],
    ["what priya shared about pricing", "Priya Nair shared [pricing]"],
  ])("reads %s", (typed, want) => { expect(read(typed)).toBe(want); });

  it.each([
    // Their own words, or another reader's.
    "what did I change yesterday", "what did we change yesterday", "what did I do last week", "changed today", "files changed today", "notes from yesterday",
    "priya's tasks", "tasks for priya", "message priya", "priya's email", "priya", "ask priya about pricing",
    // Nobody here, and nothing that can be known.
    "what ravi shared last week", "from ravi", "shared with priya", "what sam shared with priya", "letters from home",
    // Titles and things to do.
    "launch plan", "shared", "shared budget", "decisions", "decisions log", "team", "handed", "by the way", "remind me to call the team",
    "add a note from priya", "send the plan to sam", "translate notes from priya",
    // Nothing has happened tomorrow.
    "what priya shared tomorrow",
  ])("leaves %s alone", (typed) => { expect(read(typed)).toBeNull(); });

  it("costs a key pressed next to nothing, also for a long line", () => {
    const from = performance.now();
    for (let i = 0; i < 200; i++) { readByTeam(`what did the team that shared the ${i} thing by from share with that by`, r, known); readByTeam("shared ".repeat(12).trim(), r, known); }
    expect(performance.now() - from).toBeLessThan(2000);
  });
});

const shelf = (key: string, title: string, when: number, by = priya, app = CANVAS): ShelfEntry => ({ id: discussionEntryId(app, key), app, key, title, by, at: when, pos: 0, seq: 1 }) as ShelfEntry;
const did = (key: string, title: string, when: number, by = priya, words = ["added a card"], app = CANVAS): ActivityEntry => ({ id: `${key}-${by.id}`, app, key, title, by, at: when, did: words, seq: 1 });
const talk = (key: string, title: string, over: Partial<DiscussionEntry>): DiscussionEntry =>
  ({ id: discussionEntryId(CANVAS, key), app: CANVAS, key, title, conversation: `c_${key}`, count: 1, lastSeq: 1, lastAt: NOW - HOUR, last: sam, seq: 1, ...over });
const from = (over: Partial<TeamSources>) => teamIndex({ shelf: [], discussions: [], activity: [], people: [], views: [], me: me.id, app: () => ({ name: "Canvas" }), ...over });
const find = (typed: string, over: Partial<TeamSources>) => {
  const b = readByTeam(typed, r, known);
  return b && findByTeam(b, from(over), me.id).map((e) => `${e.did}: ${e.decision?.text ?? e.item.title}`);
};

describe("what it finds", () => {
  const week = { shelf: [shelf("a", "Launch plan", at(16)), shelf("b", "Budget", at(22)), shelf("c", "Hiring", at(17), sam)], activity: [did("d", "Pricing", at(18), priya, ["shared it"]), did("e", "Roadmap", at(19)), did("f", "My list", at(18), me, ["shared it"])] };
  it("is what that person put in front of the team in that time, the newest first", () => {
    expect(find("what priya shared last week", week)).toEqual(["changed: Pricing", "kept: Launch plan"]);
    expect(find("shared by the team last week", week)).toEqual(["changed: Pricing", "kept: Hiring", "kept: Launch plan"]);
    expect(find("what have i shared", week)).toEqual(["changed: My list"]);
    expect(find("what priya shared about launch", week)).toEqual(["kept: Launch plan"]);
    expect(find("notes priya shared", week)).toEqual([]);
  });
  it("lists an item once, with the last that was done with it", () => {
    const one = { shelf: [shelf("a", "Launch plan", at(20))], activity: [did("a", "Launch plan", at(23)), did("a", "Launch plan", at(24), sam)], discussions: [talk("a", "Launch plan", {})] };
    expect(find("from priya", one)).toEqual(["changed: Launch plan"]);
    expect(find("from the team", one)).toEqual(["said: Launch plan"]);
  });
  it("knows what was handed to whom, and each decision by its own words", () => {
    const talks = { discussions: [talk("a", "Launch plan", { with: { to: me, by: priya, at: at(20) }, decided: [{ id: "m1", seq: 1, text: "Launch on Monday", by: priya, at: at(20) }, { id: "m2", seq: 2, text: "Pricing stays", by: sam, at: at(21) }] }), talk("b", "Budget", { with: { to: sam, by: priya, at: at(21) } })] };
    expect(find("handed to me", talks)).toEqual(["handed: Launch plan"]);
    expect(find("what priya gave sam", talks)).toEqual(["handed: Budget"]);
    expect(find("team decisions", talks)).toEqual(["decided: Pricing stays", "decided: Launch on Monday"]);
    expect(find("what did we decide about pricing", talks)).toEqual(["decided: Pricing stays"]);
    expect(find("decided by priya", talks)).toEqual(["decided: Launch on Monday"]);
  });
  it("says when older changes may be gone, only where the phrase reaches that far back", () => {
    const full = from({ activity: Array.from({ length: 180 }, (_, i) => did(`k${i}`, `Item ${i}`, at(24) - i * HOUR)) });
    const miss = (typed: string) => { const b = readByTeam(typed, r, known); return b && mayMiss(b, full); };
    expect([miss("what changed today"), miss("from priya"), miss("team decisions"), miss("what priya shared last month")]).toEqual([false, true, false, true]);
  });
  it("has words for the Portal only where what was said or decided is asked for", () => {
    const words = (typed: string) => { const b = readByTeam(typed, r, known); return b && inWhatWasSaid(b); };
    expect(["what did priya say about the launch", "who said ship it", "what did we decide about pricing", "what did priya say", "team decisions", "what priya shared about pricing", "budget from priya"].map(words))
      .toEqual(["launch", "ship it", "pricing", "", null, null, null]);
  });

  it("offers a who without its time, then whatever anybody did", () => {
    const wide = (typed: string) => { const b = readByTeam(typed, r, known); return b && widerTeam(b); };
    expect(wide("who shared budget today")?.typed).toBe("who shared budget");
    expect(wide("who shared budget")).toEqual({ typed: "who worked on budget", says: "everyone who did something with it" });
    expect(wide("who worked on budget")).toBeNull();
    for (const t of ["who shared budget", "who handed over budget", "who changed budget", "who worked on budget"]) expect(read(t), t).toContain("[budget] +each");
  });

  it("leaves a who alone that names nothing of the team's", () => {
    expect(["who changed this", "who changed it", "who changed", "who is priya", "who shared anything", "who to call"].map(read)).toEqual([null, null, null, null, null, null]);
  });

  it("offers more in words it reads itself", () => {
    for (const typed of ["what priya shared last week", "handed to me yesterday", "what did we decide about pricing", "what changed today", "what have I shared in canvas"]) {
      const b = readByTeam(typed, r, known), wide = b && widerTeam(b);
      expect(read(wide?.typed ?? ""), typed).toBeTruthy();
    }
    const plain = readByTeam("from priya", r, known);
    expect(plain && widerTeam(plain)).toBeNull();
  });
});
