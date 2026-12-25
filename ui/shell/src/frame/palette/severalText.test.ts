import { describe, expect, it } from "vitest";
import type { CrossHit } from "../../state/crossSearch";
import { asIntent, countedEach, fitting, howWords, leftLines, nameLines, oneText, type Part } from "./severalText";

const hit = (kind: CrossHit["kind"], title: string, o: Partial<CrossHit> = {}): CrossHit => ({ id: `${kind}:${title}`, kind, title, appId: `dev.mini.${kind}`, ref: "r1", ...o });
const text = (h: CrossHit, words: string): Part => ({ hit: h, got: { intent: "share.text", data: { title: h.title, text: words } } });
const page = (title: string, url: string): Part => ({ hit: hit("bookmark", title, { url }), got: { intent: "share.url", data: { title, url } } });
const names = (id: string) => ({ "dev.mini.notes": "Notes", "dev.mini.agent": "Agent", "dev.mini.teamboard": "Board" })[id] ?? id;

describe("several things as one text", () => {
  const note = text(hit("note", "Budget", { appId: "dev.mini.notes" }), "# Budget\n\nUnder 4,000.");
  const chat = text(hit("chat", "Venues", { appId: "dev.mini.agent", ref: "c1" }), "The hall is free.");
  const task = text(hit("task", "Call Sam", { appId: "dev.mini.teamboard", ref: "T-1" }), "Call Sam\n\nDue 2026-09-14");
  it("has a heading for each, its words once, and the way back to it", () => {
    expect(oneText([note, page("Hall", "https://hall.dev/a"), chat, task], "", names)).toBe([
      "## Budget", "Under 4,000.", "From Notes", "## Hall", "https://hall.dev/a",
      "## Venues", "The hall is free.", "[Open in Agent](mini://open?app=dev.mini.agent&view=main&conversationId=c1)",
      "## Call Sam", "Due 2026-09-14", "[Open in Board](mini://open?app=dev.mini.teamboard&item=task%3AT-1)",
    ].join("\n\n"));
  });
  it("links a note by its name when Notes gets it, and names a file that has no text only once", () => {
    expect(oneText([note], "dev.mini.notes", names)).toContain("From Notes: [[Budget]]");
    const picture = text(hit("file", "map.png", { ref: "plans/map.png" }), "plans/map.png");
    expect(oneText([picture], "", names)).toBe("## map.png\n\nplans/map.png");
    expect(oneText([text(hit("file", "a.md", { ref: "plans/a.md" }), "Hello")], "", names)).toBe("## a.md\n\nHello\n\nFrom `plans/a.md`");
  });
  it("keeps to the host's limit and names the one that does not fit", () => {
    const big = (t: string) => text(hit("note", t), "x".repeat(600_000));
    const r = fitting([big("One"), big("Two"), note]);
    expect(r.parts.map((p) => p.hit.title)).toEqual(["One", "Budget"]);
    expect(leftLines(r.out)).toEqual(["“Two” is left out. It is too long to go with the others. Send it by itself."]);
  });
});

it("says what they are, how an app gets them, and which stay", () => {
  const notes = ["a", "b", "c"].map((t) => hit("note", t));
  expect(countedEach([...notes, hit("bookmark", "d")])).toBe("3 notes and 1 page");
  expect(nameLines(Array.from({ length: 9 }, (_, i) => hit("note", `n${i}`)))).toEqual(["n0", "n1", "n2", "n3", "5 more"]);
  expect(howWords({ kind: "view", appName: "Notes" }, 4)).toBe("Notes gets one text, with a heading for each of the 4.");
  expect(howWords({ kind: "action", appName: "Lists" }, 4)).toBe("Lists gets the 4 one by one.");
  expect(leftLines(Array.from({ length: 5 }, (_, i) => ({ hit: hit("note", `n${i}`), why: "It is private." }))).at(-1)).toBe("2 more are left out.");
});

it("one by one, a page goes as text to an app that takes only text, and text never goes as a page", () => {
  const p = page("Hall", "https://hall.dev/a");
  expect(asIntent(p, "share.url")).toEqual({ title: "Hall", url: "https://hall.dev/a" });
  expect(asIntent(p, "share.text")).toEqual({ title: "Hall", text: "Hall\nhttps://hall.dev/a" });
  expect(asIntent(text(hit("note", "a"), "x"), "share.url")).toBeNull();
});
