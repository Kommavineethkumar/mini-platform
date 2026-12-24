// What an answer can become in another app (core/sendTo.ts): the things to do it lists, which apps are here, and naming its chat.
import { describe, expect, it } from "vitest";
import { appHere, chatMayBeNamed, todosIn } from "../src/core/sendTo";
import type { Run } from "../src/core/types";

const texts = (md: string, picked?: string) => todosIn(md, picked).map((t) => t.text);

describe("the things to do an answer lists", () => {
  it("are its boxes, with the done ones marked, wherever they stand", () => {
    expect(todosIn("Here:\n\n- [ ] Call **Ana**\n- [x] Book the [room](https://a.example)\n  - [ ] with a screen\n\nThen\n1. [ ] Pay")).toEqual([
      { text: "Call Ana", done: false }, { text: "Book the room", done: true }, { text: "with a screen", done: false }, { text: "Pay", done: false },
    ]);
    // Boxes win over other lists, and a code block is no list.
    expect(texts("## Next steps\n- why\n- how\n\n- [ ] a one\n- [ ] a two\n\n```md\n- [ ] not this\n```")).toEqual(["a one", "a two"]);
  });
  it("are the items under words that say so, and no other list", () => {
    expect(texts("# Move\n\n- cheap\n- near\n\n## Next steps\n\n1. Sign the lease\n2. Order boxes,\n   ten of them\n   - big ones\n3. Tell the bank")).toEqual(["Sign the lease", "Order boxes, ten of them", "Tell the bank"]);
    expect(texts("What is left to do:\n- Paint\n- Clean")).toEqual(["Paint", "Clean"]);
    expect(texts("## Why it is quick\n\n- No copies\n- No locks")).toEqual([]);
    expect(texts("How it works, step by step:\n1. Read\n2. Write")).toEqual([]);
  });
  it("are no list with fewer than two still to do", () => {
    expect(texts("- [ ] Only one")).toEqual([]);
    expect(texts("- [x] a\n- [x] b\n- [ ] c")).toEqual([]);
    expect(texts("Just words.")).toEqual([]);
  });
  it("in a part the person selected, are the items they touched, of any list", () => {
    const md = "## Why\n\n- No copies\n- No locks\n- Small[^1]\n\nMore\n\n- [ ] Try it\n- [ ] Ship it";
    expect(texts(md, "No copies\nNo locks")).toEqual(["No copies", "No locks"]);
    // Dragged from the middle of a word, and with a source's number after the words.
    expect(texts("- No copies\n- No locks", "copies\nNo locks 2")).toEqual(["No copies", "No locks"]);
    expect(texts(md, "Try it\nShip it")).toEqual(["Try it", "Ship it"]);
    expect(texts(md, "No locks")).toEqual([]);
    expect(texts(md, "Elsewhere")).toEqual([]);
  });
  it("are at most 40, of 300 characters each", () => {
    const all = todosIn(Array.from({ length: 60 }, (_, i) => `- [ ] ${i} ${"word ".repeat(100)}`).join("\n"));
    expect(all).toHaveLength(40);
    expect(Math.max(...all.map((t) => t.text.length))).toBeLessThanOrEqual(300);
  });
});

describe("the apps and the chat", () => {
  it("knows an app by its actions, and says nothing while there is no list", () => {
    expect([appHere([{ appId: "a" }], "a"), appHere([{ appId: "a" }], "b"), appHere([], "a"), appHere(undefined, "a")]).toEqual([true, false, undefined, undefined]);
  });
  it("names a chat only when every run in it is on record and may share", () => {
    const conv = { items: [{ kind: "user", id: "u", text: "hi", at: 1 }, { kind: "run", id: "i1", runId: "r1", at: 1 }, { kind: "run", id: "i2", runId: "r2", at: 1 }] } as never;
    const open = { context: { workspace: "w" }, steps: [] } as unknown as Run;
    expect(chatMayBeNamed(conv, { r1: open, r2: open })).toBe(true);
    expect(chatMayBeNamed(conv, { r1: { ...open, context: { workspace: "w", private: true } } as unknown as Run, r2: open })).toBe(false);
    expect(chatMayBeNamed(conv, { r1: open })).toBe(false);
    expect(chatMayBeNamed(undefined, {})).toBe(false);
  });
});
