// Errors from your last run (Labs, `labsRunErrors`), the plain part: which file a full path is, what comes next, the words and the hand-off.
import { expect, it, vi } from "vitest";
import type { LastRun } from "@mini/sdk/last-run";
import { fitLastRun, parseLastRun } from "@mini/sdk/last-run";
import { aboutHere, askFiles, type DeskRun, errorsIn, listNote, nextError, rootOf, runAsk, runWords, sameCommand, type RunError, whoseRun } from "../src/runerrors/model";

const run = (o: Partial<LastRun> = {}): LastRun => ({
  id: "r-1", command: "npm run typecheck", folder: "/home/pat/shop", endedAt: 10_000, took: 1000, exit: 2, errors: 2, warnings: 0, left: null, tries: 1, running: false,
  files: [{ path: "/home/pat/shop/src/cart.ts", problems: [{ line: 17, words: "b" }, { line: 11, column: 3, words: "a" }] }, { path: "/usr/other/x.ts", problems: [{ line: 1, words: "c" }] }], ...o,
});
const stat = (root: string) => vi.fn(async (p: string) => {
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the host's placeholder
  if (p === "${workspace}") return { exists: true, kind: "dir", name: root.split("/").at(-1) };
  if (p === root || p.startsWith(`${root}/`)) return { exists: true, kind: "dir", name: "x" };
  throw new Error("outside");
});

it("finds the workspace folder once, and then asks the host nothing more", async () => {
  const s = stat("/home/pat/shop"), root = await rootOf(run(), s, null), asked = s.mock.calls.length;
  expect(root).toBe("/home/pat/shop/");
  expect(asked).toBeLessThanOrEqual(3);
  expect(await rootOf(run({ id: "r-2" }), s, root)).toBe(root);
  expect(s.mock.calls.length).toBe(asked);
  expect(await rootOf(run({ folder: "/home/pat/shop/packages/a" }), s, null)).toBe("/home/pat/shop/");
  expect(await rootOf(run({ folder: "" }), s, null)).toBe("/home/pat/shop/");
  expect(await rootOf(run({ folder: "/tmp/x", files: [] }), s, null)).toBeNull();
});

it("lists only files of the folder, from the top, and says what it leaves out", () => {
  const e = errorsIn(run({ errors: 5 }), "/home/pat/shop/");
  expect(e).toEqual([{ file: "src/cart.ts", line: 11, column: 3, words: "a", warning: false }, { file: "src/cart.ts", line: 17, words: "b", warning: false }]);
  expect(listNote(run({ errors: 5 }), e)).toBe("1 more in files outside your workspace folder. 2 more are not listed here.");
  expect(aboutHere(run(), "/home/pat/shop/", e)).toBe(true);
  expect(aboutHere(run({ folder: "/usr/other" }), "/home/pat/shop/", [])).toBe(false);
  expect(aboutHere(run({ files: [], exit: 0, errors: 0 }), "/home/pat/shop/", [])).toBe(true);
});

it("steps over warnings and edited lines, and round at the end", () => {
  const e = (file: string, warning = false): RunError => ({ file, line: 1, words: "x", warning });
  const list = [e("a"), e("a", true), e("b"), e("c")];
  expect([nextError(list, new Set(), -1, 1), nextError(list, new Set(), 0, 1), nextError(list, new Set([2]), 0, 1), nextError(list, new Set(), 3, 1), nextError(list, new Set(), 0, -1)]).toEqual([0, 2, 3, 0, 3]);
  expect(nextError(list, new Set([0, 2, 3]), 0, 1)).toBe(2); // only edited ones are left: still a way there
  expect(nextError([e("a", true), e("b", true)], new Set(), 0, 1)).toBe(1); // warnings only
  expect(nextError([], new Set(), 0, 1)).toBeNull();
});

it("knows a command Run and fix started, so it is marked once", () => {
  expect(sameCommand(run(), " npm run typecheck ")).toBe(true);
  expect(sameCommand(run(), "npm test")).toBe(false);
  expect(sameCommand(run({ command: null }), "")).toBe(false);
  const long = `npx tsc ${"--strict ".repeat(60)}`;
  expect(sameCommand(fitLastRun(run({ command: long })).run as LastRun, long)).toBe(true);
});

