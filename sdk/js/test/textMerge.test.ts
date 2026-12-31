// Joining two edits of one text without asking (`joinTexts`, One surface): only when the two are clearly apart, and then with
// everything either side wrote. What Notes lays together itself is tested in apps/notes/test/baton.test.ts.
import { describe, expect, it } from "vitest";
import { joinTexts, mergeLine } from "@mini/types/textMerge";

const base = ["Launch checklist", "", "book the room", "send the invites to everyone on the list", "order food", "", "Notes"].join("\n");
const edit = (line: number, ...to: string[]) => { const l = base.split("\n"); l.splice(line, 1, ...to); return l.join("\n"); };

describe("joinTexts", () => {
  it("joins changes to lines with an untouched line between them, whichever side is which", () => {
    const mine = edit(0, "Launch checklist, June"), theirs = edit(4, "order food for 12", "and drinks");
    const joined = ["Launch checklist, June", "", "book the room", "send the invites to everyone on the list", "order food for 12", "and drinks", "", "Notes"].join("\n");
    expect(joinTexts(base, mine, theirs)).toBe(joined);
    expect(joinTexts(base, theirs, mine)).toBe(joined);
    expect(joinTexts(base, edit(2), theirs)).toBe(joined.replace(", June", "").replace("book the room\n", ""));
  });

  it("asks when the changes share a line, sit on lines beside each other, or add lines in the same place", () => {
    expect(joinTexts(base, edit(2, "book the hall"), edit(2, "book the big room"))).toBeNull();
    expect(joinTexts(base, edit(2, "book the hall"), edit(3, "send the invites"))).toBeNull();
    expect(joinTexts(base, `${base}\nfrom the note`, `${base}\nfrom the sticky`)).toBeNull();
    expect(joinTexts(base, edit(2), edit(2, "book the big room"))).toBeNull();
    expect(joinTexts(base, edit(2, "book the hall", "and the garden"), edit(3, "send them"))).toBeNull();
    expect(joinTexts(base, edit(2, "book the hall"), edit(2, "book the room", "at noon"))).toBeNull();
    expect(joinTexts(base, "", edit(2, "book the big room"))).toBeNull();
    expect(joinTexts("", "from the note", "from the sticky")).toBeNull();
  });

  it("joins two changes in one line only when at least three untouched words sit between them", () => {
    const line = (l: string) => edit(3, l);
    expect(joinTexts(base, line("post the invites to everyone on the list"), line("send the invites to everyone on the guest list"))).toBe(line("post the invites to everyone on the guest list"));
    expect(joinTexts(base, line("post the invites to everyone on the list"), line("send the invites by mail to everyone on the list"))).toBeNull();
    expect(mergeLine("send the invites today", "post the invites today", "send the paper invites today")).toBe("post the paper invites today");
    expect(mergeLine("send the invites today", "post the invites today", "send the paper invites today", 3)).toBeNull();
  });

  it("keeps a word whole in a script that writes vowels as marks, and an emoji made of several", () => {
    // Both changed one and the same word: nobody's word is made of halves of the two.
    expect(mergeLine("यह किताब है", "यह कीताब है", "यह किताबें है")).toBeNull();
    expect(mergeLine("Team 👩‍💻 today", "Team 👨‍💻 today", "Team 👩‍🔧 today")).toBeNull();
    // One word between the two changes is one, however many marks it has.
    expect(joinTexts("राम हिन्दी पढ़ता", "श्याम हिन्दी पढ़ता", "राम हिन्दी लिखता")).toBeNull();
    expect(joinTexts("राम घर में हिन्दी पढ़ता", "श्याम घर में हिन्दी पढ़ता", "राम घर में हिन्दी लिखता")).toBe("श्याम घर में हिन्दी लिखता");
  });

  it("counts the same change made by both once, and asks when both wrote the same line in two places", () => {
    const both = edit(4, "order food for 12");
    expect(joinTexts(base, both.replace("Notes", "Notes to self"), both)).toBe(both.replace("Notes", "Notes to self"));
    expect(joinTexts(base, `water\n${base}`, `${base}\nwater`)).toBeNull();
  });

  it("with only one side changed, that side is the answer", () => {
    expect(joinTexts(base, base, edit(2))).toBe(edit(2));
    expect(joinTexts(base, edit(2), base)).toBe(edit(2));
    expect(joinTexts(base, edit(2), edit(2))).toBe(edit(2));
  });
});
