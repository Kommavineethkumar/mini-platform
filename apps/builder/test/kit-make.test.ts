import { CATALOG, check, checkKit, type BoardKit, type MadeObject } from "@mini/boardkit";
import { describe, expect, it, vi } from "vitest";
import type { HostModel } from "../src/core/app/model";
import { addCard, COLOR_SETS, describeObject, describeScene, firstScene, kitFile, hidden, linkCards, nameFor, newKit, openKitFile, plainObject, removeCard, sameColors, setCard, titleCard, unfinished, unlinkCards, withColors, withObject, withoutObject, withScene, withWord } from "../src/core/kitMake";
import { asImage, kitPicture, objectPicture, objectsBoard, SAMPLE } from "../src/core/kitPicture";

const kettle: MadeObject = { name: "kettle", for: "water that is heated", face: "sky", shapes: [["box", 58, 34, 66, 50, "tom", 14], ["box", 68, 44, 14, 32, "cream", 4]], moves: { as: "fill", shape: 2, about: "how full it is, in %" } };
const said = (...answers: unknown[]) => {
  const asked: { system: string; user: string }[] = [];
  const model = {
    catalog: async () => ({ access: "ready" }),
    complete: async function* (messages: { role: string; content: string }[]) {
      asked.push({ system: messages[0].content, user: messages[1].content });
      yield { type: "text", text: `Here it is:\n\`\`\`json\n${JSON.stringify(answers[asked.length - 1] ?? answers.at(-1))}\n\`\`\`` };
    },
  } as unknown as HostModel;
  return { model, asked };
};
const good = (kit: BoardKit) => { const r = checkKit(kit); expect("wrong" in r ? r.wrong : []).toEqual([]); };

/** A first scene with its words written. */
const written = (name = "New scene", s = firstScene(name)) => ({ ...s, use: "u", board: { ...s.board, goal: "g", picture: { ...s.board.picture, parts: s.board.picture.parts.map((p, i) => ({ ...p, title: p.title || `Card ${i}` })) } } });
describe("a kit made by hand", () => {
  it("asks for the words of a scene instead of making some up", () => {
    expect(unfinished(withScene(newKit(), 0, firstScene("Garden")))).toEqual(['The scene "Garden" still needs what it is for, a goal and a title on each card.']);
    expect(checkKit(withScene(newKit(), 0, firstScene()))).toHaveProperty("wrong"); expect(unfinished(withScene(newKit(), 0, written()))).toEqual([]);
    const s = setCard(written(), "start", { title: "Water the beds", object: plainObject("sign", "Water the beds") });
    expect(s.board.picture.parts[0].object).toEqual({ is: "sign", text: "Water" });
    expect(titleCard(s, "start", "Harvest day").board.picture.parts[0].object).toEqual({ is: "sign", text: "Harvest" });
    expect(titleCard(setCard(s, "start", { object: { is: "sign", text: "mine" } }), "start", "Harvest").board.picture.parts[0].object?.text).toBe("mine");
    expect(plainObject("counter")).toEqual({ is: "counter", a: "--" });
  });
  it("numbers a name that is taken, whatever its capitals, and keeps it short enough", () => {
    const kit = withScene(newKit(), 0, written("Dinner")); expect(nameFor(kit, "dinner ")).toBe("dinner 2");
    const long = "x".repeat(40); expect(nameFor(withScene(kit, 1, written(long)), long)).toHaveLength(40); expect(nameFor(withScene(kit, 1, written(long)), long)).toMatch(/ 2$/);
  });
  it("names the shapes that a colour would hide, and none for the ready sets", () => {
    for (const s of COLOR_SETS) for (const face of ["blue", "sun", "leaf", "rose", "sky", "tom", "grape"] as const) expect(hidden(face, withColors(newKit(), s.colors))).toEqual([]);
    expect(hidden("sky", withColors(newKit(), { sky: "#ff5230" }))).toEqual(["red"]);
  });
  it("starts as a kit that can be used, and every ready color set can be used too", () => {
    good(newKit());
    for (const s of COLOR_SETS) good(withColors(newKit(), s.colors));
    expect(sameColors(withColors(newKit(), {}).colors, undefined)).toBe(true);
  });
  it("keeps a word of the person's own, and an empty one goes back to Mini's", () => {
    const kit = withWord(newKit(), "store", "Pantry");
    expect(kit.words).toEqual({ store: "Pantry" });
    expect(withWord(kit, "store", " ")).not.toHaveProperty("words");
  });
  it("takes an object away from the scenes that show it, and the kit can still be used", () => {
    const scene = setCard(written(), "start", { object: { is: "kettle", value: 40 } }), kit = withScene(withObject(newKit(), kettle), 0, scene);
    good(kit);
    const left = withoutObject(kit, "kettle");
    good(left);
    expect(left).not.toHaveProperty("objects");
    expect(left.scenes?.[0].board.picture.parts[0].object).toEqual({ is: "sign", text: "kettle" });
  });
  it("builds a scene card by card, with links, for any kind of work", () => {
    let s = addCard(addCard(firstScene("Wedding")));
    const [a, b, c] = s.board.picture.parts.map((p) => p.id);
    s = linkCards(linkCards(linkCards(s, a, b), b, c), b, c);
    expect(s.board.picture.links).toEqual([[a, b], [b, c]]);
    s = linkCards(s, a, a);
    expect(unlinkCards(s, a, b).board.picture.links).toEqual([[b, c]]);
    s = removeCard(s, b);
    expect(s.board.picture.links).toEqual([]);
    good(withScene(newKit(), 0, written("", s)));
    for (let i = 0; i < 30; i++) s = addCard(s);
    good(withScene(newKit(), 0, written("", s)));
    const kit = withScene(newKit(), 0, s);
    expect(nameFor(kit, "Wedding")).toBe("Wedding 2");
    expect(withScene(kit, 0, null)).not.toHaveProperty("scenes");
  });
  it("gives a card any ready object with just what it needs to be drawn", () => {
    for (const is of Object.keys(CATALOG)) expect([is, check({ title: "t", goal: "g", picture: { parts: [{ id: "a", kind: "part", title: "t", object: plainObject(is), ...(is === "split" ? { facts: { A: "1", B: "2" } } : {}) }] } })]).toEqual([is, []]);
  });
});

