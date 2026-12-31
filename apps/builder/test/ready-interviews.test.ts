// @vitest-environment happy-dom
// Interviews: the interviews of another candidate taken over with one press, and put back with one.
import { describe, expect, it } from "vitest";
import interviews from "../src/core/ready/pages/interviews";
import { drawn, use } from "./readyHands";

describe("Interviews", () => {
  it("takes back the interviews that came with one press", { timeout: 60_000 }, async () => {
    await use(interviews, async (by) => {
      const { jobs, candidates, talks } = by.kept;
      const j = jobs?.add({ job: "Gardener" }) as { id: string };
      const [a, b] = ["Noor", "Leo"].map((name) => candidates?.add({ name, job: j.id })) as { id: string }[];
      for (const about of ["Plants", "Customers"]) talks?.add({ candidate: a?.id, about });
      await drawn();
      await by.open("candidates", b?.id as string);
      const of = () => talks?.all().filter((t) => t.candidate === b?.id).length;
      await by.press("The same as Noor");
      expect(of()).toBe(2);
      await by.press("Undo");
      expect(of()).toBe(0);
    });
  });
});
