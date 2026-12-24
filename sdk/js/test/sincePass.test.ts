// What Terminal hands over about "it worked before", read back: nothing from outside is trusted.
import { expect, it } from "vitest";
import { agoWords, parseRunEnded, parseRunSince, parseSincePass, SINCE_LIMITS, sinceWords } from "../src/sincePass";

const ID = "a".repeat(40), good = { command: "npm test", passedAt: 1000, top: "", commit: ID, files: [{ path: "src/a.ts", was: { text: "one\n" } }, { path: "b.ts", was: { blob: ID }, gone: true }, { path: "c.ts", was: { none: true } }, { path: ".env", was: { why: "secret" } }] };

it("keeps what is well formed, and drops a file that points out of the folder, is named twice or says nothing known", () => {
  expect(parseSincePass(good)).toEqual(good);
  const bad = ["/etc/passwd", "../x", "a/../../x", "a//b", "a\\b", "", "a\nb", 7].map((path) => ({ path, was: { text: "x" } }));
  expect(parseSincePass({ ...good, files: [...bad, ...good.files, { path: "b.ts", was: { text: "again" } }, { path: "d.ts", was: { blob: "HEAD" } }, { path: "e.ts" }] })?.files).toEqual(good.files);
  for (const over of [{ command: " " }, { command: 1 }, { top: "../up" }, { passedAt: Number.NaN }, { files: [] }, { files: "x" }]) expect(parseSincePass({ ...good, ...over })).toBeUndefined();
  for (const v of [null, undefined, "x", [], {}]) expect(parseSincePass(v)).toBeUndefined();
  expect(parseSincePass({ ...good, commit: "main" })?.commit).toBeNull();
});

it("holds texts to their limits, and says so in place of a cut one", () => {
  const big = "x".repeat(SINCE_LIMITS.text), files = Array.from({ length: 6 }, (_, i) => ({ path: `${i}.ts`, was: { text: big } }));
  expect(parseSincePass({ ...good, files })?.files.map((f) => Object.keys(f.was)[0])).toEqual(["text", "text", "text", "text", "why", "why"]);
  expect(parseSincePass({ ...good, files: [{ path: "a.ts", was: { text: `${big}x` } }] })?.files[0]?.was).toEqual({ why: "large" });
});

it("reads a run of the Editor's own and the answer to it", () => {
  const run = { command: "npm test", cwd: "/w", exit: 1, endedAt: 5 };
  expect(parseRunEnded({ ...run, more: 1 })).toEqual(run);
  for (const over of [{ command: "a\nb" }, { command: "" }, { exit: 300 }, { endedAt: 0 }, { cwd: 1 }]) expect(parseRunEnded({ ...run, ...over })).toBeNull();
  expect(parseRunSince({ passedAt: 1000, changed: 4, since: good })).toEqual({ passedAt: 1000, changed: 4, since: good });
  expect(parseRunSince({ passedAt: 1000 })).toEqual({ passedAt: 1000, changed: null });
  expect(parseRunSince({ ok: false, say: "Only the Editor can ask for that" })).toBeNull();
});

it("says when, and how many", () => {
  const min = 60_000;
  expect([0, 1, 20, 60, 47 * 60, 72 * 60].map((n) => agoWords(0, n * min))).toEqual(["just now", "1 minute ago", "20 minutes ago", "1 hour ago", "47 hours ago", "3 days ago"]);
  expect([sinceWords(0, 20 * min, 3), sinceWords(0, 0, 1), sinceWords(0, 0, 0), sinceWords(0, 0, null)]).toEqual([
    "Passed 20 minutes ago. 3 files changed since.", "Passed just now. 1 file changed since.", "Passed just now. No file of the project changed since.", "Passed just now. Which files changed since can't be told."]);
});
