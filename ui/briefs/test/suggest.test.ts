import { describe, expect, it } from "vitest";
import type { Address, Message } from "@mini/types";
import { couldOf, couldTake } from "../src/suggest";

describe("what a bot could take, by its words", () => {
  it.each([
    "What time do the doors close?", "And how many chairs does the hall have?", "Is there a lift at the north door?", "When did we agree to open?",
    "Do you know when the ferry leaves?", "Could you check whether the hall is free on Friday?", "Vinny, can you find the harbour office's opening hours?",
    "Please confirm which entrance is open.", "Can you look into the noise rules for the evening?", "Hi Vinny, what does the caterer charge per guest?",
  ])("looks up: %s", (s) => expect(couldOf(s)).toBe("look"));
  it.each([
    "Could you send me a summary of the notes?", "Please put together a list of what is left.", "Can you compare the two quotes?", "Can we get a short description for the poster?",
    "@{user:amy} could you please draft the invitation?", "Could you update the volunteer schedule?",
  ])("puts together: %s", (s) => expect(couldOf(s)).toBe("make"));
  it.each([
    // The reader's to decide, or to do in person.
    "Can we move the tasting to 28 December?", "Is that all right with you?", "And do we keep the late ferry for guests?", "What do you think?", "When are you free?", "Which would you prefer?", "What should we do?", "Shall we meet once?",
    "Who is giving the short welcome, you or Tomas?", "Could you lend me the long cable?", "Can you come at nine?", "Could you call the caterer?", "Can you send 40 to the harbour office?", "Could you write to Ines?",
    // Money, signing in, and what is private.
    "What is the door code?", "Can you send me the list of passwords?", "Please confirm which bank account to use.", "Could you check whether the invoice is paid?", "Please sign the contract.", "Can you check which login we use?", "Please send me the verification code list.",
    // Nothing is asked.
    "The rails go up tomorrow.", "I will check when the doors close.", "Thanks!", "What a day!", "",
  ])("leaves alone: %s", (s) => expect(couldOf(s)).toBeNull());
});

const ME = "user:amy" as Address, BEA = "user:bea" as Address, CAL = "user:cal" as Address, NOW = Date.UTC(2026, 11, 24);
const say = (seq: number, from: Address, body: string, o: Partial<Message> = {}) => ({ id: `m${seq}`, seq, from, body, at: NOW - 3_600_000 + seq, mentions: [], hops: 0, ...o }) as unknown as Message;
const ASK = "What time do the doors close?";
const keys = (kind: "dm" | "mail" | "channel", items: Message[], members = [ME, BEA]) => couldTake({ kind, members }, items, ME, {}, NOW).map((x) => x.key);

describe("whose lines are put forward", () => {
  it("takes what is asked of the reader in a pair or a mail, newest first", () => {
    expect(keys("dm", [say(1, BEA, `Hello. ${ASK}`), say(2, BEA, "Could you compare the two quotes?")])).toEqual(["m2:0", "m1:7"]);
    expect(keys("mail", [say(1, BEA, ASK)], [ME, BEA, CAL])).toEqual(["m1:0"]);
  });
  it("in a channel, or when someone else is named, only what names the reader", () => {
    expect(keys("channel", [say(1, BEA, ASK), say(2, BEA, `@{${ME}} ${ASK}`)], [ME, BEA, CAL])).toEqual(["m2:0"]);
    expect(keys("mail", [say(1, BEA, `@{${CAL}} ${ASK}`)], [ME, BEA, CAL])).toEqual([]);
  });
  it("stops once the reader has written since, or answered that line", () => {
    expect(keys("dm", [say(1, BEA, ASK), say(2, ME, "At eleven.")])).toEqual([]);
    const two = say(1, BEA, `${ASK} How many chairs are there?`);
    expect(keys("dm", [two, say(2, ME, `> ${ASK}\n\nAt eleven.`, { replyTo: "m1" })])).toEqual([`m1:${ASK.length + 1}`]);
  });
  it("never from a bot, another portal, the reader, a quote, long ago, or a conversation the reader is not in", () => {
    for (const from of ["bot:bea/helper", "user:bea@other.example", ME] as Address[]) expect(keys("dm", [say(1, from, ASK)])).toEqual([]);
    expect(keys("dm", [say(1, BEA, `> ${ASK}`)])).toEqual([]);
    expect(keys("dm", [say(1, BEA, ASK, { at: NOW - 15 * 86_400_000 })])).toEqual([]);
    expect(keys("dm", [say(1, BEA, ASK)], [BEA, CAL])).toEqual([]);
  });
});
