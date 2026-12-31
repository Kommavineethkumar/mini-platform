// @vitest-environment happy-dom
// The reading log over the end of a year.
import { expect, it, vi } from "vitest";
import { desk } from "./readyDesk";

// On the first of January the books of the whole last year were gone from the only screen that counts them.
it("still shows last year in January", { timeout: 60_000 }, async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2027, 0, 2, 10, 0) });
  try {
    await desk("reading", async (by) => {
      by.kept.books?.add({ title: "Dune", shelf: "Finished", finished: "2026-12-31" });
      by.kept.books?.add({ title: "Emma", shelf: "Finished", finished: "2026-03-02" });
      by.kept.books?.add({ title: "Kim", shelf: "Finished", finished: "2027-01-01" });
      await by.press("This year");
      expect(by.text(".figures")).toContain("Finished1this year");
      expect(by.text("select[aria-label=Year]")).toBe("20272026");
      await by.pick("Year", "2026");
      expect(by.text(".figures")).toContain("Finished2in 2026");
      expect(by.text("main h2")).toContain("Finished in 2026");
      expect(by.rows().filter((r) => /Dune|Emma|Kim/.test(r)).join()).toMatch(/Dune.*Emma/);
      await by.pick("Year", "2027");
      expect(by.text(".figures")).toContain("Finished1this year");
    });
  } finally { vi.useRealTimers(); }
});
