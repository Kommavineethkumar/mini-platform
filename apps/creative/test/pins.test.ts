// Comment pins (Labs), the model: what a pin and a reply may hold, how they gather into threads, mentions, and how pins
// close together gather on a busy board.
import { describe, expect, it } from "vitest";
import {
  clusterPoints, fanOut, insertMention, mentionAt, mentionsIn, newNoteId, newPinId, openText, pinHue, pinsLab, pinsRoomOf,
  readSeen, readUpTo, shortTime, splitMentions, suggestPeople, threadLabel, threadsOf, validPin, writeSeen,
} from "../src/pins";

const ana = { id: "ana", name: "Ana" };
const ben = { id: "ben", name: "Ben" };
const me = { id: "me", name: "Rico" };
const pin = (text: string, by = ana, at = 1000, extra: Record<string, unknown> = {}) => ({ t: "pin", on: { card: "c1" }, text, by, at, ...extra });
const note = (on: string, text: string, by = ben, at = 2000, extra: Record<string, unknown> = {}) => ({ t: "note", pin: on, text, by, at, ...extra });

describe("comment pins: the switch and the room", () => {
  it("is off unless the setting is on, and keeps each session's pins in a room of its own", () => {
    expect(pinsLab({})).toBe(false);
    expect(pinsLab(undefined)).toBe(false);
    expect(pinsLab({ labsPins: "yes" })).toBe(false);
    expect(pinsLab({ labsPins: true })).toBe(true);
    expect(pinsRoomOf("abc")).toBe("p.abc");
    expect(pinsRoomOf("abc")).toMatch(/^[a-z0-9._-]{1,64}$/);
  });

  it("makes ids that sort by time and keep a reply beside its pin", () => {
    const p = newPinId(1_700_000_000_000, 0.5);
    expect(p.startsWith("p:")).toBe(true);
    expect(newNoteId(p, 1_700_000_000_001, 0.1).startsWith(`n:${p.slice(2)}:`)).toBe(true);
    expect(newPinId(1, 0) < newPinId(2, 0)).toBe(true);
  });
});

describe("comment pins: what may be written", () => {
  it("takes a pin on a card or on a spot, and a reply", () => {
    expect(validPin("p:1", pin("Love this"))).toBeNull();
    expect(validPin("p:1", { ...pin("Here"), on: { area: "ideas", x: 0.4, y: 120 } })).toBeNull();
    expect(validPin("n:1:2", note("p:1", "Agreed"))).toBeNull();
    expect(validPin("p:1", pin("With people", ana, 1, { to: [ben], done: { by: ben, at: 5 } }))).toBeNull();
  });

  it("refuses what does not belong", () => {
    expect(validPin("c1", pin("Wrong id"))).not.toBeNull();
    expect(validPin("p:1", note("p:1", "A reply under a pin's id"))).not.toBeNull();
    expect(validPin("p:1", pin(""))).not.toBeNull();
    expect(validPin("p:1", pin("x".repeat(501)))).not.toBeNull();
    expect(validPin("p:1", { ...pin("Off the lane"), on: { area: "ideas", x: 2, y: 0 } })).not.toBeNull();
    expect(validPin("p:1", { ...pin("Odd"), extra: 1 })).not.toBeNull();
    expect(validPin("p:1", pin("Too many people", ana, 1, { to: Array.from({ length: 9 }, (_, i) => ({ id: `u${i}`, name: "U" })) }))).not.toBeNull();
    expect(validPin("p:1", { t: "card", text: "A card" })).not.toBeNull();
  });
});

