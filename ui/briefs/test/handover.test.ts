import { describe, expect, it } from "vitest";
import { approvalSaid, askBackBody, askedBody, askedNote, finishedBody, finishedNote, giveBackBody, handoverBody, handoverOf, handoverState, isHandoverNote, outcomeNote, readyBody, readyNote, requestNote, sentBackBody, sentBackNote, takeBackBody, takeBody, wantsBack, finishedRound, lookedOver, looksGoodBody, notYetBody, type HandoverComment } from "../src/handover";

const asha = { id: "usr_a", name: "Asha" }, ben = { id: "usr_b", name: "Ben" }, cy = { id: "usr_c", name: "Cy" };
let at = 0;
const say = (author: typeof asha, body: string, more: Partial<HandoverComment> = {}): HandoverComment => ({ id: `c${++at}`, author, body, createdAt: at, ...more });

describe("a task handed from one person to another", () => {
  it("reads back who gave it, to whom, and both lines", () => {
    const c = say(asha, handoverBody(ben.id, { stands: "Copy is done,\nimages are not", next: " Pick two images " }));
    expect(c.body).toBe("Handed over to @{usr_b}.\nWhere it stands: Copy is done, images are not\nWhat is next: Pick two images");
    expect(handoverOf(c)).toEqual({ id: c.id, by: asha, to: "usr_b", stands: "Copy is done, images are not", next: "Pick two images", at: c.createdAt });
  });
  it("is known from its text alone", () => {
    expect(isHandoverNote(handoverBody(ben.id, { next: "Read it" }))).toBe(true);
    expect(isHandoverNote("Handed over to the printer")).toBe(false);
  });
  it("leaves out a line nobody wrote", () => expect(handoverBody(ben.id, { stands: " " })).toBe("Handed over to @{usr_b}."));
  it("carries one line for everyone who was handed something at the same time", () => {
    const c = say(asha, handoverBody(ben.id, { stands: "Half done", know: "I am away until\n5 January" }));
    expect(c.body).toBe("Handed over to @{usr_b}.\nWhere it stands: Half done\nGood to know: I am away until 5 January");
    expect(handoverOf(c)).toMatchObject({ stands: "Half done", next: "", know: "I am away until 5 January" });
    expect(handoverBody(ben.id, { know: " " })).toBe("Handed over to @{usr_b}.");
  });
  it("knows a request to give a task back, which changes nothing about who has it", () => {
    const ask = say(asha, askBackBody(ben.id));
    expect(ask.body).toBe("Can I have this back? @{usr_b}");
    expect([wantsBack(ask), wantsBack({ ...ask, from: "bot_1" }), wantsBack(say(asha, "Can I have this back at noon?"))]).toEqual([true, false, false]);
    expect(handoverState([say(asha, handoverBody(ben.id, {})), say(ben, takeBody(asha.id)), ask], ben.id).answer).toBe("taken");
  });
  it("says nothing about a hand-over that its giver took back", () => {
    expect(handoverState([say(asha, handoverBody(ben.id, {})), say(asha, takeBackBody(ben.id))], asha.id)).toEqual({ answer: "waiting" });
  });
  it("waits, is taken, and waits again when it is handed on", () => {
    const rows = [say(asha, handoverBody(ben.id, {}))];
    expect(handoverState(rows, ben.id).answer).toBe("waiting");
    rows.push(say(ben, takeBody(asha.id)));
    expect(handoverState(rows, ben.id)).toMatchObject({ answer: "taken", handover: { to: "usr_b" } });
    rows.push(say(ben, handoverBody(cy.id, {})));
    expect(handoverState(rows, cy.id)).toMatchObject({ answer: "waiting", handover: { by: ben, to: "usr_c" } });
  });
  it("says why it came back", () => {
    const rows = [say(asha, handoverBody(ben.id, {})), say(ben, giveBackBody(asha.id, "Away until Monday"))];
    expect(handoverState(rows, asha.id)).toMatchObject({ answer: "returned", why: "Away until Monday" });
  });
  it("counts an answer from its holder only, and never one a bot wrote", () => {
    const gave = say(asha, handoverBody(ben.id, {}));
    expect(handoverState([gave, say(cy, takeBody(asha.id))], ben.id).answer).toBe("waiting");
    expect(handoverState([gave, say(ben, takeBody(asha.id), { from: "bot_1" })], ben.id).answer).toBe("waiting");
    expect(handoverOf(say(asha, handoverBody(ben.id, {}), { from: "bot_1" }))).toBeUndefined();
  });
  it("knows a task that was only assigned was taken", () => {
    expect(handoverState([say(ben, takeBody(asha.id))], ben.id)).toMatchObject({ answer: "taken" });
    expect(handoverState([say(ben, "I have this idea")], ben.id).answer).toBe("waiting");
  });
  it("drops an old hand-over once the task went to somebody else without a note", () => {
    const rows = [say(asha, handoverBody(ben.id, {})), say(ben, takeBody(asha.id))];
    expect(handoverState(rows, cy.id)).toEqual({ answer: "waiting" });
  });
});
describe("a note that work is finished", () => {
  it("names each person once and keeps the words", () => {
    const c = say(ben, finishedBody([asha.id, cy.id, asha.id], "Two images are in the folder.\nBoth are cropped."));
    expect(c.body).toBe("Finished. @{usr_a} @{usr_c}\nTwo images are in the folder.\nBoth are cropped.");
    expect(finishedNote(c)).toBe("Two images are in the folder.\nBoth are cropped.");
  });
  it("is not any comment that starts with the word", () => expect(finishedNote(say(ben, "Finished the first half"))).toBeUndefined());

  it("says what came of it from the text alone, for whoever is named", () => {
    expect(outcomeNote(takeBody("usr_a"), "usr_a")).toEqual({ came: "taken", note: "" });
    expect(outcomeNote(giveBackBody("usr_a", "Away next week"), "usr_a")).toEqual({ came: "returned", note: "Away next week" });
    expect(outcomeNote(finishedBody(["usr_c", "usr_a"], "Sent it"), "usr_a")).toEqual({ came: "finished", note: "Sent it" });
    expect(outcomeNote(finishedBody(["usr_c"], "For @{usr_a}"), "usr_a")).toBeUndefined();
    expect(outcomeNote("I have this idea. @{usr_a}", "usr_a")).toBeUndefined();
  });
});

