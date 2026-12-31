import { zipFile } from "@mini/bring/zip";
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { readDish, rowOf } from "../src/dish";
import { dishesFile } from "../src/ExportDialog";
import { jpegOf, saysWhere } from "../src/image";
import { isPhoto, isPhotoId, LOOSE_MS, looseKeys, newPhotoId, PHOTO_BYTES, THUMB_MAX, URL_MAX } from "../src/photos";
import { behindWords, recipesJson } from "../src/recipeFile";
import { openRecipes } from "../src/recipeOpen";
import type { Actions, Undo } from "../src/worker";
import worker from "../src/worker";
import { mismatch } from "./schema";

/** A picture by its first bytes, which is all that is looked at. */
const jpeg = (n: number, size = 60): string => `data:image/jpeg;base64,${btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0 + n, ...Array.from({ length: size }, (_, i) => (i * 7 + n) % 256)))}`;
const START = new Date(2026, 11, 24, 10).getTime(), DAY = 86_400_000;

let host: TestHost, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: START }); restore = host.clock.install(); });
afterEach(() => restore());
async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Actions[K]["output"]> {
  const out = await host.run<Actions[K]["output"]>(worker, action, input);
  expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === action)?.output), action).toBeNull();
  return out;
}
const back = async (u?: Undo | null): Promise<Undo> => (await host.run<{ undo: Undo }>(worker, u?.action ?? "", u?.input)).undo;
const keep = async (n = 0): Promise<string> => (await run("cookbook.photo.keep.v1", { photo: jpeg(n), thumb: jpeg(n) })).photo;
const pictures = (): string[] => [...host.kv.keys()].filter((k) => /^(?:photo|thumb):/.test(k));

describe("a photo", () => {
  it("is a small JPEG and nothing else, and its id tells when it was kept", () => {
    expect([jpeg(0), "data:image/png;base64,/9j/", `${jpeg(0)}" onerror="x`, "https://a.test/a.jpg", 5].map((v) => isPhoto(v, URL_MAX))).toEqual([true, false, false, false, false]);
    const id = newPhotoId(START, "ab12-cd34-ef56-7890");
    expect(isPhotoId(id)).toBe(true); expect(isPhotoId("../x")).toBe(false);
    const keys = [`photo:${id}`, `thumb:${id}`, "photo:other"];
    expect(looseKeys(keys, "", START + LOOSE_MS + 1)).toEqual(keys.slice(0, 2)); expect(looseKeys(keys, "", START + DAY)).toEqual([]); expect(looseKeys(keys, `{"photo":"${id}"}`, START + 2 * LOOSE_MS)).toEqual([]);
  });
  it("that says where it was taken is told apart from one that does not", () => {
    const plain = jpegOf(jpeg(0)), gps = Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0, 10, 1, 2, 0x88, 0x25, 0, 0, 0, 0, 0xff, 0xda]);
    // The place as words, the way photo programs write it (XMP).
    const xmp = [...'<rdf:Description exif:GPSLatitude="52,31.2N"/>'].map((c) => c.charCodeAt(0));
    expect(saysWhere(Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0, xmp.length + 2, ...xmp, 0xff, 0xda]))).toBe(true);
    expect(saysWhere(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xda]))).toBe(false); expect(saysWhere(gps)).toBe(true); expect(plain[0]).toBe(0xff);
  });
});

