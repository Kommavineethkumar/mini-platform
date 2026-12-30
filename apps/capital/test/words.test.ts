import { expect, it } from "vitest";
import { matchesTitle } from "../src/agentQueueFilters";
import { matchesQuery } from "../src/backlogFind";
import { filterHours, highlight } from "../src/history";
import { line } from "../src/day/read";
import { title } from "../src/planDay";
import { ANSWER_MAX, readCarried, withLine } from "../src/review/reviewModel";
import { oneLine as usualLine, usualHour } from "../src/usual/model";
import { oneLine as step } from "../src/work/workModel";

const family = "👨‍👩‍👧 dinner", persian = "می‌خواهم بنویسم";

it("keeps words that are written with a joiner as they are", () => {
  for (const words of [family, persian]) {
    expect(usualHour({ startTime: "09:00", intention: words }, "h1")?.intention).toBe(words);
    expect([step(words), title(words), line(words)]).toEqual([words, words, words]);
  }
  // What only hides or turns text around still goes.
  expect(usualLine("a\u202eb\u200bc", 50)).toBe("a b c");
});

it("never cuts an emoji in half, which Mini could not store", () => {
  const long = (n: number) => `${"a".repeat(n - 1)}🎉 and more`;
  expect(usualLine(long(200), 200)).toBe("a".repeat(199));
  expect(step(long(200))).toBe("a".repeat(199));
  expect(title(long(200))).not.toMatch(/[\ud800-\udbff]$/);
  expect(readCarried([{ title: long(120), to: "backlog" }])[0]?.title).toBe("a".repeat(119));
  expect(withLine("a".repeat(ANSWER_MAX - 2), "🎉 party")).toBe(`${"a".repeat(ANSWER_MAX - 2)}\n`);
});

it("finds words whatever their case and accents, and marks them as they are written", () => {
  const row = (intention: string) => ({ id: intention, intention, title: intention, date: "2026-12-14", startTime: "09:00", status: "open" });
  for (const [written, typed] of [["Café with Zoë", "cafe zoe"], ["İstanbul trip", "istanbul"], ["Isparta IŞIK", "ışık"], ["Straße fegen", "STRASSE"], ["Résumé", "résumé"], ["Naïve plan", "NAIVE"]] as const) {
    expect(filterHours([row(written)], typed, null, "2026-12-15"), typed).toHaveLength(1);
    expect(matchesQuery(row(written), typed), typed).toBe(true);
    expect(matchesTitle(row(written), typed), typed).toBe(true);
  }
  const marked = (text: string, query: string) => highlight(text, query).map(p => (p.hit ? `[${p.text}]` : p.text)).join("");
  expect([marked("Café with Zoë", "cafe zoe"), marked("İstanbul, istanbul", "istanbul"), marked("Straße", "strasse"), marked("Cafe\u0301 bar", "cafe"), marked("a.b", ".")])
    .toEqual(["[Café] with [Zoë]", "[İstanbul], [istanbul]", "[Straße]", "[Cafe\u0301] bar", "a[.]b"]);
});
