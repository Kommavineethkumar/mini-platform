import { describe, expect, it } from "vitest";
import { carrier, holds, mergeNotes } from "../src/mergeNotes";

const doc = (...lines: string[]) => lines.join("\n");

describe("mergeNotes", () => {
  const base = doc("Launch plan", "", "Dates", "- draft Monday", "", "People", "- Asha");
  it("one side changed: that side's text", () => {
    expect(mergeNotes("a", "a", "b")).toBe("b");
    expect(mergeNotes("a", "b", "a")).toBe("b");
    expect(mergeNotes("a", "b", "b")).toBe("b");
  });
  it("the title and the body changed apart are both kept", () => {
    const mine = base.replace("Launch plan", "Launch plan, June"), theirs = base.replace("- Asha", "- Asha\n- Priya");
    const both = doc("Launch plan, June", "", "Dates", "- draft Monday", "", "People", "- Asha", "- Priya");
    expect(mergeNotes(base, mine, theirs)).toBe(both);
    expect(mergeNotes(base, theirs, mine)).toBe(both);
  });
  it("one person's edits at the top and the bottom keep the other's in the middle", () => {
    const mine = base.replace("Launch plan", "Launch").replace("- Asha", "- Asha (lead)"), theirs = base.replace("- draft Monday", "- draft Tuesday");
    expect(mergeNotes(base, mine, theirs)).toBe(doc("Launch", "", "Dates", "- draft Tuesday", "", "People", "- Asha (lead)"));
  });
  it("different words of one line are both kept; the same words are the person's call", () => {
    expect(mergeNotes("Meet on Monday at noon", "Meet on Friday at noon", "Meet on Monday at three")).toBe("Meet on Friday at three");
    expect(mergeNotes("Meet on Monday", "Meet on Friday", "Meet on Tuesday")).toBeNull();
  });
  it("a note with Windows line ends, which the text box shows with plain ones, is laid together too", () => {
    // The box hands every line back with a plain end, so no line of mine is a line of theirs or of the base.
    const crlf = (t: string) => t.replace(/\n/g, "\r\n"), mine = base.replace("Launch plan", "Launch plan, June"), theirs = base.replace("- Asha", "- Asha\n- Priya");
    const both = doc("Launch plan, June", "", "Dates", "- draft Monday", "", "People", "- Asha", "- Priya");
    expect(mergeNotes(crlf(base), mine, crlf(theirs))).toBe(both);
    expect(mergeNotes(crlf(base), mine, theirs)).toBe(both);
    expect(mergeNotes(base, mine, crlf(theirs))).toBe(both);
    expect(mergeNotes(crlf("Meet on Monday\nx"), "Meet on Friday\nx", crlf("Meet on Tuesday\nx"))).toBeNull();
    // One side alone changed something: its text as it is.
    expect(mergeNotes(crlf(base), crlf(base), crlf(theirs))).toBe(crlf(theirs));
    expect(mergeNotes(crlf(base), base, crlf(theirs))).toBe(crlf(theirs));
    expect(mergeNotes(crlf(base), mine, base)).toBe(mine);
    expect(holds(crlf(base), mine, crlf(both))).toBe(true);
    // Places are measured in the box, where a line end is one character.
    expect(carrier(base, crlf(theirs))(base.length)).toBe(base.length);
  });
  it("lines both add at the end are both kept, theirs first; the same line is there once", () => {
    expect(mergeNotes("List", "List\n- mine", "List\n- theirs")).toBe("List\n- theirs\n- mine");
    expect(mergeNotes("List\n", "List\n- mine", "List\n- theirs")).toBe("List\n- theirs\n- mine");
    expect(mergeNotes("List", "List\n- same", "List\n- same")).toBe("List\n- same");
  });
  it("a line added right above or below the line the other is typing in is not an overlap", () => {
    expect(mergeNotes("a\nb\nc", "a\nb!\nc", "a\nnew\nb\nc")).toBe("a\nnew\nb!\nc");
    expect(mergeNotes("a\nb\nc", "a\nb!\nc", "a\nb\nnew\nc")).toBe("a\nb!\nnew\nc");
  });
  it("taking out what the other changed is an overlap, never a quiet loss", () => {
    expect(mergeNotes("a\nb\nc\nd", "a\nd", "a\nb\nc, and more\nd")).toBeNull();
    expect(mergeNotes("a\nb\nc\nd", "a\nd", "a\nb\nnew\nc\nd")).toBeNull();
  });
  it("two whole notes written into an empty one are the person's call", () => {
    expect(mergeNotes("", "mine", "theirs")).toBeNull();
    expect(mergeNotes("\n", "mine", "theirs")).toBeNull();
  });

  it("random edits: every word anyone added is in the answer, and either order of people keeps the same words", () => {
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    let word = 0, merged = 0;
    const edit = (text: string, who: string) => {
      const lines = text.split("\n");
      for (let k = 1 + rnd(3); k > 0; k--) {
        const at = rnd(lines.length + 1), w = `${who}${++word}`;
        const kind = rnd(4);
        if (kind === 0 || at >= lines.length) lines.splice(at, 0, w);
        else if (kind === 1) lines[at] = `${lines[at]} ${w}`;
        else if (kind === 2) lines[at] = w;
        else lines.splice(at, 1);
      }
      return lines.join("\n");
    };
    const added = (text: string, who: string): string[] => text.match(new RegExp(`${who}\\d+`, "g")) ?? [];
    for (let n = 0; n < 3000; n++) {
      const text = Array.from({ length: 1 + rnd(9) }, (_, i) => (rnd(3) ? `line ${i} text` : "")).join("\n");
      const mine = edit(text, "m"), theirs = edit(text, "t");
      const out = mergeNotes(text, mine, theirs);
      if (out === null) { expect(mergeNotes(text, theirs, mine)).toBeNull(); continue; }
      merged++;
      expect(added(out, "m").sort()).toEqual(added(mine, "m").sort());
      expect(added(out, "t").sort()).toEqual(added(theirs, "t").sort());
      expect(mergeNotes(text, theirs, mine)?.split("\n").sort()).toEqual(out.split("\n").sort());
      // What was agreed on moves on: with their text as the new start, my changes alone lead to the same answer.
      expect(mergeNotes(theirs, out, theirs)).toBe(out);
    }
    expect(merged).toBeGreaterThan(1000);
  });
});

