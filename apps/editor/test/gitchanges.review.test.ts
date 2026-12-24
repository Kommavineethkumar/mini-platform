// Review one file after another and show.changes (Labs, `labsGitChanges`), as plain data: when a tick still counts, what the
// notes hand over, and which files another app means.
import { afterEach, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", () => ({ mini: {} }));
import type { DiffRow } from "../src/diff";
import { LookedStore, lookedKey, lookedOf, MAX_TICKS, markOf, needsStamp, readTicks, ticked } from "../src/gitchanges/looked";
import { type Note, notesAsk, placeOfNote } from "../src/gitchanges/notes";
import { patchOf, readPatch } from "../src/gitchanges/patch";
import { changeStarts, lineAtRow } from "../src/gitchanges/ReviewPane";
import { askedPaths, changesToShow, MAX_ASKED } from "../src/gitchanges/showChanges";
import { gitHost } from "./gitHost";

// Every answer is a real git command, on a machine that may be busy.
vi.setConfig({ testTimeout: 40_000 });
const hosts: ReturnType<typeof gitHost>[] = [];
afterEach(() => { for (const h of hosts.splice(0)) h.end(); });
const repo = () => { const h = gitHost(); hosts.push(h); h.run("init", "-q", "-b", "main"); h.put("a.txt", "one\ntwo\nthree\n"); h.put("pic.bin", "\0one"); h.commit(); return h; };
const mark = async (h: ReturnType<typeof gitHost>, path: string, stamp = "") => { const d = await h.git.diff({ base: "HEAD", includeUntracked: true, paths: [path] }); const p = patchOf(readPatch(d.patch ?? ""), path); return { mark: markOf(p, stamp), stamped: needsStamp(p) }; };

it("the mark of a change stays with git add, and moves with any edit, a picture's too", async () => {
  const h = repo();
  h.put("a.txt", "one\n2\nthree\n"); h.put("new.txt", "hello\n"); h.put("pic.bin", "\0two");
  const was = [await mark(h, "a.txt"), await mark(h, "new.txt"), await mark(h, "pic.bin")];
  expect(was.map((m) => m.stamped)).toEqual([false, false, false]);
  h.run("add", "-A");
  expect([await mark(h, "a.txt"), await mark(h, "new.txt"), await mark(h, "pic.bin")]).toEqual(was);
  h.put("a.txt", "one\n2\nthree\nfour\n"); h.put("new.txt", "hello"); h.put("pic.bin", "\0six");
  const now = [await mark(h, "a.txt"), await mark(h, "new.txt"), await mark(h, "pic.bin")];
  now.forEach((m, i) => { expect(m.mark).not.toBe(was[i]?.mark); });
});

it("where git says nothing of the lines, the file's size and time tell", () => {
  expect(needsStamp({})).toBe(true);
  expect(markOf({}, "10:1")).not.toBe(markOf({}, "10:2"));
});

it("reads kept ticks back with care, one per file, capped, and says which no longer count", () => {
  expect(readTicks("x")).toEqual([]);
  expect(readTicks([{ path: "a", mark: "h1", at: 1 }, { path: "a", mark: "h2", at: 2 }, { path: 3 }, null, { path: "", mark: "h", at: 1 }])).toEqual([{ path: "a", mark: "h2", at: 2 }]);
  let list = readTicks([]);
  for (let i = 0; i < MAX_TICKS + 5; i++) list = ticked(list, `f${i}`, "h", i + 1);
  expect([list.length, list[0]?.path]).toEqual([MAX_TICKS, `f${MAX_TICKS + 4}`]);
  expect([...lookedOf([{ path: "a", mark: "h", at: 1 }, { path: "b", mark: "h", at: 1 }, { path: "c", mark: "h", at: 1 }], new Map([["a", "h"], ["b", "i"]]))]).toEqual([["a", "looked"], ["b", "moved"]]);
});

it("two panes keep each other's ticks, and a store that refuses is not in the way", async () => {
  const kv = new Map<string, unknown>();
  let raced = false;
  const store = new LookedStore({
    get: async (k) => kv.get(k), set: async (k, v) => { kv.set(k, v); },
    compareExchange: async (k, was, v) => {
      if (!raced) { raced = true; kv.set(k, [{ path: "theirs", mark: "h", at: 1 }]); return false; }
      if (kv.get(k) !== was) return false;
      kv.set(k, v); return true;
    },
  });
  await store.change("ws", (l) => ticked(l, "mine", "h", 2));
  expect((kv.get(lookedKey("ws")) as { path: string }[]).map((t) => t.path)).toEqual(["mine", "theirs"]);
  const no = vi.spyOn(console, "warn").mockImplementation(() => {});
  const bad = new LookedStore({ get: async () => { throw new Error("no"); }, set: async () => {} });
  await bad.change("ws", (l) => l);
  expect(await bad.load("ws")).toEqual([]);
  no.mockRestore();
});

const rows: DiffRow[] = [
  { kind: "gap", count: 4 }, { kind: "ctx", a: 5, b: 5, text: "five" }, { kind: "del", a: 6, text: "six" }, { kind: "add", b: 6, text: "SIX" }, { kind: "ctx", a: 7, b: 7, text: "seven" },
  { kind: "gap", count: 9 }, { kind: "del", a: 17, text: "last" },
];
it("finds the changes, and the line of the file a removed one stands at", () => {
  expect(changeStarts(rows)).toEqual([2, 6]);
  expect([2, 3, 6].map((i) => lineAtRow(rows, i))).toEqual([6, 6, 7]);
  expect(lineAtRow([], 0)).toBeUndefined();
});

it("hands over each note with its place in words and the lines around it", () => {
  const note = (i: number, id: number, words: string): Note => { const p = placeOfNote("src/a.ts", rows, i); if (!p) throw new Error("no line"); return { ...p, id, words }; };
  expect(placeOfNote("src/a.ts", rows, 5)).toBeNull();
  const ask = notesAsk([note(3, 1, "Why capitals?"), note(6, 2, "Keep this")]);
  expect(ask.intent).toBe("ask.agent");
  expect(ask.data.prompt).toBe("I looked through the changes since my last commit. Please go through my 2 notes:\n\n1. src/a.ts:6: Why capitals?\n2. src/a.ts, a removed line (line 17 in the last commit): Keep this");
  expect(ask.data.attachments[0]?.text).toContain("Note: Why capitals?\n```diff\n five\n-six\n+SIX\n seven\n```");
});

// biome-ignore lint/suspicious/noTemplateCurlyInString: the host's own placeholder
const WS = "${workspace}";
it("takes only text from what another app sends, and finds the files in the folder, deleted ones too", async () => {
  expect(changesToShow({ paths: ["a", 3, "", null], title: "  Changed by\nthe Agent " })).toEqual({ paths: ["a"], title: "Changed by the Agent" });
  expect(changesToShow(null)).toEqual({ paths: [] });
  expect(changesToShow({ paths: Array.from({ length: 300 }, (_, i) => `f${i}`) }).paths).toHaveLength(MAX_ASKED);
  const stat = vi.fn(async (p: string) => {
    if (p === WS || p === "/home/ada/shop") return { exists: true, kind: "dir", name: "shop" };
    if (p.startsWith("/home/ada/shop/") || p.startsWith(`${WS}/`)) return { exists: false };
    throw new Error("outside");
  });
  const found = await askedPaths(["/home/ada/shop/src/a.ts", "/home/ada/shop/gone.ts", `${WS}/b.ts`, "./c.ts", "/etc/passwd", "../up.ts"], stat);
  expect([...found]).toEqual(["src/a.ts", "gone.ts", "b.ts", "c.ts"]);
});
