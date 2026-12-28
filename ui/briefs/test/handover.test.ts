import { describe, expect, it } from "vitest";
import { approvalSaid, askBackBody, askedBody, askedNote, finishedBody, finishedNote, giveBackBody, handoverBody, handoverOf, handoverState, isHandoverNote, outcomeNote, readyBody, readyNote, requestNote, sentBackBody, sentBackNote, takeBackBody, takeBody, wantsBack, finishedRound, lookedOver, looksGoodBody, notYetBody, askedOf, askHowBody, asksHow, goingOf, goingWords, isQuietSince, movedBody, movedWords, progressNote, saidDay, stuckBody, toldBy, trackBody, progressRead, saidLooksGood, canHelpBody, helpOffer, helpingWords, stillStuck, stuckOf, openAsk, remindBody, remindNote, remindedWords, waitWords, linkedLine, linkedOff, type HandoverComment } from "../src/handover";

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
  it("counts how it is going as an answer, from the one who has it", () => {
    const gave = say(asha, handoverBody(ben.id, {}));
    for (const body of [trackBody(asha.id, "Doing"), stuckBody(asha.id, "no paper", "Doing")]) expect(handoverState([gave, say(ben, body)], ben.id).answer).toBe("taken");
    expect(handoverState([gave, say(asha, trackBody(ben.id, "Doing"))], ben.id).answer).toBe("waiting");
    expect(handoverState([gave, say(ben, trackBody(asha.id, "Doing")), say(ben, giveBackBody(asha.id))], ben.id).answer).toBe("waiting");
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
    expect(outcomeNote(takeBackBody("usr_a"), "usr_a")).toEqual({ came: "retaken", note: "" });
    expect(outcomeNote(looksGoodBody("usr_a"), "usr_a")).toEqual({ came: "looked", note: "" });
    for (const more of ["Looks good. @{usr_a} but the date is wrong", "Looks good to me. @{usr_a}", "Looks good. @{usr_c}"]) expect(outcomeNote(more, "usr_a"), more).toBeUndefined();
    expect(outcomeNote(finishedBody(["usr_c"], "For @{usr_a}"), "usr_a")).toBeUndefined();
    expect(outcomeNote("I have this idea. @{usr_a}", "usr_a")).toBeUndefined();
  });
});

describe("what a note asks of the person it names", () => {
  it("is a look, the task back, or a change, with what was written under it", () => {
    expect(requestNote(readyBody("usr_b", "The second page"), "usr_b")).toEqual({ asks: "review", note: "The second page" });
    expect(requestNote(askBackBody("usr_b"), "usr_b")).toEqual({ asks: "return", note: "" });
    expect(requestNote(sentBackBody("usr_b", "The date is wrong"), "usr_b")).toEqual({ asks: "change", note: "The date is wrong" });
    expect(requestNote(notYetBody("usr_b", "The back is blank"), "usr_b")).toEqual({ asks: "change", note: "The back is blank" });
  });
  it("is nothing for anybody else, for a hand-over's own notes, or for words that only start alike", () => {
    expect(requestNote(notYetBody("usr_c", "Ask @{usr_b}"), "usr_b")).toBeUndefined();
    expect(requestNote(readyBody("usr_b", "Ask @{usr_c}"), "usr_c")).toBeUndefined();
    expect(requestNote(sentBackBody(undefined, "The date is wrong"), "usr_b")).toBeUndefined();
    for (const body of [handoverBody("usr_b", {}), takeBody("usr_b"), finishedBody(["usr_b"]), "Ready for reviewing @{usr_b}?"]) expect(requestNote(body, "usr_b")).toBeUndefined();
  });
});

