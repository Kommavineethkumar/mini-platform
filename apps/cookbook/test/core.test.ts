import { describe, expect, it } from "vitest";
import { addDays, between, dayInWords, dayOf, daysFrom, isDay, rangeWords, weekName } from "../src/days";
import { type Dish, dishProblem, dishText, findDishes, ingredientsFor, minutesText, pickDish, readDish, readLink, readRow, rowOf, someUnread, stepLines, tagsOf, tidyFields, withFields } from "../src/dish";
import { apart, countWord, foodKey, guessGroup, inSentence, isBasic, shopName } from "../src/food";
import { readWhole } from "../src/paste";
import { readMeals, weekOut } from "../src/plan";
import { SAMPLES } from "../src/samples";
import { listed } from "../src/sentences";
import { BASICS, changeLine, groupsOf, type Line, lineAmount, lineText, linesOf, listText, needsOf, partText, put, readBasics, readShopping, type Shopping, takeOut, typedNeeds } from "../src/shopping";

const dish = (over: Partial<Dish> = {}): Dish => ({ v: 1, id: "d1", name: "Palak paneer", serves: 4, ingredients: ["200 g paneer, cubed", "1 onion", "1 tsp salt"], steps: ["Cook."], tags: ["quick"], at: 1, ...over });

describe("days", () => {
  it("counts calendar days over months, leap days and clock changes", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(daysFrom("2026-03-27", 4)).toEqual(["2026-03-27", "2026-03-28", "2026-03-29", "2026-03-30"]);
    expect(daysFrom("2026-10-24", 3)).toEqual(["2026-10-24", "2026-10-25", "2026-10-26"]);
    expect(between("2026-03-28", "2026-03-30")).toBe(2);
    expect(dayOf(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });
  it("knows a real day", () => {
    for (const d of ["2026-02-30", "2026-13-01", "26-01-01", "2026-1-1", "", null, 5, "2027-02-29"]) expect(isDay(d), String(d)).toBe(false);
    expect(isDay("2028-02-29")).toBe(true);
  });
  it("says a day and a week in words", () => {
    const t = "2026-12-24";
    expect(["2026-12-24", "2026-12-25", "2026-12-23", "2026-12-30", "2026-12-31", "2027-01-02"].map((d) => dayInWords(d, t))).toEqual(["today", "tomorrow", "yesterday", "Wednesday", "Thursday 31 December", "Saturday 2 January 2027"]);
    expect([weekName("2026-12-24", t), weekName("2026-12-31", t), weekName("2026-12-17", t), weekName("2027-01-07", t)]).toEqual(["This week", "Next week", "Last week", ""]);
    expect(rangeWords("2026-12-24", "2026-12-30", t)).toBe("24 to 30 December");
    expect(rangeWords("2026-12-31", "2027-01-06", t)).toBe("31 December to 6 January 2027");
  });
});

describe("food words", () => {
  it("knows one thing by its different forms", () => {
    for (const [a, b] of [["Onions", "onion"], ["2 large ripe tomatoes".slice(2), "tomato"], ["bay leaves", "Bay leaf"], ["strawberries", "strawberry"], ["Potatoes", "potato"], ["green chillies", "green chilli"], ["olives", "olive"], ["freshly ground black pepper", "black pepper"], ["peas", "pea"]] as const) expect(foodKey(a), a).toBe(foodKey(b));
    for (const [a, b] of [["red onion", "onion"], ["coconut milk", "milk"], ["ground cumin", "cumin seeds"], ["00 flour", "flour"], ["dried oregano", "oregano"]] as const) expect(foodKey(a), a).not.toBe(foodKey(b));
    for (const w of ["hummus", "asparagus", "couscous", "molasses", "swiss chard"]) expect(foodKey(w)).toBe(w);
  });
  it("says one and many only for words it knows", () => {
    expect([countWord("onion", 2), countWord("eggs", 1), countWord("red chilli", 3), countWord("cherry", 5), countWord("naan", 2), countWord("quux", 2), countWord("onion or leek", 2)]).toEqual(["onions", "egg", "red chillies", "cherries", "naans", "quux", "onion or leek"]);
    expect([inSentence("Onion"), inSentence("Fresh mint"), inSentence("Maggi"), inSentence("BBQ sauce")]).toEqual(["onion", "fresh mint", "Maggi", "BBQ sauce"]);
  });
  it("finds the name to look for in the shop", () => {
    expect([shopName("large ripe tomatoes"), shopName("finely chopped onion"), shopName("minced beef"), shopName("chopped tomatoes"), shopName("boneless, skinless chicken thighs"), shopName("large")]).toEqual(["tomatoes", "onion", "minced beef", "chopped tomatoes", "chicken thighs", "large"]);
  });
  it("guesses the group of a thing", () => {
    const groups: Record<string, string> = {
      veg: "onions,Red bell pepper,lemon,spring onions,coriander leaves,frozen peas,butternut squash,green beans,curry leaves,baby spinach,sweet potatoes,lemon juice",
      dairy: "milk,paneer,eggs,Greek yogurt,unsalted butter,sour cream,grated mozzarella cheese,egg yolks",
      grain: "basmati rice,plain flour,bread,red lentils,toor dal,chickpeas,spaghetti,rice noodles,puff pastry,rice flour",
      meat: "chicken thighs,minced beef,salmon fillets,prawns,smoked bacon",
      spice: "salt,olive oil,cumin seeds,black pepper,chicken stock,coconut milk,soy sauce,garlic powder,rice vinegar,peanut butter,tomato paste,bay leaves,coriander seeds,brown sugar",
      home: "washing up liquid,toilet paper,foil,bin bags,dish soap,AA batteries",
      other: "birthday card,quux,काली मिर्च",
    };
    for (const [group, names] of Object.entries(groups)) for (const n of names.split(",")) expect(guessGroup(n), n).toBe(group);
    expect(guessGroup("tomatoes", true)).toBe("spice");
    for (const n of ["tinned tomatoes", "Tinned black beans", "canned tuna", "chopped tinned tomatoes", "chickpeas in a tin"]) expect(guessGroup(n), n).toBe("spice");
    expect(guessGroup("tin foil")).toBe("home"); expect(guessGroup("cherry tomatoes")).toBe("veg");
  });
  it("knows the basics and plain kinds of them, and nothing more", () => {
    const basics = ["Salt", "Water", "Oil"];
    for (const n of ["salt", "Sea salt", "hot water", "olive oil", "extra virgin olive oil", "vegetable oil"]) expect(isBasic(n, basics), n).toBe(true);
    for (const n of ["sesame oil", "rose water", "coconut water", "salted butter", "watermelon", "pepper"]) expect(isBasic(n, basics), n).toBe(false);
    expect(apart("Salt and pepper", basics)).toEqual(["Salt", "pepper"]);
    expect(apart("macaroni and cheese", basics)).toEqual(["macaroni and cheese"]);
  });
});

describe("dishes", () => {
  it("takes http and https links only", () => {
    expect(readLink("https://example.com/dal?x=1")).toBe("https://example.com/dal?x=1");
    expect(readLink(" http://example.com ")).toBe("http://example.com/");
    expect(readLink("example.com/dal")).toBe("https://example.com/dal");
    expect(readLink("HTTPS://Example.com:8080?x=1#Steps")).toBe("https://example.com:8080/?x=1#Steps");
    expect(readLink("https://ça-va.example/crêpe/%C3%A9(1)")).toBe("https://ça-va.example/crêpe/%C3%A9(1)");
    for (const good of ["https://example.com/dal?x=1", "http://a.b:80/#x", "https://ça-va.example/crêpe"]) { const once = readLink(good) ?? ""; expect(readLink(once)).toBe(once); }
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "ftp://a.b", "https://user:pw@example.com", "https://localhost", "my aunt", "https://a b.com", "", "mailto:a@b.co", "//example.com", "https://.com", "https://a..b", "https://example.com/\"><b>", "https://example.com\\x"]) expect(readLink(bad), bad).toBeNull();
    expect(readDish({ ...dish(), source: "javascript:alert(1)" })?.source).toBeUndefined();
  });
  it("tidies fields and says what is wrong with them", () => {
    expect(tidyFields({ name: "  Dal \n fry ", ingredients: ["- 1 cup dal\n\n• 1 onion", " "], steps: ["1. Boil.\n2) Fry.\nStep 3: Eat."], tags: ["Quick, quick", "#soup"], notes: " a\n\n\n\nb ", source: "" })).toEqual({ name: "Dal fry", ingredients: ["1 cup dal", "1 onion"], steps: ["Boil.", "Fry.", "Eat."], tags: ["Quick", "soup"], notes: "a\n\nb", source: null });
    expect(tidyFields({ steps: ["10 minutes later, stir.", "2.5 cm slices are best."] }).steps).toEqual(["10 minutes later, stir.", "2.5 cm slices are best."]);
    const wrong = (f: Parameters<typeof dishProblem>[0]): string | undefined => dishProblem(f)?.text;
    expect(wrong({ name: "" })).toBe("Give the dish a name.");
    expect(wrong({ serves: 0 })).toBe("Serves must be a whole number from 1 to 1000.");
    expect(wrong({ serves: 2.5 })).toMatch(/whole number/);
    expect(wrong({ minutes: -5 })).toMatch(/whole minutes/);
    expect(wrong({ source: "my aunt" })).toMatch(/Give a web address/);
    expect(wrong({ tags: Array.from({ length: 13 }, (_, i) => `t${i}`) })).toMatch(/up to 12 tags/);
    expect(wrong({ ingredients: Array(101).fill("salt") })).toMatch(/up to 100 ingredients/);
    expect(wrong({ steps: ["x".repeat(2001)] })).toMatch(/several lines/);
    expect(wrong({ name: "Dal", serves: 1, minutes: null, source: null, notes: null })).toBeUndefined();
  });
  it("writes fields over a dish, and null empties one", () => {
    const next = withFields(dish({ minutes: 20, notes: "x", source: "https://a.b/" }), { minutes: null, notes: null, source: null, name: "Saag", tags: undefined });
    expect(next).toEqual(dish({ name: "Saag" }));
  });
  it("reads junk without falling over", () => {
    for (const v of [null, 5, "x", [], {}, { id: 1, name: "x" }, { id: "a", name: " " }]) { expect(readDish(v)).toBeNull(); expect(readRow(v) === null || (v as { name?: string }).name === " ").toBe(true); }
    expect(readDish({ id: "a", name: "A", serves: "many", ingredients: [1, "salt", null], steps: 7, minutes: -1 })).toEqual({ v: 1, id: "a", name: "A", serves: 4, ingredients: ["salt"], steps: [], tags: [], at: 0 });
  });
  it("finds by name, ingredient or tag, without minding accents, names first", () => {
    const rows = [rowOf(dish({ id: "1", name: "Onion soup", ingredients: ["3 onions"], tags: ["soup"] })), rowOf(dish({ id: "2", name: "Crème brûlée", ingredients: ["4 egg yolks"], tags: ["Sweet"] })), rowOf(dish({ id: "3", name: "Bhaji", ingredients: ["For the batter:", "2 onions"], tags: [] }))];
    const names = (q?: string, tag?: string): string[] => findDishes(rows, q, tag).map((r) => r.name);
    expect(names()).toEqual(["Bhaji", "Crème brûlée", "Onion soup"]);
    expect(names("onion")).toEqual(["Onion soup", "Bhaji"]);
    expect(names("creme")).toEqual(["Crème brûlée"]);
    expect(names("yolk sweet")).toEqual(["Crème brûlée"]);
    expect(names("", "SOUP")).toEqual(["Onion soup"]);
    expect(names("batter")).toEqual([]);
    expect(tagsOf([...rows, rowOf(dish({ tags: ["Soup", "sweet"] }))])).toEqual([{ name: "soup", count: 2 }, { name: "Sweet", count: 2 }]);
  });
  it("means one dish by a name, or says which ones fit", () => {
    const rows = ["Dal fry", "Dal makhani", "Soup"].map((name, i) => rowOf(dish({ id: String(i), name })));
    expect(pickDish(rows, "soup")).toMatchObject({ name: "Soup" });
    expect(pickDish(rows, "dal")).toEqual({ problem: "Several dishes fit “dal”: Dal fry, Dal makhani. Say which one.", several: true });
    expect(pickDish(rows, "pie")).toEqual({ problem: "There is no dish called “pie”.", several: false });
    expect(pickDish([...rows, rowOf(dish({ id: "9", name: "Dal" }))], "dal")).toMatchObject({ id: "9" });
  });
  it("serves more people without changing the dish", () => {
    const d = dish({ ingredients: ["200 g paneer, cubed", "1 egg + 1 yolk"] }), before = JSON.stringify(d);
    expect(ingredientsFor(d, 6).map((i) => i.text)).toEqual(["300 g paneer, cubed", "1 egg + 1 yolk"]);
    expect(someUnread(ingredientsFor(d, 6))).toBe(true);
    expect(JSON.stringify(d)).toBe(before);
    expect([minutesText(45), minutesText(60), minutesText(61), minutesText(150)]).toEqual(["45 minutes", "1 hour", "1 hour 1 minute", "2 hours 30 minutes"]);
  });
});

