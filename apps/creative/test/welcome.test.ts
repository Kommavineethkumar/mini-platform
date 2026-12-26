// Welcome home (Labs): the greeting, the one sentence on what is going on, and the templates' cards.
import { describe, expect, it } from "vitest";
import { LANES, type Listed, type SessionList } from "../src/model";
import {
  agoText, freshRows, insideRows, insideText, nearness, soonRows,
  dayPart, firstName, greeting, headline, namesText, placedCards, startedNotice, startsText, templateSays, templateTitle,
  TEMPLATES, welcomeLab,
} from "../src/welcome";

const NOW = Date.UTC(2026, 11, 18, 9);
const by = { id: "a", name: "Asha" };
const row = (title: string, extra: Partial<Listed> = {}): Listed => ({ session: title.toLowerCase(), title, kind: "brainstorm", by, at: NOW, ...extra });
const list = (l: Partial<SessionList>): SessionList => ({ now: [], next: [], earlier: [], ...l });

describe("welcome words", () => {
  it("is on only when the setting is exactly true", () => {
    expect(welcomeLab({ labsWelcome: true })).toBe(true);
    expect(welcomeLab({ labsWelcome: "true" })).toBe(false);
    expect(welcomeLab(undefined)).toBe(false);
  });

  it("follows the hour", () => {
    expect([4, 5, 11, 12, 16, 17, 21, 22].map(dayPart)).toEqual(["night", "dawn", "dawn", "day", "day", "dusk", "dusk", "night"]);
    expect(greeting(8, "Asha Rao")).toBe("Morning, Asha.");
    expect(greeting(14, "Asha")).toBe("Afternoon, Asha.");
    expect(greeting(19)).toBe("Good evening.");
    expect(greeting(2, "Asha")).toBe("Still up, Asha?");
  });

  it("leaves out a name that says nothing", () => {
    expect(firstName("You")).toBe("");
    expect(firstName("a@b.c")).toBe("");
    expect(firstName("42abc")).toBe("");
    expect(firstName("  Ben  ")).toBe("Ben");
  });

  it("names people plainly", () => {
    expect(namesText(["Asha"])).toBe("Asha");
    expect(namesText(["Asha", "Ben"])).toBe("Asha and Ben");
    expect(namesText(["Asha", "Ben", "Cy", "Di", "Ed"])).toBe("Asha, Ben and 3 others");
  });

  it("says when something starts", () => {
    expect(startsText(NOW + 30_000, NOW)).toBe("in a moment");
    expect(startsText(NOW + 25 * 60_000, NOW)).toBe("in 25 min");
    expect(startsText(NOW + 70 * 60_000, NOW)).toBe("in 1 hr 10 min");
    expect(startsText(NOW + 120 * 60_000, NOW)).toBe("in 2 hr");
    expect(startsText(NOW + 5 * 60 * 60_000, NOW)).toMatch(/^at /);
  });

  it("puts the most pressing thing in the headline", () => {
    expect(headline(list({ now: [row("Retro", { ends: NOW + 12 * 60_000 })] }), NOW, [], false)).toMatch(/^“Retro” is on now, .+\. Hop in\.$/);
    expect(headline(list({ now: [row("A"), row("B")] }), NOW, [], false)).toBe("2 sessions are on now. Hop into one.");
    expect(headline(list({ next: [row("Plan", { starts: NOW + 25 * 60_000 })] }), NOW, [], false)).toBe("Nothing is on right now. “Plan” starts in 25 min.");
    expect(headline(list({ next: [row("Plan", { starts: NOW + 2 * 86_400_000 })] }), NOW, ["Ben"], false)).toBe("Ben is in Creative. Start something they can join.");
    expect(headline(list({ earlier: [row("Old", { at: NOW - 86_400_000 })] }), NOW, [], false)).toBe("It is quiet here. Pick up an earlier session, or start a new one.");
    expect(headline(list({}), NOW, [], true)).toBe("Start a session, then add your thoughts as cards.");
    expect(headline(list({}), NOW, [], false)).toBe("Start a session and everyone here can join it.");
  });

  it("asks nobody to start a session who may only look", () => {
    expect(headline(list({}), NOW, [], false, undefined, false)).toBe("Nothing is on right now. When someone starts a session, you can join it here.");
    expect(headline(list({}), NOW, ["Ben"], false, undefined, false)).toBe("Ben is in Creative.");
    expect(headline(list({ earlier: [row("Old", { at: NOW - 86_400_000 })] }), NOW, [], false, undefined, false)).toBe("It is quiet here. Pick up an earlier session.");
  });
});