describe("a review that is asked for, and an approval", () => {
  // What people type may itself start like another note: only the first line, which Mini writes, says what a comment is.
  const typed = ["Finished. The copy is in.", "Handed over to @{usr_c}.", "I have this.", "Giving this back. @{usr_a}", "Sent back.", ""];
  it("is answered by the person who was asked, in their own name, for this round", () => {
    const before = say(ben, looksGoodBody(asha.id)), ask = say(asha, readyBody(ben.id)), bot = say(ben, looksGoodBody(asha.id), { from: "bot:b" }), other = say(cy, looksGoodBody(asha.id));
    expect(saidLooksGood([before, ask, bot, other], ask, ben.id)).toBe(false);
    expect(saidLooksGood([before, ask, say(ben, looksGoodBody(asha.id))], ask, ben.id)).toBe(true);
    // Said to an earlier request, after the next one had come: he has not seen that one.
    const next = say(asha, readyBody(ben.id)), to = (parentId: string) => say(ben, looksGoodBody(asha.id), { thread: { parentId } });
    expect([to(ask.id), to(next.id), to(before.id)].map((c) => saidLooksGood([before, ask, next, c], next, ben.id))).toEqual([false, true, true]);
  });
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
  it("can be said without being asked, and then names nobody or whoever gave the task", () => {
    expect(progressNote(say(ben, "I'm stuck: no key to the store\nStatus: Doing"))).toEqual({ kind: "stuck", to: "", words: "Stuck: no key to the store" });
    expect(progressNote(say(ben, "On track.\nStatus: Doing"))).toEqual({ kind: "track", to: "", words: "On track" });
    for (const body of ["I'm stuck", "I'm stuck: help", "On track, I think.\nStatus: Doing", "Hi @{usr_a} I'm stuck.\nStatus: Doing"]) expect(progressNote(say(ben, body))).toBeUndefined();
  });
  it("reads in a list without the line that is for Board", () => {
    expect(progressRead(stuckBody(asha.id, "no key", "Doing"))).toBe("@{usr_a} I'm stuck: no key");
    expect(progressRead(movedBody(asha.id, "2027-01-04", "2027-01-08", "Doing"))).toBe("@{usr_a} Slower than planned: moved to Friday 8 January, was Monday 4");
    expect(progressRead("@{usr_a} Slower than planned.\nNew due date: 4 March 2027\nStatus: Doing")).toBe("@{usr_a} Slower than planned.\nNew due date: 4 March 2027");
    for (const body of ["Status: Doing", "I have this.\nStatus: Doing", "@{usr_a} On track.", "@{usr_a} On track.\nMore\nStatus: Doing"]) expect(progressRead(body)).toBe(body);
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
  it("can be said without being asked, and then names nobody or whoever gave the task", () => {
    expect(progressNote(say(ben, "I'm stuck: no key to the store\nStatus: Doing"))).toEqual({ kind: "stuck", to: "", words: "Stuck: no key to the store" });
    expect(progressNote(say(ben, "On track.\nStatus: Doing"))).toEqual({ kind: "track", to: "", words: "On track" });
    for (const body of ["I'm stuck", "I'm stuck: help", "On track, I think.\nStatus: Doing", "Hi @{usr_a} I'm stuck.\nStatus: Doing"]) expect(progressNote(say(ben, body))).toBeUndefined();
  });
  it("is not any comment that starts with the words, nor one a bot wrote", () => {
    for (const body of ["Looks good.", "Looks good. Thanks @{usr_b}", "Looks good, @{usr_b}", "Not finished yet. Can you wait?", "Not finished yet"]) expect(lookedOver(say(asha, body))).toBeUndefined();
    expect(lookedOver(say(asha, looksGoodBody(ben.id), { from: "bot_1" }))).toBeUndefined();
  });
  it.each(typed)("never reads as a note of another kind, and no other note as it: %s", (words) => {
    for (const body of [looksGoodBody(ben.id), notYetBody(ben.id, words)]) {
      const gave = say(asha, handoverBody(ben.id, {})), c = say(asha, body);
      expect([handoverOf(c), finishedNote(c), readyNote(c), askedNote(c), sentBackNote(c), outcomeNote(body, asha.id)]).toEqual(Array(6).fill(undefined));
      // What Mini's Inbox says of it: a look that found nothing to change, whoever asked for it.
      expect(outcomeNote(body, ben.id)?.came).toBe(lookedOver(c)?.word === "good" ? "looked" : undefined);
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

describe("how is it going", () => {
  // Thursday 24 December 2026, at noon.
  const now = new Date(2026, 11, 24, 12).getTime(), DAY = 86_400_000;
  const ago = (author: typeof asha, body: string, days: number, more: Partial<HandoverComment> = {}) => say(author, body, { createdAt: now - days * DAY, ...more });
  const read = (rows: HandoverComment[], o: { changed?: number; due?: string | null } = {}) =>
    goingWords(goingOf(rows, { giver: asha.id, holder: ben.id, changedAt: now - (o.changed ?? 30) * DAY }), { name: "Ben", due: o.due, now, nameOf: id => (id === cy.id ? "Cy" : undefined) });
  const typed = ["Finished. The copy is in.", "Handed over to @{usr_c}.", "I have this.", "Giving this back. @{usr_a}", "Sent back.", "@{usr_c} On track.\nStatus: Doing", "New due date: 1 May 2027", "@{usr_c} How is this going?", ""];

  it("writes a question and three answers that name who is told", () => {
    expect(askHowBody(ben.id)).toBe("@{usr_b} How is this going?");
    expect(trackBody(asha.id, "Doing")).toBe("@{usr_a} On track.\nStatus: Doing");
    expect(stuckBody(asha.id, " waiting for\nthe printer ", "With @{usr_c}")).toBe("@{usr_a} I'm stuck: waiting for the printer\nStatus: With @\u2060{usr_c}");
    expect(movedBody(asha.id, "2027-01-04", "2027-01-08", "Doing")).toBe("@{usr_a} Slower than planned: moved to Friday 8 January, was Monday 4\nNew due date: 8 January 2027\nStatus: Doing");
    expect(asksHow(askHowBody(ben.id))).toBe(ben.id);
    expect(progressNote(say(ben, trackBody(asha.id)))).toEqual({ kind: "track", to: asha.id, words: "On track" });
    expect(progressNote(say(ben, stuckBody(asha.id, "waiting for the printer")))?.words).toBe("Stuck: waiting for the printer");
    expect(progressNote(say(ben, stuckBody(asha.id)))?.words).toBe("Stuck");
    expect(progressNote(say(ben, movedBody(asha.id, null, "2027-01-08")))).toEqual({ kind: "slow", to: asha.id, words: "Moved to Friday 8 January, had no date before" });
    // As Board words them, to more than one person, or with a date and no more.
    expect(progressNote(say(ben, "@{usr_a} @{usr_c} Slower than planned.\nNew due date: 4 March 2027\nStatus: Doing"))).toEqual({ kind: "slow", to: asha.id, words: "Slower than planned, due 4 March 2027 now" });
  });
  it.each(typed)("is never read as another note, nor is one of those read as it: %s", (words) => {
    for (const body of [askHowBody(ben.id), trackBody(asha.id), stuckBody(asha.id, words), movedBody(asha.id, "2027-01-04", "2027-01-08")]) {
      const gave = say(asha, handoverBody(ben.id, {})), c = say(ben, body);
      expect([handoverOf(c), finishedNote(c), readyNote(c), askedNote(c), sentBackNote(c), outcomeNote(body, asha.id)]).toEqual(Array(6).fill(undefined));
      expect([isHandoverNote(body), wantsBack(c)]).toEqual([false, false]);
      expect(handoverState([gave, c], ben.id).answer).toBe(progressNote(c) ? "taken" : "waiting");
      expect(handoverState([gave, say(ben, takeBody(asha.id)), c], ben.id).answer).toBe("taken");
    }
    expect(progressNote(say(ben, stuckBody(asha.id, words)))?.kind).toBe("stuck");
    for (const body of [handoverBody(ben.id, { stands: words }), giveBackBody(asha.id, words), finishedBody([asha.id], words), readyBody(asha.id, words), askedBody(words), sentBackBody(asha.id, words), takeBody(asha.id), askBackBody(ben.id), takeBackBody(ben.id)]) {
      expect(progressNote(say(ben, body))).toBeUndefined();
      expect(asksHow(body)).toBeUndefined();
    }
  });
  it("can be said without being asked, and then names nobody or whoever gave the task", () => {
    expect(progressNote(say(ben, "I'm stuck: no key to the store\nStatus: Doing"))).toEqual({ kind: "stuck", to: "", words: "Stuck: no key to the store" });
    expect(progressNote(say(ben, "On track.\nStatus: Doing"))).toEqual({ kind: "track", to: "", words: "On track" });
    for (const body of ["I'm stuck", "I'm stuck: help", "On track, I think.\nStatus: Doing", "Hi @{usr_a} I'm stuck.\nStatus: Doing"]) expect(progressNote(say(ben, body))).toBeUndefined();
  });
  it("is not any comment that starts with the words, nor one a bot wrote", () => {
    for (const body of ["On track.", "@{usr_a} On track.", "@{usr_a} On track mostly\nStatus: Doing", "Stuck. Ask @{usr_a}", "How is this going?", "@{usr_b} How is this going? Well?", "New due date: 4 March 2027"]) expect([progressNote(say(ben, body)), asksHow(body)]).toEqual([undefined, undefined]);
    expect(progressNote(say(ben, trackBody(asha.id), { from: "bot_1" }))).toBeUndefined();
  });
  it("says the old and the new day with no more than is needed to tell them apart", () => {
    expect(movedWords("2026-12-28", "2027-01-08")).toBe("Moved to Friday 8 January, was Monday 28 December");
    expect(movedWords("2026-01-05", "2027-01-08")).toBe("Moved to Friday 8 January 2027, was Monday 5 January 2026");
    expect([0, 1, 3, 6, 7].map(d => saidDay(now - d * DAY, now))).toEqual(["today", "yesterday", "Monday", "Friday", "17 December"]);
  });

  it("says that there is no news only after a few working days, or when the task is due soon or late", () => {
    expect(read([], { changed: 2 })).toEqual({ words: "", ask: false }); // since Tuesday
    expect(read([], { changed: 3 })).toEqual({ words: "No news since Monday", ask: true });
    expect(isQuietSince(new Date(2026, 11, 25, 9).getTime(), null, new Date(2026, 11, 28, 9).getTime())).toBe(false); // a weekend is no silence
    for (const due of ["2026-12-26", "2026-12-24", "2026-12-20"]) expect(read([], { changed: 1, due })).toEqual({ words: "No news since yesterday", ask: true });
    expect(read([], { changed: 1, due: "2026-12-27" }).ask).toBe(false);
    expect(read([], { changed: 0, due: "2026-12-20" }).ask).toBe(false);
  });
  it("says that it was asked, and offers the question again only once that has gone quiet too", () => {
    expect(read([ago(asha, askHowBody(ben.id), 0)])).toEqual({ words: "You asked today. No answer yet", ask: false });
    expect(read([ago(asha, askHowBody(ben.id), 0)], { due: "2026-12-24" }).ask).toBe(false);
    expect(read([ago(asha, askHowBody(ben.id), 1)])).toEqual({ words: "You asked yesterday. No answer yet", ask: false });
    expect(read([ago(asha, askHowBody(ben.id), 1)], { due: "2026-12-24" }).ask).toBe(true);
    expect(read([ago(asha, askHowBody(ben.id), 3)])).toEqual({ words: "You asked on Monday. No answer yet", ask: true });
  });
  it("counts a question typed by hand, but not one of Mini's own notes that only names the person", () => {
    expect(read([ago(asha, "@{usr_b} any news?", 0)]).words).toBe("You asked today. No answer yet");
    for (const note of [readyBody(ben.id, "Page 2?"), takeBackBody(ben.id), "Not finished yet. @{usr_b}\nCan you add a price?"]) expect(read([ago(asha, note, 0)]).words).not.toContain("You asked");
    expect(read([ago(cy, askHowBody(ben.id), 0)]).words).not.toContain("You asked");
  });
  it("shows the newest answer, and any comment that answers the question", () => {
    const ask = ago(asha, askHowBody(ben.id), 1);
    expect(read([ask, ago(ben, trackBody(asha.id), 0)])).toEqual({ words: "Ben, today: On track", ask: false });
    expect(read([ask, ago(ben, trackBody(asha.id), 1, { createdAt: ask.createdAt + 1 }), ago(ben, stuckBody(asha.id, "waiting for the printer"), 0)]).words).toBe("Ben, today: Stuck: waiting for the printer");
    expect(read([ask, ago(ben, "@{usr_a} Nearly there, ask @{usr_c}", 0)]).words).toBe("Ben, today: Nearly there, ask Cy");
    expect(read([ago(ben, "A note to myself", 0)]).words).toBe("");
    expect(read([ask, ago(ben, takeBody(asha.id), 0)]).words).toBe(""); // "Ben has this" is said elsewhere
    expect(read([ask, ago(ben, trackBody(asha.id), 0, { from: "bot_1" })]).words).toBe("You asked yesterday. No answer yet");
    expect(read([ago(ben, trackBody(asha.id), 3)]).words).toBe("No news since Monday, when Ben said: On track");
    expect(read([ago(ben, trackBody(asha.id), 8)], { changed: 3 }).words).toBe("No news since Monday"); // the task changed after it
  });
  it("starts over when the task is handed over again", () => {
    expect(read([ago(asha, askHowBody(ben.id), 2), ago(ben, trackBody(asha.id), 1), ago(asha, handoverBody(ben.id, {}), 0)], { changed: 0 }).words).toBe("");
  });
  it("waits for its holder until they say something other than that they have it", () => {
    const ask = ago(asha, askHowBody(ben.id), 1);
    expect(askedOf([ask], ben.id)).toEqual({ id: ask.id, by: asha, at: ask.createdAt });
    expect(askedOf([ask, ago(ben, takeBody(asha.id), 0)], ben.id)?.id).toBe(ask.id);
    expect([askedOf([ask, ago(ben, "Yes", 0)], ben.id), askedOf([ask], cy.id), askedOf([{ ...ask, from: "bot_1" }], ben.id)]).toEqual([undefined, undefined, undefined]);
    expect(toldBy([ask, ago(ben, trackBody(asha.id), 0)], ben.id)).toMatchObject({ to: asha.id, words: "On track" });
    expect(toldBy([ask], ben.id)).toBeUndefined();
  });
});

describe("stuck, and who can help", () => {
  const stuck = (why = "no key", more: Partial<HandoverComment> = {}) => say(ben, `I'm stuck${why ? `: ${why}` : "."}\nStatus: Doing`, more);
  const offer = (who = cy, more: Partial<HandoverComment> = {}) => say(who, canHelpBody(ben.id), more);
  const NOW = 1_800_000_000_000, DAY = 86_400_000;

  it("writes an offer that names the holder, and reads it back from the text", () => {
    expect(canHelpBody(ben.id)).toBe("I can help. @{usr_b}");
    expect(helpOffer(canHelpBody(ben.id))).toBe(ben.id);
    for (const body of ["I can help.", "I can help @{usr_b}", "I can help. @{usr_b} tomorrow", "You think I can help. @{usr_b}", takeBody(ben.id), ""]) expect(helpOffer(body)).toBeUndefined();
    const c = offer();
    expect([handoverOf(c), finishedNote(c), readyNote(c), progressNote(c), outcomeNote(c.body, ben.id), requestNote(c.body, ben.id), asksHow(c.body)]).toEqual(Array(7).fill(undefined));
    // Saying it to somebody is no question to them.
    expect(goingOf([say(asha, canHelpBody(ben.id))], { giver: asha.id, holder: ben.id, changedAt: 0 }).askedAt).toBeUndefined();
  });
  it("says what is in the way, since when, and everybody who offered, each once", () => {
    const s = stuck(), first = offer();
    expect(stuckOf([s, first, offer(), offer(asha), say(asha, "Which key?")], ben.id)).toEqual({ id: s.id, by: ben, at: s.createdAt, words: "no key", place: "Doing",
      helpers: [{ id: cy.id, name: "Cy", at: first.createdAt, comment: first.id }, expect.objectContaining({ id: asha.id })] });
    expect(stuckOf([stuck("")], ben.id)?.words).toBe("");
    expect(stuckOf([say(ben, stuckBody(asha.id, "no key"))], ben.id)?.words).toBe("no key");
  });
  it("believes only the holder, and no bot, about being stuck; an offer to somebody else is none", () => {
    expect(stuckOf([say(cy, stuckBody(asha.id))], ben.id)).toBeUndefined();
    expect(stuckOf([stuck("x", { from: "bot_1" })], ben.id)).toBeUndefined();
    expect(stuckOf([stuck(), offer(cy, { from: "bot_1" }), say(cy, canHelpBody(asha.id)), offer(ben)], ben.id)?.helpers).toEqual([]);
    expect(stuckOf([stuck()], cy.id)).toBeUndefined();
  });
  it.each([
    ["on track", () => say(ben, trackBody(asha.id))], ["a new date", () => say(ben, movedBody(asha.id, null, "2027-01-08"))], ["finished", () => say(ben, finishedBody([asha.id]))],
    ["ready for review", () => say(ben, readyBody(asha.id))], ["given back", () => say(ben, giveBackBody(asha.id))], ["handed over again", () => say(asha, handoverBody(ben.id, {}))],
  ])("is over once it is %s", (_, next) => { expect(stuckOf([stuck(), offer(), next()], ben.id)).toBeUndefined(); });
  it("is not over because somebody wrote something, and a new answer waits for offers of its own", () => {
    const s = stuck();
    expect(stuckOf([s, say(ben, "Anybody?"), say(cy, trackBody(ben.id)), say(ben, takeBody(asha.id))], ben.id)?.id).toBe(s.id);
    expect(stuckOf([s, offer(), stuck("no printer either")], ben.id)).toMatchObject({ words: "no printer either", helpers: [] });
  });
  it("knows which offer the holder answered", () => {
    const s = stuck(), one = offer(), two = offer(asha), reply = say(ben, "@{usr_c} Yes please", { thread: { parentId: one.id } });
    expect(stuckOf([s, one, two, reply], ben.id)?.helpers.map(h => h.answered)).toEqual([true, undefined]);
  });
  it("still holds when the card moves, but not when the work went on to a review, nor for ever", () => {
    const s = { at: NOW - 3 * DAY, place: "Doing" };
    expect(stillStuck(s, { place: "Blocked", inReview: false }, NOW)).toBe(true);
    expect(stillStuck(s, { place: "In review", inReview: true }, NOW)).toBe(false);
    expect(stillStuck({ ...s, place: "In review" }, { place: "In  review", inReview: true }, NOW)).toBe(true);
    expect(stillStuck(s, { place: "Doing", inReview: false }, NOW + 28 * DAY)).toBe(false);
  });
  it("puts the reader first, and tells the holder who can help", () => {
    const eve = { id: "usr_e", name: "Eve" };
    expect([[], [cy], [cy, eve], [cy, eve, asha], [cy, eve, asha, { id: "usr_x", name: "Xi" }]].map(h => helpingWords(h, "usr_z", ben.id))).toEqual(["", "Cy is helping", "Cy and Eve are helping", "Cy, Eve and Asha are helping", "Cy, Eve and 2 others are helping"]);
    expect([[cy], [eve, cy]].map(h => helpingWords(h, cy.id, ben.id))).toEqual(["You are helping", "You and Eve are helping"]);
    expect(helpingWords([cy, eve], ben.id, ben.id)).toBe("Cy and Eve can help");
  });
});
describe("a reminder under an ask nobody answered", () => {
  // Thursday 24 December 2026, mid-morning.
  const DAY = 86_400_000, now = new Date(2026, 11, 24, 10).getTime();
  const ago = (author: typeof asha, body: string, days: number, more: Partial<HandoverComment> = {}) => say(author, body, { createdAt: now - days * DAY, ...more });
  const words = (c: HandoverComment[], about: "look" | "answer" | "decision" = "look", due: string | null = null) => { const a = openAsk(c, about); return a && waitWords(a, { name: "Ben", due, now }); };

  it("is one plain line that names the person, and is read back from its text", () => {
    expect(remindBody(ben.id, "look")).toBe("Still waiting for your look. @{usr_b}");
    for (const about of ["look", "answer", "decision"] as const) expect(remindNote(remindBody(ben.id, about))).toEqual({ about, to: "usr_b" });
    for (const body of ["Still waiting for your look.", "Still waiting for your look. @{usr_b} please", "Still waiting for your call. @{usr_b}", "I am still waiting for your look. @{usr_b}"]) expect(remindNote(body)).toBeUndefined();
  });
  it("is no ask, no answer and no hand-over of its own", () => {
    for (const about of ["look", "answer", "decision"] as const) {
      const c = say(asha, remindBody(ben.id, about));
      expect([handoverOf(c), finishedNote(c), readyNote(c), askedNote(c), sentBackNote(c), progressNote(c), asksHow(c.body), requestNote(c.body, ben.id), outcomeNote(c.body, ben.id)]).toEqual(Array(9).fill(undefined));
    }
    expect(handoverState([say(asha, handoverBody(ben.id, {})), say(asha, remindBody(ben.id, "answer"))], ben.id).answer).toBe("waiting");
  });
  it("says nothing until the ask has been quiet for a few working days, or one when it is due soon", () => {
    expect(words([ago(asha, readyBody(ben.id), 2)])).toEqual({ words: "Ben has not looked yet. Asked on Tuesday", late: false, remind: false });
    expect(words([ago(asha, readyBody(ben.id), 3)])).toEqual({ words: "Ben has not looked yet. Asked on Monday", late: true, remind: true });
    expect(words([ago(asha, readyBody(ben.id), 1)], "look", "2026-12-25")).toEqual({ words: "Ben has not looked yet. Asked yesterday", late: true, remind: true });
    expect(words([ago(asha, handoverBody(ben.id, {}), 3)], "answer")?.words).toBe("Ben has not answered yet. Handed over on Monday");
    expect(words([ago(asha, askedBody("The price"), 3)], "decision")?.words).toBe("Nobody has decided yet. Asked on Monday");
  });
  it("goes once a day at most, and belongs to the ask it came after", () => {
    const ask = ago(asha, readyBody(ben.id), 4);
    expect(words([ask, ago(asha, remindBody(ben.id, "look"), 0)])).toEqual({ words: "Ben has not looked yet. Asked on Sunday. Reminded today", late: true, remind: false });
    expect(words([ask, ago(asha, remindBody(ben.id, "look"), 1)])).toEqual({ words: "Ben has not looked yet. Asked on Sunday. Reminded yesterday", late: true, remind: true });
    // From a machine whose clock is ahead: still today.
    expect(words([ask, ago(asha, remindBody(ben.id, "look"), -1)])?.remind).toBe(false);
    for (const other of [remindBody(cy.id, "look"), remindBody(ben.id, "answer")]) expect(words([ask, ago(asha, other, 0)])?.remind).toBe(true);
    expect(words([ago(asha, readyBody(ben.id), 5), ago(asha, remindBody(ben.id, "look"), 4), ago(asha, readyBody(ben.id), 3)])?.words).toBe("Ben has not looked yet. Asked on Monday");
    expect(remindedWords(undefined, now)).toBe("");
  });
  it("ends with anything the person writes, and a look also when a teammate says that it looks good", () => {
    const ask = ago(asha, readyBody(ben.id), 3);
    expect(openAsk([ask], "look")).toEqual({ about: "look", id: ask.id, by: asha, to: "usr_b", at: ask.createdAt });
    for (const c of [ago(ben, looksGoodBody(asha.id), 1), ago(ben, "Tomorrow", 1), ago(cy, looksGoodBody(asha.id), 1)]) expect(openAsk([ask, c], "look")).toBeUndefined();
    for (const c of [ago(cy, "Nice", 1), ago(ben, "Before", 4), ago(ben, looksGoodBody(asha.id), 1, { from: "bot_1" })]) expect(openAsk([ask, c], "look")?.id).toBe(ask.id);
    expect(openAsk([ago(asha, handoverBody(ben.id, {}), 3), ago(ben, takeBody(asha.id), 1)], "answer")).toBeUndefined();
    expect(openAsk([ago(asha, askedBody("The price"), 3), ago(ben, sentBackBody(asha.id, "Too high"), 1)], "decision")).toBeUndefined();
  });
  it("goes with whoever is asked now, and with nobody for an ask to oneself, by a bot or without a name", () => {
    expect(openAsk([ago(asha, readyBody(ben.id), 3), ago(asha, readyBody(cy.id), 1)], "look")?.to).toBe("usr_c");
    for (const c of [ago(asha, readyBody(asha.id), 3), ago(asha, readyBody(ben.id), 3, { from: "bot_1" }), ago(asha, "Ready for review. Anyone?", 3)]) expect(openAsk([c], "look")).toBeUndefined();
  });
  it("counts as asking how a task goes, and the question as a reminder, so that nobody is asked twice in a day", () => {
    const given = ago(asha, handoverBody(ben.id, {}), 5), going = (c: HandoverComment[]) => goingWords(goingOf(c, { giver: asha.id, holder: ben.id, changedAt: given.createdAt }), { name: "Ben", due: null, now });
    expect(going([given, ago(asha, remindBody(ben.id, "answer"), 0)])).toEqual({ words: "You asked today. No answer yet", ask: false });
    expect(words([given, ago(asha, askHowBody(ben.id), 0)], "answer")).toEqual({ words: "Ben has not answered yet. Handed over on Saturday. Reminded today", late: true, remind: false });
  });
});

describe("what is linked, in a Finished note", () => {
  it("names three at most, on a line of its own that a list can leave out", () => {
    expect([linkedLine([]), linkedLine(["Poster"]), linkedLine(["A", "B", "C", "D", "E"])]).toEqual(["", "Linked: Poster", "Linked: A, B, C and 2 more"]);
    expect([linkedOff("Two sizes.\nLinked: Poster"), linkedOff("Linked: Poster"), linkedOff("Linked: is a word here\nand more")]).toEqual(["Two sizes.", "", "Linked: is a word here\nand more"]);
    expect(finishedNote(say(ben, finishedBody([asha.id], `Two sizes.\n${linkedLine(["Poster"])}`)))).toContain("Linked: Poster");
  });
});
