// "Put on a board" from a note (sources/board.ts): a group for each heading, quotes with the page or PDF they came from, the rest with
// the way back to the note, and no sticky for a line that only names a source.
import { describe, expect, it } from "vitest";
import { boardHandoff } from "@mini/sdk";
import { hasBody, noteBoard } from "../src/sources/board";

const NOTE = { kind: "note", id: "n_1", title: "Harbours" };
const shape = (md: string, id: string | undefined = "n_1") => noteBoard(md, "Harbours", id)?.groups.map((g) => [g.title, g.items.map((i) => [i.text, i.from])]);

describe("noteBoard", () => {
  it("takes the note apart under its headings and leaves the title to name the board", () => {
    expect(noteBoard("# Harbours\n\nWhat the papers say.\n\n## To do\n\n- [ ] Ask **Ada**\n  - on Monday\n- [x] Read", "Harbours", "n_1")).toEqual({
      from: "notes", title: "Harbours", thing: { kind: "note", id: "n_1", title: "Harbours" }, groups: [
        { title: "Harbours", items: [{ text: "What the papers say.", from: NOTE }] },
        { title: "To do", items: [{ text: "Ask Ada\n• on Monday", from: NOTE }, { text: "Read", from: NOTE }] },
      ],
    });
  });
  it("puts each quote on its own sticky with its own source, and the source line on none", () => {
    expect(shape("Harbours\n\n> The spring tide was the highest\n\n> — Source: Tides · papers/tides.pdf, page 2 · via Reader\n\n> A quay wall\n> holds back ground\n>\n> — Source: [Quay](https://en.wikipedia.org/wiki/Quay) · via Browser\n\n> Nobody said where")).toEqual([["Harbours", [
      ["“The spring tide was the highest”", { kind: "document", path: "papers/tides.pdf", page: 2, title: "Tides", quote: "The spring tide was the highest" }],
      ["“A quay wall holds back ground”", { kind: "page", url: "https://en.wikipedia.org/wiki/Quay", title: "Quay", quote: "A quay wall holds back ground" }],
      ["“Nobody said where”", NOTE],
    ]]]);
  });
  it("reads the Browser's highlights: colour marks off, thoughts kept, tags left out, a group for each page", () => {
    expect(shape("Highlights\n\n## Quay\nhttps://a.example/quay\n\n> \u{1F7E1} First words\n\nMy thought\n\n> \u{1F535} Second\n\n#highlights")).toEqual([["Quay", [
      ["“First words”", { kind: "page", url: "https://a.example/quay", title: "Quay", quote: "First words" }], ["My thought", NOTE],
      ["“Second”", { kind: "page", url: "https://a.example/quay", title: "Quay", quote: "Second" }],
    ]]]);
  });
  it("gives a line of a source list its own place, and a sentence that ends in a file name none", () => {
    expect(shape("Harbours\n\n- Read papers/plan.pdf\n\n## Sources\n\n1. [Quay](https://a.example/quay) · a.example\n2. Tides · tides.pdf, page 3")).toEqual([
      ["Harbours", [["Read papers/plan.pdf", NOTE]]],
      ["Sources", [["Quay · a.example", { kind: "page", url: "https://a.example/quay", title: "Quay" }], ["Tides · tides.pdf, page 3", { kind: "document", path: "tides.pdf", page: 3, title: "Tides" }]]],
    ]);
  });
  it("is nothing with only a title, keeps a note that starts with a list whole, and names no note a team shares", () => {
    expect(noteBoard("", "Untitled")).toBeNull();
    expect(noteBoard("# Harbours\n\n", "Harbours", "n_1")).toBeNull();
    expect(["", "# Harbours\n\n", "Harbours\n#tide #work", "Harbours\n\nWords", "- One"].map(hasBody)).toEqual([false, false, false, true, true]);
    expect(shape("- One\n- Two")?.[0]?.[1]).toHaveLength(2);
    const team = noteBoard("Harbours\n\nWords", "Harbours");
    // The note itself is named for a live card, and a team's never is.
    expect([noteBoard("Harbours\n\nWords", "Harbours", "n_1")?.thing, team?.thing]).toEqual([{ kind: "note", id: "n_1", title: "Harbours" }, undefined]);
    expect(team?.groups[0]?.items).toEqual([{ text: "Words", from: null }]);
  });
  it("a long note stays inside what Canvas takes and says how many were left out", () => {
    const put = boardHandoff(noteBoard(`Harbours\n\n${Array.from({ length: 200 }, (_, i) => `- Point ${i}`).join("\n")}`, "Harbours", "n_1") as never);
    expect([put?.count, put?.left]).toEqual([150, 50]);
    expect(put?.params.handoff.about).toBe("50 more did not fit on the board.");
  });
  it("puts no sticky down for a line that only says where a note came from: a board written up as a note, a chat", () => {
    expect(shape("Harbours\n\n## Walls\n\n- quay\n\n> said\n\n> — Source: Ideas · via Agent\n\n> — Source: My space · via Canvas")).toEqual([["Walls", [["quay", NOTE], ["“said”", NOTE]]]]);
  });
});
