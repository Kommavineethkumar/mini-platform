import { describe, expect, it } from "vitest";
import type { Person } from "@mini/sdk/conversations";
import { MAX_TEXT, OLD_MS, ONLY_SUGGESTED, clearable, countWords, draftOf, drawn, forMe, inOrder, nameOf, ofDeleted, piecesOf, problemWith, reworded, roomLeft, spaceOf, threadsOf, toSend, type Entry, type ThreadValue } from "../src/comments/model";

const T = "0011223344556677", U = "8899aabbccddeeff", R = "aaaaaaaaaaaaaaaa";
const asha = { id: "usr_asha", name: "Asha" }, priya = { id: "usr_priya", name: "Priya" };
const about = { quote: "bread", before: "- ", after: "\n", at: 12, alone: true };
const thread = (more: Partial<ThreadValue> = {}): ThreadValue => ({ t: "thread", v: 1, note: "n_a", about, text: "Enough?", by: asha, at: 1000, ...more });
const entry = (id: string, value: { by: { id: string } }, at = 1000, by = value.by.id): Entry => ({ id, value, by, at });
const reply = (on: string, text: string, by = priya, more = {}) => ({ t: "reply", on, text, by, at: 2000, ...more });

describe("what a comment from a teammate must look like", () => {
  it("reads a comment, a reply and a state", () => {
    expect(problemWith(`t.${T}`, thread())).toBeNull();
    expect(problemWith(`r.${T}.${R}`, reply(T, "Yes"))).toBeNull();
    expect(problemWith(`s.${T}`, { t: "state", on: T, resolved: true, by: priya, at: 5 })).toBeNull();
    expect(problemWith(`t.${T}`, thread({ text: "", gone: true }))).toBeNull();
  });
  it("turns away what is not one", () => {
    const bad: [string, unknown][] = [
      [`t.${T}`, null], [`t.${T}`, "hi"], ["n_a", thread()], [`t.${T}.${R}`, thread()], [`r.${T}`, reply(T, "x")], [`r.${U}.${R}`, reply(T, "x")],
      [`t.${T}`, thread({ text: "  " })], [`t.${T}`, thread({ text: "x".repeat(MAX_TEXT + 1) })], [`t.${T}`, thread({ note: "" })], [`t.${T}`, thread({ about: { ...about, quote: " " } })],
      [`t.${T}`, thread({ about: { ...about, before: "x".repeat(49) } })], [`t.${T}`, thread({ about: { ...about, at: -1 } })], [`t.${T}`, thread({ at: Number.NaN })], [`t.${T}`, thread({ to: [{ id: "", name: "x" }] })],
    ];
    for (const [id, value] of bad) expect(problemWith(id, value), JSON.stringify(value)?.slice(0, 80)).not.toBeNull();
  });
  it("shows nothing that was written in another person's name", () => {
    expect(threadsOf([entry(`t.${T}`, thread(), 1000, "usr_priya")], "usr_asha")).toEqual([]);
    const [t] = threadsOf([entry(`t.${T}`, thread()), entry(`r.${T}.${R}`, reply(T, "I agree"), 2000, "usr_asha")], "usr_asha");
    expect(t?.replies).toEqual([]);
  });
  it("draws no letters that hide or turn the text round", () => {
    expect(drawn("pay\u202eevil\u200b\nnow")).toBe("payevil\nnow");
    expect(nameOf({ name: " \u202e " })).toBe("A teammate");
  });
});

