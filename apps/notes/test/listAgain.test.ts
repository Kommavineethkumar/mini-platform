import { describe, expect, it } from "vitest";
import { tickedCount, untickAll, withoutTicked } from "../src/todos/listAgain";

const LIST = "Shopping\n\n- [x] Milk\n- [ ] Bread\n* [X] Eggs\n1. [x] Tea [x]\n\nDone [x] before";

describe("a checklist used again", () => {
  it("counts, unticks and removes only to-dos, and leaves every other line as it is", () => {
    expect(tickedCount(LIST)).toBe(3);
    expect(untickAll(LIST)).toBe("Shopping\n\n- [ ] Milk\n- [ ] Bread\n* [ ] Eggs\n1. [ ] Tea [x]\n\nDone [x] before");
    expect(withoutTicked(LIST)).toBe("Shopping\n\n- [ ] Bread\n\nDone [x] before");
  });
  it("leaves code, and a note with nothing ticked, alone", () => {
    const code = "T\n```\n- [x] not a to-do\n```\n- [ ] open";
    expect([tickedCount(code), untickAll(code), withoutTicked(code)]).toEqual([0, code, code]);
    expect(tickedCount("")).toBe(0);
  });
  it("takes what is written under a ticked to-do along, but never one that is still open", () => {
    expect(withoutTicked("- [x] Soup\n  - two onions\n\n  more words\n- [ ] Cake\n\nEnd")).toBe("- [ ] Cake\n\nEnd");
    expect(withoutTicked("- [x] Party\n  - [x] Invite\n  - [ ] Cake\n- [x] Post")).toBe("- [x] Party\n  - [ ] Cake");
    expect(withoutTicked("- [x] Post\n\nA line after")).toBe("\nA line after");
  });
  it("keeps Windows line ends", () => {
    expect(untickAll("L\r\n- [x] a\r\n- [ ] b\r\n")).toBe("L\r\n- [ ] a\r\n- [ ] b\r\n");
    expect(withoutTicked("L\r\n- [x] a\r\n- [ ] b\r\n")).toBe("L\r\n- [ ] b\r\n");
  });
});
