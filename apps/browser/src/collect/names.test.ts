import { describe, expect, it } from "vitest";
import { apart, cleanName, extOfType, fileNameOf, folderName, fromAddress, linkWords, losesOrder, numberedName, saysNothing, sizeIn, wordsOfLeaf } from "./names";

describe("a name anybody can keep", () => {
  it("never leads anywhere, hides anything or turns text around", () => {
    expect(cleanName("../../etc/passwd")).toBe("etc-passwd");
    expect(cleanName("..\\..\\Windows\\system32")).toBe("Windows-system32");
    expect(cleanName("C:\\Users\\me")).toBe("C-Users-me");
    expect(cleanName("invoice\u202Efdp.exe")).toBe("invoicefdp.exe");
    expect(cleanName("pay\u200Broll\u0000\u0007")).toBe("payroll");
    expect(cleanName("a<b>c\"d|e?f*g")).toBe("a b c d e f g");
    expect(cleanName(".hidden")).toBe("hidden");
    expect(cleanName(" . ")).toBe("");
    for (const x of ["../a", "a/b", "a\\b", "\u202Ea", "...", "con"]) expect(cleanName(x)).not.toMatch(/[/\\\u202e]|^\.|^con$/i);
  });
  it("reads well, and is cut at a word, never inside a character", () => {
    expect(cleanName("Week 1: Tides and shores")).toBe("Week 1 - Tides and shores");
    expect(cleanName("Autumn/Winter 2026")).toBe("Autumn-Winter 2026");
    expect(cleanName("CON")).toBe("CON file");
    expect(cleanName("lpt1.old")).toBe("lpt1.old file");
    const long = cleanName("a very long name about shore birds ".repeat(20));
    expect([...long].length).toBeLessThanOrEqual(90);
    expect(long).toMatch(/\w$/);
    const wide = cleanName("👩‍🌾".repeat(80));
    expect(new TextEncoder().encode(wide).length).toBeLessThanOrEqual(200);
    expect(wide).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/);
  });
  it("the ending is what the file is, whatever its words say", () => {
    expect(fileNameOf("holiday.exe", "pdf")).toBe("holiday.exe.pdf");
    expect(fileNameOf("", "")).toBe("File");
  });
});

it("what kind of file an address names", () => {
  expect(fromAddress("https://a.example/x/Week%201.PDF?v=2#page=3")).toEqual({ leaf: "Week 1.PDF", ext: "pdf" });
  expect(fromAddress("https://a.example/get.php?file=notes%2Fweek1.docx").ext).toBe("docx");
  expect(fromAddress("https://a.example/about.html").ext).toBe("");
  expect(fromAddress("https://a.example/%E0%A4%A").ext).toBe("");
  expect(fromAddress("not an address").leaf).toBe("");
  expect(extOfType("application/pdf; charset=binary")).toBe("pdf");
  expect(wordsOfLeaf("salt_marshes-v2.pdf")).toBe("salt marshes v2");
});

describe("a link's words", () => {
  it("lose the size, the kind and the pressing", () => {
    expect(linkWords("Week 1: Tides and shores (PDF, 0.1 MB)")).toBe("Week 1: Tides and shores");
    expect(linkWords("Price list 2026 [xlsx]")).toBe("Price list 2026");
    expect(linkWords("Price list, PDF 1.2 MB")).toBe("Price list");
    expect(linkWords("Download the course handbook")).toBe("Course handbook");
    expect(linkWords("Week 3 slides")).toBe("Week 3 slides");
    expect(linkWords("w01_final.pdf")).toBe("w01 final");
  });
  it("say nothing when they only say what to press", () => {
    for (const x of ["Download", "Click here", "PDF", "↓", "Add to calendar", "Download PDF (2)", "Herunterladen", "Télécharger", "3", "", "  "]) expect([x, saysNothing(x), linkWords(x)]).toEqual([x, true, ""]);
    for (const x of ["Week 1", "2024", "Notes", "日本語の資料"]) expect([x, saysNothing(x)]).toEqual([x, false]);
  });
  it("may say how large the file is", () => {
    expect(sizeIn("Handbook (PDF, 2.4 MB)")).toBe(2_400_000);
    expect(sizeIn("Handbuch 1,5 MB")).toBe(1_500_000);
    expect(sizeIn("Week 12")).toBeUndefined();
  });
});

it("a folder is called what the page is, without the site's name", () => {
  expect(folderName({ title: "Harbour fair 2026 | Fernhill College", head: "", host: "www.fernhill.example" })).toBe("Harbour fair 2026");
  expect(folderName({ title: "x", head: "Coastal Ecology 204", host: "h" })).toBe("Coastal Ecology 204");
  expect(folderName({ title: "Prices - Acme", head: "Welcome", host: "h" })).toBe("Prices");
  expect(folderName({ title: "", head: "", host: "www.fernhill.example" })).toBe("fernhill.example");
  expect(folderName({ title: "../..", head: "", host: "" })).toBe("Saved files");
});

it("names apart, in order, and told to number only when the order would be lost", () => {
  expect(apart(["a.pdf", "A.pdf", "a.pdf", "b"], ["B"])).toEqual(["a.pdf", "A 2.pdf", "a 3.pdf", "b 2"]);
  expect(numberedName("x.jpg", 3, 12)).toBe("03 x.jpg");
  expect(numberedName("x.jpg", 3, 120)).toBe("003 x.jpg");
  expect(losesOrder(["Week 1", "Week 2", "Week 10"])).toBe(false);
  expect(losesOrder(["The market", "At the stall"])).toBe(true);
});
