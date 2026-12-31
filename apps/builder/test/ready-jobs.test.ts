// @vitest-environment happy-dom
// Field jobs: what the next shift is told.
import { describe, expect, it } from "vitest";
import jobs from "../src/core/ready/pages/jobs";
import { day } from "./readyDesk";
import { drawn, use } from "./readyHands";

const words = (win: { document: { getElementById(id: string): unknown } }) => (win.document.getElementById("copy-text") as HTMLTextAreaElement).value;

describe("Field jobs", () => {
  it("tells the next shift of a job with only a note, and of one from before that nobody was at", { timeout: 60_000 }, async () => {
    await use(jobs, async (by) => {
      const { jobs: all, logs } = by.kept;
      const rang = all?.add({ what: "Mend the gate", day: day(0), who: "Tom Reed" }) as { id: string };
      logs?.add({ line: "Note", job: rang.id, what: "Note", who: "Tom Reed", on: `${day(0)}T00:05`, text: "Nobody opened. Ring before you go." });
      all?.add({ what: "Paint the door", day: day(-1) });
      all?.add({ what: "Clean the gutter", day: day(3) });
      await drawn();
      await by.press("Left to do");
      await by.press("Copy for the next shift");
      const text = words(by.win);
      expect(text).toMatch(/Not started today\n- Mend the gate.*\n {2}Nobody opened\. Ring before you go\. \(Tom Reed\)/);
      expect(text).toMatch(/Still open from before\n- Paint the door/);
      expect(text).not.toContain("Clean the gutter");
    });
  });
});
