import { beforeAll, expect, it } from "vitest";
import { MAX_SENT, selectedPlaces } from "../src/selectedPlaces";

// Loaded here first: the menu does not wait long for it.
beforeAll(async () => { await import("@mini/kit/src/places"); });
const TWO = "src/cart.ts(11,3): error TS2322: No.\nsrc/cart.ts(17,3): error TS2304: No.";
it("two or more places in a selection go to the Editor as a list, with the folder they were printed in", async () => {
  expect(await selectedPlaces(TWO, "/w/shop")).toEqual({ label: "Open the places in this selection", sub: "2 lines in files, as a list in the Editor", send: { intent: "open.places", data: { text: TWO, cwd: "/w/shop" } } });
  const long = await selectedPlaces(`${TWO}\n${"x".repeat(MAX_SENT)}`, "");
  expect(long?.send.data).toEqual({ text: expect.stringMatching(/^src/) });
  expect((long?.send.data.text as string).length).toBe(MAX_SENT);
});
it("one place opens that file at its line", async () => {
  expect(await selectedPlaces("  at total (src/cart.ts:11:9)", "/w/shop")).toEqual({ label: "Open cart.ts, line 11", send: { intent: "open.file", data: { path: "/w/shop/src/cart.ts", mime: "text/plain", page: { line: 11, column: 9 } } } });
  expect((await selectedPlaces("C:\\w\\a.ts:3", "C:\\x"))?.send.data.path).toBe("C:/w/a.ts");
});
it("offers nothing for text that names no line in a file, or only one in a package", async () => {
  for (const text of ["hello", "listening on localhost:3000 for 12 s", "at x (/w/node_modules/z/i.js:3:4)"]) expect(await selectedPlaces(text, "/w")).toBeNull();
  expect(await selectedPlaces("src/cart.ts:11", "")).toBeNull();
});
