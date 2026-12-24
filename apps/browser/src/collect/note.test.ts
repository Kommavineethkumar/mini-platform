import { expect, it } from "vitest";
import { besideName, isOurs, noteText, noteWith } from "./note";
const page = { title: "Course | Fernhill", url: "https://a.example/course(1)", at: new Date(2026, 11, 24) };
it("says where the files are from, when, and what each was called there", () => {
  expect(noteText("Course", page, [{ name: "Week 1.pdf", said: "Week 1", leaf: "w01.pdf" }])).toBe("# Course\n\nSaved from [Course \\| Fernhill](https://a.example/course%281%29) (a.example) on 24 December 2026.\n\n| File | On the page | Its name there |\n| --- | --- | --- |\n| Week 1.pdf | Week 1 | w01.pdf |\n");
});
it("nothing a page says turns into markup", () => {
  const t = noteText("F", { ...page, title: "](javascript:alert(1)) <img src=x>" }, [{ name: "a.pdf", said: "x | y\n# big ![p](https://t.example/p.gif) `c`", leaf: "a.pdf" }]);
  expect(t).toContain("x \\| y \\# big \\!\\[p\\](https:\u200b//t.example/p.gif) \\`c\\`");
  expect(t).toContain("\\](javascript:alert(1)) \\<img src=x\\>](https://a.example/");
  expect(t.split("\n").filter((l) => l.startsWith("#"))).toEqual(["# F"]);
});
it("a later save goes under the note, which keeps what a person wrote", () => {
  const first = noteText("Course", page, [{ name: "a.pdf", said: "a", leaf: "a.pdf" }]), mine = `${first}\nMy own words.\n`;
  const next = noteWith(mine, page, [{ name: "b.pdf", said: "b", leaf: "b.pdf" }]);
  expect(next.startsWith(mine.trimEnd())).toBe(true);
  expect(next).toContain("## Added on 24 December 2026");
  expect(isOurs(next, page)).toBe(true);
  expect(isOurs("# My project\n", page)).toBe(false);
  expect(isOurs(first, { ...page, url: "https://b.example/" })).toBe(false);
  expect(besideName(page)).toBe("Saved from a.example.md");
});
