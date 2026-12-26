import { expect, it } from "vitest";
import { findAll } from "./found";
import { file, picture, scan } from "./rows.fixture";
import { dayWords, newsLine, newsOf, pageKey, readRemembered, remember, ticksBack } from "./since";

const none = { saved: new Set<string>(), missed: new Set<string>(), facts: {} };
const at = Date.UTC(2026, 11, 12, 12);
const first = findAll(scan([file("w1.pdf", "Week 1"), file("prices.xlsx", "Prices"), file("extra.pdf", "Extra"), file("late.pdf", "Late"), picture("a.jpg")]));
const key = (n: number) => first.documents[n]?.key as string;
const was = remember(null, first, { at, folder: "Course", n: 0, saved: new Set([key(0), key(1)]), missed: new Set([key(3)]), facts: { [key(1)]: { size: 10, at: 5 } } });

it("coming back: only what was not there, and what changed, is ticked", () => {
  const next = findAll(scan([file("w1.pdf", "Week 1"), file("prices.xlsx", "Prices"), file("extra.pdf", "Extra"), file("late.pdf", "Late"), file("w2.pdf", "Week 2"), file("tool.exe", "Tool"), picture("a.jpg"), picture("b.jpg")]));
  const news = newsOf(next, was, { [key(1)]: { size: 12, at: 9 } });
  expect(next.documents.map((x) => news[x.key])).toEqual(["saved", "changed", "seen", "new", "new", "new"]);
  // Pictures were not wanted last time, so a new one is said but not ticked; a program never is.
  expect(next.pictures.map((x) => news[x.key])).toEqual(["seen", "new"]);
  expect([...ticksBack(next, news)].map((k) => k.split("/").at(-1))).toEqual(["prices.xlsx", "late.pdf", "w2.pdf"]);
  expect(newsLine(news, next.documents, "12 December")).toBe("3 new and 1 changed since 12 December");
});
it("does not call a file changed when the site did not say how it was", () => {
  expect(newsOf(first, was, {})[key(1)]).toBe("saved");
  expect(newsOf(first, was, { [key(0)]: { size: 3 } })[key(0)]).toBe("saved");
  expect(newsLine(newsOf(first, was, {}), first.documents.slice(0, 3), "12 December")).toBe("Nothing new since 12 December");
});
it("a link that carries a session is the same file next time", () => {
  const a = findAll(scan([file("w1.pdf?token=abc", "Week 1")])), b = findAll(scan([file("w1.pdf?token=xyz&utm_source=mail", "Week 1")]));
  const m = remember(null, a, { at, folder: "C", n: 0, ...none, saved: new Set(a.documents.map((x) => x.key)) });
  expect(Object.values(newsOf(b, m, {}))).toEqual(["saved"]);
});
it("remembers marks, never an address or a name, and reads back only what is shaped like it", () => {
  expect(JSON.stringify(was)).not.toMatch(/a\.example|w1|Week|prices/i);
  expect(pageKey("https://a.example/course?session=1#x")).toBe(pageKey("https://a.example/course"));
  expect(pageKey("https://a.example/course")).not.toMatch(/example|course/);
  expect(readRemembered(JSON.parse(JSON.stringify(was)))).toEqual(was);
  for (const x of [null, 5, {}, { v: 2 }, { v: 1, at: "x", folder: "", files: {} }, { v: 1, at: 1, folder: "a", files: [] }]) expect(readRemembered(x)).toBeNull();
});
it("a day in words", () => {
  const now = new Date(2026, 11, 24, 12).getTime();
  expect(dayWords(new Date(2026, 11, 12).getTime(), now, "en-GB")).toBe("12 December");
  expect(dayWords(new Date(2025, 11, 12).getTime(), now, "en-GB")).toBe("12 December 2025");
  expect(dayWords(new Date(2026, 11, 24, 8).getTime(), now)).toBe("earlier today");
});