describe("carrier", () => {
  /** Where the `|` of `from` lands in `to`. */
  const land = (from: string, to: string) => { const at = from.indexOf("|"); const put = carrier(from.replace("|", ""), to)(at); return `${to.slice(0, put)}|${to.slice(put)}`; };
  it("moves with the lines added or taken out above", () => {
    expect(land("a\nb|c\nd", "new\na\nbc\nd")).toBe("new\na\nb|c\nd");
    expect(land("a\nx\nb|c", "a\nbc")).toBe("a\nb|c");
    expect(land("a\n|", "a\nb\n")).toBe("a\nb\n|");
    expect(land("a\n|bc", "a\nnew\nbc")).toBe("a\nnew\n|bc");
  });
  it("stays put for what is added below, or right behind it", () => {
    expect(land("a|\nb", "a\nnew\nb")).toBe("a|\nnew\nb");
    expect(land("foo|", "foo bar")).toBe("foo| bar");
  });
  it("keeps its word when other words of the line change", () => {
    expect(land("Meet on Fri|day at noon", "We meet on Friday at three")).toBe("We meet on Fri|day at three");
  });
  it("in words that are gone it stays as near as it can, inside the text", () => {
    expect(land("a\ngo|ne\nb", "a\nb")).toBe("a\n|b");
    expect(land("a\ngone|", "a")).toBe("a|");
    expect(land("Hel|lo there", "Goodbye there")).toBe("Goo|dbye there");
  });
});
