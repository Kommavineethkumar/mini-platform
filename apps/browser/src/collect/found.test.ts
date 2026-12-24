import { describe, expect, it } from "vitest";
import { findAll, firstTicks, largestFirst, matching } from "./found";
import { file, picture, scan } from "./rows.fixture";

describe("what a person picks from", () => {
  it("two links to one file are one row, with the words that say more", () => {
    const f = findAll(scan([file("w1.pdf#page=2", "Download"), file("w1.pdf", "Week 1: Tides"), file("w1.pdf#x", "again")]));
    expect(f.documents.map((x) => [x.words, x.urls])).toEqual([["Week 1: Tides", ["https://a.example/w1.pdf"]]]);
  });
  it("two files whose addresses differ only in a part that is not remembered stay two", () => {
    const f = findAll(scan([file("get.pdf?key=1", "One"), file("get.pdf?key=2", "Two"), file("get.pdf?key=3", "Two")]));
    expect(f.documents).toHaveLength(3);
    expect(new Set(f.documents.map((x) => x.key)).size).toBe(3);
    expect(f.documents.map((x) => x.key).join()).not.toContain("key=");
  });
  it("names a file from its link, else from the words around it, else from its address", () => {
    const f = findAll(scan([file("file(3).pdf", "Download", { row: "Course handbook" }), file("lab-sheet_2.pdf", "Download"), file("x.pdf", "Download", { more: "Rota for May" }), file("y.pdf", "Week 1 (PDF, 2 MB)")]));
    expect(f.documents.map((x) => [x.words, x.said, x.size])).toEqual([["Course handbook", "Course handbook: Download", undefined], ["lab sheet 2", "Download", undefined], ["Rota for May", "Download", undefined], ["Week 1", "Week 1 (PDF, 2 MB)", 2_000_000]]);
  });
  it("words that stand on many links say nothing, in any language", () => {
    const f = findAll(scan(["a", "b", "c"].map((x) => file(`${x}.pdf`, "Lataa", { row: `Raportti ${x}` }))));
    expect(f.documents.map((x) => x.words)).toEqual(["Raportti a", "Raportti b", "Raportti c"]);
  });
  it("offers a picture at its largest and knows how large that is", () => {
    const x = picture("s.jpg", "The market", { from: [{ u: "https://a.example/s.jpg", w: 480 }, { u: "https://a.example/l.jpg", w: 2400 }, { u: "https://a.example/m.jpg", w: 1200 }] });
    expect(largestFirst(x).map((s) => s.u.slice(-5))).toEqual(["l.jpg", "m.jpg", "s.jpg"]);
    expect(findAll(scan([x])).pictures[0]).toMatchObject({ w: 2400, h: 1600, thumb: "https://a.example/s.jpg", urls: ["https://a.example/l.jpg", "https://a.example/m.jpg", "https://a.example/s.jpg"] });
    const led = findAll(scan([{ ...x, link: "https://a.example/full.jpg" }])).pictures[0];
    expect(led).toMatchObject({ larger: true, w: 480 });
    expect(led?.urls[0]).toBe("https://a.example/full.jpg");
  });
  it("marks what runs, and what is kept on another site", () => {
    const f = findAll(scan([file("viewer.exe", "Viewer"), { ...file("", "Atlas"), u: "https://library.example/atlas.pdf" }]));
    expect(f.documents.map((x) => [x.program, x.host])).toEqual([[true, undefined], [false, "library.example"]]);
  });
});

describe("ticked to begin with", () => {
  const words = (f: ReturnType<typeof findAll>) => [...firstTicks(f)].map((k) => k.split("/").at(-1));
  it("the documents of a course page, not its three pictures, and never a program", () => {
    expect(words(findAll(scan([...[1, 2, 3, 4].map((n) => file(`w${n}.pdf`, `Week ${n}`)), file("v.exe", "Viewer"), picture("a.jpg"), picture("b.jpg"), picture("c.jpg")])))).toEqual(["w1.pdf", "w2.pdf", "w3.pdf", "w4.pdf"]);
  });
  it("the pictures of a photo page, and both of a press kit", () => {
    const pics = ["a", "b", "c", "d"].map((x) => picture(`${x}.jpg`));
    expect(words(findAll(scan(pics)))).toHaveLength(4);
    expect(words(findAll(scan([...pics, file("facts.pdf", "Facts")])))).toHaveLength(5);
  });
  it("a program alone is listed and not ticked", () => { expect(words(findAll(scan([file("v.exe", "Viewer")])))).toEqual([]); });
});
it("finds rows by their name, kind or the words on the page", () => {
  const f = findAll(scan([file("w1.pdf", "Week 1"), file("w2.pptx", "Week 2")]));
  expect(matching(f.documents, "pptx").map((x) => x.words)).toEqual(["Week 2"]);
  expect(matching(f.documents, " WEEK ")).toHaveLength(2);
});
