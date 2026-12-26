import { describe, expect, it } from "vitest";
import type { Message } from "@mini/types";
import { DID_ITS_DISCUSSION, DID_SHELF, didHandOver, type ActivityEntry } from "@mini/types/teamActivity";
import { isLook, lookQuestion, withoutPeople } from "@mini/types/itemQuestion";
import { askId, askValue, parsePickSlot, parseQuestion, pickId, pickValue, questionBody, type Question, type Slot } from "./itemQuestionLogic";
import { lastLook, lookOf, lookWords } from "./itemLook";

const AT = 1_800_000_000_000;
const NAMES: Record<string, string> = { "user:priya": "Priya", "user:leo": "Leo", "user:dana": "Dana" };
const nameOf = (a: string) => NAMES[a] ?? "Someone";
const message = (q: Question, over: Partial<Message> = {}): Message => ({ id: "msg_1", conversation: "cnv_1", seq: 7, from: "user:priya", body: questionBody(q), subject: "question", mentions: [...q.text.matchAll(/@\{([^}]+)\}/g)].map((x) => x[1]), hops: 0, at: AT, ...over } as Message);
const ask = message(lookQuestion(["leo", "dana"], "The new\nprices")), q = parseQuestion(ask) as Question;
let seq = 0;
const says = (by: string, pick: number, at = AT + 1000): Slot => parsePickSlot({ id: pickId("msg_1", by), value: pickValue(ask, [pick]), seq: ++seq, by, at });
const closed = (people: number): Slot => parsePickSlot({ id: askId("msg_1"), value: askValue(ask, { people }), seq: ++seq, by: "priya", at: AT + 5000 });
const changed = (by: string, at: number, did: string[] = ["edited"]): ActivityEntry => ({ id: "x", app: "a", key: "k", title: "t", by: { id: by, name: by }, at, did, seq: 1 });
const words = (slots: Slot[], changes: ActivityEntry[] = [], me = "priya") => { const l = lookOf(ask, q, slots, changes, AT + 9000); return l && lookWords(l, me, nameOf); };

describe("the question it is", () => {
  it("names the people, says what it is about on one line, and is a look only with those answers and somebody asked", () => {
    expect(ask.body).toBe("@{user:leo} @{user:dana} Does this look good? The new prices\n1. Looks good\n2. Needs changes");
    expect(withoutPeople(q.text)).toBe("Does this look good? The new prices");
    expect(isLook(ask, q)).toBe(true);
    expect(isLook({ ...ask, mentions: [] }, q)).toBe(false);
    expect(isLook({ ...ask, mentions: ["user:priya"] }, q)).toBe(false);
    expect(isLook(ask, { ...q, several: true })).toBe(false);
    expect(isLook(ask, { ...q, answers: ["Needs changes", "Looks good"] })).toBe(false);
  });

  it("is the last one asked, whatever order they come in", () => {
    const later = { ...ask, id: "msg_2", seq: 9 }, other = message({ text: "@{user:leo} Blue?", answers: ["Yes", "No"], several: false }, { id: "msg_3", seq: 12 });
    expect(lastLook([later, ask, other])?.m.id).toBe("msg_2");
    expect(lastLook([other])).toBeNull();
  });
});

describe("how it stands", () => {
  it("says who has not looked, who asks for changes and who says it looks good", () => {
    expect(words([])).toBe("Waiting for Leo and Dana.");
    expect(words([says("leo", 0)])).toBe("Looks good to Leo. Waiting for Dana.");
    expect(words([says("leo", 0), says("dana", 1)])).toBe("Dana asks for changes. Looks good to Leo.");
    expect(words([says("leo", 1), says("dana", 1)])).toBe("Leo and Dana ask for changes.");
    expect(words([says("dana", 1)], [], "dana")).toBe("You ask for changes. Waiting for Leo.");
    // Somebody who was not asked may say so too.
    expect(words([says("omar", 0), says("leo", 0), says("dana", 0)])).toBe("Looks good to Someone, Leo, and Dana.");
  });

  it("once closed, says who did not answer, and nothing when the answers are gone", () => {
    expect(words([says("leo", 0), closed(1)])).toBe("Looks good to Leo. Dana has not answered.");
    expect(words([closed(1)])).toBeNull();
  });

  it("says when the item was changed after somebody said it looks good", () => {
    const leo = says("leo", 0, AT + 2000), dana = says("dana", 0, AT + 4000);
    expect(words([leo, dana], [changed("priya", AT + 3000)])).toBe("Looks good to Leo and Dana. Changed since Leo looked.");
    expect(words([leo, dana], [changed("priya", AT + 1000)])).toBe("Looks good to Leo and Dana.");
    // One's own change is no surprise to oneself, and what Mini says of an item's discussion is no change to the item.
    expect(words([leo, dana], [changed("leo", AT + 3000)])).toBe("Looks good to Leo and Dana.");
    for (const did of [DID_SHELF, DID_ITS_DISCUSSION, didHandOver("Dana")]) expect(words([leo, dana], [changed("priya", AT + 5000, ["edited", did])]), did).toBe("Looks good to Leo and Dana.");
    expect(words([leo, dana], [changed("priya", AT + 5000, [])])).toContain("Changed since Leo and Dana looked.");
    expect(words([says("leo", 1, AT + 2000), dana], [changed("priya", AT + 3000)])).toBe("Leo asks for changes. Looks good to Dana.");
  });
});