describe("a dish and its photo", () => {
  it("goes on, is changed and taken off, each with a way back and forward", async () => {
    const first = await keep(0), second = await keep(1), { dish: { id } } = await run("cookbook.dish.add.v1", { name: "Dal", photo: first });
    expect((await run("cookbook.dishes.search.v1", {})).dishes[0]?.photo).toBe(first);
    const changed = await run("cookbook.dish.update.v1", { id, photo: second });
    const again = await back(changed.undo);
    expect((await run("cookbook.dish.get.v1", { id })).dish.photo).toBe(first);
    await back(again);
    const off = await run("cookbook.dish.update.v1", { id, photo: null });
    expect(off.dish.photo).toBeUndefined(); expect((await run("cookbook.dishes.search.v1", {})).dishes[0]?.photo).toBeUndefined();
    await back(off.undo);
    // Another field keeps it.
    expect((await run("cookbook.dish.update.v1", { id, notes: "Good" })).dish.photo).toBe(second);
    const gone = await run("cookbook.dish.delete.v1", { id });
    await back(gone.undo);
    expect((await run("cookbook.dish.get.v1", { id })).dish.photo).toBe(second);
    expect(host.kv.get(`photo:${second}`)).toMatchObject({ url: jpeg(1) });
  });
  it("says what is wrong, and that a photo has to be there", async () => {
    await expect(run("cookbook.photo.keep.v1", { photo: "data:image/png;base64,AAAA", thumb: jpeg(0) })).rejects.toMatchObject({ code: "invalid_input", message: expect.stringContaining("photo") });
    await expect(run("cookbook.photo.keep.v1", { photo: jpeg(0), thumb: jpeg(0, THUMB_MAX) })).rejects.toMatchObject({ code: "invalid_input", message: expect.stringContaining("thumb") });
    await expect(run("cookbook.photo.keep.v1", { photo: `${jpeg(0).replace(/=+$/, "")}${"A".repeat(Math.ceil((PHOTO_BYTES * 4) / 3))}`, thumb: jpeg(0) })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(run("cookbook.dish.add.v1", { name: "Dal", photo: "p_000000000abcdef" })).rejects.toMatchObject({ code: "not_found", message: expect.stringMatching(/^photo:/) });
    await expect(run("cookbook.dish.add.v1", { name: "Dal", photo: "https://a.test/x.jpg" })).rejects.toMatchObject({ code: "invalid_input", message: expect.stringMatching(/^photo/) });
    await expect(host.run(worker, "cookbook.dish.add.v1", { name: "Dal", photo: 5 })).rejects.toMatchObject({ code: "invalid_input", message: "photo must be text." });
  });
  it("is let go once no dish, no undo and no half written dish can ask for it", async () => {
    const on = await keep(0), undone = await keep(1), written = await keep(2), loose = await keep(3);
    const { dish: { id } } = await run("cookbook.dish.add.v1", { name: "Dal", photo: undone });
    host.kv.set("open:dish:new", { d: { photo: written } });
    host.clock.advance(2 * LOOSE_MS);
    await run("cookbook.dish.update.v1", { id, photo: on });
    await keep(4);
    const left = pictures().join(" ");
    for (const p of [on, undone, written]) expect(left).toContain(p);
    expect(left).not.toContain(loose);
  });
  it("leaves a dish that was kept before there were photos exactly as it was", async () => {
    const kept = { v: 1, id: "d_1", name: "Dal", serves: 4, ingredients: ["200 g lentils"], steps: ["Boil."], tags: ["soup"], at: 1, notes: "x" };
    host.kv.set("dish:d_1", kept); host.kv.set("shelf", { v: 1, rows: [{ id: "d_1", name: "Dal", serves: 4, minutes: null, tags: ["soup"], items: ["lentils"], page: "" }] });
    expect(readDish(kept)).toEqual(kept); expect(rowOf(kept as never)).not.toHaveProperty("photo");
    await run("cookbook.dish.update.v1", { id: "d_1", notes: "y" });
    expect(host.kv.get("dish:d_1")).toEqual({ ...kept, notes: "y" });
  });
});

describe("photos in files", () => {
  const files = (...list: [name: string, body: string | Uint8Array<ArrayBuffer>][]) => openRecipes(list.map(([name, body]) => ({ path: name, file: new File([body], name) })));
  const bytesOf = async (o: Awaited<ReturnType<typeof files>>): Promise<Record<string, string>> => Object.fromEntries(await Promise.all([...o.photos].map(async ([r, blob]) => [r.name, btoa(String.fromCharCode(...new Uint8Array(await (await blob()).arrayBuffer())))])));
  const code = (n: number) => jpeg(n).split(",")[1] ?? "";
  const DAL = { name: "Dal", serves: 4, ingredients: ["200 g lentils"], steps: ["Boil."], tags: [] };

  it("read back what Cookbook saved, one dish by itself and several with theirs beside the list", async () => {
    const one = await files(["Dal.json", JSON.stringify(recipesJson([DAL], () => jpeg(1)))]);
    expect(await bytesOf(one)).toEqual({ Dal: code(1) }); expect(one.recipes[0]).toMatchObject({ name: "Dal" }); expect(one.recipes[0]).not.toHaveProperty("photo");
    const all = [{ ...DAL, photo: "a" }, { ...DAL, name: "Dal/Tadka", photo: "b" }, { ...DAL, name: "Rice" }], made = await dishesFile("Cookbook", all, async (id) => jpeg(id === "a" ? 1 : 2));
    expect(made.name).toBe("Cookbook.zip"); expect(made.left).toBe(0);
    const read = await files([made.name, made.zip as Uint8Array<ArrayBuffer>]);
    expect(read.recipes.map((r) => r.name)).toEqual(["Dal", "Dal/Tadka", "Rice"]); expect(await bytesOf(read)).toEqual({ Dal: code(1), "Dal/Tadka": code(2) }); expect(read.pictures).toBe(false);
    // Too many for one file: the dishes are all there, and it is said how many photos are not.
    expect(await dishesFile("Cookbook", all, async () => jpeg(1), 70)).toMatchObject({ left: 1 });
    expect((await dishesFile("Cookbook", [DAL], async () => null)).name).toBe("Cookbook.json");
  });
  it("come from Paprika and Mealie when the file holds them, and never from an address", async () => {
    const paprika = await files(["Rajma.paprikarecipe", JSON.stringify({ name: "Rajma", ingredients: "beans", directions: "Boil.", photo_data: code(3) })]);
    expect(await bytesOf(paprika)).toEqual({ Rajma: code(3) }); expect(behindWords(paprika)).toBe("");
    const recipe = (name: string, slug: string) => JSON.stringify({ name, slug, image: "aB3x", recipeIngredient: [{ note: "rice" }], recipeInstructions: [{ text: "Boil." }] });
    const mealie = await files(["mealie.zip", zipFile([["recipes/pulao/pulao.json", recipe("Pulao", "pulao")], ["recipes/pulao/images/tiny-original.webp", jpegOf(jpeg(5))], ["recipes/pulao/images/original.webp", jpegOf(jpeg(4))], ["recipes/khichdi/khichdi.json", recipe("Khichdi", "khichdi")]])]);
    expect(await bytesOf(mealie)).toEqual({ Pulao: code(4) }); expect(mealie.pictures).toBe(true);
    const page = await files(["a.json", JSON.stringify({ "@type": "Recipe", name: "Egg", recipeIngredient: ["egg"], image: ["https://a.test/x.jpg"] })], ["b.json", JSON.stringify({ "@type": "Recipe", name: "Toast", recipeIngredient: ["bread"], image: "../../etc/x.jpg" })]);
    expect(page.photos.size).toBe(0); expect(behindWords(page)).toBe("What does not come along: pictures.");
  });
  it("go with a whole import and come back off with it", async () => {
    const photo = await keep(1), r = await run("cookbook.import.v1", { name: "a.zip", dishes: [{ name: "Dal", ingredients: ["lentils"], photo }] });
    expect((await run("cookbook.dishes.export.v1", { ids: (await run("cookbook.dishes.search.v1", {})).dishes.map((d) => d.id) })).dishes[0]?.photo).toBe(photo);
    await host.run(worker, r.undo?.action ?? "", r.undo?.input);
    expect((await run("cookbook.dishes.search.v1", {})).total).toBe(0);
  });
});
