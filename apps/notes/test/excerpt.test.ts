import { describe, expect, it } from "vitest";
import { excerptFor, searchNotes } from "../src/core";

const MEETING = "Website team, 10 Sep\n\nWith Luis, Oskar\n\n- Went through the photo pages\n- Oskar said the printer needs three weeks, and that nothing can start before then\n\n- [ ] Send the invoice to Luis";
describe("the words under a found note", () => {
  it("shows the line that has every word typed, not the first word on its own", () => {
    expect(excerptFor(MEETING, ["invoice", "luis"])).toBe("Send the invoice to Luis");
    expect(searchNotes([{ id: "a", text: MEETING, pinned: false, createdAt: 1, updatedAt: 1 }], "luis invoice")[0]?.snippet).toBe("Send the invoice to Luis");
  });
  it("stays as it was for one word, and where no line has more of them", () => {
    expect(excerptFor(MEETING, ["luis"])).toMatch(/^With Luis, Oskar/);
    const apart = `T\nLuis first\n${"filler words here ".repeat(12)}\nthe invoice`;
    expect(excerptFor(apart, ["invoice", "luis"])).toMatch(/^Luis first/);
  });
});
