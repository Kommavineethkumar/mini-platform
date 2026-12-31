import { gzipSync } from "node:zlib";
import { zipFile } from "@mini/bring/zip";
import { describe, expect, it } from "vitest";
import { behindWords, type DishFile, minutesOf, nothingRead, planRecipes, readRecipes, type RecipesRead, recipeMarkdown, recipesJson, servesOf } from "../src/recipeFile";
import { openRecipes } from "../src/recipeOpen";
import { SAMPLES } from "../src/samples";

const read = (path: string, text: string): RecipesRead => { const out = nothingRead(); readRecipes(out, path, text); return out; };
const files = (...list: [name: string, body: string | Uint8Array<ArrayBuffer>][]) => openRecipes(list.map(([name, body]) => ({ path: name, file: new File([body], name) })));
const full = (d: Partial<DishFile> & { name: string }): DishFile => ({ serves: 4, ingredients: [], steps: [], tags: [], ...d });

const DISHES: DishFile[] = [
  full({ name: "Dal <b>& rice</b>", serves: 2, minutes: 95, ingredients: ["For the dal:", "200 g red lentils", "1 1/2 tsp salt, or a pinch < 2 g", "For the tadka", "=2 tbsp ghee"], steps: ["Simmer 20 min &amp; stir.", "Serve."], notes: "Line one\n\nLine two, 5 < 6", source: "https://example.com/dal?x=1", tags: ["quick", "vegan & warm"] }),
  full({ name: "काली मिर्च" }), full({ name: "Toast", ingredients: ["2 slices bread"] }),
  ...SAMPLES.map((s) => full({ ...s, name: s.name ?? "" } as DishFile)),
];

describe("what goes out comes back", () => {
  it("as JSON, exactly", () => {
    const out = read("Cookbook.json", JSON.stringify(recipesJson(DISHES)));
    expect(out.recipes.map(({ notes, source, ...r }) => ({ ...r, ...(notes ? { notes } : {}), ...(source ? { source } : {}) }))).toEqual(DISHES);
    expect(out.left).toEqual([]);
  });
  it("as Markdown in a ZIP, for the dishes people write", async () => {
    const own = DISHES.slice(3), out = await files(["Cookbook.zip", zipFile(own.map((d) => [`${d.name}.md`, recipeMarkdown(d)]))]);
    for (const [i, d] of own.entries()) expect(out.recipes[i]).toMatchObject({ name: d.name, serves: d.serves, minutes: d.minutes, ingredients: d.ingredients, steps: d.steps, tags: d.tags });
    expect(recipeMarkdown(DISHES[0] as DishFile)).toContain("**For the tadka:**\n\n- =2 tbsp ghee");
  });
});

// A page as recipe sites write it: a graph with other things in it, times in ISO 8601, steps in sections, HTML in the texts.
const PAGE = `<!DOCTYPE html><html><head><script>var a = "<b>";</script><script type="application/ld+json" class="yoast">${JSON.stringify({ "@context": "https://schema.org", "@graph": [
  { "@type": "WebPage", "@id": "https://example.com/pie/" },
  { "@type": ["Recipe", "NewsArticle"], name: "Shepherd&#8217;s pie", description: "<p>Good &amp; warm.</p>", recipeYield: ["6", "6 servings"], prepTime: "PT20M", cookTime: "PT1H10M", image: ["https://example.com/a.jpg"], aggregateRating: { ratingValue: "4.9" }, nutrition: { calories: "500" },
    recipeIngredient: ["500&nbsp;g minced lamb", "1 onion, chopped"], recipeCategory: "Main course", recipeCuisine: ["British"], keywords: "pie, lamb", mainEntityOfPage: { "@id": "https://example.com/pie/" },
    recipeInstructions: [{ "@type": "HowToSection", name: "Filling", itemListElement: [{ "@type": "HowToStep", text: "Brown the lamb." }, { "@type": "HowToStep", text: "Add the onion." }] }, { "@type": "HowToStep", name: "Bake", text: "Bake for <b>40 minutes</b>." }] },
] })}</script></head><body>...</body></html>`;

