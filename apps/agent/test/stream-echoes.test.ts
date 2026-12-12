// Echoes (core/stream/echoes.ts): where a companion's reply points back at an earlier entry. Only notes the stream has count,
// never the entry the reply is under; a quotation counts only when it is found word for word; ids come out of the text shown;
// each earlier entry gets a backlink to where it came up again.
import { describe, expect, it } from "vitest";
import { backlinks, echoesIn, echoText, excerpt, MAX_ECHOES, type EchoSource } from "../src/core/stream/echoes";

const src = (id: string, body: string, createdAt: number): [string, EchoSource] => [id, { id, body, createdAt }];
const ENTRIES = new Map<string, EchoSource>([
  src("n_plan", "Plan the launch for Friday, with the whole team in the office", 100),
  src("n_lunch", "Lunch with Sam at noon", 200),
  src("n_again", "Plan the launch for Friday, with the whole team in the office (copied)", 250),
  src("n_now", "Taking Friday off for the dentist", 300),
]);

describe("finding echoes", () => {
  it("reads ids in double brackets and bare note ids, in the order they appear, each once", () => {
    const text = "You also had lunch planned (n_lunch), and this clashes with [[n_plan]]. Again [[n_plan]].";
    expect(echoesIn(text, ENTRIES, "n_now")).toEqual([{ noteId: "n_lunch", how: "id" }, { noteId: "n_plan", how: "ref" }]);
  });

  it("draws nothing for a note the stream does not have, or for the entry the reply is under", () => {
    expect(echoesIn("See [[n_made_up]] and n_zzzz and [[n_now]]", ENTRIES, "n_now")).toEqual([]);
    // an id inside a word or a path is not one
    expect(echoesIn("abcn_lunch or /notes/n_lunch", ENTRIES, "n_now")).toEqual([]);
  });

  it("matches a quotation word for word, preferring the latest entry written before this one", () => {
    expect(echoesIn("You wrote “plan the launch for Friday, with the whole team” earlier.", ENTRIES, "n_now")).toEqual([{ noteId: "n_again", how: "quote" }]);
    // only entries before the first one written count first: from n_lunch, the earliest that has it
    expect(echoesIn('"Plan the launch for Friday, with the whole team"', ENTRIES, "n_lunch")).toEqual([{ noteId: "n_plan", how: "quote" }]);
    // a blockquote counts too, and an ellipsis splits it into pieces
    expect(echoesIn("> Lunch with Sam … the whole team in the office", ENTRIES, "n_now")).toEqual([{ noteId: "n_again", how: "quote" }]);
  });

  it("does not match a short or made-up quotation", () => {
    expect(echoesIn('You said "Lunch with Sam" and "the launch is cancelled for good now"', ENTRIES, "n_now")).toEqual([]);
  });

  it("shows at most a few", () => {
    const many = new Map<string, EchoSource>(Array.from({ length: 6 }, (_, i) => src(`n_e${i}`, `entry ${i}`, i + 1)));
    expect(echoesIn(Array.from({ length: 6 }, (_, i) => `[[n_e${i}]]`).join(" "), many, "n_x")).toHaveLength(MAX_ECHOES);
  });
});

describe("the text shown", () => {
  const known = (id: string) => ENTRIES.has(id);
  it("takes the ids out and tidies what they leave behind", () => {
    expect(echoText("This clashes with your plan [[n_plan]]. You also had lunch (n_lunch) then.", known)).toBe("This clashes with your plan. You also had lunch then.");
    expect(echoText("See [[n_unknown]] here", known)).toBe("See here");
    // a bare id the stream does not know is left as written
    expect(echoText("Ticket n_zzzz is open", known)).toBe("Ticket n_zzzz is open");
    expect(echoText("Line one [[n_plan]]\nLine two", known)).toBe("Line one\nLine two");
  });

  it("cuts an excerpt to one short line", () => {
    expect(excerpt("a\n\nb   c")).toBe("a b c");
    expect(excerpt("w".repeat(200)).length).toBe(90);
  });
});

describe("backlinks", () => {
  it("gives each earlier entry a link to where it came up again, once per entry and companion", () => {
    const replies = [
      { noteId: "n_now", botId: "a", botName: "Scout", text: "Clashes with [[n_plan]]", at: 400 },
      { noteId: "n_now", botId: "a", botName: "Scout", text: "Still [[n_plan]]", at: 410 },
      { noteId: "n_now", botId: "b", botName: "Critic", text: "And n_plan", at: 420 },
      { noteId: "n_lunch", botId: "a", botName: "Scout", text: "[[n_plan]] first", at: 300 },
      { noteId: "n_gone", botId: "a", botName: "Scout", text: "[[n_plan]]", at: 500 },
    ];
    expect(backlinks(replies, ENTRIES).get("n_plan")).toEqual([
      { fromNoteId: "n_lunch", botId: "a", botName: "Scout", at: 300 },
      { fromNoteId: "n_now", botId: "a", botName: "Scout", at: 400 },
      { fromNoteId: "n_now", botId: "b", botName: "Critic", at: 420 },
    ]);
    expect(backlinks(replies, ENTRIES).has("n_now")).toBe(false);
  });
});