describe("threads", () => {
  const all = [entry(`r.${T}.${R}`, reply(T, "Yes"), 3000), entry(`t.${U}`, thread({ note: "n_b" }), 5000), entry(`t.${T}`, thread(), 1000), entry(`s.${T}`, { t: "state", on: T, resolved: true, by: priya, at: 1 } as never, 4000)];
  it("puts replies and the resolving with their comment, by the portal's clock", () => {
    const [a, b] = threadsOf(all, "usr_asha");
    expect(a).toMatchObject({ id: T, last: 3000, resolved: { by: priya, at: 4000 }, first: { mine: true, at: 1000 } });
    expect(a?.replies.map((r) => r.text)).toEqual(["Yes"]);
    expect(b).toMatchObject({ note: "n_b", resolved: null });
  });
  it("keeps the replies when the first words are deleted, and nothing when none are left", () => {
    const gone = entry(`t.${T}`, thread({ text: "", gone: true }), 9000);
    expect(threadsOf([gone, all[0] as Entry], "usr_asha")[0]).toMatchObject({ first: null, by: asha });
    expect(threadsOf([gone], "usr_asha")).toEqual([]);
  });
  it("in the note's order, with those whose words were removed last", () => {
    const [a, b] = threadsOf(all, "x"), [c] = threadsOf([entry(`t.${R}`, thread(), 10)], "x");
    if (!a || !b || !c) throw new Error();
    expect(inOrder([{ thread: c, at: null }, { thread: a, at: { from: 9, to: 10, changed: false } }, { thread: b, at: { from: 2, to: 4, changed: false } }]).map((h) => h.thread.id)).toEqual([U, T, R]);
  });
});

describe("naming a teammate", () => {
  const p = (id: string, name: string): Person => ({ address: `user:${id}`, name }) as Person;
  it("sends who was picked, and only while the name is still there", () => {
    expect(toSend({ text: " Ask @Priya, please ", picked: [p("usr_priya", "Priya")] })).toEqual({ text: "Ask @{user:usr_priya}, please", to: [priya] });
    expect(toSend({ text: "Ask Priya", picked: [p("usr_priya", "Priya")] })).toEqual({ text: "Ask Priya" });
    expect(toSend({ text: "Ask @Priya", picked: [] })).toEqual({ text: "Ask @Priya" });
  });
  it("puts words back in the box as they were written, and says whom a change names for the first time", () => {
    const was = thread({ text: "Ask @{user:usr_priya} today", to: [priya] }), d = draftOf({ text: was.text, to: [priya] });
    expect(d).toEqual({ text: "Ask @Priya today", picked: [p("usr_priya", "Priya")] });
    expect(reworded(was, d, 900, 5000)).toBeNull();
    expect(reworded(was, { ...d, text: " " }, 900, 5000)).toBeNull();
    expect(reworded(was, { ...d, text: "Ask @Priya now" }, 900, 5000)).toEqual({ ...was, text: "Ask @{user:usr_priya} now", at: 900, edited: 5000 });
    const more = reworded(was, { text: "Ask @Priya or @Ben", picked: [...d.picked, p("usr_ben", "Ben")] }, 900, 5000);
    expect(more).toMatchObject({ edited: 5000, added: [{ id: "usr_ben", name: "Ben" }] });
    if (!more) throw new Error();
    // Changed again: before it was sent Ben has not heard yet, after it he has.
    const last = { text: "@Priya or @Ben?", picked: [p("usr_priya", "Priya"), p("usr_ben", "Ben")] };
    expect(reworded(more, last, 900, 6000, true)?.added).toEqual([{ id: "usr_ben", name: "Ben" }]);
    expect(reworded(more, last, 900, 6000)?.added).toBeUndefined();
    // Words nobody has read yet are not edited ones.
    expect(reworded(was, { ...d, text: "Ask @Priya now" }, 900, 5000, true)?.edited).toBeUndefined();
    expect(reworded(thread({ text: "Shorter", suggest: "x" }), { text: "", picked: [] }, 900, 5000)?.text).toBe(ONLY_SUGGESTED);
  });
  it("changed words keep their place, and nobody can put them later than they were sent", () => {
    const first = entry(`t.${T}`, thread({ text: "Now", at: 1000, edited: 9000 }), 9000), r = entry(`r.${T}.${R}`, reply(T, "Yes"), 3000);
    expect(threadsOf([first, r], "usr_asha")[0]).toMatchObject({ at: 1000, first: { at: 1000, edited: 9000 } });
    expect(threadsOf([entry(`t.${T}`, thread({ at: 99_000, edited: 9000 }), 9000)], "usr_asha")[0]?.at).toBe(9000);
    expect(problemWith(`t.${T}`, thread({ edited: 5 }))).toBeNull();
    expect(problemWith(`t.${T}`, { ...thread(), edited: "now" })).not.toBeNull();
    expect(problemWith(`t.${T}`, thread({ edited: 5, added: [{ id: "", name: "x" }] }))).not.toBeNull();
    expect(threadsOf([entry(`t.${T}`, thread({ text: "Not mine", edited: 9000 }), 9000, "usr_priya")], "usr_asha")).toEqual([]);
  });
  it("counts what is sent, not only what shows", () => {
    expect(roomLeft({ text: "@Priya", picked: [p("usr_priya", "Priya")] })).toBe(MAX_TEXT - "@{user:usr_priya}".length);
  });
  it("draws the name, never the address", () => {
    expect(piecesOf({ text: "Ask @{user:usr_priya} or @{user:usr_x}", to: [priya] }, "usr_priya")).toEqual([{ text: "Ask " }, { name: "Priya", me: true }, { text: " or " }, { name: "A teammate", me: false }]);
  });
  it("is for me until I answer or it is resolved", () => {
    const asks = entry(`t.${T}`, thread({ text: "@{user:usr_priya}", to: [priya] })), is = (...more: Entry[]) => { const [t] = threadsOf([asks, ...more], "usr_priya"); return !!t && forMe(t, "usr_priya"); };
    expect(is()).toBe(true);
    expect(is(entry(`r.${T}.${R}`, reply(T, "On it"), 2000))).toBe(false);
    expect(is(entry(`s.${T}`, { t: "state", on: T, resolved: true, by: asha, at: 5 } as never))).toBe(false);
    expect(countWords(2, 1)).toBe("2 comments, 1 for you");
  });
});