describe("comment pins: threads", () => {
  it("gathers replies under their pin, in order, and leaves stray ones out", () => {
    const threads = threadsOf([
      { id: "p:a", value: pin("First idea needs a name") },
      { id: "n:a:2", value: note("p:a", "Call it Lantern", ben, 3000) },
      { id: "n:a:1", value: note("p:a", "@Rico what do you think?", ana, 2000, { to: [me] }) },
      { id: "n:gone:1", value: note("p:gone", "A reply to nothing") },
      { id: "c1", value: { t: "card", text: "Not a pin" } },
    ], "me");
    expect(threads).toHaveLength(1);
    const [t] = threads;
    expect(t?.messages.map((m) => m.text)).toEqual(["First idea needs a name", "@Rico what do you think?", "Call it Lantern"]);
    expect(t?.people.map((p) => p.id)).toEqual(["ana", "ben"]);
    expect(t?.unread).toBe(3);
    expect(t?.forMe).toBe(true);
    expect(t?.mineAlone).toBe(false);
    expect(t?.last).toBe(3000);
  });

  it("keeps the pin's own words first even if a reply's clock is earlier", () => {
    const [t] = threadsOf([{ id: "p:a", value: pin("Opening", ana, 5000) }, { id: "n:a:1", value: note("p:a", "Early clock", ben, 10) }], "me");
    expect(t?.messages[0]?.text).toBe("Opening");
  });

  it("counts only what came after you last read it, and never your own words", () => {
    const rows = [
      { id: "p:a", value: pin("Mine", me, 1000) },
      { id: "n:a:1", value: note("p:a", "Old reply", ben, 2000) },
      { id: "n:a:2", value: note("p:a", "New reply", ben, 4000) },
    ];
    const [t] = threadsOf(rows, "me", { "p:a": 3000 });
    expect(t?.unread).toBe(1);
    expect(t?.forMe).toBe(false);
  });

  it("counts a reply written offline that came after you read the thread, and shows it where it was written", () => {
    const rows = [
      { id: "p:a", value: pin("Mine", me, 1000) },
      { id: "n:a:1", value: note("p:a", "Read already", ben, 1_600_000), at: 1_600_200 },
      { id: "n:a:2", value: note("p:a", "@Rico from the train", ana, 1_200_000, { to: [me] }), at: 3_000_000 },
    ];
    const [t] = threadsOf(rows, "me", { "p:a": 1_600_000 });
    expect([t?.unread, t?.forMe]).toEqual([1, true]);
    expect(t?.messages.map((m) => m.text)).toEqual(["Mine", "@Rico from the train", "Read already"]);
    // Read up to when it came, so it is not new a second time.
    expect(t && readUpTo(t, "me")).toBe(3_000_000);
    expect(threadsOf(rows, "me", { "p:a": 3_000_000 })[0]?.unread).toBe(0);
  });

  it("does not call a comment new again because somebody resolved it", () => {
    const [t] = threadsOf([{ id: "p:a", value: pin("Done with this", ana, 1000, { done: { by: ben, at: 900_000 } }), at: 900_100 }], "me", { "p:a": 1000 });
    expect(t?.unread).toBe(0);
  });

  it("puts open threads first, the most recently active on top, and resolved ones after", () => {
    const threads = threadsOf([
      { id: "p:a", value: pin("Older", ana, 1000) },
      { id: "p:b", value: pin("Newer", ana, 2000) },
      { id: "p:c", value: pin("Done", ana, 3000, { done: { by: ben, at: 9000 } }) },
      { id: "n:a:1", value: note("p:a", "Fresh reply", ben, 5000) },
    ], "me");
    expect(threads.map((t) => t.id)).toEqual(["p:a", "p:b", "p:c"]);
  });

  it("lets only a thread written by you alone be deleted", () => {
    const [t] = threadsOf([{ id: "p:a", value: pin("Just me", me) }], "me");
    expect(t?.mineAlone).toBe(true);
  });

  it("says a thread in plain words", () => {
    const [t] = threadsOf([{ id: "p:a", value: pin("Hi") }, { id: "n:a:1", value: note("p:a", "Hey") }], "me");
    expect(t && threadLabel(t, "me")).toBe("Ana's comment, 1 reply, 2 new");
    expect(t && threadLabel({ ...t, unread: 0, done: { by: ben, at: 1 } }, "ana")).toBe("Your comment, 1 reply, resolved");
    expect(openText(0)).toBe("No open comments");
    expect(openText(1)).toBe("1 open comment");
    expect(openText(4)).toBe("4 open comments");
    expect(shortTime(10_000, 20_000)).toBe("now");
    expect(shortTime(0, 5 * 60_000)).toBe("5 min");
  });
});

describe("comment pins: mentions", () => {
  const people = [ana, ben, me, { id: "al", name: "Alex Moore" }];

  it("notices an @ being typed, but not inside an email address", () => {
    expect(mentionAt("Ask @an", 7)).toEqual({ start: 4, query: "an" });
    expect(mentionAt("@", 1)).toEqual({ start: 0, query: "" });
    expect(mentionAt("me@ana", 6)).toBeNull();
    expect(mentionAt("Ask @ana\nnow", 12)).toBeNull();
  });

  it("suggests other people whose name starts with what is typed", () => {
    expect(suggestPeople("a", people, "me").map((p) => p.id)).toEqual(["al", "ana"]);
    expect(suggestPeople("moo", people, "me").map((p) => p.id)).toEqual(["al"]);
    expect(suggestPeople("ri", people, "me")).toEqual([]);
  });

  it("puts the name in, keeps the people still named, and draws them as chips", () => {
    const put = insertMention("Ask @an", { start: 4, query: "an" }, ana);
    expect(put.text).toBe("Ask @Ana ");
    expect(put.caret).toBe(9);
    expect(mentionsIn("Ask @Ana about it", [ana, ben]).map((p) => p.id)).toEqual(["ana"]);
    expect(splitMentions("Ask @Ana about it", [ana])).toEqual([{ text: "Ask " }, { person: ana }, { text: " about it" }]);
  });
});

describe("comment pins: a calm board", () => {
  it("gathers pins closer than a fingertip into one bubble, and leaves the rest alone", () => {
    const groups = clusterPoints([{ id: "a", x: 0, y: 0 }, { id: "b", x: 10, y: 5 }, { id: "c", x: 200, y: 0 }], 26);
    expect(groups.map((g) => g.ids)).toEqual([["a", "b"], ["c"]]);
  });

  it("fans a bubble's pins out so none sits on another", () => {
    for (const n of [2, 3, 5, 6, 9]) {
      const spots = fanOut(n, 40);
      expect(spots).toHaveLength(n);
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        const a = spots[i], b = spots[j];
        if (a && b) expect(Math.hypot(a.dx - b.dx, a.dy - b.dy)).toBeGreaterThan(20);
      }
    }
  });

  it("remembers what you have read on this device only", () => {
    const data = new Map<string, string>();
    const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
    expect(readSeen("s1", store)).toEqual({});
    writeSeen("s1", "p:a", 5000, store);
    writeSeen("s1", "p:a", 3000, store);
    expect(readSeen("s1", store)).toEqual({ "p:a": 5000 });
    expect(readSeen("s2", store)).toEqual({});
  });

  it("colours a pin by its author, as they are coloured here", () => {
    expect(pinHue(ana, new Map([["ana", 3]]))).toBe(3);
    const h = pinHue(ben, new Map());
    expect(h).toBeGreaterThanOrEqual(0);
    expect(h).toBeLessThan(8);
    expect(pinHue(ben, new Map())).toBe(h);
  });
});