it("beside Run and fix, the run that finished last is the one to show", () => {
  const mine = run({ command: "npm test", endedAt: 10_000, took: 2_000 });
  const desk = (o: object): DeskRun => ({ phase: "failed", what: { command: "npm test" }, startedAt: 7_900, ms: 2_300, result: {}, ...o });
  expect(whoseRun(mine, null)).toBe("ours");
  expect(whoseRun(mine, desk({}))).toBe("theirs"); // that very run, told twice
  expect(whoseRun({ ...mine, endedAt: 10_250 }, desk({}))).toBe("theirs"); // … though told with a slower clock
  expect(whoseRun({ ...mine, endedAt: 20_000 }, desk({}))).toBe("ours"); // by hand, later
  expect(whoseRun({ ...mine, command: "npx eslint .", endedAt: 10_300 }, desk({}))).toBe("ours");
  expect(whoseRun({ ...mine, command: "npx eslint .", endedAt: 9_000 }, desk({}))).toBe("theirs");
  expect(whoseRun({ ...mine, endedAt: 5_000 }, desk({ phase: "passed", result: null }))).toBe("theirs");
  expect(whoseRun({ ...mine, endedAt: 5_000 }, desk({ phase: "running", ms: 0, result: null }))).toBe("marks");
  expect(whoseRun({ ...mine, endedAt: 5_000 }, desk({ phase: "refused", ms: 1, result: null }))).toBe("marks"); // nothing ran
  expect(whoseRun(mine, desk({ phase: "running", ms: 0, result: null }))).toBe("theirs"); // its end was told here first
  expect(whoseRun(mine, desk({ phase: "idle", what: null, result: null }))).toBe("ours");
});

it("says how the run stands", () => {
  expect(runWords(run()).words).toBe("Last run: 2 errors");
  expect(runWords(run({ errors: 1 })).words).toBe("Last run: 1 error");
  expect(runWords(run({ errors: 1, left: { now: 1, of: 2 } })).words).toBe("1 of 2 errors left");
  expect(runWords(run({ running: true })).words).toBe("Running again");
  expect(runWords(run({ exit: 0, errors: 0 })).words).toBe("Last run passed");
  expect(runWords(run({ errors: 0, warnings: 3 })).words).toBe("Last run: 3 warnings");
  expect(runWords(run({ errors: 0 })).words).toBe("Last run failed");
});

it("asks with the command, the errors and the code around them, and no file that may hold keys", () => {
  const errors: RunError[] = [{ file: "src/a.ts", line: 10, words: "bad", warning: false }, { file: "src/a.ts", line: 14, words: "worse", warning: false }, { file: ".env.ts", line: 1, words: "k", warning: false }];
  expect(askFiles(errors)).toEqual(["src/a.ts"]);
  const text = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join("\n");
  const { data } = runAsk(run({ errors: 4 }), errors, new Set([1]), new Map([["src/a.ts", text]]));
  expect(data.prompt).toBe("Fix the errors from my last run.");
  expect(data.attachments[0]?.text).toContain("Command: npm run typecheck\nFolder: /home/pat/shop\nExit code: 2");
  expect(data.attachments[0]?.text).toContain("src/a.ts:14 worse (this line was changed since the run)");
  expect(data.attachments[0]?.text).toContain("and 1 more");
  expect(data.attachments.slice(1).map((a) => a.title)).toEqual(["src/a.ts:5–19"]);
  expect(data.attachments[1]?.text).toContain("line 5\n");
});

it("reads nothing it cannot trust from the link", () => {
  expect(parseLastRun(fitLastRun(run()))).toEqual(run());
  for (const v of [null, {}, { v: 2, run: run() }, { v: 1, run: { id: "x" } }, { v: 1, run: { ...run(), exit: "2" } }]) expect(parseLastRun(v)).toBeNull();
  expect(parseLastRun({ v: 1, run: { ...run(), files: [{ path: "/a\nb", problems: [{ line: 1, words: "x" }] }, { path: "/a", problems: [{ line: -1, words: "x" }, { line: 2, words: "ok\u001b[31m" }] }] } })?.files).toEqual([{ path: "/a", problems: [{ line: 2, words: "ok [31m" }] }]);
});
