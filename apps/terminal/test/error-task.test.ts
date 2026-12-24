// "Make a task of this error…": what the task holds, and the way back through Terminal to the line in the Editor.
import { beforeAll, describe, expect, it, vi } from "vitest";
import { lineHash } from "@mini/kit/src/lineHash";
import { errorTask, markAt, openAtOf } from "../src/errorTask";
import { selectedPlaces } from "../src/selectedPlaces";

beforeAll(async () => { await import("@mini/kit/src/places"); });
const OUT = "src/cart.ts(11,3): error TS2322: Type 'string' is not assignable to type 'number'.";
const AT = { path: "/w/shop/src/cart.ts", line: 11, column: 3, words: "Type 'string' is not assignable to type 'number'." };

describe("the row", () => {
  it("is offered for one place the output says something is wrong at", async () => {
    expect((await selectedPlaces(OUT, "/w/shop"))?.error).toMatchObject({ path: AT.path, line: 11, words: expect.stringContaining("not assignable") });
    expect((await selectedPlaces("  at total (src/cart.ts:11:9)", "/w/shop"))?.error).toBeUndefined();
    expect((await selectedPlaces(`${OUT}\nsrc/cart.ts(17,3): error TS2304: No.`, "/w/shop"))?.error).toBeUndefined();
  });
});

describe("the task", () => {
  it("is called by the error, holds the place and the output, and leads back by the line's mark", () => {
    const t = errorTask(AT, OUT, "1qloafc");
    expect(t).toEqual({ intent: "task.draft", data: {
      title: AT.words, where: "cart.ts, line 11", notes: `cart.ts, line 11\n\n\`\`\`\n${OUT}\n\`\`\``,
      back: { view: "main", params: { openAt: { path: AT.path, line: 11, column: 3, hash: "1qloafc" } } },
    } });
    expect(openAtOf(t.data.back.params)).toEqual({ intent: "open.file", data: { path: AT.path, mime: "text/plain", page: { line: 11, column: 3, hash: "1qloafc" } } });
  });
  it("covers what looks like a secret", () => {
    const t = errorTask({ ...AT, words: "refused, API_KEY=sk-abcdefghijklmnopqrstuvwxyz123456" }, `${OUT}\nAPI_KEY=sk-abcdefghijklmnopqrstuvwxyz123456`);
    expect(JSON.stringify(t)).not.toContain("abcdefghijkl");
  });
});

it("marks the line as it reads now, and leaves out a file it can't read or that may hold a secret", async () => {
  const read = vi.fn(async () => Array.from({ length: 20 }, (_, i) => `line number ${i + 1}`).join("\n"));
  expect(await markAt(AT, read)).toBe(lineHash("line number 11"));
  expect(await markAt({ ...AT, line: 99 }, read)).toBeUndefined();
  expect(await markAt(AT, async () => { throw new Error("outside the workspace folder"); })).toBeUndefined();
  read.mockClear();
  for (const path of ["/w/.env", "/w/.env.local", "/w/server.key", "/home/a/.ssh/config"]) expect(await markAt({ ...AT, path }, read)).toBeUndefined();
  expect(read).not.toHaveBeenCalled();
});

it("reads only a whole place out of view params", () => {
  for (const bad of [undefined, {}, { openAt: null }, { openAt: { path: "/a" } }, { openAt: { path: "", line: 1 } }, { openAt: { path: "/a\n", line: 1 } }, { openAt: { path: "/a", line: "1" } }]) expect(openAtOf(bad)).toBeNull();
  expect(openAtOf({ openAt: { path: "/a", line: 2, column: 0, hash: "<b>" } })?.data.page).toEqual({ line: 2 });
});
