import { describe, expect, it } from "vitest";
import { FILE_LIMITS, fileLine, firstTicks, isProgram, leftOutLines, nameInDisposition, nameInUrl, readFacts, readFiles, saysNothing, sizeInWords, tickGroup, tidyName, totalLine, withFacts, type PageFiles } from "./pageFiles";

const PAGE = "https://uni.example/geology/course";
type Link = [string, string?, string?, string?, string?, number?];
const read = (links: Link[], pictures: unknown[] = [], extra: Record<string, unknown> = {}): PageFiles => {
  const got = readFiles({ url: PAGE, links, pictures, more: 0, later: 0, ...extra });
  if (!got) throw new Error("not read");
  return got;
};
const names = (l: PageFiles) => l.files.map((f) => `${f.kind}:${f.name}`);

describe("the list", () => {
  it("groups files by kind, in the page's order within a kind, each address once", () => {
    const l = read([
      ["https://uni.example/f/photos.zip", "All photos"], ["https://uni.example/f/week-1.pdf", "Week 1"], ["https://uni.example/f/week-2.pdf#page=3", "Week 2"],
      ["https://uni.example/f/week-1.pdf", "Download"], ["https://cdn.example/samples.XLSX", "Samples"], ["https://uni.example/f/intro.pptx", ""], ["https://uni.example/f/talk.mp3", "Talk"],
    ], [["https://cdn.example/a.png", "A river", 1200, 800, 5000]]);
    expect(names(l)).toEqual(["documents:week-1.pdf", "documents:week-2.pdf", "spreadsheets:samples.XLSX", "slides:intro.pptx", "archives:photos.zip", "audio:talk.mp3", "pictures:a.png"]);
    expect(l.files.map((f) => f.id)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(l.files[1]?.url).toBe("https://uni.example/f/week-2.pdf");
    expect(l.files.map((f) => f.own)).toEqual([true, true, false, true, true, true, false]);
  });

  it("leaves pages out, and only web addresses count", () => {
    const l = read([["https://uni.example/about.html", "About"], ["javascript:alert(1)", "x", "a.pdf"], ["data:application/pdf,x", "x", "a.pdf"], ["blob:https://uni.example/1", "x", "a.pdf"], ["file:///etc/a.pdf", "x"], ["https://ada:secret@uni.example/a.pdf", "x"], ["https://uni.example/people/ada.smith", "Ada"]]);
    expect(l.files).toEqual([]);
    expect(l.unknown).toEqual([]);
  });

  it("never offers a program or a script, whichever name gives it away, and says which", () => {
    const l = read([["https://x.example/setup.exe", "Setup"], ["https://x.example/Viewer.dmg", ""], ["https://x.example/run.sh", ""], ["https://x.example/a.js", ""], ["https://x.example/prices.xlsm", "Prices"],
      ["https://x.example/report.pdf", "Report", "report.pdf.exe"], ["https://x.example/get?file=tool.bat", "Get"], ["https://x.example/evil.scr", "Report", "report.pdf"], ["https://x.example/ok.pdf", "Fine"]]);
    expect(names(l)).toEqual(["documents:ok.pdf"]);
    expect(l.programs).toEqual(["setup.exe", "Viewer.dmg", "run.sh", "a.js", "prices.xlsm", "report.pdf.exe", "tool.bat", "evil.scr"]);
    expect(leftOutLines(l)[0]).toBe("8 files that can run on your computer aren't listed: setup.exe, Viewer.dmg, run.sh and 5 more. To get one, open its link on the page.");
  });

  it("names a download whose kind cannot be told instead of offering it", () => {
    const l = read([["https://x.example/export/12", "Export", "export.qqq", "", "", 1], ["https://x.example/thing", "Get it", "", "", "", 1]]);
    expect(l.files).toEqual([]);
    expect(leftOutLines(l)).toEqual(["Mini can't tell what 2 links give, so they aren't listed: export.qqq, thing."]);
  });

  it("finds the name in the address, the link or its type", () => {
    const l = read([["https://x.example/get.php?id=4&file=Plan%20B.docx", ""], ["https://x.example/d/4", "Plan", "plan c.pdf", "", "", 1], ["https://x.example/d/5", "Leaflet", "", "application/pdf"], ["https://x.example/f/R%C3%A9sum%C3%A9.pdf", ""]]);
    expect(l.files.map((f) => [f.name, f.type, f.asks])).toEqual([["Plan B.docx", "Word", undefined], ["plan c.pdf", "PDF", "plan c.pdf"], ["5", "PDF", undefined], ["Résumé.pdf", "PDF", undefined]]);
  });

  it("cleans names and words: hidden characters, paths and markup are only text", () => {
    const l = read([["https://x.example/a.pdf", "  <b>Week</b>\n one\u202e ", "../../etc/week\u202e\u200b 1.pdf", "", "", 1]]);
    expect(l.files[0]).toMatchObject({ words: "<b>Week</b> one", asks: "week 1.pdf", name: "week 1.pdf" });
    expect(tidyName("..hidden.pdf")).toBe("hidden.pdf");
    expect(tidyName(`${"a".repeat(300)}.pdf`)).toHaveLength(FILE_LIMITS.name);
    expect(tidyName(`${"a".repeat(300)}.pdf`)).toMatch(/\.pdf$/);
    expect(tidyName('a<b>:"c|?*.pdf')).toBe("abc.pdf");
  });

  it("keeps larger pictures only, with their size", () => {
    const l = read([], [["https://x.example/icon.png", "", 32, 32], ["https://x.example/wide.png", "", 2000, 60], ["https://x.example/a.jpg", "Bay", 640, 480, 90_000], ["https://img.example/12345", "", 800, 600]]);
    expect(l.files.map((f) => [f.name, f.words, fileLine(f, 1000)])).toEqual([["a.jpg", "Bay", "a.jpg · JPEG · 640 × 480 · 90 KB"], ["12345", "", "Picture · 800 × 600"]]);
  });

  it("stops at a number of files and says how many more there are", () => {
    const l = read(Array.from({ length: FILE_LIMITS.files + 20 }, (_, i): Link => [`https://x.example/${i}.pdf`, `n${i}`]), [], { more: 4, later: 2 });
    expect(l.files).toHaveLength(FILE_LIMITS.files);
    expect(l.more).toBe(24);
    expect(leftOutLines(l)).toEqual(["The page has more than Mini lists at once. 24 aren't shown.", "2 pictures haven't loaded yet. Scroll the page to the end, then read it again."]);
  });

  it("answers nothing for an answer that is not one", () => {
    for (const raw of [null, "x", [], {}, { url: PAGE }, { url: PAGE, links: [], failed: true, pictures: [] }, { url: 1, links: [], pictures: [] }]) expect(readFiles(raw)).toBeNull();
    expect(read([null as unknown as Link, [1] as unknown as Link, ["https://x.example/a.pdf", { a: 1 } as unknown as string]]).files).toHaveLength(1);
  });
});

describe("words", () => {
  it("takes the size the page writes", () => {
    expect(sizeInWords("Reading list (PDF, 1.2 MB)")).toBe(1_200_000);
    expect(sizeInWords("fiche 340 Ko")).toBe(340_000);
    expect(sizeInWords("1,5 GB")).toBe(1_500_000_000);
    expect(sizeInWords("Model 3 MBA programme")).toBeUndefined();
    expect(sizeInWords("Week 12")).toBeUndefined();
    const l = read([["https://x.example/a.pdf", "PDF", "", "", "Pump 1 PDF 1.2 MB"]]);
    expect(l.files[0]).toMatchObject({ words: "", bytes: 1_200_000, about: true });
    expect(fileLine(l.files[0] as never, 1000)).toBe("PDF · about 1.2 MB");
  });
  it("knows link words that say nothing about the file", () => {
    for (const w of ["", "Download", "Click here", "download PDF (1.2 MB)", "PDF", "→", "View file »"]) expect(saysNothing(w), w).toBe(true);
    for (const w of ["Week 1", "Download the syllabus", "Pumpe 3"]) expect(saysNothing(w), w).toBe(false);
  });
  it("reads a name from a header and an address", () => {
    expect(nameInDisposition('attachment; filename="a b.pdf"')).toBe("a b.pdf");
    expect(nameInDisposition("attachment; filename=x.pdf; filename*=UTF-8''R%C3%A9sum%C3%A9.pdf")).toBe("Résumé.pdf");
    expect(nameInDisposition('attachment; filename="../../x.sh"')).toBe("x.sh");
    expect(nameInDisposition("inline")).toBe("");
    expect(nameInUrl(new URL("https://x.example/view.aspx?path=/docs/a.pdf"))).toBe("a.pdf");
    expect(isProgram("a.tar.gz")).toBe(false);
  });
});

describe("what the site answers", () => {
  const base = read([["https://uni.example/a.pdf", "A"], ["https://uni.example/b.pdf", "B (2 MB)"], ["https://uni.example/c.pdf", "C"], ["https://uni.example/d.pdf", "D"], ["https://uni.example/e.pdf", "E"]]);
  it("adds sizes, marks what is not there or is a page, and drops a program", () => {
    const got = readFacts({ done: true, rows: [[0, 200, "application/pdf", "1000", ""], [1, 200, "application/pdf", "2345678", 'inline; filename="Better.pdf"'], [2, 404, "text/html", "", ""], [3, 200, "text/html; charset=utf-8", "900", ""], [4, 200, "application/octet-stream", "1", 'attachment; filename="setup.exe"'], ["x"], null] });
    const l = withFacts(base, got?.facts ?? []);
    expect(l.files.map((f) => [f.name, f.bytes, f.trouble, f.checked, f.about])).toEqual([["a.pdf", 1000, undefined, true, undefined], ["Better.pdf", 2345678, undefined, true, undefined], ["c.pdf", undefined, "missing", undefined, undefined], ["d.pdf", undefined, "page", undefined, undefined]]);
    expect(l.programs).toEqual(["setup.exe"]);
    expect(base.files).toHaveLength(5);
  });
  it("takes a refusal to answer as no news", () => {
    expect(withFacts(base, [{ id: 0, status: 405, type: "text/html" }, { id: 1, status: 403, type: "" }]).files).toEqual(base.files);
    expect(readFacts("x")).toBeNull();
  });
});

describe("ticks", () => {
  const l = read(Array.from({ length: 120 }, (_, i): Link => [`https://x.example/${i}.pdf`, `n${i}`]), [["https://x.example/p.png", "P", 900, 900]]);
  it("starts with the files, not the pictures, up to the most one press saves", () => {
    expect(firstTicks(l.files).size).toBe(FILE_LIMITS.save);
    expect(firstTicks(l.files.filter((f) => f.kind === "pictures")).size).toBe(1);
    expect([...firstTicks(l.files.slice(118))]).toEqual([118, 119]);
  });
  it("ticks and unticks a kind in one press, never past the limit or a file that is not there", () => {
    const some = l.files.slice(0, 3).map((f, i) => (i === 1 ? { ...f, trouble: "missing" as const } : f));
    expect([...tickGroup(new Set([120]), some, true)]).toEqual([120, 0, 2]);
    expect([...tickGroup(new Set([120, 0, 2]), some, false)]).toEqual([120]);
    expect(tickGroup(new Set(), l.files, true).size).toBe(FILE_LIMITS.save);
  });
  it("says the total only as well as it is known", () => {
    const f = read([["https://x.example/a.pdf", "a 2 MB"], ["https://x.example/b.pdf", "b"]]).files;
    expect(totalLine(f, 1000)).toBe("2.0 MB or more");
    expect(totalLine(f.slice(0, 1), 1000)).toBe("About 2.0 MB");
    expect(totalLine(f.slice(1), 1000)).toBe("");
  });
});
