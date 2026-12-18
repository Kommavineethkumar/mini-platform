// Huddle (Labs, huddle.ts): who is in the huddle and talking, read strictly from presence, once per person, and the words.
import { describe, expect, it } from "vitest";
import {
  countText, faceLabel, HUDDLE_KEY, huddleLab, huddleNews, huddleOf, inviteText, readHuddle, TALK_MAX_MS, talking, talkingText, typingIn,
  type HuddlePeer, type Huddler,
} from "../src/huddle";

const ME = { id: "me", name: "Vinny" };
const peer = (id: string, name: string, hue: number, h: unknown, session = `${id}-1`): HuddlePeer => ({ id, name, hue, session, live: h === undefined ? {} : { [HUDDLE_KEY]: h } });

describe("the switch", () => {
  it("is on only when set to true", () => {
    expect(huddleLab({ labsHuddle: true })).toBe(true);
    expect(huddleLab({ labsHuddle: "true" })).toBe(false);
    expect(huddleLab({})).toBe(false);
    expect(huddleLab(null)).toBe(false);
  });
});

describe("reading what a window shares", () => {
  it("keeps a well-formed signal", () => {
    expect(readHuddle({ v: 1, since: 10, muted: false, talk: 20, on: "c1" })).toEqual({ v: 1, since: 10, muted: false, talk: 20, on: "c1" });
  });
  it("refuses anything else", () => {
    expect(readHuddle(null)).toBeNull();
    expect(readHuddle({ v: 2, since: 1, muted: false })).toBeNull();
    expect(readHuddle({ v: 1, since: -1, muted: false })).toBeNull();
    expect(readHuddle({ v: 1, since: 1, muted: "no" })).toBeNull();
    expect(readHuddle({ v: 1, since: 1, muted: false, html: "<b>" })).toBeNull();
    expect(readHuddle([1])).toBeNull();
  });
  it("never reads someone muted as talking, and drops a card id that is too long", () => {
    expect(readHuddle({ v: 1, since: 1, muted: true, talk: 5, on: "c1" })).toEqual({ v: 1, since: 1, muted: true });
    expect(readHuddle({ v: 1, since: 1, muted: false, talk: 5, on: "x".repeat(201) })).toEqual({ v: 1, since: 1, muted: false, talk: 5 });
  });
  it("lets a talk that went on too long go", () => {
    expect(talking(0, TALK_MAX_MS - 1)).toBe(true);
    expect(talking(0, TALK_MAX_MS)).toBe(false);
    expect(talking(null, 0)).toBe(false);
  });
});

describe("everyone in the huddle", () => {
  it("lists people in the order they came, me included, and leaves out who is not in", () => {
    const list = huddleOf([
      peer("ben", "Ben", 2, { v: 1, since: 30, muted: false }),
      peer("asha", "Asha", 1, { v: 1, since: 10, muted: true }),
      peer("cy", "Cy", 3, undefined),
    ], ME, { v: 1, since: 20, muted: false }, 100);
    expect(list.map((h) => h.id)).toEqual(["asha", "me", "ben"]);
    expect(list[1]).toMatchObject({ me: true, name: "Vinny", hue: null });
    expect(list[0]).toMatchObject({ muted: true, talk: null });
  });

  it("shows a person with two windows once: in if either is, muted only if both are, talking if either is", () => {
    const list = huddleOf([
      peer("ben", "Ben", 2, { v: 1, since: 30, muted: true }, "b1"),
      peer("ben", "Ben", 2, { v: 1, since: 12, muted: false, talk: 90, on: "c7" }, "b2"),
    ], ME, null, 100);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: "ben", since: 12, muted: false, talk: 90, on: "c7" });
  });

  it("treats my own other window as me", () => {
    const list = huddleOf([peer("me", "Vinny (laptop)", 4, { v: 1, since: 5, muted: false, talk: 50, on: "c2" })], ME, { v: 1, since: 8, muted: false }, 60);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ me: true, name: "Vinny", hue: null, since: 5, talk: 50, on: "c2" });
  });

  it("forgets the card of someone who stopped talking", () => {
    const [h] = huddleOf([peer("ben", "Ben", 2, { v: 1, since: 1, muted: false, talk: 0, on: "c1" })], ME, null, TALK_MAX_MS + 1);
    expect(h).toMatchObject({ talk: null, on: null });
  });
});

describe("words", () => {
  const h = (name: string, over: Partial<Huddler> = {}): Huddler => ({ id: name, name, hue: 0, me: false, since: 0, muted: false, talk: null, on: null, ...over });
  const label = (id: string) => (id === "c1" ? "Hack week" : null);

  it("says who is talking, and about which card", () => {
    expect(talkingText([], label)).toBe("");
    expect(talkingText([h("Asha", { talk: 1, on: "c1" })], label)).toBe("Asha is talking about “Hack week”");
    expect(talkingText([h("Asha", { talk: 1, on: "gone" })], label)).toBe("Asha is talking");
    expect(talkingText([h("Vinny", { me: true, talk: 1 })], label)).toBe("You're talking");
    expect(talkingText([h("Asha", { talk: 1 }), h("Ben", { talk: 2 })], label)).toBe("Asha and Ben are talking");
    expect(talkingText([h("Vinny", { me: true, talk: 1 }), h("Ben", { talk: 2 }), h("Cy", { talk: 3 })], label)).toBe("You, Ben and Cy are talking");
    expect(talkingText(["A", "B", "C", "D"].map((n) => h(n, { talk: 1 })), label)).toBe("4 people are talking");
  });

  it("invites and counts", () => {
    expect(inviteText(["Asha"])).toBe("Asha is in a huddle");
    expect(inviteText(["Asha", "Ben"])).toBe("Asha and Ben are in a huddle");
    expect(inviteText(["A", "B", "C", "D"])).toBe("4 people are in a huddle");
    expect(countText(1)).toBe("Just you in the huddle");
    expect(countText(3)).toBe("3 in the huddle");
  });

  it("names each face with its state", () => {
    expect(faceLabel(h("Asha", { talk: 1 }))).toBe("Asha, talking");
    expect(faceLabel(h("Ben", { muted: true }))).toBe("Ben, muted");
    expect(faceLabel(h("Vinny", { me: true }))).toBe("You");
  });

  it("tells a screen reader who came, went and started talking, others only, once", () => {
    const a = h("Asha"), b = h("Ben"), me = h("Vinny", { me: true });
    expect(huddleNews(null, [a])).toEqual([]);
    expect(huddleNews([me, a], [me, a, b])).toEqual(["Ben joined the huddle"]);
    expect(huddleNews([me, a], [me, { ...a, talk: 1 }])).toEqual(["Asha is talking"]);
    expect(huddleNews([me, { ...a, talk: 1 }], [me, { ...a, talk: 1 }])).toEqual([]);
    expect(huddleNews([me, a, b], [{ ...me, talk: 1 }, a])).toEqual(["Ben left the huddle"]);
  });
});

describe("holding the Space bar", () => {
  it("leaves Space to fields, buttons and menus", () => {
    expect(typingIn({ tagName: "input" })).toBe(true);
    expect(typingIn({ tagName: "BUTTON" })).toBe(true);
    expect(typingIn({ tagName: "DIV", isContentEditable: true })).toBe(true);
    expect(typingIn({ tagName: "LI", closest: (s) => (s.includes("role=menu") ? {} : null) })).toBe(true);
    expect(typingIn({ tagName: "LI", closest: () => null })).toBe(false);
    expect(typingIn(null)).toBe(false);
  });
});