describe("comments on notes that are gone", () => {
  it("are those on the note deleted now, and those on a missing note where nothing was said for a month", () => {
    const now = OLD_MS * 3, lately = now - 1000, long = now - OLD_MS - 1, U = "cccccccccccccccc";
    const all = [entry(`t.${T}`, thread(), lately), entry(`r.${T}.${R}`, reply(T, "Yes"), lately), entry(`t.${R}`, thread({ note: "n_b" }), long), entry(`s.${R}`, { t: "state", on: R, resolved: true, by: asha, at: 1 } as never, long), entry(`t.${U}`, thread({ note: "n_c" }), long), entry(`r.${U}.${R}`, reply(U, "Still here"), lately)];
    expect(ofDeleted(all, "n_a", () => true, now)).toEqual([`t.${T}`, `r.${T}.${R}`]);
    expect(ofDeleted(all, null, (id) => id === "n_a", now)).toEqual([`t.${R}`, `s.${R}`]);
    expect(ofDeleted(all, null, () => true, now)).toEqual([]);
  });
});

describe("room for more", () => {
  it("says when it is nearly used up, and full", () => {
    const some = (n: number) => Array.from({ length: n }, (_, i) => entry(`t.${String(i).padStart(16, "0")}`, thread()));
    expect(spaceOf(some(10), { entries: 100, bytes: 1e7 })).toEqual({ near: false, full: false });
    expect(spaceOf(some(90), { entries: 100, bytes: 1e7 })).toEqual({ near: true, full: false });
    expect(spaceOf(some(98), { entries: 100, bytes: 1e7 })).toEqual({ near: true, full: true });
  });
  it("clears what was resolved a month ago and what deleted notes left, and nothing that is open", () => {
    const now = OLD_MS * 2, old = 1000;
    const done = [entry(`t.${T}`, thread(), old), entry(`s.${T}`, { t: "state", on: T, resolved: true, by: priya, at: old } as never, old)];
    const open = entry(`t.${U}`, thread(), old), lost = entry(`t.${R}`, thread({ note: "n_gone" }), old), all = [...done, open, lost, entry(`r.bbbbbbbbbbbbbbbb.${R}`, reply("bbbbbbbbbbbbbbbb", "x"), old)];
    expect(clearable(all, threadsOf(all, "x"), (id) => id === "n_a", now)).toEqual([`t.${T}`, `s.${T}`, `t.${R}`, `r.bbbbbbbbbbbbbbbb.${R}`]);
    expect(clearable(all, threadsOf(all, "x"), () => true, old + 5)).toEqual([]);
  });
});