describe("just started and starting soon", () => {
  it("treats a session with no time made in the last 15 minutes as just started", () => {
    const l = list({ earlier: [row("Old", { at: NOW - 3_600_000 }), row("New", { at: NOW - 4 * 60_000 }), row("Newer", { at: NOW - 60_000 }), row("Timed", { at: NOW - 60_000, starts: NOW - 7_200_000, ends: NOW - 3_600_000 })] });
    expect(freshRows(l, NOW).map((r) => r.title)).toEqual(["Newer", "New"]);
    expect(agoText(NOW - 30_000, NOW)).toBe("just now");
    expect(agoText(NOW - 4 * 60_000, NOW)).toBe("4 min ago");
  });

  it("shows up to three sessions starting within 12 hours, with a ring that fills over the last hour", () => {
    const l = list({ next: ["A", "B", "C", "D"].map((t, i) => row(t, { starts: NOW + (i + 1) * 3_600_000, ends: NOW + (i + 2) * 3_600_000 })).concat(row("Far", { starts: NOW + 13 * 3_600_000, ends: NOW + 14 * 3_600_000 })) });
    expect(soonRows(l, NOW).map((r) => r.title)).toEqual(["A", "B", "C"]);
    expect(nearness(NOW + 2 * 3_600_000, NOW)).toBe(0);
    expect(nearness(NOW + 30 * 60_000, NOW)).toBe(0.5);
    expect(nearness(NOW - 1, NOW)).toBe(1);
  });

  it("adds sessions people are inside though their time is not now, busiest first", () => {
    const l = list({
      next: [row("Later", { starts: NOW + 7_200_000, ends: NOW + 9_000_000 })],
      earlier: [row("Old", { at: NOW - 86_400_000 }), row("Quiet", { at: NOW - 86_400_000 }), row("Fresh", { at: NOW - 60_000 })],
    });
    const inside = new Map([["old", 1], ["later", 3], ["fresh", 2], ["quiet", 0]]);
    expect(insideRows(l, NOW, inside).map((r) => r.title)).toEqual(["Later", "Old"]);
    expect(insideRows(l, NOW, undefined)).toEqual([]);
    expect(insideText(1)).toBe("1 person inside");
    expect(insideText(3)).toBe("3 people inside");
  });

  it("says who just started something", () => {
    const fresh = row("Quick retro", { at: NOW - 60_000 });
    expect(headline(list({ earlier: [fresh] }), NOW, [], false)).toBe("Asha just started “Quick retro”. Hop in.");
    expect(headline(list({ earlier: [fresh] }), NOW, [], false, "a")).toBe("You just started “Quick retro”. It is waiting for you.");
    expect(headline(list({ earlier: [fresh, row("Two", { at: NOW - 2 * 60_000 })] }), NOW, [], false)).toBe("2 sessions just started. Hop into one.");
  });
});

describe("templates", () => {
  it("only ever place cards in a lane of their kind", () => {
    for (const t of TEMPLATES) {
      const lanes = new Set(LANES[t.kind].map((l) => l.id));
      expect(placedCards(t).length, t.id).toBe(t.cards.length);
      expect(t.cards.every((c) => lanes.has(c.lane)), t.id).toBe(true);
    }
    expect(placedCards({ kind: "meeting", cards: [{ lane: "ideas", text: "x" }, { lane: "agenda", text: " " }, { lane: "agenda", text: "Go" }] })).toEqual([{ lane: "agenda", text: "Go" }]);
  });

  it("have unique ids and say what they start with", () => {
    expect(new Set(TEMPLATES.map((t) => t.id)).size).toBe(TEMPLATES.length);
    const retro = TEMPLATES.find((t) => t.id === "retro");
    if (!retro) throw new Error("no retro template");
    expect(templateSays(retro)).toBe("Review. Starts with 3 cards: What went well, What surprised us, What we'd try next time.");
    expect(templateTitle(retro, NOW, "en-US")).toBe("Quick retro · Dec 18");
    expect(startedNotice("Quick retro", 3)).toBe("Quick retro: 3 cards to get you going. Change or remove any of them.");
  });
});