describe("a whole recipe, pasted", () => {
  it("is taken apart by its headings", () => {
    expect(readWhole("Weeknight tomato dal\nA simple dal.\n\nServes 4\nPrep time: 10 min\nCook time: 30 minutes\nhttps://example.com/dal\n\nIngredients\n- 1 cup red lentils, rinsed\n- 1 onion\nFor the tempering:\n- 2 tbsp ghee\n\nMethod\n1. Simmer the lentils\nfor 20 minutes.\n2. Pour over.\n\nNotes\nFreezes well.")).toEqual({
      name: "Weeknight tomato dal", serves: 4, minutes: 40, source: "https://example.com/dal", tags: [], ingredients: ["1 cup red lentils, rinsed", "1 onion", "For the tempering:", "2 tbsp ghee"], steps: ["Simmer the lentils for 20 minutes.", "Pour over."], notes: "A simple dal.\nFreezes well.",
    });
  });
  it("is taken apart by what the lines look like when nothing is headed", () => {
    expect(readWhole("Pancakes\n2 eggs\n200 g flour\nbutter\nWhisk everything until smooth.\nFry for 2 minutes on each side.")).toMatchObject({ name: "Pancakes", ingredients: ["2 eggs", "200 g flour", "butter"], steps: ["Whisk everything until smooth.", "Fry for 2 minutes on each side."] });
    expect(readWhole("Toast\r\n\r\n- bread\r\n- butter\r\n\r\n1. Toast it\r\n2. Butter it")).toMatchObject({ ingredients: ["bread", "butter"], steps: ["Toast it", "Butter it"] });
  });
  it("loses no words of a long note or of a long line of ingredients", () => {
    const note = "Keeps well in the fridge. ".repeat(20).trim(), long = `2 eggs, ${"a little of this and that, ".repeat(15)}and salt`;
    expect(readWhole(`Eggs\nIngredients\n- 2 eggs\nMethod\nBoil.\nNotes\n- ${note}`).notes).toBe(note);
    expect(readWhole(`Eggs\nIngredients\n- ${long}\nMethod\nBoil.`).ingredients).toEqual([long]);
    const f = tidyFields({ name: "Eggs", ingredients: [long] });
    expect(f.ingredients).toEqual([long]);
    expect(dishProblem(f)).toEqual({ field: "ingredients", text: "An ingredient can be up to 300 characters. Put a long one on several lines." });
  });
  it("keeps a numbered step that begins with a number of its own apart from the one before it", () => {
    const steps = ["Fry the onion.", "2 eggs go in.", "10 minutes later, stir.", "Serve."];
    const text = `Eggs\nIngredients\n- 2 eggs\nMethod\n${steps.map((x, i) => `${i + 1}. ${x}`).join("\n")}`;
    expect(readWhole(text).steps).toEqual(steps);
    expect(stepLines("1. 2 eggs go in.\n2) 10 minutes later, stir.\n1.5 l water goes in.")).toEqual(["2 eggs go in.", "10 minutes later, stir.", "1.5 l water goes in."]);
  });
  it("reads headings and times in other shapes", () => {
    expect(readWhole("## Quick noodles\n\n**Ingredients:**\n* 200 g noodles\n\n**Instructions:**\n\n1\nBoil them.\n2\nToss.")).toMatchObject({ name: "Quick noodles", ingredients: ["200 g noodles"], steps: ["Boil them.", "Toss."] });
    expect(readWhole("Soup\nServes 2 | Prep: 5 min | Total: 1 hour 15 min\nTags: Quick, soup\nIngredients: 2 carrots, 500 ml stock\nDirections\nSimmer.")).toMatchObject({ serves: 2, minutes: 75, tags: ["Quick", "soup"], ingredients: ["2 carrots", "500 ml stock"], steps: ["Simmer."] });
  });
  it("gives back what a dish is copied as", () => {
    const d = dish({ minutes: 75, source: "https://example.com/x", notes: "Nice cold.", steps: ["Cook for 20 minutes.", "Serve."], ingredients: ["200 g paneer, cubed", "For the sauce:", "1 onion"] });
    const { name, serves, minutes, source, notes, steps, ingredients } = readWhole(dishText(d));
    expect({ name, serves, minutes, source, notes, steps, ingredients }).toEqual({ name: d.name, serves: 4, minutes: 75, source: d.source, notes: d.notes, steps: d.steps, ingredients: d.ingredients });
  });
  it("gives something for any text", () => {
    for (const t of ["", "\n\n", "one line", "1", "Ingredients", "Method\nIngredients", "🍅".repeat(50), "a\n".repeat(3000)]) expect(Array.isArray(readWhole(t).steps), t.slice(0, 20)).toBe(true);
    expect(readWhole("Dal\nIngredients\n1 cup dal\nMethod\nBoil it.\nNutrition Facts\nCalories: 200\nNotes\nGood cold.\n3 comments\nAna: lovely")).toMatchObject({ steps: ["Boil it."], notes: "Good cold." });
    expect(readWhole("")).toEqual({ name: "", ingredients: [], steps: [], tags: [] });
  });
});

