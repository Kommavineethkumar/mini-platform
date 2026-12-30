import { describe, expect, it } from "vitest";
import { momentLabel } from "../src/model";

describe("when a timer rang", () => {
  const at = (d: number, h: number) => new Date(2026, 2, d, h).getTime();
  it("one from last night is not said to be today's in the morning", () => {
    expect(momentLabel(at(5, 23), at(5, 23))).toMatch(/^Today, 11:00/);
    expect(momentLabel(at(5, 23), at(6, 8))).toMatch(/^Yesterday, 11:00/);
    expect(momentLabel(at(3, 23), at(6, 8))).toMatch(/^Tue, Mar 3, 11:00/);
    expect(momentLabel(at(7, 9), at(6, 8))).toMatch(/^Tomorrow, 9:00/);
  });
});