describe("schema.org", () => {
  it("a saved page", () => {
    const out = read("pie.html", PAGE);
    expect(out.recipes).toEqual([{
      name: "Shepherd’s pie", serves: 6, minutes: 90, ingredients: ["500 g minced lamb", "1 onion, chopped"], steps: ["Filling: Brown the lamb.", "Add the onion.", "Bake for 40 minutes."],
      notes: "Good & warm.", source: "https://example.com/pie/", tags: ["pie", "lamb", "Main course", "British"],
    }]);
    expect(behindWords(out)).toBe("What does not come along: pictures, ratings and nutrition facts.");
  });
  it("steps as one text, a list, or a page inside a page; and line breaks a page left in its JSON", () => {
    const recipe = (recipeInstructions: unknown) => JSON.stringify([{ "@type": "ItemPage", mainEntity: { "@type": "http://schema.org/Recipe", name: "X", recipeIngredient: ["1 egg"], recipeInstructions } }]);
    expect(read("a.json", recipe("<ol><li>Boil.</li><li>Peel.</li></ol>")).recipes[0]?.steps).toEqual(["Boil.", "Peel."]);
    expect(read("a.json", recipe(["1. Boil.", "2. Peel."])).recipes[0]?.steps).toEqual(["Boil.", "Peel."]);
    expect(read("a.json", '{"@type":"Recipe","name":"Bro\nken","recipeIngredient":["1 egg"]}').recipes[0]?.name).toBe("Bro ken");
  });
  it("reads times and servings as they are written", () => {
    expect(["PT1H30M", "P0DT45M", "PT90M", "PT1.5H", "P1DT2H", "1 hour 15 minutes", "45", 30, "soon", "PT0M", "", null, "PT99999999H"].map(minutesOf)).toEqual([90, 45, 90, 90, 1560, 75, 45, 30, undefined, undefined, undefined, undefined, undefined]);
    expect(["4", "Serves 4 to 6", ["", "8 servings"], 2, { "@type": "QuantitativeValue", value: 3 }, "a crowd", "0", "9999"].map(servesOf)).toEqual([4, 4, 8, 2, 3, undefined, undefined, undefined]);
  });
});

describe("other recipe apps", () => {
  const PAPRIKA = { uid: "A-1", name: "Rajma", directions: "Soak the beans.\n\nCook for 40 minutes.", ingredients: "300 g kidney beans\n2 onions\n", servings: "Serves 4", prep_time: "10 min", cook_time: "1 hr", total_time: "", description: "", notes: "Soak overnight.", source: "Mum", source_url: "https://example.com/rajma", rating: 5, categories: ["Indian", "Weeknight"], photo_data: "/9j/4AAQ", nutritional_info: "", image_url: "https://example.com/x.jpg" };
  const packed = (v: unknown): Uint8Array => new Uint8Array(gzipSync(JSON.stringify(v)));
  it("Paprika: a ZIP with one packed file for each, and one by itself", async () => {
    const want = { name: "Rajma", serves: 4, minutes: 70, ingredients: ["300 g kidney beans", "2 onions"], steps: ["Soak the beans.", "Cook for 40 minutes."], notes: "Soak overnight.", source: "https://example.com/rajma", tags: ["Indian", "Weeknight"] };
    const out = await files(["My.paprikarecipes", zipFile([["Rajma.paprikarecipe", packed(PAPRIKA)], ["Bad.paprikarecipe", new Uint8Array([0x1f, 0x8b, 1, 2])], ["Chai.paprikarecipe", packed({ ...PAPRIKA, name: "Chai", photo_data: null })]])]);
    expect(out.recipes).toEqual([want, { ...want, name: "Chai" }]);
    expect(out.left).toEqual([{ text: "Bad.paprikarecipe", why: "This part of the file is damaged" }]);
    expect(out).toMatchObject({ pictures: true, ratings: true, nutrition: false });
    expect((await files(["Rajma.paprikarecipe", packed(PAPRIKA) as Uint8Array<ArrayBuffer>])).recipes).toEqual([want]);
  });
  it("Mealie: parts of a line, a heading, and its own names for things", () => {
    const out = read("soup.json", JSON.stringify({ name: "Soup", slug: "soup", recipeServings: 3, recipeYield: "bowls", totalTime: "30 minutes", orgURL: "https://example.com/soup", tags: [{ name: "Winter", slug: "winter" }], recipeCategory: [{ name: "Starters" }],
      recipeIngredient: [{ title: "Base", quantity: 2, unit: { name: "cup" }, food: { name: "stock" }, note: "hot", display: "2 cups stock, hot" }, { quantity: 0.333333, unit: { name: "cup" }, food: { name: "rice" }, note: "" }],
      recipeInstructions: [{ id: "1", title: "", text: "Simmer." }], notes: [{ title: "Tip", text: "Add lemon." }] }));
    expect(out.recipes).toEqual([{ name: "Soup", serves: 3, minutes: 30, ingredients: ["Base:", "2 cups stock, hot", "0.33 cup rice"], steps: ["Simmer."], notes: "Tip: Add lemon.", source: "https://example.com/soup", tags: ["Winter", "Starters"] }]);
  });
  it("Markdown from a notes app: its own block on top, and the file's name when there is none", () => {
    expect(read("Food/Omelette.md", "---\ntags: [x]\n---\n## Ingredients\n- 2 eggs\n- salt\n## Method\n1. Beat.\n2. Fry.\n").recipes).toMatchObject([{ name: "Omelette", ingredients: ["2 eggs", "salt"], steps: ["Beat.", "Fry."] }]);
  });
});

