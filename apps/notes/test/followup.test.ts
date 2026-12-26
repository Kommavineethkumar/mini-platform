import { describe, expect, it } from "vitest";
import { byPerson, carryOver, dateLine, isEmpty, messageText, personOf, plainLine, readFollowUp, saysDate, writeMessage } from "../src/followup/model";

const NOTE = `# Spring open studio

Attendees: Maya, Theo, Ines

## Decisions
- Open on **Saturday 6 March**, 10 to 4
  - Doors at 9:30 for helpers
- Which room for coats?
- [x] Keep entry free

### Money
Spend up to 400 on food

## Notes
We walked through the plan.
Decided to print the map in black only.
**Agreed:** no loud music after 3
- [ ] Maya: send the guest list by 12 January
- [ ] book the photographer @theo by 2027-01-15
- [ ] Borrow twelve chairs (Maya)
- [ ] Label the shelves
- [x] Ines: order tape

## Open questions
- Who brings the extra chairs
- [ ] Is the back door unlocked?

| Table | Row? |
| --- | --- |

\`\`\`
Decision: not this one
\`\`\`
`;
const texts = (ls: { text: string }[]) => ls.map((l) => l.text);
const none = new Set<string>();

describe("reading a note", () => {
  const f = readFollowUp(NOTE);
  it("finds what was decided, under headings and by how a line starts", () => {
    expect(texts(f.lines.decided)).toEqual(["Open on **Saturday 6 March**, 10 to 4", "Doors at 9:30 for helpers", "Keep entry free", "Spend up to 400 on food", "Decided to print the map in black only.", "No loud music after 3"]);
    expect(f.lines.decided[1]?.under).toBe(f.lines.decided[0]?.key);
  });
  it("finds open to-dos, under the people they name, with their dates", () => {
    expect(byPerson(f.lines.doing).map((g) => [g.person, texts(g.lines)])).toEqual([
      ["Maya", ["Send the guest list by 12 January", "Borrow twelve chairs"]],
      ["Theo", ["Book the photographer by 2027-01-15"]],
      [null, ["Label the shelves"]],
    ]);
  });
  it("finds what is still open, and nothing in tables or code", () => {
    expect(texts(f.lines.open)).toEqual(["Which room for coats?", "Who brings the extra chairs", "Is the back door unlocked?"]);
  });
  it("reads labels without a heading, up to the next label or paragraph", () => {
    const g = readFollowUp("Weekly\n\nDecisions:\n- Ship on Monday\n\n- Freeze on Friday\n\nWeather was good.\n**Open questions**\n- Who hosts\nNext steps:\n- Rest");
    expect(texts(g.lines.decided)).toEqual(["Ship on Monday", "Freeze on Friday"]);
    expect(texts(g.lines.open)).toEqual(["Who hosts"]);
  });
  it("is empty for a note with none of these, and takes no title or bare address for a question", () => {
    expect(isEmpty(readFollowUp("What is a tide?\n\nWater moves.\nhttps://example.com/a?\n- [x] Done"))).toBe(true);
    expect(isEmpty(readFollowUp(""))).toBe(true);
  });
  it("a note that starts with a to-do keeps it, and is titled by its words", () => {
    const g = readFollowUp("- [ ] Call the printer\n- [ ] Call the printer");
    expect(g.title).toBe("Call the printer");
    expect(texts(g.lines.doing)).toEqual(["Call the printer"]);
  });
  it("reads a long note quickly", () => {
    const big = `# Big\n${"- [ ] Maya: carry box (Theo) @ines *a* _b_ [c](https://d.example)\n".repeat(2000)}${"a".repeat(50_000)}\n${"(A".repeat(20_000)}`;
    const t = performance.now();
    readFollowUp(big);
    expect(performance.now() - t).toBeLessThan(1500);
  });
});

describe("who a to-do is for", () => {
  it.each([
    ["Maya: send it", "Maya", "Send it"], ["**Theo Lind:** call", "Theo Lind", "Call"], ["Maya and Theo: lift", "Maya and Theo", "Lift"],
    ["@maya send it", "Maya", "Send it"], ["Ask @theo about lights", "Theo", "Ask @theo about lights"], ["Send it (@ines)", "Ines", "Send it"],
    ["Send it (Ines) by 3 May", "Ines", "Send it by 3 May"],
    ["Budget: check it", null, "Budget: check it"], ["Meet (Friday)", null, "Meet (Friday)"], ["Write to a@b.example", null, "Write to a@b.example"], ["Read [it](Maya)", null, "Read [it](Maya)"], ["Send v2 (draft)", null, "Send v2 (draft)"],
  ])("%s", (raw, person, text) => { expect(personOf(raw)).toEqual({ person, text }); });
});

