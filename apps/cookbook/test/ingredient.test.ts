import { describe, expect, it } from "vitest";
import { addUp, amountText, NUMBER, readNumber, readUnit, scaleAmount } from "../src/amount";
import { foodKey } from "../src/food";
import { hasUnread, type Ingredient, readAmount, readIngredient, scaleIngredient } from "../src/ingredient";

/** "amount | unit | size | item | note", with a dash for what is not there. */
const short = (i: Ingredient): string => [i.amount ? [i.amount.min, i.amount.max].filter((n) => n !== undefined).map((n) => Math.round(n * 1000) / 1000).join("-") : "-", i.unit ?? "-", i.size ?? "-", i.item, i.note ?? "-"].join(" | ");
const reads = (lines: Record<string, string>): void => { for (const [line, want] of Object.entries(lines)) { const i = readIngredient(line); expect(short(i), line).toBe(want); } };
const times = (line: string, by: number): string => scaleIngredient(readIngredient(line), by).text;

describe("reading an ingredient", () => {
  it("knows an amount, a unit, the thing and a note", () => reads({
    "2 1/2 cups flour": "2.5 | cup | - | flour | -",
    "½ tsp salt": "0.5 | tsp | - | salt | -",
    "200 g paneer, cubed": "200 | g | - | paneer | cubed",
    "200g paneer": "200 | g | - | paneer | -",
    "3 Tbsp. oil": "3 | tbsp | - | oil | -",
    "3 T oil": "3 | tbsp | - | oil | -",
    "1 t salt": "1 | tsp | - | salt | -",
    "1L stock": "1 | l | - | stock | -",
    "4 fl oz cream": "4 | floz | - | cream | -",
    "2 pounds beef": "2 | lb | - | beef | -",
    "1 cup of hot water": "1 | cup | - | hot water | -",
    "salt to taste": "- | - | - | salt | to taste",
    "Salt – to taste": "- | - | - | Salt | to taste",
    "oil for deep frying": "- | - | - | oil | for deep frying",
    "Butter or ghee, for frying": "- | - | - | Butter or ghee | for frying",
    "2 tablespoons olive oil, plus more for drizzling": "2 | tbsp | - | olive oil | plus more for drizzling",
    "sea salt": "- | - | - | sea salt | -",
  }));
  it("knows every way a number is written", () => reads({
    "2½ cups rice": "2.5 | cup | - | rice | -", "2 ½ cups rice": "2.5 | cup | - | rice | -", "1-1/2 cups sugar": "1.5 | cup | - | sugar | -", "1 and 1/2 cups sugar": "1.5 | cup | - | sugar | -",
    "3⁄4 cup sugar": "0.75 | cup | - | sugar | -", "1,5 kg potatoes": "1.5 | kg | - | potatoes | -", "1,000 g flour": "1000 | g | - | flour | -", "1.5kg chicken": "1.5 | kg | - | chicken | -",
    "an onion, finely chopped": "1 | - | - | onion | finely chopped", "half a lemon": "0.5 | - | - | lemon | -", "two onions": "2 | - | - | onions | -", "1 dozen eggs": "12 | - | - | eggs | -", "a couple of bay leaves": "2 | - | - | bay leaves | -",
    "about 300 g spinach": "300 | g | - | spinach | -",
  }));
  it("knows a decimal comma after nothing, and the points between thousands of grams", () => reads({
    "0,125 l Milch": "0.125 | l | - | Milch | -", "0,250 kg flour": "0.25 | kg | - | flour | -", "1.000 g Kartoffeln": "1000 | g | - | Kartoffeln | -", "1.500 ml water": "1500 | ml | - | water | -",
    "1.250 kg flour": "1.25 | kg | - | flour | -", "1.500-2.000 g potatoes": "1500-2000 | g | - | potatoes | -", "1,500 ml water": "1500 | ml | - | water | -", "0.125 g saffron": "0.125 | g | - | saffron | -",
  }));
  it("knows ranges", () => reads({
    "2-3 cloves garlic": "2-3 | clove | - | garlic | -", "1–2 tsp chilli flakes": "1-2 | tsp | - | chilli flakes | -", "1 to 2 green chillies, slit": "1-2 | - | - | green chillies | slit", "1 or 2 carrots": "1-2 | - | - | carrots | -", "½-1 cup milk": "0.5-1 | cup | - | milk | -",
  }));
  it("tells what is counted from what one of them holds", () => reads({
    "1 (400 g) tin tomatoes": "1 | tin | 400 g | tomatoes | -", "2 x 400g tins chopped tomatoes": "2 | tin | 400 g | chopped tomatoes | -", "400g tin of tomatoes": "1 | tin | 400 g | tomatoes | -", "1 tin (400g) coconut milk": "1 | tin | 400 g | coconut milk | -",
    "2 x 200 g salmon fillets": "2 | - | 200 g | salmon fillets | -", "1 (2-inch) piece ginger": "1 | piece | 2 inches | ginger | -", "2 inch piece of ginger, grated": "1 | piece | 2 inches | ginger | grated",
  }));
  it("takes one of two measures of the same thing", () => reads({
    "200g/7oz butter, softened": "200 | g | - | butter | softened", "1 cup (250 ml) stock": "1 | cup | - | stock | -", "2 cups all-purpose flour (about 250 g)": "2 | cup | - | all-purpose flour | -", "1 cup plus 2 tbsp flour": "1.125 | cup | - | flour | -",
  }));
  it("takes pounds and ounces written one after the other as one amount", () => {
    reads({
      "1 lb 2 oz beef mince": "18 | oz | - | beef mince | -", "1lb 4oz potatoes, peeled": "1.25 | lb | - | potatoes | peeled", "1 kg 200 g flour": "1.2 | kg | - | flour | -", "1 lb. 8 oz. stewing steak": "1.5 | lb | - | stewing steak | -",
      "1kg/2lb 4oz potatoes": "1 | kg | - | potatoes | -", "550g/1lb 4oz mince": "550 | g | - | mince | -", "2lb 4oz/1kg potatoes": "2.25 | lb | - | potatoes | -", "500 g/1 lb 2 oz carrots, sliced": "500 | g | - | carrots | sliced",
    });
    expect(times("1 lb 2 oz beef mince", 2)).toBe("2¼ lb beef mince");
    expect(times("1kg/2lb 4oz potatoes", 2)).toBe("2 kg potatoes");
  });
  it("tells tins with their size written before them, without brackets", () => {
    reads({ "1 14-oz can chopped tomatoes": "1 | can | 14 oz | chopped tomatoes | -", "2 14.5-ounce cans black beans, drained": "2 | can | 14½ oz | black beans | drained", "3 400g tins chickpeas": "3 | tin | 400 g | chickpeas | -", "2 x 14.5-ounce cans tomatoes": "2 | can | 14½ oz | tomatoes | -" });
    expect(times("1 14-oz can chopped tomatoes", 2)).toBe("2 cans (14 oz) chopped tomatoes");
  });
  it("finds an amount at the end of the line", () => reads({
    "Onion – 2 medium, chopped": "2 | - | - | Onion | medium, chopped", "Paneer: 200 g": "200 | g | - | Paneer | -", "flour 200 g": "200 | g | - | flour | -", "Paneer (200 g)": "200 | g | - | Paneer | -", "Eggs x2": "2 | - | - | Eggs | -",
    "all-purpose flour - 2 cups": "2 | cup | - | all-purpose flour | -", "Fresh coriander - a handful": "1 | handful | - | Fresh coriander | -", "काली मिर्च 1 tsp": "1 | tsp | - | काली मिर्च | -",
  }));
  it("looks past sizes, adjectives and which part is used", () => reads({
    "2 large eggs": "2 | - | - | large eggs | -", "1 small bunch coriander, chopped": "1 | bunch | - | coriander | small, chopped", "2 heaped tbsp gram flour": "2 | tbsp | - | gram flour | heaped",
    "500 g boneless, skinless chicken thighs, cut into pieces": "500 | g | - | boneless, skinless chicken thighs | cut into pieces", "juice of 1 lemon": "1 | - | - | lemon | juice", "zest and juice of 2 limes": "2 | - | - | limes | zest and juice",
    "3 garlic cloves, crushed": "3 | clove | - | garlic | crushed", "3 cloves": "3 | - | - | cloves | -", "a few sprigs of thyme": "- | - | - | thyme | a few sprigs", "1 egg (optional)": "1 | - | - | egg | optional", "500 g 00 flour": "500 | g | - | 00 flour | -",
  }));
  it("keeps what it does not understand exactly as it was written", () => {
    for (const line of ["1 egg + 1 yolk", "2 eggs and 1 egg yolk", "1/0 cups flour", "0 onions", "200 g", "2% milk", "7-Up", "3-bean mix", "For 4 people 2 eggs", "one-pot pasta", "???", "999999999 g salt", "1 1", "½", "- "]) {
      const i = readIngredient(line);
      expect(i.text, line).toBe(line.trim() === "-" ? "-" : line);
      expect(i.item, line).toBe(i.text);
      expect(i.amount, line).toBeUndefined();
      expect(scaleIngredient(i, 2).text, line).toBe(i.text);
    }
    expect(hasUnread(readIngredient("1 egg + 1 yolk"))).toBe(true);
    expect(hasUnread(readIngredient("salt to taste"))).toBe(false);
    expect(hasUnread(readIngredient("2 eggs"))).toBe(false);
  });
  it("always keeps the person's own line, only without its bullet", () => {
    for (const line of ["2 1/2 cups flour", "Onion – 2 medium, chopped", "1 (400 g) tin tomatoes", "  2   eggs  "]) expect(readIngredient(line).text).toBe(line.replace(/\s+/g, " ").trim());
    for (const line of ["- 2 eggs", "• 2 eggs", "* 2 eggs", "[ ] 2 eggs", "[x] 2 eggs", "▢ 2 eggs", "**2 eggs**", "\u00a02\u00a0eggs"]) expect(readIngredient(line).text, line).toBe("2 eggs");
  });
  it("knows a heading between ingredients", () => {
    expect(readIngredient("For the sauce:")).toEqual({ text: "For the sauce", head: true, item: "" });
    expect(readIngredient("For the dressing").head).toBe(true);
    expect(readIngredient("Paneer: 200 g").head).toBeUndefined();
  });
  it("survives odd text and stays quick on long lines", () => {
    for (const line of ["", " ", ",", "(", "()", "((2 g))", "- - -", "1 / ", "x 2", "🍅 2", "2 🍅", `${"1 ".repeat(200)}g`, `${"a, ".repeat(200)}`, `${"for frying ".repeat(60)}`, "(".repeat(300), "1-".repeat(150)]) expect(typeof readIngredient(line).item, line.slice(0, 20)).toBe("string");
    const start = performance.now();
    for (let i = 0; i < 300; i++) { readIngredient(`${"onion - ".repeat(40)}${i}`); readIngredient(`2 ${"very ".repeat(60)}ripe tomatoes, ${"cut ".repeat(20)}`); }
    expect(performance.now() - start).toBeLessThan(1500);
  });
});