describe("shopping", () => {
  const empty = (): Shopping => ({ lines: {}, meals: {}, groups: {}, known: {} });
  let n = 0;
  const id = (): string => `i${++n}`;
  const type = (s: Shopping, text: string) => put(s, typedNeeds(text, s.groups), id, ++n);
  const texts = (s: Shopping): string[] => linesOf(s).map(lineText);
  const only = (s: Shopping): Line => { const [l] = linesOf(s); if (!l) throw new Error("no line"); return l; };

  it("adds up the same thing in compatible units, and keeps others apart", () => {
    const s = empty();
    type(s, "2 onions\n200 g flour\n3 Onions\n0.5 kg flour\n1 cup flour\n1 (400 g) tin tomatoes\n1 tin (400 g) tomatoes\n2 tins tomatoes");
    expect(texts(s)).toEqual(["Onions, 5", "Flour, 700 g + 1 cup", "Tomatoes, 2 tins (400 g) + 2 tins"]);
  });
  it("adds up spoons, cups and millilitres, and says many pinches in spoons", () => {
    const s = empty();
    type(s, "1.2 l milk\n1 cup milk\n2 tbsp milk\n8 fl oz water\n1 cup water\n6 pinches salt\n6 pinches salt\n1 tsp cumin\n2 pinches cumin\n3 pinches saffron\n1 (400 ml) tin coconut milk\n1 cup coconut milk");
    expect(texts(s)).toEqual(["Milk, 1.47 l", "Water, 2 cups", "Salt, ¾ tsp", "Cumin, 1 tsp", "Saffron, 3 pinches", "Coconut milk, 1 tin (400 ml) + 1 cup"]);
  });
  it("adds grams, ounces and pounds of one thing, and leaves ounces alone where no grams are", () => {
    const s = empty();
    type(s, "200 g cheese\n8 oz cheese\n1 lb beef\n8 oz beef\n1 kg rice\n1 lb rice\n100 g butter\n1 stick butter");
    expect(texts(s)).toEqual(["Cheese, 427 g", "Beef, 1½ lb", "Rice, 1.46 kg", "Butter, 100 g + 1 stick"]);
  });
  it("reads back a list that was copied from here, and an amount behind a comma", () => {
    const s = empty(), back = empty();
    type(s, "12 eggs\n200 g flour\n1 cup flour\n2 tins (400 g) tomatoes\n3 tins tomatoes\nbasil");
    type(back, listText(groupsOf(s, "2026-12-31")));
    expect(texts(back).sort()).toEqual(texts(s).sort());
    const typed = empty(); type(typed, "Eggs, 12\nmilk, 2 l, bread\nflour, 500 g"); expect(texts(typed)).toEqual(["Eggs, 12", "Milk, 2 l", "Bread", "Flour, 500 g"]);
  });
  it("reads a number behind a food, and leaves one that is part of a name", () => {
    const s = empty();
    type(s, "eggs 6, tomatoes 3\nEggs 2\nType 55\nVitamin C 1000");
    expect(texts(s)).toEqual(["Eggs, 8", "Tomatoes, 3", "Type 55", "Vitamin C 1000"]);
  });
  it("takes typed lists with commas, and leaves a comma inside one thing alone", () => {
    const s = empty();
    type(s, "milk, bread, 6 eggs\npaneer, cubed\nbirthday card, blue");
    expect(texts(s)).toEqual(["Milk", "Bread", "Eggs, 6", "Paneer", "Birthday card, blue"]);
    expect(type(s, "milk").already.map((l) => l.name)).toEqual(["Milk"]);
    expect(type(s, "2 l milk").lines.map(lineText)).toEqual(["Milk, 2 l"]);
  });
  it("takes things joined by “and”, things it does not know, and says what was typed about one", () => {
    const read = (text: string): string[] => typedNeeds(text, {}).map((x) => lineText({ id: "", name: x.name, group: x.group, parts: [x], at: 0 }));
    expect(read("milk, bread and 6 eggs")).toEqual(["Milk", "Bread", "Eggs, 6"]);
    expect(read("bin bags and 6 eggs")).toEqual(["Bin bags", "Eggs, 6"]);
    expect(read("2 onions and 3 carrots")).toEqual(["Onions, 2", "Carrots, 3"]);
    expect(read("dishwasher tabs, bin bags, sponge")).toEqual(["Dishwasher tabs", "Bin bags", "Sponge"]);
    expect(read("milk, seaweed snacks")).toEqual(["Milk", "Seaweed snacks"]);
    expect(read("6 x eggs\nmac and cheese\nsalt and vinegar crisps\n1,500 g flour\n1 and 1/2 cups rice")).toEqual(["Eggs, 6", "Mac and cheese", "Salt and vinegar crisps", "Flour, 1.5 kg", "Rice, 1½ cups"]);
    expect(read("milk (2%)\nyogurt, the blue one\nbutter, softened\n1 large onion, finely diced\n2 boneless, skinless chicken breasts")).toEqual(["Milk, 2%", "Yogurt, the blue one", "Butter", "Onion, 1", "Chicken breasts, 2"]);
  });
  it("starts a new line for more of what was already bought", () => {
    const s = empty();
    type(s, "2 onions");
    const l = only(s);
    s.lines[l.id] = { ...l, ticked: 5 };
    type(s, "1 onion");
    expect(texts(s)).toEqual(["Onions, 2", "Onion, 1"]);
  });
  it("leaves the basics out of what a dish needs, and says so", () => {
    const d = dish({ ingredients: ["For the pan:", "2 tbsp olive oil", "Salt and pepper to taste", "2-3 cloves garlic", "1 egg + 1 yolk"] });
    const { needs, leftOut } = needsOf(d, 4, { src: "dish:d1" }, {}, ["Salt", "Oil"]);
    expect(leftOut).toEqual(["olive oil", "salt"]);
    expect(needs.map((x) => [x.name, x.n, x.unit])).toEqual([["Pepper", undefined, undefined], ["Garlic", 3, "clove"], ["1 egg + 1 yolk", undefined, undefined]]);
    expect(needsOf(dish(), 8, {}, {}, []).needs.map((x) => x.n)).toEqual([400, 2, 2]);
  });
  it("buys the basics and what is at home for many people, because nobody knows whether there is enough; water still comes from the tap", () => {
    const d = dish({ ingredients: ["100 ml oil", "Salt and pepper", "1 kg rice", "2 l cold water"] }), of = (n: number) => { const r = needsOf(d, n, {}, {}, BASICS, (name) => name === "rice"); return { needs: r.needs.map((x) => x.name), leftOut: r.leftOut, atHome: r.atHome }; };
    expect(of(19)).toEqual({ needs: ["Pepper"], leftOut: ["oil", "salt", "water"], atHome: ["rice"] });
    expect(of(20)).toEqual({ needs: ["Oil", "Salt", "Pepper", "Rice"], leftOut: ["water"], atHome: [] });
    expect(needsOf(d, 120, {}, {}, BASICS).needs.map((x) => [x.n, x.unit])).toEqual([[3, "l"], [undefined, undefined], [undefined, undefined], [30, "kg"]]);
  });
  it("says what a thing is for, and takes one dinner out again", () => {
    const s = empty();
    put(s, needsOf(dish(), 4, { src: "meal:m1", day: "2026-12-25" }, {}, []).needs, id, 1);
    put(s, needsOf(dish({ name: "Bhaji", ingredients: ["2 onions"] }), 4, { src: "meal:m2", day: "2026-12-31" }, {}, []).needs, id, 2);
    type(s, "1 onion");
    const onion = linesOf(s).find((l) => l.name === "Onion");
    expect(onion && lineAmount(onion)).toBe("4");
    expect(onion?.parts.map((p) => partText(p, "2026-12-24"))).toEqual(["1 onion, for Palak paneer (tomorrow)", "2 onions, for Bhaji (Thursday 31 December)", "1 onion, added by you"]);
    takeOut(s, "meal:m1");
    expect(texts(s)).toEqual(["Onion, 3"]);
  });
  it("changes a line by hand and remembers its group", () => {
    const s = empty();
    put(s, needsOf(dish(), 4, { src: "meal:m1" }, {}, []).needs, id, 1);
    const paneer = linesOf(s).find((l) => l.name === "Paneer");
    if (!paneer) throw new Error("no paneer");
    const next = changeLine(s, paneer, { amount: "1 packet", group: "other" });
    expect(lineText(next)).toBe("Paneer, 1 packet");
    expect(next.parts[0]).toMatchObject({ src: "meal:m1", text: "200 g paneer, cubed" });
    expect(changeLine(s, next, { amount: "a big bag" }).parts.at(-1)?.free).toBe("a big bag");
    expect(changeLine(s, next, { amount: "" }).parts.map((p) => p.n)).toEqual([undefined, undefined]);
    expect(typedNeeds("paneer", s.groups)[0]?.group).toBe("other");
  });
  it("makes one line of two when one is renamed to the other", () => {
    const s = empty();
    type(s, "2 onions\n1 shallot");
    const shallot = linesOf(s).find((l) => l.name === "Shallot");
    if (!shallot) throw new Error("no shallot");
    changeLine(s, shallot, { name: "Onion" });
    expect(texts(s)).toEqual(["Onions, 3"]);
  });
  it("puts what is ticked at the end of its group, and copies what is left", () => {
    const s = empty();
    type(s, "2 onions\nmilk\ncarrots\nleeks");
    const onions = linesOf(s).find((l) => l.name === "Onions");
    if (onions) s.lines[onions.id] = { ...onions, ticked: 9 };
    const groups = groupsOf(s, "2026-12-24");
    expect(groups.map((g) => [g.name, g.items.map((i) => i.name)])).toEqual([["Vegetables and fruit", ["Carrots", "Leeks", "Onions"]], ["Dairy and eggs", ["Milk"]]]);
    expect(listText(groups)).toBe("Vegetables and fruit\n- Carrots\n- Leeks\n\nDairy and eggs\n- Milk");
  });
  it("reads junk as an empty list", () => {
    for (const v of [null, 3, [], { lines: 5 }, { lines: [null, {}, { id: "a" }] }]) expect(readShopping(v)).toEqual(empty());
    expect(readShopping({ lines: [{ id: "a", name: "A", group: "x", parts: [{ text: "a", n: -1, unit: "zz" }, 4] }] }).lines.a).toEqual({ id: "a", name: "A", group: "other", parts: [{ text: "a" }], at: 0 });
    expect(readBasics({ items: ["Ghee", 4] })).toEqual(["Ghee"]);
    expect(readBasics({ items: [] })).toEqual([]);
    expect(readBasics(null)).toEqual(["Salt", "Water", "Oil"]);
  });
});

