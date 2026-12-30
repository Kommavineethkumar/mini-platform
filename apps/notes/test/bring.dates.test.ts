// When a note was made, as other tools write it in the note: read only when it names one day.
import { describe, expect, it } from "vitest";
import { readFrontMatter } from "../src/bring/frontMatter";

const at = (raw: string) => readFrontMatter(`---\ntitle: x\ncreated: ${raw}\n---\nwords`);
const on = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();

describe("the day a note was made", () => {
  it("is read when only one day can be meant", () => {
    for (const [raw, want] of [
      ["2026-02-03", on(2026, 2, 3)], ["2026-02-03 14:05", on(2026, 2, 3, 14, 5)], ["2026-02-03T14:05:00Z", Date.UTC(2026, 1, 3, 14, 5)], ["August 16, 2025 3:22 PM", on(2025, 8, 16, 15, 22)],
      ["3 Feb 2026", on(2026, 2, 3)], ["04.03.2026", on(2026, 3, 4)], ["04.03.2026 15:12", on(2026, 3, 4, 15, 12)], ["31/12/2025", on(2025, 12, 31)], ["12/31/2025 3:22 PM", on(2025, 12, 31, 15, 22)], ["05/05/2026", on(2026, 5, 5)],
    ] as const) expect(at(raw).createdAt, raw).toBe(want);
  });
  it("stays in the words of the note when it fits two days, or none", () => {
    for (const raw of ["04/03/2026", "04-03-2026 15:12", "31.02.2026", "31/31/2026"]) expect(at(raw), raw).toMatchObject({ rest: `created: ${raw}`, body: "words" });
    expect(at("04/03/2026").createdAt).toBeUndefined();
  });
  it("does not swallow a second day that stands beside it", () => {
    const both = "date: 2026-01-05\ncreated: 2025-12-30\nmodified: 2026-02-01\nupdated: 2026-02-02";
    expect(readFrontMatter(`---\n${both}\n---\nwords`)).toMatchObject({ createdAt: on(2025, 12, 30), updatedAt: on(2026, 2, 1), rest: "date: 2026-01-05\nupdated: 2026-02-02" });
    expect(readFrontMatter("---\ndate: 2026-01-05\n---\nwords")).toMatchObject({ createdAt: on(2026, 1, 5), rest: "" });
  });
});
