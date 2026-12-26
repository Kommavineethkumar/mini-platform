import { expect, it } from "vitest";
import { PLAIN_LOOK, lookWords, parseLook, togglePart } from "../src/cardLook";
import { cropOf, picturesIn } from "../src/coverImage";
import { PICTURE_MAX, ROOM_MAX, WORDS_MAX, cleanWords, coverDone, coverId, coverKey, coverProblem, coverWords, entryOf, fits, readCovers, withColor, withPattern, type Cover } from "../src/covers";

const SRC = "data:image/jpeg;base64,/9j/4AAQ", GREEN: Cover = { kind: "paint", color: "green", pattern: "dots" }, PICTURE: Cover = { kind: "picture", src: SRC, words: "The team on the roof", part: "top" };

it("keeps a colour, a pattern and a picture, and reads them back by task", () => {
  const read = readCovers([{ id: coverId("t1"), value: entryOf(GREEN, 5) }, { id: coverId("t2"), value: entryOf(PICTURE, 6) }, { id: "view.x", value: entryOf(GREEN, 5) }, { id: coverId("t3"), value: { v: 1, at: 1, kind: "paint", color: "#f00", pattern: "dots" } }]);
  expect([...read]).toEqual([["t1", { v: 1, at: 5, ...GREEN }], ["t2", { v: 1, at: 6, ...PICTURE }]]);
});

it("takes nothing for a picture but a small JPEG inside the entry", () => {
  const of = (src: string) => coverProblem(coverId("t"), { v: 1, at: 1, kind: "picture", src, words: "", part: "middle" });
  expect(of(SRC)).toBeNull();
  for (const src of ["https://x.test/a.jpg", "data:image/svg+xml;base64,PHN2Zz4=", "data:text/html;base64,PHN2Zz4=", `${SRC}" onerror="x`, `data:image/jpeg;base64,${"A".repeat(PICTURE_MAX)}`]) expect(of(src)).toContain("src is");
  for (const bad of [null, [], { v: 2 }, { v: 1, at: -1 }, { v: 1, at: 1, kind: "film" }, { v: 1, at: 1, kind: "paint", color: "green", pattern: "none" }, { ...entryOf(PICTURE, 1), part: "left" }, { ...entryOf(PICTURE, 1), words: " two  spaces" }]) expect(coverProblem(coverId("t"), bad)).toBeTruthy();
  expect([coverProblem("cover.", entryOf(GREEN, 1)), coverProblem("other.t", entryOf(GREEN, 1))]).toEqual(["a cover's id is cover.<task>", "a cover's id is cover.<task>"]);
  // The largest one still fits an entry of a room.
  expect(JSON.stringify(entryOf({ ...PICTURE, src: "x".repeat(PICTURE_MAX), words: "é".repeat(WORDS_MAX) } as Cover, Date.now())).length).toBeLessThan(32 * 1024 - 1000);
});

it("says a cover in words", () => {
  expect([GREEN, withPattern(GREEN, "plain"), PICTURE, { ...PICTURE, words: "" } as Cover].map(coverWords)).toEqual(["Green cover with dots", "Green cover", "Cover picture: The team on the roof", "Cover picture"]);
  expect([coverDone(null, GREEN), coverDone(GREEN, PICTURE), coverDone(GREEN, null), coverDone(GREEN, { ...GREEN })]).toEqual(["Cover added", "Cover changed", "Cover removed", ""]);
  expect(cleanWords(`  two\nlines ${"x".repeat(200)}`)).toHaveLength(WORDS_MAX);
});

it("keeps the pattern when a colour is picked, and the colour when a pattern is", () => {
  expect([withColor(GREEN, "red"), withPattern(GREEN, "waves"), withColor(PICTURE, "red"), withPattern(null, "waves")].map(coverKey)).toEqual(['["red","dots"]', '["green","waves"]', '["red","plain"]', '["blue","waves"]']);
});

it("knows when a room is full, and that a cover takes the place of its own", () => {
  const big = { id: coverId("a"), value: "x".repeat(ROOM_MAX - 40) };
  expect([fits([big], coverId("b"), entryOf(GREEN, 1)), fits([big], coverId("a"), entryOf(GREEN, 1))]).toEqual([false, true]);
});

it("keeps a wide part of a picture", () => {
  expect(cropOf(1600, 900)).toEqual([0, 0, 1600, 900]);
  const [x, y, w, h] = cropOf(900, 1600);
  expect([x, w, Math.round(h)]).toEqual([0, 900, 506]);
  expect(y).toBeGreaterThan(300); expect(y + h).toBeLessThan(1600);
  expect(cropOf(4000, 500)).toEqual([1250, 0, 1500, 500]);
  expect(picturesIn([new File([], "a.png", { type: "image/png" }), new File([], "a.txt", { type: "text/plain" }), new File([], "a.heic")]).map((f) => f.name)).toEqual(["a.png", "a.heic"]);
});

it("can be left off the cards", () => {
  const look = togglePart(PLAIN_LOOK, "cover");
  expect([parseLook(look)?.hide, lookWords(look, undefined)]).toEqual([["cover"], "Without cover"]);
});
