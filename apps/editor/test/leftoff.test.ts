// Where you left off in the code (Labs, ../src/leftoff): when it speaks, its words, and what goes to the Agent.
import { expect, it } from "vitest";
import type { ChangedFile } from "../src/gitchanges/model";
import { catchUpAsk, CATCH_UP, due, fileRows, type LeftOff, whereNote, worthSaying } from "../src/leftoff/model";
import { partHere } from "../src/leftoff/partHere";

const at = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m).getTime();

it("speaks after a real break or on a new day, once a day", () => {
  expect(due({ used: 0 }, at(24, 9))).toBe(false); // never used here
  expect(due({ used: at(24, 9) }, at(24, 12))).toBe(false);
  expect(due({ used: at(24, 9) }, at(24, 13))).toBe(true);
  expect(due({ used: at(23, 23, 50) }, at(24, 0, 10))).toBe(false); // midnight in the middle of work
  expect(due({ used: at(23, 23) }, at(24, 0, 30))).toBe(true);
  expect(due({ used: at(23, 18), told: at(24, 8) }, at(24, 20))).toBe(false);
  expect(due({ used: at(23, 18), told: at(23, 8) }, at(24, 9))).toBe(true);
});

const file = (path: string, o: Partial<ChangedFile> = {}): ChangedFile => ({ path, kind: "changed", secret: false, added: 1, removed: 0, ...o });
const none: LeftOff = { drafts: [], pins: [] };

it("says nothing when there is nothing worth saying", () => {
  expect(worthSaying(none)).toBe(false);
  expect(worthSaying({ ...none, pins: ["a"], git: { branch: "main", files: [] } })).toBe(false);
  expect(worthSaying({ ...none, drafts: ["a"] })).toBe(true);
});
it("names three files a line and counts the rest; a deleted one is not a press", () => {
  const rows = fileRows({ drafts: ["src/a.ts"], pins: ["x"], git: { branch: "main", files: [file("p/a"), file("p/b", { kind: "deleted" }), file("c"), file("d"), file("e")] } });
  expect(rows.map((r) => r.label)).toEqual(["Not committed", "Not saved", "Pinned"]);
  expect(rows[0]).toMatchObject({ lead: "5 files on main", more: 2, files: [{ name: "a", opens: true }, { name: "b", opens: false }, { name: "c" }] });
  expect(fileRows({ ...none, git: { branch: "main", files: [] } })).toEqual([]);
});

const PATCH = "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-x\n+y\ndiff --git a/.env b/.env\n--- a/.env\n+++ b/.env\n@@ -1 +1 @@\n-K=1\n+K=TOPSECRET\n";
it("asks the Agent with where things stood and the changes, never of a file with secrets", () => {
  const l: LeftOff = { edit: { path: "a.ts", line: 7, at: at(23, 18), part: { word: "in", name: "total" } }, git: { branch: "main", files: [file(".env", { secret: true }), file("a.ts")] }, drafts: [".env", "b.ts"], pins: [] };
  const ask = catchUpAsk(l, PATCH, at(24, 9)), all = JSON.stringify(ask);
  expect(ask.data.prompt).toMatch(new RegExp(`^${CATCH_UP.replace(".", "\\.")} 1 changed file is not attached, because it may hold passwords or keys\\.$`));
  expect(ask.data.attachments).toHaveLength(2);
  expect(ask.data.attachments[0]?.text).toMatch(/Branch: main\nLast edited: a\.ts, line 7, in `total` \(yesterday .*\)\nChanged since the last commit: 2 files\n- a\.ts \(changed, 1 added, 0 removed\)\n- 1 more not named here\nEdits not saved yet: b\.ts/);
  expect(all).not.toMatch(/TOPSECRET|\.env/);
  expect(whereNote({ ...none, edit: { path: ".env", line: 2, at: 1 } }, 2)).toBe("");
  expect(catchUpAsk({ ...none, drafts: ["b.ts"] }, "", 1).data).toMatchObject({ prompt: CATCH_UP, attachments: [{ title: "Where I left off" }] });
});

it("names the function or heading a line is in, and says near when it is only close", async () => {
  const ts = "export function total(a: number) {\n  const b = a;\n  return b;\n}\n\nconsole.log(1);\n";
  expect(await partHere("a.ts", ts, 3)).toEqual({ word: "in", name: "total" });
  expect(await partHere("a.ts", ts, 1)).toEqual({ word: "in", name: "total" });
  expect(await partHere("a.ts", ts, 6)).toEqual({ word: "near", name: "total" });
  expect(await partHere("a.md", "# Top\n\ntext\n\n## Install it\n\nrun\n", 7)).toEqual({ word: "under", name: "Install it" });
  expect(await partHere("a.txt", "plain", 1)).toBeUndefined();
});