describe("what a note asks of the person it names", () => {
  it("is a look, the task back, or a change, with what was written under it", () => {
    expect(requestNote(readyBody("usr_b", "The second page"), "usr_b")).toEqual({ asks: "review", note: "The second page" });
    expect(requestNote(askBackBody("usr_b"), "usr_b")).toEqual({ asks: "return", note: "" });
    expect(requestNote(sentBackBody("usr_b", "The date is wrong"), "usr_b")).toEqual({ asks: "change", note: "The date is wrong" });
  });
  it("is nothing for anybody else, for a hand-over's own notes, or for words that only start alike", () => {
    expect(requestNote(readyBody("usr_b", "Ask @{usr_c}"), "usr_c")).toBeUndefined();
    expect(requestNote(sentBackBody(undefined, "The date is wrong"), "usr_b")).toBeUndefined();
    for (const body of [handoverBody("usr_b", {}), takeBody("usr_b"), finishedBody(["usr_b"]), "Ready for reviewing @{usr_b}?"]) expect(requestNote(body, "usr_b")).toBeUndefined();
  });
});

describe("a review that is asked for, and an approval", () => {
  // What people type may itself start like another note: only the first line, which Mini writes, says what a comment is.
  const typed = ["Finished. The copy is in.", "Handed over to @{usr_c}.", "I have this.", "Giving this back. @{usr_a}", "Sent back.", ""];
  it("names the reviewer and keeps what to look at, over several lines", () => {
    const c = say(asha, readyBody(ben.id, " The second page.\nThe rest is as before. "));
    expect(c.body).toBe("Ready for review. @{usr_b}\nThe second page.\nThe rest is as before.");
    expect(readyNote(c)).toBe("The second page.\nThe rest is as before.");
    expect(readyNote(say(asha, readyBody(ben.id)))).toBe("");
  });
  it.each(typed)("never reads as a hand-over, an answer to one or a finished note: %s", (words) => {
    for (const body of [readyBody(ben.id, words), askedBody(words), sentBackBody(ben.id, words)]) {
      const gave = say(asha, handoverBody(ben.id, {})), c = say(ben, body);
      expect(handoverOf(c)).toBeUndefined();
      expect(isHandoverNote(body)).toBe(false);
      expect(finishedNote(c)).toBeUndefined();
      expect(handoverState([gave, c], ben.id).answer).toBe("waiting");
      expect(handoverState([gave, c], asha.id).answer).toBe("waiting");
    }
    expect(readyNote(say(asha, finishedBody([ben.id], words)))).toBeUndefined();
    expect(readyNote(say(asha, handoverBody(ben.id, { next: words })))).toBeUndefined();
  });
  it("is not any comment that starts with the words, nor one a bot wrote", () => {
    expect(readyNote(say(asha, "Ready for review next week"))).toBeUndefined();
    expect(readyNote(say(asha, readyBody(ben.id, "Look"), { from: "bot_1" }))).toBeUndefined();
    expect(sentBackNote(say(asha, "Sent back to the printer"))).toBeUndefined();
  });
  it("says what to check to everybody who may approve, and why it came back to the one who asked", () => {
    const asked = say(asha, askedBody("The price in step 2")), back = say(ben, sentBackBody(asha.id, " No budget yet "));
    expect(asked.body).toBe("Asked for approval.\nThe price in step 2");
    expect(askedNote(asked)).toBe("The price in step 2");
    expect(back.body).toBe("Sent back. @{usr_a}\nNo budget yet");
    expect(sentBackNote(back)).toBe("No budget yet");
    expect(sentBackBody(undefined, "Why")).toBe("Sent back.\nWhy");
    expect([sentBackNote(asked), askedNote(back)]).toEqual([undefined, undefined]);
  });
  it("tells an approver only what belongs to the request that waits, and the asker why it came back this time", () => {
    const rows = [say(asha, askedBody("Step 2")), say(ben, sentBackBody(asha.id, "No budget"))];
    expect(approvalSaid(rows.slice(0, 1), "pending")).toEqual({ words: "Step 2", by: "Asha" });
    expect(approvalSaid(rows, "pending")).toBeUndefined(); // asked again without a line
    expect(approvalSaid(rows, "rejected")).toEqual({ words: "No budget", by: "Ben" });
    rows.push(say(asha, askedBody("Now cheaper")));
    expect(approvalSaid(rows, "pending")?.words).toBe("Now cheaper");
    expect(approvalSaid(rows, "rejected")).toBeUndefined();
    expect(approvalSaid(rows, "approved")).toBeUndefined();
  });
});

