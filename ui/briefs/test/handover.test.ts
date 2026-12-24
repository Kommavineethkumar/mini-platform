import { describe, expect, it } from "vitest";
import { askBackBody, finishedBody, finishedNote, giveBackBody, handoverBody, handoverOf, handoverState, isHandoverNote, takeBackBody, takeBody, wantsBack, type HandoverComment } from "../src/handover";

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
});
