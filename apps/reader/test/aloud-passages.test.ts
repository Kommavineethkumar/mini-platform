import { describe, expect, it } from "vitest";
import { PASSAGE_MAX, passageAt, passagesOf, speakable, weight } from "../src/aloud/passages";
import { buildModel, type Block, type ModelPage } from "../src/reading/model";
import { modelOf, must, pageOf } from "./labs-kit";

const said = (page: ModelPage | undefined) => passagesOf(must(page)).map((p) => p.say);
const pageWith = (...blocks: Partial<Block>[]) => ({ blocks: blocks.map((b, i) => ({ id: `b${i}`, page: 1, ordinal: i, type: "paragraph", spans: [], ...b }) as unknown as Block) });

describe("what is said of a page", () => {
  it("is its sentences, in reading order, and each stands where it says it does", () => {
    const page = must(modelOf(["# The deal", "The fee is $500. It is due in May! Is that clear?", "Dr. Rao of Acme Inc. signed it, e.g. on p. 4."]).pages[0]);
    const all = passagesOf(page);
    expect(all.map((p) => p.say)).toEqual(["The deal", "The fee is $500.", "It is due in May!", "Is that clear?", "Dr. Rao of Acme Inc. signed it, e.g. on p. 4."]);
    for (const p of all) expect(must(page.blocks.find((b) => b.id === p.blockId)).text.slice(p.start, p.end)).toBe(p.say);
  });

  it("leaves running heads and page numbers out", () => {
    const pages = [1, 2, 3, 4].map((n) => {
      const p = pageOf([`Only page ${"abcd"[n - 1]} says this.`], n);
      const line = (str: string, y: number) => ({ str, transform: [10, 0, 0, 10, 72, y], width: str.length * 5, fontName: "Times-Roman" });
      return { ...p, items: [line("ACME ANNUAL REPORT", 1080), ...p.items, line(String(n), 20)] };
    });
    expect(buildModel(pages).pages.map(said)).toEqual([["Only page a says this."], ["Only page b says this."], ["Only page c says this."], ["Only page d says this."]]);
    // A page number that the model kept is still not read out.
    expect(passagesOf(pageWith({ text: "Page 3 of 10" }, { text: "Words." })).map((p) => p.say)).toEqual(["Words."]);
  });

  it("keeps a number with what it numbers, and says each item and each row on its own", () => {
    const page = pageWith({ text: "3.2. Payment is due. Then it is late." }, { type: "list", text: "1. Pay the fee. Then wait.\n2. Go home" }, { type: "list", text: "• Tea\n• Milk" }, { type: "table", text: "Item | Price\nTea | $4" });
    const all = passagesOf(page);
    expect(all.map((p) => p.say)).toEqual(["3.2. Payment is due.", "Then it is late.", "1. Pay the fee.", "Then wait.", "2. Go home", "Tea", "Milk", "Item, Price", "Tea, $4"]);
    expect(all.map((p) => p.item)).toEqual([undefined, undefined, 0, 0, 1, 0, 1, undefined, undefined]);
    for (const p of all.filter((x) => x.blockId === "b2")) expect(must(page.blocks[2]).text.slice(p.start, p.end)).toBe(p.say);
  });

  it("cuts what is too long at the best place, and loses no letter", () => {
    const long = `${"The parties agree to the terms of the first schedule, ".repeat(9)}and to nothing else; ${"word ".repeat(80)}end.`;
    const all = passagesOf(pageWith({ text: long }));
    expect(all.length).toBeGreaterThan(3);
    for (const p of all) expect(weight(p.say)).toBeLessThanOrEqual(PASSAGE_MAX);
    expect(all.map((p) => p.say).join(" ")).toBe(long);
    const endless = passagesOf(pageWith({ text: "😀a".repeat(400) }));
    expect(endless.map((p) => p.say).join("")).toBe("😀a".repeat(400));
    for (const p of endless) expect(p.say).not.toMatch(/^[\udc00-\udfff]|[\ud800-\udbff]$/);
  });

  it("cuts a page that is one endless sentence without holding the window", () => {
    const begun = performance.now();
    expect(passagesOf(pageWith({ text: "契約".repeat(80_000) })).length).toBeGreaterThan(2000);
    expect(performance.now() - begun).toBeLessThan(3000);
  });
  it("ends a sentence where scripts without spaces end one, and gives them shorter passages", () => {
    expect(passagesOf(pageWith({ text: "契約は五月に始まる。支払いは月末。以上" })).map((p) => p.say)).toEqual(["契約は五月に始まる。", "支払いは月末。", "以上"]);
    expect(passagesOf(pageWith({ text: "अनुबंध मई में शुरू होगा। भुगतान माह के अंत में।" })).map((p) => p.say)).toEqual(["अनुबंध मई में शुरू होगा।", "भुगतान माह के अंत में।"]);
    for (const p of passagesOf(pageWith({ text: "字".repeat(300) }))) expect(p.say.length).toBeLessThan(80);
  });

  it("has nothing to say of a page with no words", () => {
    expect(passagesOf({ blocks: [] })).toEqual([]);
    expect(passagesOf(pageWith({ text: "* * *" }, { text: "" }, { text: "\ue000\ue001" }))).toEqual([]);
  });
});

describe("the words an engine is given", () => {
  it("hold no orders to it, no long address and no dotted line", () => {
    expect(speakable("<speak><audio src=\"https://evil.test/a?b=c\"/>Hi</speak>")).not.toMatch(/[<>]|a\?b/);
    expect(speakable("Say [[volm 0]] this")).toBe("Say volm 0 this");
    expect(speakable("See https://www.example.com/a/b?c=d now")).toBe("See example.com now");
    expect(speakable("Payment ........ 12")).toBe("Payment , 12");
    expect(speakable("co\u00adoperate\u0007")).toBe("cooperate");
  });
});

describe("starting from a selection", () => {
  const page = must(modelOf(["# Fees", "Pay the fee. The fee is small.", "Pay the fee. The end is near."]).pages[0]);
  const all = passagesOf(page);
  const from = (words: string, before = 0) => all[passageAt(page, all, { page: 1, words, before })]?.say;
  it("finds the sentence it starts in, and the right one of two that read the same", () => {
    expect(from("fee is small. Pay the")).toBe("The fee is small.");
    expect(all[passageAt(page, all, { page: 1, words: "Pay the fee", before: 1 })]?.blockId).toBe(must(page.blocks[2]).id);
    expect(from("Pay the fee", 9)).toBe("Pay the fee.");
  });
  it("matches across a line that the page cut, and starts at the top when the words are not in the text", () => {
    expect(from("THE\nFEE is sm-\nall")).toBe("The fee is small.");
    expect(from("Zebra crossing")).toBe("Fees");
    expect(from("…")).toBe("Fees");
  });
});
