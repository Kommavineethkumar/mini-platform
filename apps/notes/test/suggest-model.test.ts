import { describe, expect, it } from "vitest";
import { createCollabRoom } from "@mini/sdk";
import { capture, exactly, type Anchor } from "../src/comments/anchor";
import { Refused, claim, reopen, settle } from "../src/comments/decide";
import { COMMENTS_ROOM, MAX_SUGGEST, ONLY_SUGGESTED, countWords, problemWith, stateKey, threadKey, threadsOf, type Entry, type ThreadValue, type Value } from "../src/comments/model";
import { cleaned, editFor, fitOf, inWords, noteOn, partsOf, shortParts } from "../src/comments/suggest";
import { noteScope, sharedNotes } from "./shared-portal";

const T = "0011223344556677";
const asha = { id: "usr_asha", name: "Asha" }, priya = { id: "usr_priya", name: "Priya" };
const NOTE = "Plan\n\nWe leave on Friday at nine.\n\n- bread and cheese\n- the red balloon";
const on = (text: string, words: string, from = 0): Anchor => { const i = text.indexOf(words, from), a = capture(text, i, i + words.length); if (!a) throw new Error(words); return a; };
/** The note once `suggest` was accepted for `words` as they stood in `was`. */
const put = (was: string, words: string, suggest: string, now = was): string => {
  const fit = fitOf(now, on(was, words), suggest);
  if (!fit.can) return fit.why;
  const e = editFor(now, fit.at, suggest, { from: 0, to: 0 });
  return now.slice(0, e.from) + e.insert + now.slice(e.to);
};
const thread = (more: Partial<ThreadValue> = {}): ThreadValue => ({ t: "thread", v: 1, note: "n_a", about: on(NOTE, "Friday"), text: ONLY_SUGGESTED, suggest: "Monday", by: asha, at: 1000, ...more });
const entry = (id: string, value: Value, at = 1000): Entry => ({ id, value, by: value.by.id, at });

describe("a suggested change as it is kept", () => {
  it("is a comment with other words in it, so a Mini that knows no suggestions reads it as a comment", () => {
    expect(problemWith(threadKey(T), thread())).toBeNull();
    expect(problemWith(threadKey(T), thread({ suggest: "" }))).toBeNull();
    expect(problemWith(threadKey(T), thread({ suggest: "x".repeat(MAX_SUGGEST + 1) }))).not.toBeNull();
    expect(problemWith(threadKey(T), { ...thread(), suggest: 5 })).not.toBeNull();
    expect(problemWith(threadKey(T), thread({ text: "" }))).not.toBeNull();
    const state = { t: "state", on: T, resolved: true, by: priya, at: 5 };
    expect(problemWith(stateKey(T), { ...state, how: "accepted" })).toBeNull();
    expect(problemWith(stateKey(T), { ...state, how: "later" })).toBeNull();
    expect(problemWith(stateKey(T), { ...state, how: "x".repeat(21) })).not.toBeNull();
  });
  it("says who decided and how; a word it does not know is only 'resolved'", () => {
    const read = (how?: string) => threadsOf([entry(threadKey(T), thread()), entry(stateKey(T), { t: "state", on: T, resolved: true, by: priya, at: 5, how } as Value, 2000)], "usr_asha")[0];
    expect(read("accepted")).toMatchObject({ suggest: "Monday", first: { text: "" }, resolved: { by: priya, how: "accepted" } });
    expect(read("later")?.resolved).toEqual({ by: priya, at: 2000 });
    expect(read()?.resolved).toEqual({ by: priya, at: 2000 });
    expect(threadsOf([entry(threadKey(T), thread({ text: "It was moved" }))], "usr_asha")[0]?.first?.text).toBe("It was moved");
  });
  it("is counted apart from comments", () => {
    expect([countWords(3, 1), countWords(3, 1, 2), countWords(1, 0, 1)]).toEqual(["3 comments, 1 for you", "1 comment, 2 suggestions, 1 for you", "1 suggestion"]);
  });
  it("is sent without what does not show, and not when nothing is changed or it is too long", () => {
    expect(cleaned("Mon\u202eday\r\nat ten \n", "Friday")).toBe("Monday\nat ten");
    expect(noteOn("Friday ", "Friday")?.stops).toBe(true);
    expect(noteOn("x".repeat(MAX_SUGGEST + 1), "Friday")?.stops).toBe(true);
    expect(noteOn("", "Friday")?.stops).toBe(false);
    expect(noteOn("Monday", "Friday")).toBeNull();
  });
});

