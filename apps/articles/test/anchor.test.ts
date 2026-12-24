// A passage is found again by its own words: in the same text, in one that changed a little, and not at all once it is gone.
import { describe, expect, it } from "vitest";
import { anchorOf, lettersOf, locate, type Anchor } from "../src/core/anchor";

const END = "\ufffc";
const mark = (text: string, words: string, nth = 0, max = 1200): Anchor => {
  let at = -1;
  for (let i = 0; i <= nth; i++) at = text.indexOf(words, at + 1);
  if (at < 0) throw new Error(`no "${words}"`);
  const a = anchorOf(lettersOf(text), at, at + words.length, max);
  if (!a) throw new Error("nothing to mark");
  return a;
};
const find = (text: string, a: Anchor) => { const p = locate(lettersOf(text), a); return p && { words: text.slice(p.from, p.to), at: p.from, same: p.same }; };

const TIDE = `The tide came in.${END}All four of them left, and by three they were home.${END}The tide came in.${END}Nobody saw it, because it was night.`;

describe("the same words twice", () => {
  it("finds the one that was marked, by what is around it", () => {
    for (const nth of [0, 1]) expect(find(TIDE, mark(TIDE, "The tide came in", nth))?.at).toBe(nth ? TIDE.lastIndexOf("The tide") : 0);
  });
  it("still does when text was added before both", () => {
    const later = `A note from the editor: this was written in October.${END}${TIDE}`;
    for (const nth of [0, 1]) expect(find(later, mark(TIDE, "The tide came in", nth))?.at).toBe(nth ? later.lastIndexOf("The tide") : later.indexOf("The tide"));
  });
  it("takes the nearest one when nothing around tells them apart", () => {
    const same = "ha ".repeat(60).trim();
    expect(find(same, mark(same, "ha", 30))?.at).toBe(90);
  });
});

describe("the text changed around it", () => {
  const a = mark(TIDE, "All four of them left, and by three they were home.");
  it("finds the words wherever they went", () => {
    expect(find("Entirely other words. All four of them left, and by three they were home. More.", a)).toMatchObject({ words: "All four of them left, and by three they were home.", same: true });
  });
  it("does not mind other white space, quotes, case or accents in two pieces", () => {
    expect(find("ALL four\n  of them\u00a0left, and by three they were home.", a)?.same).toBe(true);
    const b = mark("“It’s the café’s own rule,” she said.", "“It’s the café’s own rule,”");
    expect(find("She: \"It's the cafe\u0301's own rule,\" and left.", b)?.words).toBe("\"It's the cafe\u0301's own rule,\"");
  });
  it("finds it with a word changed, added or dropped, and marks whole words", () => {
    expect(find(TIDE.replace("by three", "by half past two"), a)).toMatchObject({ words: "All four of them left, and by half past two they were home.", same: false });
    expect(find(TIDE.replace("four of them left,", "of them left"), a)?.words).toBe("All of them left and by three they were home.");
    expect(find(TIDE.replace("All four", "Allfour").replace("home.", "homes!"), a)?.words).toMatch(/^Allfour of them .* homes!?$/);
  });
  it("finds it when a paragraph was cut in two, or two were joined", () => {
    const b = mark(TIDE, `were home.${END}The tide came in.${END}Nobody saw it`);
    expect(b.text).toBe("were home.\nThe tide came in.\nNobody saw it");
    expect(find(TIDE.replaceAll(END, " "), b)?.words).toBe("were home. The tide came in. Nobody saw it");
    expect(find(TIDE.replace("left, and", `left,${END}and`), a)?.same).toBe(true);
  });
});

describe("a passage that is gone", () => {
  it("is not marked somewhere else", () => {
    const a = mark(TIDE, "All four of them left, and by three they were home.");
    expect(find("A limpet is a cone, and it is stuck. For years I walked past them on the way to things that moved, and they were all there.", a)).toBeNull();
    expect(find("", a)).toBeNull();
    expect(find(END, a)).toBeNull();
  });
  it("a short one must be there as it was", () => {
    const a = mark(TIDE, "home");
    expect(find("They were house and hone.", a)).toBeNull();
    expect(find(TIDE.replace("four", "five"), mark(TIDE, "four"))).toBeNull();
  });
});

describe("other scripts", () => {
  const tamil = `காலையில் வானம் தெளிவாக இருந்தது. அதனால் குடையை வீட்டிலேயே வைத்துவிட்டுக் கிளம்பினேன்.${END}மாலையில் மழை வந்தது.`;
  const japanese = `雨の日は本棚を片づける。${END}窓の外は静かで、猫だけが起きている。雨の日は本を読む。`;
  it("Tamil", () => {
    const a = mark(tamil, "அதனால் குடையை வீட்டிலேயே வைத்துவிட்டுக் கிளம்பினேன்.");
    expect(find(`முன்னுரை.${END}${tamil}`, a)).toMatchObject({ words: a.text, same: true });
    expect(find(tamil.replace("வீட்டிலேயே", "வீட்டில்"), a)?.words).toBe("அதனால் குடையை வீட்டில் வைத்துவிட்டுக் கிளம்பினேன்.");
    expect(find("தவளைகளின் இரவு. மண் வாசனை வந்தது. மெதுவாக நடந்து வீட்டுக்கு வந்தேன்.", a)).toBeNull();
  });
  it("Japanese, which has no spaces to go by", () => {
    const second = mark(japanese, "雨の日は", 1);
    expect(find(`まえがき。${japanese}`, second)?.at).toBe(5 + japanese.lastIndexOf("雨の日は"));
    const a = mark(japanese, "窓の外は静かで、猫だけが起きている。");
    expect(find(japanese.replace("静かで", "とても静かで"), a)?.words).toBe("窓の外はとても静かで、猫だけが起きている。");
  });
  it("letters outside the first plane keep their places", () => {
    const text = "😀 Two of them 😀 and 𝒙 left.";
    expect(find(`x 😀😀 ${text}`, mark(text, "them 😀 and 𝒙"))?.words).toBe("them 😀 and 𝒙");
  });
});

describe("what is kept", () => {
  it("is the words without the space around them", () => {
    expect(mark("a   b \n c  ", "   b \n c  ").text).toBe("b c");
    expect(anchorOf(lettersOf(`one ${END} \n two`), 3, 7, 100)).toBeNull();
  });
  it("is cut at a word when it is too long, and still found", () => {
    const long = "The tide came in and all four of them left. ".repeat(60), a = anchorOf(lettersOf(long), 0, long.length, 200);
    expect(a?.cut).toBe(true);
    expect(a?.text.length).toBeLessThanOrEqual(200);
    expect(long.startsWith(`${a?.text} `)).toBe(true);
    expect(a && find(long, a)?.at).toBe(0);
  });
  it("is found quickly in a long article, also when it is gone", () => {
    const page = lettersOf(Array.from({ length: 9000 }, (_, i) => `Line ${i} says that the water rose a little and fell again.`).join(END));
    const gone = lettersOf("An entirely different thought about bread, flour and the patience of people who are busy until Thursday. ".repeat(10));
    const a = anchorOf(gone, 0, 1000, 1200), at = performance.now();
    for (let i = 0; i < 20; i++) expect(a && locate(page, a)).toBeNull();
    expect(performance.now() - at).toBeLessThan(6000);
  });
});
