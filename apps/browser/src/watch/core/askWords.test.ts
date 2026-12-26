import { describe, expect, it } from "vitest";
import { WATCH_ASKS } from "../../test-support/watchAsks";
import { ASK_LANGUAGES, type AskPart } from "./askLanguages";
import { actIn, betterAsks, hintFor, type PageNow } from "./ask";
import { lineWith, priceMeant, ruleOf } from "./rule";
import type { Rule } from "./types";

/** A rule as the samples write it. */
function named(r: Rule): string {
  if (r.kind === "says") return `${r.not ? "gone" : "says"}: ${r.words}`;
  if (r.kind === "stock") return `stock${r.size ? ` ${r.size}` : ""}`;
  if (r.kind === "price") return r.any ? "moves" : r.by ? `drops ${r.by}%` : r.below !== undefined ? `under ${r.below}${r.u ? ` ${r.u}` : ""}` : "drops";
  return r.kind === "meaning" ? "reader" : r.kind;
}

describe("what a sentence comes to", () => {
  it.each(Object.entries(WATCH_ASKS))("%s", (_, samples) => {
    for (const s of samples) {
      const [want = "", ask = ""] = s.split(" | ");
      if (!want.startsWith("bare ")) expect(named(ruleOf(ask)), ask).toBe(want);
      else expect(ruleOf(ask).kind, ask).toBe("meaning");
      const meant = want.startsWith("bare under") ? priceMeant(ask) : undefined;
      if (meant !== undefined) expect(meant && `bare ${named(meant)}`, ask).toBe(want);
    }
  });
  it("reads quotes, digits and spaces as each country writes them", () => {
    const all: [string, string][] = [
      ["»Ausverkauft« verschwindet", "gone: Ausverkauft"], ["‹Complet› disparaît", "gone: Complet"], ["「在庫あり」", "says: 在庫あり"], ["when it doesn't say 'closed'", "gone: closed"],
      ["quand le prix passe sous 1 299,50 €", "under 1299.5 EUR"], ["wenn der Preis unter 1.299,50 € fällt", "under 1299.5 EUR"], ["कीमत ₹१,२९,००० से कम हो", "under 129000 INR"], ["দাম ৳১২,৫০০-এর নিচে নামলে", "under 12500 BDT"], ["قیمت ۴٬۵۰۰ سے کم ہو", "under 4500"],
    ];
    for (const [ask, want] of all) expect(named(ruleOf(ask)), ask).toBe(want);
  });
  it("takes no question for a wish, and no rise for a fall", () => {
    for (const ask of ["Was hat sich geändert?", "Wird der Preis fallen?", "¿Qué ha cambiado?", "O que mudou nesta página?", "Le prix baisse ?", "कीमत बढ़े तो बताओ", "wenn der Preis steigt", "wenn der Preis um 20 € fällt", "wenn die Seite sich nicht ändert", "wenn es ausverkauft ist"]) expect(ruleOf(ask).kind, ask).toBe("meaning");
  });
  it("leaves every sentence with a word it does not know to a reader", () => {
    for (const ask of ["wenn der blaue Stuhl verfügbar ist", "quand le vélo rouge est disponible", "नीली साइकिल स्टॉक में आए तो बताओ", "நீல சைக்கிள் கிடைத்தால் சொல்"]) expect(ruleOf(ask).kind, ask).toBe("meaning");
  });
});

it("gives no word two meanings", () => {
  for (const [lang, words] of Object.entries(ASK_LANGUAGES)) {
    const at = new Map<string, AskPart>();
    for (const part of Object.keys(words) as AskPart[]) for (const w of words[part].split("|").filter(Boolean)) {
      expect(at.has(w) ? `${lang}: ${w} is ${at.get(w)} and ${part}` : "").toBe("");
      at.set(w, part);
    }
  }
});

describe("the words on a page", () => {
  it("tells words apart that differ in a vowel sign", () => {
    expect(lineWith(["आज का काम"], "कम")).toBeNull();
    expect(lineWith(["கடை திறந்தது"], "கட")).toBeNull();
    expect(lineWith(["स्टॉक में है"], "स्टॉक में")).toBe("स्टॉक में है");
  });
  it("finds words written with other digits, dots and letter forms", () => {
    expect(lineWith(["प्लेटफॉर्म १२"], "प्लेटफॉर्म 12")).toBe("प्लेटफॉर्म १२");
    expect(lineWith(["बाज़ार बन्द"], "बाजार")).toBe("बाज़ार बन्द");
    expect(lineWith(["അവൻ വന്നു"], "അവന്‍")).toBe("അവൻ വന്നു");
    expect(lineWith(["Épuisé"], "epuise")).toBe("Épuisé");
  });
});

describe("the form, in other languages", () => {
  const shop: PageNow = { url: "https://shop.example/kettle", title: "Kettle", lines: ["Kettle", "₹1,999", "Add to cart"], extra: [] };
  it("says that it can't buy, and keeps what to look for", () => {
    expect(actIn("kaufe es, wenn der Preis unter 20 € fällt")).toEqual({ rest: "wenn der Preis unter 20 € fällt" });
    expect(actIn("कीमत 1000 से कम हो तो खरीद लो")).toEqual({ rest: "कीमत 1000 से कम हो" });
    expect(actIn("price 1000 se kam ho to order kar do")).toEqual({ rest: "price 1000 se kam ho" });
    for (const ask of ["wenn ich es kaufen kann", "जब खरीद सकूं", "cuando pueda comprarlo"]) expect(actIn(ask), ask).toBeNull();
  });
  it("offers a price for an amount alone, where something is sold", () => {
    expect(betterAsks("अगर 1500 से नीचे जाए तो बता देना", shop)[0]).toBe("When it costs ₹1,500 or less");
    expect(betterAsks("tell me when it drops below 1500", shop)[0]).toBe("When it costs ₹1,500 or less");
    expect(betterAsks("tell me when it drops below 20", { title: "Weather", lines: ["Paris", "24 degrees"], extra: [] })).toEqual(["When anything changes"]);
  });
  it("offers the page's own words in its language", () => {
    expect(hintFor("wenn es wieder Karten gibt", { title: "Konzert", lines: ["Das Konzert", "Ausverkauft"], extra: [] }).better[0]).toBe("When “Ausverkauft” is gone");
  });
});