describe("the plan", () => {
  it("lists seven days with their meals in order, and keeps the name of a dish that is gone", () => {
    const meals = readMeals({ meals: [{ id: "b", date: "2026-12-24", at: 2, name: "Leftovers" }, { id: "a", date: "2026-12-24", at: 1, name: "Old name", dish: "d1", serves: 6 }, { id: "c", date: "2026-12-30", at: 1, name: "Pie", dish: "gone", serves: 2 }, { id: "x", date: "nope" }, null] });
    const week = weekOut("2026-12-24", meals, new Map([["d1", rowOf(dish({ minutes: 30 }))]]), { a: { date: "2026-12-24", serves: 4 } }, "2026-12-24");
    expect(week).toHaveLength(7);
    expect(week[0]?.meals).toEqual([{ id: "a", date: "2026-12-24", name: "Palak paneer", dish: "d1", servings: 6, minutes: 30, shoppedFor: 4 }, { id: "b", date: "2026-12-24", name: "Leftovers", dish: null, servings: null, minutes: null, shoppedFor: null }]);
    expect(week[6]?.meals[0]).toMatchObject({ name: "Pie", dish: null, servings: 2 });
    expect(readMeals("x")).toEqual([]);
  });
});

it("has sample dishes that every rule accepts and every line of which is understood", () => {
  expect(SAMPLES).toHaveLength(8);
  for (const s of SAMPLES) {
    expect(dishProblem(tidyFields(s)), s.name).toBeNull();
    const list = ingredientsFor({ ingredients: s.ingredients ?? [], serves: s.serves ?? 4 }, 7);
    expect(someUnread(list), s.name).toBe(false);
    expect(list.map((i) => guessGroup(shopName(i.item))), s.name).not.toContain("other");
  }
});
it("lists names in a sentence", () => { expect([listed([]), listed(["a"]), listed(["a", "b"]), listed(["a", "b", "a", "c"])]).toEqual(["", "a", "a and b", "a, b and c"]); });