describe("in words", () => {
  it("draws an object from a few words, and says which names are taken", async () => {
    const { model, asked } = said({ ...kettle, shapes: [["box", 58, 34, 66, 50, "red", 14], kettle.shapes[1]] });
    const r = await describeObject({ model }, "a kettle", withObject(newKit(), { ...kettle, name: "teapot" }));
    expect(r).toMatchObject({ ok: true, value: { name: "kettle" } });
    if (r.ok) expect(r.value.shapes[0][5]).toBe("tom");
    expect(asked[0].user).toMatch(/taken: .*store.*teapot/);
  });
  it("sends what is wrong back, twice at most, then says so in plain words", async () => {
    const bad = { ...kettle, face: "plaid" }, once = said(bad, kettle);
    expect((await describeObject({ model: once.model }, "a kettle", newKit())).ok).toBe(true);
    expect(once.asked[1].user).toContain("plaid");
    const never = said(bad), r = await describeObject({ model: never.model }, "a kettle", newKit());
    expect(never.asked).toHaveLength(3);
    expect(r).toEqual({ ok: false, error: "I could not draw that. Try a simpler thing, or say it in other words." });
  });
  it("changes an object and keeps its name", async () => {
    const { model, asked } = said({ ...kettle, name: "red-kettle", face: "leaf" });
    const r = await describeObject({ model }, "greener", withObject(newKit(), kettle), kettle);
    expect(r).toMatchObject({ ok: true, value: { name: "kettle", face: "leaf" } });
    expect(asked[0].user).toContain('"name":"kettle"');
  });
  it("lays out a scene with the kit's own objects and words, without a story of its own", async () => {
    const board = { goal: "Dinner is on the table on time", steps: [{ id: "x", title: "x", state: "todo" }], picture: { parts: [{ id: "tea", kind: "store", title: "Tea", object: { is: "kettle" } }, { id: "table", kind: "part", title: "Table", object: { is: "people" } }], links: [["tea", "table"]] } };
    const { model, asked } = said({ name: "Dinner", use: "Cooking for guests", board });
    const kit = withScene(withWord(withObject(newKit(), kettle), "store", "Pantry"), 0, written("Dinner")), r = await describeScene({ model }, "cook for guests", kit);
    expect(r).toMatchObject({ ok: true, value: { name: "Dinner 2", use: "Cooking for guests" } });
    if (r.ok) { expect(r.value.board).not.toHaveProperty("steps"); good(withScene(kit, 1, r.value)); }
    expect(asked[0].system).toMatch(/kettle: water that is heated/);
    expect(asked[0].system).toContain("Pantry");
  });
  it("asks nothing when the model may not be used", async () => {
    const complete = vi.fn(), model = { complete, catalog: async () => ({ access: "denied" }) } as unknown as HostModel;
    expect(await describeScene({ model }, "x", newKit())).toMatchObject({ ok: false, error: expect.stringContaining("not allowed") });
    expect(complete).not.toHaveBeenCalled();
  });
});

describe("as a file", () => {
  it("comes back the same", () => {
    const kit = withScene(withObject(withColors(newKit("Data team"), COLOR_SETS[1].colors), kettle), 0, written()), file = kitFile(kit);
    expect(file.name).toBe("data-team.boardkit.json");
    const back = openKitFile(file.text);
    expect(back.ok && back.value.objects).toEqual([kettle]);
    expect(back.ok && back.value.id).toBe(kit.id);
  });
  it("turns away what is not a kit, and a kit that can't be drawn", () => {
    for (const t of ["", "{}", "[]", '{"kind":"pack"}', "x".repeat(500_000)]) expect(openKitFile(t).ok).toBe(false);
    const r = openKitFile(JSON.stringify({ kind: "boardkit", kit: { ...newKit(), colors: { blue: "url(x)" } } }));
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("blue") });
  });
});

describe("the preview", () => {
  it("draws the sample, a scene and the objects in the kit's colors and words", () => {
    good({ ...newKit(), scenes: [{ name: "s", use: "u", board: SAMPLE }], objects: [kettle] });
    const kit = withWord(withObject(withColors(newKit(), { blue: "#1d6fb8" }), kettle), "store", "Pantry"), light = kitPicture(SAMPLE, kit), dark = kitPicture(SAMPLE, kit, { dark: true });
    expect(light.svg).toContain("Pantry"); expect(light.svg).toContain("#1d6fb8"); expect(dark.svg).not.toBe(light.svg);
    expect(new DOMParserLike(light.svg).ok).toBe(true);
    expect(kitPicture(objectsBoard([kettle]), kit).svg).toContain("Kettle");
    expect(objectPicture({ is: "kettle" }, kit).svg).toContain("#ff5230");
    expect(asImage(light)).toMatch(/^data:image\/svg\+xml,%3Csvg/);
  });
});
/** Every tag that opens also closes. */
class DOMParserLike {
  ok: boolean;
  constructor(svg: string) { const open: string[] = []; this.ok = [...svg.matchAll(/<(\/?)([a-zA-Z]+)[^>]*?(\/?)>/g)].every(([, end, tag, self]) => (end ? open.pop() === tag : (self || open.push(tag), true))) && !open.length; }
}