describe("for more or fewer people", () => {
  it("gives numbers a kitchen can use", () => {
    expect(times("2 1/2 cups flour", 2)).toBe("5 cups flour");
    expect(times("1 cup sugar", 1 / 3)).toBe("⅓ cup sugar");
    expect(times("1 cup sugar", 3 / 4)).toBe("¾ cup sugar");
    expect(times("3 cups milk", 1 / 2)).toBe("1½ cups milk");
    expect(times("1/3 cup oil", 1 / 2)).toBe("2⅔ tbsp oil");
    expect(times("½ tsp salt", 1 / 2)).toBe("¼ tsp salt");
    expect(times("½ tsp salt", 1 / 8)).toBe("⅛ tsp salt");
    expect(times("4 tbsp ghee", 2)).toBe("½ cup ghee");
    expect(times("1 tsp cumin", 3)).toBe("1 tbsp cumin");
    expect(times("3/4 cup sugar", 1.5)).toBe("1⅛ cups sugar");
  });
  it("rounds grams and millilitres sensibly, and turns to kilos and litres", () => {
    expect(times("200 g paneer, cubed", 1.5)).toBe("300 g paneer, cubed");
    expect(times("250 g flour", 1 / 3)).toBe("85 g flour");
    expect(times("7 g yeast", 1 / 2)).toBe("3.5 g yeast");
    expect(times("500 g flour", 2.5)).toBe("1.25 kg flour");
    expect(times("1 kg potatoes", 1 / 4)).toBe("250 g potatoes");
    expect(times("300 ml milk", 4)).toBe("1.2 l milk");
    expect(times("1 dl milk", 2)).toBe("2 dl milk");
    // Half decilitres are on a jug, a quarter of one is not.
    expect([times("1 dl milk", 0.25), times("3 dl milk", 0.25), times("3 dl milk", 0.5), times("2 cl rum", 0.1)]).toEqual(["25 ml milk", "75 ml milk", "1.5 dl milk", "2 ml rum"]);
    expect([times("1 egg white", 3), times("2 egg yolks, beaten", 0.5)]).toEqual(["3 egg whites", "1 egg yolk, beaten"]);
    expect(times("1 lb beef", 1 / 2)).toBe("½ lb beef");
    expect(times("8 oz pasta", 2)).toBe("1 lb pasta");
  });
  it("says one and many", () => {
    expect(times("1 onion, chopped", 2)).toBe("2 onions, chopped");
    expect(times("4 eggs", 1 / 4)).toBe("1 egg");
    expect(times("1 potato", 3)).toBe("3 potatoes");
    expect(times("2 bay leaves", 1 / 2)).toBe("1 bay leaf");
    expect(times("1 clove garlic", 4)).toBe("4 cloves garlic");
    expect(times("1 (400 g) tin tomatoes", 2)).toBe("2 tins (400 g) tomatoes");
    expect(times("Onion – 2, chopped", 2)).toBe("4 onions, chopped");
    expect(times("1 cebolla", 2)).toBe("2 cebolla");
    expect(times("2-3 cloves garlic", 2)).toBe("4–6 cloves garlic");
  });
  it("leaves the line as written for as many people, and lines without an amount for any number", () => {
    expect(times("2 1/2 cups flour", 1)).toBe("2 1/2 cups flour");
    expect(times("salt to taste", 5)).toBe("salt to taste");
    expect(times("For the sauce:", 5)).toBe("For the sauce");
  });
  it("says many pinches in teaspoons", () => {
    expect(times("1 pinch salt", 4)).toBe("4 pinches salt");
    expect(times("1 pinch salt", 12)).toBe("¾ tsp salt");
    expect(times("2 pinches salt", 24)).toBe("1 tbsp salt");
    expect(times("9 pinches salt", 1 / 3)).toBe("3 pinches salt");
  });
  it("is never far off", () => {
    for (const unit of ["cup", "tbsp", "tsp", "g", "ml", "oz"] as const) for (const by of [0.25, 1 / 3, 0.5, 0.75, 1.25, 1.5, 2, 3, 5, 12]) for (const n of [1, 1.5, 2, 3, 10, 100]) {
      const r = scaleAmount({ min: n }, unit, by), base = (x: number, u: typeof r.unit): number => x * ({ cup: 48, tbsp: 3, tsp: 1, kg: 1000, l: 1000, lb: 16 } as Record<string, number>)[u ?? ""] || x;
      const asked = base(n * by, unit), got = base(r.amount.min, r.unit);
      // Less than a gram or a millilitre is weighed by no kitchen scale.
      if ((unit === "g" || unit === "ml") && asked < 1) continue;
      expect(Math.abs(got - asked) / asked, `${n} ${unit} × ${by} gave ${r.amount.min} ${r.unit}`).toBeLessThan(0.21);
    }
  });
});

