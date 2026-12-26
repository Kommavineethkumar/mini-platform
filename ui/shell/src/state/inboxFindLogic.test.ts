import { describe, expect, it } from "vitest";
import type { OrgNotification } from "@mini/types";
import { NONE, NO_FIND, chipsInSight, chipsOf, findIn, finding, hasWords, kindOf, pressChip, tick, tickTo, tickedIn, type FindChip } from "./inboxFindLogic";
import { flatten, group, toItems } from "./inboxLogic";

const me = () => "u";
let at = 100;
const note = (o: Record<string, unknown>): OrgNotification => ({ sender: "Ana", workspaceId: "ws_1", projectId: null, id: `n${at}`, createdAt: at--, readAt: null, title: "general", body: "@{user:u} look", ...o }) as unknown as OrgNotification;
const said = (o: Record<string, unknown> = {}) => note({ kind: "message", conversationId: `c${at}`, messageId: "m", ...o });
const task = (o: Record<string, unknown> = {}) => note({ kind: "task_assigned", taskId: `t${at}`, assignee: "user:u", ...o });
const groups = (...notes: OrgNotification[]) => group(null, toItems("a", "o", "Acme", notes), 1000, { app: () => undefined, item: () => undefined, me });
const kind = (n: OrgNotification) => kindOf(toItems("a", "o", "Acme", [n])[0], "u");

describe("finding a row of the inbox", () => {
  it("tells the kinds apart by what they ask of the person", () => {
    expect([said(), said({ why: "direct" }), said({ body: "@{user:u} are you coming?" }), task(), note({ kind: "review_requested", taskId: "t" }), note({ kind: "app_shared", packageId: "p", listingId: "l", version: "1", status: "approved" })].map(kind))
      .toEqual(["mentions", "messages", "questions", "tasks", "reviews", "apps"]);
  });
  it("finds by person, title, place and words, each word anywhere, without accents or case", () => {
    const g = groups(said({ sender: "José Lima", title: "launch" }), task({ sender: "Ben", title: "Pay the bill" }));
    const found = (words: string) => flatten(findIn(g, { ...NO_FIND, words }, me)).map((v) => v.who);
    expect([found("jose"), found("BILL ben"), found("look"), found("acme"), found("jose bill")]).toEqual([["José Lima"], ["Ben"], ["José Lima"], ["Ben", "José Lima"], []]);
    expect(hasWords("  ", "x")).toBe(true);
    expect([finding(NO_FIND), finding({ ...NO_FIND, words: " " }), finding({ ...NO_FIND, kind: "tasks" })]).toEqual([false, false, true]);
  });
  it("offers a kind or a place only where there is more than one, with what it would leave", () => {
    const one = flatten(groups(said(), said()));
    expect(chipsOf(one, NO_FIND, me)).toEqual([]);
    const rows = flatten(groups(said({ projectId: "p1" }), said(), task()));
    const words = (f = NO_FIND) => chipsOf(rows, f, me).map((c) => `${c.kind ?? "place"} ${c.count}${c.on ? " on" : ""}`);
    expect(words()).toEqual(["mentions 2", "tasks 1", "place 2", "place 1"]);
    // With tasks chosen the other place has nothing left; the choice itself stays, and a second press ends it.
    const f = pressChip(NO_FIND, chipsOf(rows, NO_FIND, me)[1]);
    expect(words(f)).toEqual(["mentions 2", "tasks 1 on", "place 1"]);
    expect(pressChip(f, chipsOf(rows, f, me)[1])).toEqual(NO_FIND);
  });
  it("shows five at most, the chosen one among them", () => {
    const chips = Array.from({ length: 8 }, (_, i): FindChip => ({ place: String(i), label: String(i), count: 1, on: i === 7 }));
    const { shown, more } = chipsInSight(chips, false);
    expect([shown.map((c) => c.place), more, chipsInSight(chips, true).shown.length]).toEqual([["0", "1", "2", "3", "7"], 3, 8]);
  });
});

describe("ticking several", () => {
  it("takes a range from the last one ticked, both ways, and forgets what is no longer listed", () => {
    const order = ["a", "b", "c", "d"];
    expect([...tickTo(tick(NONE, "b"), "d", order).on]).toEqual(["b", "c", "d"]);
    expect([...tickTo(tick(NONE, "c"), "a", order).on].sort()).toEqual(["a", "b", "c"]);
    expect([...tickTo(NONE, "c", order).on]).toEqual(["c"]);
    expect(tick(tick(NONE, "a"), "a").on.size).toBe(0);
    const rows = flatten(groups(said({ conversationId: "x" }), said({ conversationId: "y" })));
    expect(tickedIn({ on: new Set([rows[0].id, "gone"]), from: null }, rows)).toEqual([rows[0]]);
  });
});