describe("what differs", () => {
  const drawn = (was: string, now: string, short = false) => { const p = partsOf(was, now); return (short ? shortParts(p) : p).map(({ kind, text }) => (kind === "old" ? `[-${text}]` : kind === "new" ? `[+${text}]` : text)).join(""); };
  it("marks the words that differ, and words next to each other as one", () => {
    expect(drawn("We leave on Friday at nine.", "We leave on Monday at nine.")).toBe("We leave on [-Friday][+Monday] at nine.");
    expect(drawn("the red balloon", "the blue kite")).toBe("the [-red balloon][+blue kite]");
    expect(drawn("bread", "")).toBe("[-bread]");
    expect(drawn("bread", "bread and plums")).toBe("bread[+ and plums]");
    expect(drawn("- a\n- b", "- a\n- c\n- b")).toBe("- a\n- [+c\n- ]b");
  });
  it("puts back together to both texts", () => {
    const was = "a b c d\ne f g", now = "a x c y\ne g h", p = partsOf(was, now), join = (not: string) => p.filter((x) => x.kind !== not).map((x) => x.text).join("");
    expect([join("new"), join("old")]).toEqual([was, now]);
  });
  it("in short keeps what is beside the change", () => {
    const long = "a word ".repeat(20);
    expect(drawn(`${long}Friday ${long}`, `${long}Monday ${long}`, true)).toMatch(/^….{10,30}\[-Friday\]\[\+Monday\].{10,30}…$/);
  });
  it("is said in words", () => { expect([inWords("Friday", "Monday"), inWords("Friday", "")]).toEqual(["Replace “Friday” with “Monday”.", "Remove “Friday”."]); });
});

describe("into the note", () => {
  it("takes the place of the words, also over several lines and after other edits around them", () => {
    expect(put(NOTE, "Friday", "Monday")).toBe(NOTE.replace("Friday", "Monday"));
    expect(put(NOTE, "bread and cheese\n- the red balloon", "plums")).toBe(NOTE.replace("bread and cheese\n- the red balloon", "plums"));
    expect(put(NOTE, "Friday", "Monday\nor Tuesday", `Read me\n${NOTE}!`)).toBe(`Read me\n${NOTE.replace("Friday", "Monday\nor Tuesday")}!`);
  });
  it("taking words out leaves no second space, empty line or empty item behind", () => {
    expect(put(NOTE, "red", "")).toContain("- the balloon");
    expect(put(NOTE, "at nine", "")).toContain("We leave on Friday.");
    expect(put(NOTE, "bread and cheese", "")).toBe(NOTE.replace("- bread and cheese\n", ""));
    expect(put(NOTE, "the red balloon", "")).toBe(NOTE.replace("\n- the red balloon", ""));
    expect(put("one", "one", "")).toBe("");
    expect(put("one two", "one", "")).toBe("two");
  });
  it("is refused when the words changed, are gone, or could be others like them", () => {
    expect(put(NOTE, "bread and cheese", "plums", NOTE.replace("bread and cheese", "bread and old cheese"))).toBe("changed");
    expect(put(NOTE, "the red balloon", "a kite", NOTE.replace("\n- the red balloon", ""))).toBe("gone");
    const item = `\n\n${"The same words before and after, all of them the same. "}milk${" And the same words after it, all of them the same."}\n\n`;
    expect(put(item, "milk", "tea", item + item)).toBe("twice");
    expect(exactly(item + item, on(item + item, "milk"))).toBe("twice");
  });
  it("is not put in again where it stands already, though the old words are part of the new ones", () => {
    const once = put(NOTE, "cheese", "cheese and plums");
    expect(once).toContain("bread and cheese and plums\n");
    expect(put(NOTE, "cheese", "cheese and plums", once)).toBe("there");
    expect(put(NOTE, "Friday", "Monday", NOTE.replace("Friday", "Monday"))).toBe("there");
    // It said so when it was suggested: that is what is asked for.
    expect(put("- tea, milk", "milk", "tea, milk")).toBe("- tea, tea, milk");
  });
  it("is refused with letters in it that do not show", () => { expect(put(NOTE, "Friday", "Mon\u202eday")).toBe("hidden"); });
  it("keeps the caret at its words", () => {
    const at = { from: 10, to: 16 }, text = "0123456789Friday and on";
    const sel = (from: number, to = from) => { const e = editFor(text, at, "Monday next", { from, to }); return [e.selFrom, e.selTo]; };
    expect([sel(3), sel(18, 20), sel(12)]).toEqual([[3, 3], [23, 25], [21, 21]]);
  });
});

describe("deciding on it, in the SDK's own room", () => {
  async function room(net: ReturnType<typeof sharedNotes>, name: string) {
    return createCollabRoom<Value>(net.device(noteScope("member", name)).host, COMMENTS_ROOM, { validate: problemWith, notifySetConfirmation: true, presenceMs: 0 });
  }
  it("two people at the same moment: one of them decides, and the other is told who", async () => {
    const net = sharedNotes();
    net.comments.set(threadKey(T), thread({ by: { id: "usr_other", name: "Ben" } }));
    const a = await room(net, "Asha"), b = await room(net, "Priya");
    const got = await Promise.allSettled([claim(a, asha, T, "accepting"), claim(b, priya, T, "declined")]);
    expect(got.map((g) => g.status)).toEqual(["fulfilled", "rejected"]);
    const said = (got[1] as PromiseRejectedResult).reason;
    expect(said).toBeInstanceOf(Refused);
    expect(b.unsent()).toEqual([]);
    expect(net.comments.entries[stateKey(T)].value).toMatchObject({ resolved: true, how: "accepting", by: asha });
    await settle(a, asha, T);
    expect(net.comments.entries[stateKey(T)].value.how).toBe("accepted");
    await reopen(a, asha, T);
    expect(net.comments.entries[stateKey(T)].value).toEqual({ t: "state", on: T, resolved: false, by: asha, at: expect.any(Number) });
    a.close(); b.close();
  });
});