describe("plain words", () => {
  it.each([
    ["**Bold** and *soft* `co_de*` ~~gone~~ _so_", "Bold and soft co_de* gone so"],
    ["See [the plan](https://example.com/a_b_c?x=1 \"Plan\")", "See the plan (https://example.com/a_b_c?x=1)"],
    ["[https://a.example](https://a.example) <https://b.example>", "https://a.example https://b.example"],
    ["[mail us](mailto:hi@a.example), [local](other.md), [[Map]] [[Map|the map]]", "mail us (hi@a.example), local, Map the map"],
    ["https://a.example/x_y_z and snake_case_name, 3 * 4 * 5, \\*kept\\*", "https://a.example/x_y_z and snake_case_name, 3 * 4 * 5, *kept*"],
    ["[**bold** `x`](https://a.example/(b))", "bold x (https://a.example/(b))"],
  ])("%s", (raw, plain) => { expect(plainLine(raw)).toBe(plain); });
});

describe("the message", () => {
  const f = readFollowUp(NOTE), date = "22 December 2026";
  it("plain text: the opening line, then the parts", () => {
    expect(messageText(writeMessage(f, none, "plain", date))).toBe(`Follow-up from Spring open studio, 22 December 2026

What we decided
- Open on Saturday 6 March, 10 to 4
  - Doors at 9:30 for helpers
- Keep entry free
- Spend up to 400 on food
- Decided to print the map in black only.
- No loud music after 3

Who does what
Maya:
- Send the guest list by 12 January
- Borrow twelve chairs

Theo:
- Book the photographer by 2027-01-15

No name yet:
- Label the shelves

Still open
- Which room for coats?
- Who brings the extra chairs
- Is the back door unlocked?`);
  });
  it("Markdown: headings and marks; parts and lines left out leave nothing behind", () => {
    const off = new Set([...f.lines.open, ...f.lines.doing.filter((l) => l.person !== "Maya"), ...f.lines.decided.filter((_l, i) => i !== 1)].map((l) => l.key));
    expect(messageText(writeMessage(f, off, "markdown", date))).toBe("Follow-up from Spring open studio, 22 December 2026\n\n## What we decided\n\n- Doors at 9:30 for helpers\n\n## Who does what\n\n**Maya**\n\n- Send the guest list by 12 January\n- Borrow twelve chairs");
  });
  it("no second date when the title has one; the note's own date line wins", () => {
    expect(saysDate("Sync 22 Dec")).toBe(true);
    expect(saysDate("Sync 2026-12-22")).toBe(true);
    expect(saysDate("Room 12 marble")).toBe(false);
    expect(dateLine("# Sync\n\n**Date:** 21 December 2026\n")).toBe("21 December 2026");
    expect(dateLine("# Sync\nDate: soon")).toBeNull();
  });
});

describe("changes the person made to the message", () => {
  const f = readFollowUp("# Sync\nDecision: A\nDecision: B\nDecision: C\n- [ ] D\nWhat next?"), all = writeMessage(f, none, "plain", "today");
  const without = (...ws: string[]) => writeMessage(f, new Set(Object.values(f.lines).flat().filter((l) => ws.includes(l.text)).map((l) => l.key)), "plain", "today");
  const t = messageText(all);
  it("untouched: simply the new message", () => { expect(carryOver(all, t, without("B"))).toBe(messageText(without("B"))); });
  it("added lines stay where they were written, also when the line above goes", () => {
    const mine = t.replace("- B\n", "- B\nMy own words\n").concat("\n\nThanks,\nMaya");
    expect(carryOver(all, mine, without("B", "What next?"))).toBe("Follow-up from Sync, today\n\nWhat we decided\n- A\nMy own words\n- C\n\nWho does what\n- D\n\nThanks,\nMaya");
  });
  it("a reworded line stays reworded in the other format, and goes when it is left out", () => {
    const mine = t.replace("- A", "- A, but later").replace("Follow-up from Sync, today", "Hello all");
    expect(carryOver(all, mine, writeMessage(f, none, "markdown", "today"))).toContain("Hello all\n\n## What we decided\n\n- A, but later\n- B");
    expect(carryOver(all, mine, without("A"))).not.toContain("later");
  });
  it("a deleted line stays deleted; words above the opening stay on top", () => {
    const mine = `Hi team\n${t.replace("- C\n", "")}`;
    const next = carryOver(all, mine, without("B"));
    expect(next.startsWith("Hi team\nFollow-up from Sync, today\n")).toBe(true);
    expect(next).not.toContain("- C");
    expect(next).not.toContain("- B");
  });
  it("everything rewritten is kept whole", () => { expect(carryOver(all, "Only this", without("A"))).toContain("Only this"); });
});