describe("files that mean harm, or nothing", () => {
  const recipe = (over: object) => read("x.json", JSON.stringify({ "@type": "Recipe", name: "X", recipeIngredient: ["1 egg"], ...over }));
  it("keeps only web addresses, and words as words", () => {
    for (const url of ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,x", "https://user:pw@example.com/", 5]) expect(recipe({ url }).recipes[0]?.source).toBeNull();
    expect(recipe({ name: "<img src=x onerror=alert(1)>Pie<script>x</script>", keywords: ["__proto__", "constructor"] }).recipes[0]).toMatchObject({ name: "Pie", tags: ["__proto__", "constructor"] });
    expect(read("x.json", '{"__proto__":{"@type":"Recipe","name":"P","recipeIngredient":["1"]},"constructor":1}').recipes).toEqual([]);
  });
  it("holds a recipe to what a dish can hold, and says why one is left out", () => {
    expect(recipe({ recipeIngredient: Array(101).fill("1 egg") }).left).toEqual([{ text: "X", why: "A dish can have up to 100 ingredients" }]);
    expect(recipe({ name: "" }).left[0]?.why).toBe("It has no name");
    const out = recipe({ name: "n".repeat(500), recipeInstructions: `${"A sentence here. ".repeat(300)}`, description: "d".repeat(6000), keywords: Array.from({ length: 30 }, (_, i) => `t${i}`).join(",") });
    expect(out.recipes[0]?.name).toHaveLength(120);
    expect(out.recipes[0]?.steps?.length).toBe(3);
    expect(out.recipes[0]?.steps?.every((s) => s.endsWith("."))).toBe(true);
    expect([out.recipes[0]?.tags?.length, out.cut, out.recipes[0]?.notes?.length]).toEqual([12, 1, 5000]);
  });
  it("says so when there is no recipe, or the file is damaged or deep", () => {
    expect(read("x.html", "<html><body>hello</body></html>").left[0]?.why).toContain("Paste a whole recipe");
    expect(read("x.json", '{"a":').left[0]?.why).toContain("damaged");
    expect(read("x.json", `${"[".repeat(50_000)}${"]".repeat(50_000)}`).recipes).toEqual([]);
    expect(read("x.json", '{"name":"package","version":"1"}').left[0]?.why).toBe("No recipe was found in it");
  });
  it("does not slow down on a page made to be slow", () => {
    const start = performance.now();
    for (const s of ["<script", "<script type=application/ld+json>", "<!--"]) read("x.html", `<html>${s.repeat(200_000)}`);
    expect(performance.now() - start).toBeLessThan(3000);
  });
  it("refuses a ZIP that unpacks past the limit or holds nothing to read, and a file that is not text", async () => {
    await expect(files(["a.paprikarecipes", zipFile([["x.paprikarecipe", new Uint8Array(gzipSync(new Uint8Array(21 * 1024 * 1024)))]])])).rejects.toThrow("larger than 20 MB once unpacked");
    await expect(files(["a.zip", zipFile([["../x.json", "{}"], ["a.jpg", "x"]])])).rejects.toThrow("No recipes were found");
    await expect(files(["a.txt", new Uint8Array([1, 0, 2])])).rejects.toThrow("not a text file");
  });
});

it("a dish is there already by its name, whatever its accents and capitals", () => {
  const plan = planRecipes([{ name: "Crème Brûlée" }, { name: "Pie" }, { name: "PIE" }], ["creme brulee"]);
  expect([plan.add.map((r) => r.name), plan.known, plan.twice]).toEqual([["Pie"], 1, 1]);
});

it("reads the ½ that a page writes as &frac12;, so that the amount changes with the servings", () => {
  const out = nothingRead();
  readRecipes(out, "a.json", JSON.stringify({ "@type": "Recipe", name: "Cake", recipeIngredient: ["1&frac12; cups flour"], recipeInstructions: "Mix." }));
  expect(out.recipes[0]?.ingredients).toEqual(["1½ cups flour"]);
});

it("puts a line of ingredients that is longer than one can be on several, and cuts a name between two emoji", () => {
  const out = nothingRead(), words = Array.from({ length: 90 }, (_, i) => `word${i}`);
  readRecipes(out, "a.json", JSON.stringify({ "@type": "Recipe", name: "🎉".repeat(100), recipeIngredient: [words.join(" ")], recipeInstructions: "Mix." }));
  expect(out.left).toEqual([]);
  expect(out.recipes[0]?.name).toBe("🎉".repeat(60));
  expect(out.recipes[0]?.ingredients?.join(" ").split(" ")).toEqual(words);
});
