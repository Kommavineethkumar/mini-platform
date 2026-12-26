// The same idea written twice: which card says the same, and what the notice calls it.
import { expect, it } from "vitest";
import type { Board } from "../src/model";
import { ideaKey, sameIdea, sameIdeaText } from "../src/sameIdea";

const board = (o: Record<string, string[]>) => ({ lanes: Object.entries(o).map(([id, texts]) => ({ lane: { id, title: id.toUpperCase() }, cards: texts.map((text, i) => ({ id: `${id}${i}`, card: { text } })) })) }) as unknown as Pick<Board, "lanes">;

it("knows the same words by any capitals, spaces and last mark, and not merely similar ones", () => {
  expect(ideaKey("  Quiz   Night.")).toBe(ideaKey("quiz night"));
  expect(ideaKey("Quiz night?")).toBe(ideaKey("Quiz night"));
  expect(ideaKey("Quiz nights")).not.toBe(ideaKey("Quiz night"));
});

it("finds it in the same lane first, then in the others only where an idea moves on", () => {
  const b = board({ ideas: ["Book club", "Hack week"], shortlist: ["Picnic", "hack week"] });
  expect(sameIdea(b, "HACK WEEK!", "ideas", true)).toEqual({ id: "ideas1", lane: "IDEAS" });
  expect(sameIdea(b, "picnic", "ideas", true)).toEqual({ id: "shortlist0", lane: "SHORTLIST" });
  expect(sameIdea(b, "picnic", "ideas", false)).toBeNull();
  expect(sameIdea(b, "Quiz", "ideas", true)).toBeNull();
  expect(sameIdea(board({ ideas: ["?"] }), "?", "ideas", true)).toBeNull();
});

it("says where it is, with long words cut", () => {
  expect(sameIdeaText("Hack week", "Ideas")).toBe("“Hack week” is already in Ideas");
  expect(sameIdeaText("x".repeat(90), "Ideas").length).toBeLessThan(65);
});
