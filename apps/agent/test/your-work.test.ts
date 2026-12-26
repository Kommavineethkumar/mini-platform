// "From your work" (ui/yourwork): what the chips say, what is only named, and which files "@" offers. Pure parts.
import { describe, expect, it } from "vitest";
import type { LastRun } from "@mini/sdk/last-run";
import { pathSafety } from "../../files/src/policy";
import { changedFiles } from "../src/ui/yourwork/changed";
import { changesText, readChanges } from "../src/ui/yourwork/changesChip";
import { fileHits, placeQuery } from "../src/ui/yourwork/files";
import { runSub, runText } from "../src/ui/yourwork/look";
import { placeText } from "../src/ui/yourwork/place";
import { maySecret } from "../src/ui/yourwork/secrets";

const f = (path: string, index: string, worktree: string, o = {}) => ({ path, index, worktree, staged: false, unstaged: true, untracked: index === "?", conflicted: false, ...o });
const status = (files: unknown[], head: string | null = "abc") => ({ repo: "/w", branch: "main", head, upstream: null, ahead: 0, behind: 0, files, clean: !files.length }) as never;
const part = (path: string, line: string) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-old\n+${line}`;

describe("what changed since the last commit", () => {
  it("names each file once with what happened to it, and nothing before the first commit", () => {
    const files = [f("src/a.ts", ".", "M"), f("new.ts", "?", "?"), f("b.ts", "R", ".", { origPath: ".env.old" }), f("gone.ts", "D", "."), f("gone.ts", "?", "?")];
    expect(changedFiles(status(files))).toEqual([
      { path: "src/a.ts", kind: "changed", secret: false }, { path: "new.ts", kind: "new", secret: false },
      { path: "b.ts", from: ".env.old", kind: "renamed", secret: true }, { path: "gone.ts", kind: "changed", secret: false },
    ]);
    expect(changedFiles(status(files, null))).toEqual([]);
  });

  it("never asks git for the lines of a file that may hold keys, and only names it", async () => {
    const asked: unknown[] = [];
    const git = { status: async () => status([f("src/a.ts", ".", "M"), f(".env", ".", "M"), f("--odd", "?", "?")]), diff: async (o: unknown) => { asked.push(o); return { patch: `${part("src/a.ts", "new")}\n${part(".env", "KEY=hunter2")}\n`, truncated: false }; } };
    const chip = await readChanges({ mini: { git } } as never);
    expect(asked).toEqual([{ base: "HEAD", includeUntracked: true, paths: ["src/a.ts", "./--odd"] }]);
    expect(chip).toMatchObject({ kind: "file", refId: "work:changes", label: "Changes since last commit, 3 files" });
    expect(chip.text).toContain("+new");
    expect(chip.text).toContain("- .env (changed; it may hold passwords or keys, so its lines are not here)");
    expect(chip.text).not.toContain("hunter2");
  });

  it("keeps within one attachment and says what did not fit", () => {
    const files = ["a.ts", "b.ts", "c.ts"].map((path) => ({ path, kind: "changed" as const, secret: false }));
    const text = changesText(files, `${part("a.ts", "x".repeat(100))}\n${part("b.ts", "y".repeat(60_000))}\n${part("c.ts", "z")}\n`, false);
    expect(text.length).toBeLessThanOrEqual(40_000);
    expect(text).toContain("+z");
    expect(text).toContain("Too long to add the lines of b.ts.");
    const one = changesText(files.slice(0, 1), part("a.ts", `short\n+${"y\n+".repeat(40_000)}`).replace("+1 @@", "+1,40002 @@"), false);
    expect(one.length).toBeLessThanOrEqual(40_000);
    expect(one).toContain("Only the first part of a.ts is here.");
  });

  it("says in plain words when there is nothing, or git does not answer", async () => {
    await expect(readChanges({ mini: { git: { status: async () => status([]) } } } as never)).rejects.toThrow("Nothing has changed since your last commit.");
    await expect(readChanges({ mini: { git: { status: async () => { throw new Error("x"); } } } } as never)).rejects.toThrow("could not be read just now");
  });

  it("knows the same files as the Files app does", () => {
    for (const p of ["src/a.ts", ".env", ".env.local", "a/.ssh/x", "k.pem", "id.key", "tokens/a", "x/.config/gcloud/a", "keys.ts"]) expect(maySecret(p), p).toBe(pathSafety(p).blocked);
  });
});

describe("a file with a place in it", () => {
  const body = "one\ntwo\nthree\nfour\n";
  it("shows the line or the selection first, then the whole file", () => {
    expect(placeText({ path: "a.ts", line: 2, from: "editor" }, body)).toBe(`File: a.ts\nThe person is on line 2 in the Editor:\n2: two\n\nThe whole file:\n${body}`);
    expect(placeText({ path: "a.ts", line: 2, to: 3, selected: true, from: "editor" }, body)).toContain("The person selected lines 2 to 3 in the Editor:\n2: two\n3: three\n");
    expect(placeText({ path: "a.ts", line: 9, from: "typed" }, body)).toContain("The person means line 9, but the file has only 4 lines.");
  });
  it("does not guess at lines while there are edits that are not saved", () => {
    const text = placeText({ path: "a.ts", line: 2, from: "editor", unsaved: true }, body);
    expect(text).toContain("edits that are not saved");
    expect(text).not.toContain("2: two");
  });
  it("keeps the lines around the place when the file is too long", () => {
    const long = Array.from({ length: 20_000 }, (_, i) => `line number ${i + 1}`).join("\n");
    const text = placeText({ path: "a.ts", line: 10_000, from: "typed" }, long);
    expect(text.length).toBeLessThanOrEqual(40_000);
    expect(text).toMatch(/too long to add whole\. Its lines \d+ to \d+ of 20000/);
    expect(text).toContain("\nline number 10000\n");
    expect(text).not.toContain("line number 1\n");
  });
});

describe("the last errors", () => {
  const run: LastRun = { id: "r", command: "npm run typecheck", folder: "/w", endedAt: 1, took: 1, exit: 2, errors: 3, warnings: 0, files: [{ path: "/w/src/a.ts", problems: [{ line: 11, column: 3, words: "no" }] }], left: null, tries: 1, running: false };
  it("says the command and what it named, and that it runs again", () => {
    expect(runSub(run)).toBe("npm run typecheck, failed, 3 errors");
    expect(runSub({ ...run, command: null, errors: 1, running: true })).toBe("The command was not kept, failed, 1 error, running again now");
    expect(runText(run)).toContain("src/a.ts:11:3 no\nand 2 more");
  });
});

describe("files for @", () => {
  const m = (path: string) => ({ path, name: "", folder: "" });
  it("reads the line after a name", () => {
    expect(placeQuery("cart.ts:12")).toEqual({ path: "cart.ts", line: 12 });
    expect(placeQuery("src/cart.ts:12:4")).toEqual({ path: "src/cart.ts", line: 12 });
    expect(placeQuery("cart.ts")).toEqual({ path: "cart.ts" });
  });
  it("puts the file in front, the open and the changed ones before the found ones, each once", () => {
    const near = [{ path: "lib/cart.css", why: "changed" as const }, { path: "src/cart.ts", why: "open" as const }, { path: "src/cart.ts", why: "changed" as const }, { path: "cart/index.ts", why: "front" as const }, { path: ".env.cart", why: "open" as const }];
    expect(fileHits(near, [m("test/cart.test.ts"), m("src/cart.ts")], "cart").map((h) => [h.path, h.sub])).toEqual([
      ["src/cart.ts", "src · open in the Editor"], ["lib/cart.css", "lib · changed"], ["test/cart.test.ts", "test"],
    ]);
  });
  it("matches where a word of the name starts, and anywhere once it can only be a file", () => {
    const found = [m("sample.ts"), m("my-ample.ts"), m("theAmple.ts"), m("ample.ts")];
    expect(fileHits([], found, "ample").map((h) => h.path)).toEqual(["my-ample.ts", "theAmple.ts", "ample.ts"]);
    expect(fileHits([], found, "ample.ts:3")).toHaveLength(4);
    expect(fileHits([], [m("src/a/cart.ts"), m("lib/cart.ts")], "a/cart").map((h) => h.path)).toEqual(["src/a/cart.ts"]);
  });
});
