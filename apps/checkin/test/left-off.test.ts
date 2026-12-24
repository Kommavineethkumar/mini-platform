import { describe, expect, it } from "vitest";
import { markdown, type Draft, type Update } from "../src/core";
import { authorId, parseCheckin, sameWords, signedBy } from "../src/checkinBody";
import { dateWords, dayWords, onDay } from "../src/days";
import { readLabs } from "../src/labs";
import { alsoIn, lastOwn, leftItems, putIn, takeBack } from "../src/leftOff";

const draft = (d: Partial<Draft> = {}): Draft => ({ done: "", next: "", blockers: "", suggestedHealth: "on_track", ...d });
const update = (id: string, createdAt: number, body: string, author?: unknown): Update => ({ id, createdAt, body, health: "on_track", author } as Update);
const text = (next: string, blockers = "") => markdown({ done: "", next, blockers });
const items = (next: string, blockers = "") => leftItems(update("u", 1, text(next, blockers)));
const first = (next: string) => { const [item] = items(next); if (!item) throw new Error("No item"); return item; };

describe("reading a check-in back", () => {
  it("reads the text the app writes", () => {
    const parts = parseCheckin(markdown({ done: "- Shipped", next: "- Plan\n  - with the team\n- Plan.\n2. Review", blockers: "" }));
    expect(parts?.done.map(e => e.text)).toEqual(["Shipped"]);
    expect(parts?.next).toEqual([{ text: "Plan", more: ["with the team"], lines: ["- Plan", "  - with the team"] }, { text: "Review", more: [], lines: ["2. Review"] }]);
    expect(parts?.blockers).toEqual([]);
  });
  it.each(["Free text", "## Overdue test tasks\n- A", "## Up next\n- A\n\n## Completed\nNone\n\n## Blockers\nNone",
    "Hi\n## Completed\nNone\n\n## Up next\n- A\n\n## Blockers\nNone", `${text("- A")}\n\n## Blockers\n- B`, ""])("ignores another shape: %j", body => {
    expect(parseCheckin(body)).toBeNull();
  });
  it("reads None, N/A and a lone dash as nothing", () => {
    for (const nothing of ["None", "none.", "N/A", "-", "- No blockers"]) expect(parseCheckin(text("", nothing))?.blockers).toEqual([]);
  });
  it("compares lines by their words", () => {
    expect(sameWords("- [ ] Waiting for  API keys!")).toBe(sameWords("* waiting for API keys"));
    expect(sameWords("Key A")).not.toBe(sameWords("Key B"));
    expect(sameWords("- ?!")).toBe("?!");
  });
  it("puts the checked author id back on a confirmed post, and never replaces one", () => {
    expect(authorId(signedBy(update("a", 1, "", { name: "Me" }), "me1"))).toBe("me1");
    expect(authorId(signedBy(update("a", 1, "", { id: "users/other", name: "Me" }), "me1"))).toBe("other");
    expect(authorId(signedBy(update("a", 1, ""), undefined))).toBeNull();
  });
});

describe("whose check-in it is", () => {
  const mine = update("mine", 10, text("- Mine"), { id: "me1", name: "Sam" }), theirs = update("theirs", 20, text("- Theirs"), { id: "them", name: "Sam" });
  it("goes by id, not by name or place in the list", () => {
    expect(lastOwn([mine, theirs], "me1")?.id).toBe("mine");
    expect(lastOwn([theirs], "me1")).toBeNull();
    expect(lastOwn([theirs, mine], null)).toBeNull();
  });
  it("offers nothing when a newer update does not say who wrote it", () => {
    expect(lastOwn([update("x", 30, text("- X"), { name: "Sam" }), mine], "me1")).toBeNull();
    expect(lastOwn([mine, update("x", 5, text("- X"), { name: "Sam" })], "me1")?.id).toBe("mine");
  });
  it("skips the person's posts in another shape, and takes any in a list only they write to", () => {
    expect(lastOwn([update("snap", 30, "Release snapshot captured.", { id: "me1", name: "Sam" }), mine], "me1")?.id).toBe("mine");
    expect(lastOwn([update("local", 1, text("- L"), { name: "You" })], "only-me")?.id).toBe("local");
  });
});

describe("choices", () => {
  it("adds each line where its choice says, and only there", () => {
    const [plan, keys] = items("- Plan", "- Keys");
    if (!plan || !keys) throw new Error("Missing items");
    expect(putIn(draft({ next: "typed  " }), plan, "done").draft).toEqual(draft({ done: "- Plan", next: "typed  " }));
    expect(putIn(draft({ next: "typed" }), plan, "keep").draft.next).toBe("typed\n- Plan");
    expect(putIn(draft(), keys, "keep").draft.blockers).toBe("- Keys");
    expect(putIn(draft(), keys, "drop")).toEqual({ draft: draft(), held: { choice: "drop", added: [] } });
  });
  it("never adds a line that is already there in other clothes, and does not take that one away", () => {
    const item = first("- Ship it"), before = draft({ next: "ship it." });
    const put = putIn(before, item, "keep");
    expect(put.draft).toEqual(before);
    expect(takeBack(put.draft, item, put.held)).toEqual({ draft: before, left: true });
  });
  it("takes back only what it added, and leaves a line the person changed", () => {
    const item = first("- Plan\n  - rooms"), put = putIn(draft({ next: "- Mine" }), item, "keep");
    expect(put.draft.next).toBe("- Mine\n- Plan\n  - rooms");
    expect(takeBack({ ...put.draft, next: `${put.draft.next}\n- After` }, item, put.held)).toEqual({ draft: draft({ next: "- Mine\n- After" }), left: false });
    const changed = { ...put.draft, next: "- Mine\n- Plan the launch\n  - rooms" };
    expect(takeBack(changed, item, put.held)).toEqual({ draft: changed, left: true });
  });
  it("says where else the same line is", () => {
    expect(alsoIn(draft({ done: "- Plan", next: "plan" }), first("- Plan"), "done")).toEqual(["next"]);
  });
});

it("names days by the local calendar, across a clock change and new year", () => {
  const at = (y: number, m: number, d: number, h = 0) => new Date(y, m - 1, d, h).getTime();
  expect(dayWords(at(2026, 3, 28, 23), at(2026, 3, 29, 23))).toBe("yesterday");
  expect(dayWords(at(2026, 10, 25, 1), at(2026, 10, 25, 23))).toBe("today");
  expect(onDay(at(2027, 1, 1), at(2027, 1, 4))).toBe(`on ${new Date(2027, 0, 1).toLocaleDateString(undefined, { weekday: "long" })}`);
  expect(dayWords(at(2026, 12, 20), at(2027, 1, 4))).toContain("2026");
  expect(dateWords(at(2027, 1, 1), at(2027, 1, 4))).not.toContain("2027");
});
it("reads a switch only from a plain true", () => {
  for (const s of [undefined, null, {}, { labsLeftOff: "true" }]) expect(readLabs(s).leftOff).toBe(false);
  expect(readLabs({ labsLeftOff: true }).leftOff).toBe(true);
});