describe("the giver's answer to finished work", () => {
  const typed = ["Finished. The copy is in.", "Handed over to @{usr_c}.", "I have this.", "Giving this back. @{usr_a}", "Looks good. @{usr_b}", "Not finished yet. @{usr_b}", ""];
  it("says that it looks good, or what is missing in the words that were typed", () => {
    expect(looksGoodBody(ben.id)).toBe("Looks good. @{usr_b}");
    expect(lookedOver(say(asha, looksGoodBody(ben.id)))).toEqual({ word: "good", holder: "usr_b", missing: "" });
    const c = say(asha, notYetBody(ben.id, " The second image.\nAnd its caption. "));
    expect(c.body).toBe("Not finished yet. @{usr_b}\nThe second image.\nAnd its caption.");
    expect(lookedOver(c)).toEqual({ word: "missing", holder: "usr_b", missing: "The second image.\nAnd its caption." });
  });
  it("is not any comment that starts with the words, nor one a bot wrote", () => {
    for (const body of ["Looks good.", "Looks good. Thanks @{usr_b}", "Looks good, @{usr_b}", "Not finished yet. Can you wait?", "Not finished yet"]) expect(lookedOver(say(asha, body))).toBeUndefined();
    expect(lookedOver(say(asha, looksGoodBody(ben.id), { from: "bot_1" }))).toBeUndefined();
  });
  it.each(typed)("never reads as a note of another kind, and no other note as it: %s", (words) => {
    for (const body of [looksGoodBody(ben.id), notYetBody(ben.id, words)]) {
      const gave = say(asha, handoverBody(ben.id, {})), c = say(asha, body);
      expect([handoverOf(c), finishedNote(c), readyNote(c), askedNote(c), sentBackNote(c), outcomeNote(body, ben.id), outcomeNote(body, asha.id)]).toEqual(Array(7).fill(undefined));
      expect([isHandoverNote(body), wantsBack(c)]).toEqual([false, false]);
      expect(handoverState([gave, c], ben.id).answer).toBe("waiting");
      expect(handoverState([gave, say(ben, takeBody(asha.id)), c], ben.id).answer).toBe("taken");
    }
    for (const body of [finishedBody([asha.id], words), handoverBody(ben.id, { next: words }), readyBody(ben.id, words), askedBody(words), sentBackBody(ben.id, words), giveBackBody(asha.id, words), takeBody(asha.id), askBackBody(ben.id), takeBackBody(ben.id)])
      expect(lookedOver(say(asha, body))).toBeUndefined();
  });
  it("belongs to the round it answers: a new finished note waits again, a new hand-over starts over", () => {
    const rows = [say(asha, handoverBody(ben.id, {}))];
    expect(finishedRound(rows, ben.id, asha.id)).toBeUndefined();
    const first = say(ben, finishedBody([asha.id], "Two images"));
    rows.push(first);
    expect(finishedRound(rows, ben.id, asha.id)).toEqual({ note: { id: first.id, by: ben, what: "Two images", at: first.createdAt } });
    rows.push(say(asha, notYetBody(ben.id, "The caption")));
    expect(finishedRound(rows, ben.id, asha.id)?.answer).toMatchObject({ word: "missing", missing: "The caption", by: asha });
    rows.push(say(ben, finishedBody([asha.id], "With a caption")));
    expect(finishedRound(rows, ben.id, asha.id)).toMatchObject({ note: { what: "With a caption" } });
    expect(finishedRound(rows, ben.id, asha.id)?.answer).toBeUndefined();
    rows.push(say(asha, looksGoodBody(ben.id)));
    expect(finishedRound(rows, ben.id, asha.id)?.answer?.word).toBe("good");
    rows.push(say(asha, handoverBody(ben.id, {})));
    expect(finishedRound(rows, ben.id, asha.id)).toBeUndefined();
  });
  it("counts from the giver only, to the one who finished it", () => {
    const done = say(ben, finishedBody([asha.id]));
    for (const c of [say(cy, looksGoodBody(ben.id)), say(ben, looksGoodBody(ben.id)), say(asha, looksGoodBody(cy.id))]) expect(finishedRound([done, c], ben.id, asha.id)?.answer).toBeUndefined();
    expect(finishedRound([say(cy, finishedBody([asha.id]))], ben.id, asha.id)).toBeUndefined();
  });
});