describe("amounts", () => {
  it("adds units of one family, and never says less than is needed", () => {
    expect(addUp([{ n: 200, unit: "g" }, { n: 0.5, unit: "kg" }])).toEqual({ n: 700, unit: "g" });
    expect(addUp([{ n: 800, unit: "g" }, { n: 0.455, unit: "kg" }])).toEqual({ n: 1.26, unit: "kg" });
    expect(addUp([{ n: 454, unit: "g" }])).toEqual({ n: 454, unit: "g" });
    expect(addUp([{ n: 1.5 }, { n: 1 }])).toEqual({ n: 3 });
    expect(addUp([{ n: 0.5, unit: "tin" }, { n: 1, unit: "can" }])).toEqual({ n: 2, unit: "tin" });
    expect(addUp([{ n: 1, unit: "cup" }, { n: 1 / 2, unit: "cup" }])).toEqual({ n: 1.5, unit: "cup" });
    expect(addUp([{ n: 2, unit: "tsp" }, { n: 1, unit: "tbsp" }, { n: 1, unit: "tsp" }])).toEqual({ n: 2, unit: "tbsp" });
  });
  it("reads as people write", () => {
    expect(amountText({ min: 2.5 }, "cup")).toBe("2½ cups");
    expect(amountText({ min: 1.5 }, "kg")).toBe("1.5 kg");
    expect(amountText({ min: 0.5 }, "cup")).toBe("½ cup");
    expect(amountText({ min: 2, max: 3 })).toBe("2–3");
    expect(amountText({ min: 1 }, "tin", "400 g")).toBe("1 tin (400 g)");
  });
  it("reads an amount typed by itself", () => {
    expect(readAmount("500 g")).toEqual({ n: 500, unit: "g" });
    expect(readAmount("5")).toEqual({ n: 5 });
    expect(readAmount("2 tins")).toEqual({ n: 2, unit: "tin" });
    expect(readAmount("2-3")).toEqual({ n: 3 });
    expect(readAmount("a big bag")).toBeNull();
    expect(readAmount("")).toBeNull();
  });
  it("reads how British recipes write a lemon, and one of what nobody counts", () => {
    reads({ "zest and juice 1 lemon": "1 | - | - | lemon | zest and juice", "juice ½ lime": "0.5 | - | - | lime | juice", "1/2 a lemon": "0.5 | - | - | lemon | -", "Pinch of salt": "1 | pinch | - | salt | -", "large handful spinach, chopped": "1 | handful | - | spinach | large, chopped",
      "small bunch of dill": "1 | bunch | - | dill | small", "5 leaves basil": "5 | leaf | - | basil | -", "2 bay leaves": "2 | - | - | bay leaves | -", "juice": "- | - | - | juice | -" });
    expect([times("Pinch of salt", 3), times("5 leaves basil", 2), readIngredient("Pinch of salt").text]).toEqual(["3 pinches salt", "10 leaves basil", "Pinch of salt"]);
  });
  it("reads the size of a tin wherever it stands", () => reads({ "2 cans (15 oz each) black beans": "2 | can | 15 oz | black beans | -", "one 14-ounce can coconut milk": "1 | can | 14 oz | coconut milk | -", "2 14-oz cans tomatoes": "2 | can | 14 oz | tomatoes | -" }));
  it("leaves out the same amount said again in fluid ounces, and knows the German spoons", () => {
    reads({ "100 ml/3½ fl oz milk": "100 | ml | - | milk | -", "150ml/5 fluid ounces double cream": "150 | ml | - | double cream | -", "2 EL Öl": "2 | tbsp | - | Öl | -", "1 TL Salz": "1 | tsp | - | Salz | -" });
    expect(times("100 ml/3½ fl oz milk", 2)).toBe("200 ml milk");
  });
  it("knows numbers and units by all their names", () => {
    const whole = new RegExp(`^${NUMBER}$`);
    for (const [t, n] of [["1", 1], ["1/4", 0.25], ["2 3/4", 2.75], ["⅛", 0.125], ["10½", 10.5], ["12,500", 12500], ["0.5", 0.5]] as const) { expect(whole.test(t), t).toBe(true); expect(readNumber(t), t).toBeCloseTo(n); }
    for (const t of ["0", "1/0", "1.2.3", "9999999", "-3"]) expect(readNumber(t), t).toBeNull();
    for (const [t, u] of [["Tablespoons", "tbsp"], ["TSP", "tsp"], ["gms", "g"], ["Litre", "l"], ["pkt.", "packet"], ["cans", "can"], ["pinches", "pinch"]] as const) expect(readUnit(t), t).toBe(u);
    expect(readUnit("onion")).toBeNull();
    expect(readUnit("constructor")).toBeNull();
  });
});

describe("one thing with two names", () => {
  it("is one line, whichever recipe it came from", () => {
    for (const [a, b] of [["2 eggplants", "1 aubergine"], ["scallions", "4 spring onions"], ["1 zucchini", "2 courgettes"], ["200 g shrimp", "prawns"], ["1 tsp cumin powder", "1 tsp ground cumin"], ["garlic cloves", "2 cloves garlic"], ["fresh coriander leaves", "1 bunch cilantro"]] as const) expect(foodKey(readIngredient(a).item), a).toBe(foodKey(readIngredient(b).item));
  });
  it("keeps apart what is not the same thing", () => {
    for (const [a, b] of [["coriander seeds", "coriander"], ["ground coriander", "cilantro"], ["red onion", "onion"], ["chilli powder", "chilli"], ["corn flour", "corn"], ["spring onion", "onion"]] as const) expect(foodKey(a), a).not.toBe(foodKey(b));
  });
});
