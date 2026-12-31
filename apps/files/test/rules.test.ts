// Folder rules: the words and the plan, and the part that acts against the real worker on a fake disk.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { markKey } from "../src/flags/model";
import { fits, isPaused, newName, planFor, problemOf, readRules, readRun, readStates, RULES_KEY, ruleWords, RUN_PREFIX, seenKey, STATE_KEY, storedRules, type Rule, type Run, type Seen } from "../src/rules/model";
import { EMPTY_MS, SETTLE_MS, type RulesInput } from "../src/rules/engine";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const NOW = new Date(2026, 11, 26, 12).getTime(), DAY = 86_400_000;
beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ["Date"] }); });
afterEach(() => { vi.useRealTimers(); });
let n = 0;
const rule = (act: Rule["act"], when: Rule["when"] = {}, more: Partial<Rule> = {}): Rule => ({ id: `r${++n}`, folder: "In", on: true, at: NOW - 1, when, act, ...more });
const start = (files: Record<string, string>, rules: Rule[], settings: Record<string, unknown> = { labsRules: true, labsFlags: true }) => {
  const f = fakeCtx(files);
  f.ctx.settings = settings;
  f.store.set(RULES_KEY, { v: 1, rules });
  const run = (input: RulesInput = {}) => worker["files.rules.run.v1"](input, f.ctx) as Promise<Awaited<ReturnType<typeof worker["files.rules.run.v1"]>>>;
  const undo = (id = "") => worker["files.rules.undo.v1"]({ id }, f.ctx);
  const put = (path: string, content = "x", mtime = Date.now()) => f.files.set(path, { content, kind: "file", mtime });
  /** A file comes in, is seen, stands still, and the rules get their turn. */
  const settle = async (input?: RulesInput) => { await run(input); vi.setSystemTime(Date.now() + SETTLE_MS + 1); return run(input); };
  const paths = () => [...f.files.keys()].sort();
  return { ...f, run, undo, put, settle, paths, seen: (folder = "In") => f.store.get(seenKey(folder)) as Seen, states: () => readStates(f.store.get(STATE_KEY)), record: (id: string) => readRun(f.store.get(RUN_PREFIX + id)) as Run };
};
const move = (to: string, into?: "month" | "year" | "kind") => ({ do: "move" as const, to, ...(into ? { into } : {}) });

it("says a rule in plain words, and what does not fit", () => {
  expect(ruleWords(rule(move("Trips/Photos", "month"), { kinds: ["pictures", "video"], words: ["lisbon"], mb: 10, days: 2 }))).toBe("When a picture or a video that has “lisbon” in its name, is larger than 10 MB and has not changed for 2 days arrives, move it to Photos, by month");
  expect(ruleWords(rule(move("In", "kind")))).toBe("When a file arrives, move it into a folder here, by kind");
  expect(ruleWords(rule({ do: "rename", pattern: "{date} {name}" }))).toBe("When a file arrives, rename it to “(date) (its name)”");
  expect(fits({ words: ["Résumé"] }, { name: "my re\u0301sume\u0301.pdf", size: 1 }, NOW).yes).toBe(true);
  expect(fits({ days: 3 }, { name: "a.txt", size: 1, mtime: NOW - DAY }, NOW)).toMatchObject({ yes: false, later: true });
  expect(problemOf(rule(move("In")))).toContain("in this folder already");
  expect(problemOf(rule(move("In", "kind")))).toBe("");
  expect(problemOf(rule(move(".mini-trash/x")))).toContain("Files' own");
  expect(problemOf(rule({ do: "rename", pattern: "a/{name}" }))).not.toBe("");
});

it("names a file once, however often it is asked", () => {
  const file = { name: "Scan.pdf", size: 1, mtime: NOW };
  expect(newName("{date} {name}", file, NOW)).toBe("2026-12-26 Scan.pdf");
  expect(newName("{date} {name}", { ...file, name: "2026-12-26 Scan.pdf" }, NOW)).toBe("2026-12-26 Scan.pdf");
  expect(newName("{kind} {year}", { ...file, name: "Document 2026 3.pdf" }, NOW)).toBe("Document 2026 3.pdf");
});

it("goes through the rules in their order: each once, and a move is the last", () => {
  const a = rule({ do: "rename", pattern: "{date} {name}" }), b = rule({ do: "copy", to: "Backup" }, { words: ["2026-12-26"] }), c = rule(move("Out")), d = rule(move("Never"));
  const plan = planFor([a, b, c, d], { name: "a.txt", size: 1, mtime: NOW }, "In", NOW);
  expect(plan.steps.map((s) => [s.rule.id, s.to ?? s.name])).toEqual([[a.id, "2026-12-26 a.txt"], [b.id, "Backup"], [c.id, "Out"]]);
  // What rests holds the ones after it.
  expect(planFor([a, c], { name: "a.txt", size: 1, mtime: NOW }, "In", NOW, { states: { [a.id]: { fails: 3, pausedAt: NOW } } })).toEqual({ steps: [], stay: true });
});

it("a rule this Files can't read stays where it is stored", () => {
  const odd = { id: "x", folder: "In", act: { do: "burn" } }, mine = rule(move("Out")), raw = { v: 1, rules: [odd, mine] };
  expect(readRules(raw).map((r) => r.id)).toEqual([mine.id]);
  expect(storedRules(raw, []).rules).toEqual([odd]);
});

it("leaves what was there, moves what comes in once it stands still, and never over another file", async () => {
  const f = start({ "In/old.png": "old", "Pics/new.png": "first" }, [rule(move("Pics"), { kinds: ["pictures"] })]);
  expect(await f.run()).toMatchObject({ done: 0, runs: [] });
  f.put("In/new.png", "second"); f.put("In/notes.txt");
  expect(await f.run()).toMatchObject({ done: 0, again: SETTLE_MS });
  // Still growing: it waits again.
  vi.setSystemTime(Date.now() + SETTLE_MS + 1); f.put("In/new.png", "second and more");
  expect(await f.run()).toMatchObject({ done: 0, again: SETTLE_MS });
  vi.setSystemTime(Date.now() + SETTLE_MS + 1);
  const out = await f.run();
  expect(out).toMatchObject({ done: 1, stayed: 0, moved: [{ from: "In/new.png", to: "Pics/new 2.png" }], text: "1 file moved." });
  expect(f.paths()).toEqual(["In/notes.txt", "In/old.png", "Pics/new 2.png", "Pics/new.png"]);
  expect(f.files.get("Pics/new.png")?.content).toBe("first");
  expect(f.record(out.runs[0] ?? "").entries[0]).toMatchObject({ did: "moved", why: "a picture", name: "new.png", to: "Pics/new 2.png" });
  expect(await f.run()).toMatchObject({ done: 0 });
});

it("waits for a download and for an empty file, and for a file that is being edited", async () => {
  const f = start({ "In/a": "a" }, [rule(move("Out"))]);
  await f.run();
  f.put("In/film.mp4", "part"); f.put("In/film.mp4.part", "rest"); f.put("In/empty.txt", ""); f.put("In/draft.md", "d");
  await f.settle({ hold: ["In/draft.md"] });
  expect(f.paths().filter((p) => p.startsWith("Out"))).toEqual([]);
  f.files.delete("In/film.mp4.part");
  await f.settle();
  expect(f.paths().filter((p) => p.startsWith("Out"))).toEqual(["Out/draft.md", "Out/film.mp4"]);
  vi.setSystemTime(Date.now() + EMPTY_MS);
  await f.run();
  expect(f.paths()).toContain("Out/empty.txt");
});

it("two folders can't pass a file back and forth, and what the person puts back stays", async () => {
  const f = start({ "In/k": "k", "Out/k2": "k" }, [rule(move("Out")), rule(move("In"), {}, { folder: "Out" })]);
  await f.run();
  f.put("In/a.txt", "a", NOW);
  for (let i = 0; i < 5; i++) await f.settle();
  expect(f.paths()).toEqual(["In/k", "Out/a.txt", "Out/k2"]);
  // Back by hand: the person's own.
  const file = f.files.get("Out/a.txt"); f.files.delete("Out/a.txt"); if (file) f.files.set("In/a.txt", file);
  for (let i = 0; i < 3; i++) await f.settle();
  expect(f.paths()).toEqual(["In/a.txt", "In/k", "Out/k2"]);
});

it("a file that stays is not new for another name: what waits for its age goes on waiting under it", async () => {
  const f = start({ "In/k.txt": "k" }, [rule(move("Bills"), { words: ["bill"], days: 2 })]);
  await f.run();
  f.put("In/bill 1.txt", "a");
  await f.settle();
  await worker["files.rename.v1"]({ path: "In/k.txt", name: "bill k.txt" }, f.ctx); await worker["files.rename.v1"]({ path: "In/bill 1.txt", name: "bill one.txt" }, f.ctx);
  vi.setSystemTime(Date.now() + 3 * DAY);
  for (let i = 0; i < 3; i++) await f.settle();
  expect(f.paths()).toEqual(["Bills/bill one.txt", "In/bill k.txt"]);
});

it("an age comes in time, and the file is not asked about again after that", async () => {
  const f = start({ "In/k": "k" }, [rule(move("Older"), { days: 2 })]);
  await f.run();
  f.put("In/a.txt", "a");
  await f.settle();
  expect(f.seen().wait).toHaveProperty("a.txt");
  vi.setSystemTime(Date.now() + 2 * DAY);
  await f.run();
  expect(f.paths()).toEqual(["In/k", "Older/a.txt"]);
});

it("copies, renames and marks in one run, and one Undo takes all of it back", async () => {
  const f = start({ "In/k": "k" }, [rule({ do: "mark", mark: "green" }), rule({ do: "rename", pattern: "{date} {name}" }), rule({ do: "copy", to: "Backup/Deep" }), rule(move("Out", "month"))]);
  await f.run();
  f.put("In/bill.pdf", "bill");
  const out = await f.settle();
  expect(out.done).toBe(4);
  expect(f.paths()).toEqual(["Backup/Deep/2026-12-26 bill.pdf", "In/k", "Out/2026-12 December/2026-12-26 bill.pdf"]);
  expect(f.store.get(markKey("Out/2026-12 December/2026-12-26 bill.pdf"))).toMatchObject({ mark: "green" });
  const back = await f.undo(out.runs[0]);
  expect(back).toMatchObject({ back: 4, left: [], text: "All of it is undone." });
  expect(f.paths().filter((p) => !p.startsWith(".mini-trash"))).toEqual(["In/bill.pdf", "In/k"]);
  expect([...f.dirs].filter((d) => !d.startsWith(".mini"))).toEqual([]);
  // It is the person's now: the rules leave it alone.
  await f.settle();
  expect(f.paths()).toContain("In/bill.pdf");
});

it("Undo leaves a changed copy and a taken name, and says so", async () => {
  const f = start({ "In/k": "k" }, [rule({ do: "copy", to: "Backup" }), rule(move("Out"))]);
  await f.run();
  f.put("In/a.txt", "a");
  const out = await f.settle();
  f.put("Backup/a.txt", "changed", NOW + DAY); f.put("In/a.txt", "another");
  const back = await f.undo(out.runs[0]);
  expect(back.back).toBe(0);
  expect(back.left.map((x) => x.reason)).toEqual(["Another file has its old name now", "The copy was changed since, so it stays"]);
  expect(f.files.get("In/a.txt")?.content).toBe("another");
  await expect(f.undo("rules_nope")).rejects.toMatchObject({ code: "not_found" });
});

it("a rule that keeps failing rests and says why, and goes on once it is turned on again", async () => {
  const bad = rule(move("Out")), f = start({ "In/k": "k", Out: "a file, not a folder" }, [bad]);
  await f.run();
  f.put("In/a.txt", "a");
  await f.settle();
  for (let i = 0; i < 4; i++) { vi.setSystemTime(Date.now() + 10 * 60_000); await f.run(); }
  expect(isPaused(bad, f.states())).toBe(true);
  expect(f.states()[bad.id]?.why).toMatch(/not a folder/);
  expect(f.paths()).toContain("In/a.txt");
  const count = [...f.store.keys()].filter((k) => k.startsWith(RUN_PREFIX)).length;
  vi.setSystemTime(Date.now() + DAY); await f.run();
  expect([...f.store.keys()].filter((k) => k.startsWith(RUN_PREFIX)).length).toBe(count);
  f.files.delete("Out"); f.store.set(RULES_KEY, { v: 1, rules: [{ ...bad, at: Date.now() }] });
  vi.setSystemTime(Date.now() + 1); await f.run();
  expect(f.paths()).toContain("Out/a.txt");
});

it("runs on what is here only when asked, only on the files that were shown, and one rule alone if so asked", async () => {
  const off = rule(move("Off"), { kinds: ["pictures"] }, { on: false }), f = start({ "In/a.png": "a", "In/b.png": "b", "In/c.txt": "c" }, [rule(move("Text"), { kinds: ["documents"] }), off]);
  await f.run();
  expect(await f.run({ folder: "In", here: { names: ["a.png", "c.txt"] } })).toMatchObject({ done: 1 });
  expect(await f.run({ folder: "In", here: { names: ["a.png"], rule: off.id } })).toMatchObject({ done: 1 });
  expect(f.paths()).toEqual(["In/b.png", "Off/a.png", "Text/c.txt"]);
});

it("does nothing in a code project, while another run is at work, or with the switch off", async () => {
  const code = rule(move("Out")), f = start({ "In/package.json": "{}", "In/k": "k" }, [code]);
  await f.run(); f.put("In/a.txt"); await f.settle();
  expect(f.paths()).toContain("In/a.txt");
  expect(f.states()[code.id]?.why).toBeTruthy();
  f.store.set("files:rules:lock", { id: "x", until: Date.now() + 5000 });
  expect(await f.run()).toMatchObject({ busy: true });
  const g = start({ "In/k": "k" }, [rule(move("Out"))], {});
  await g.settle(); g.put("In/a.txt"); await g.settle();
  expect(g.paths()).toEqual(["In/a.txt", "In/k"]);
  expect([...g.store.keys()]).toEqual([RULES_KEY]);
});

it("the rules go along when their folder, or the one they fill, gets another name", async () => {
  const f = start({ "In/k": "k", "Out/o": "o" }, [rule(move("Out"))]);
  await f.run();
  await worker["files.rename.v1"]({ path: "In", name: "Inbox" }, f.ctx); await worker["files.rename.v1"]({ path: "Out", name: "Done" }, f.ctx);
  expect(readRules(f.store.get(RULES_KEY))[0]).toMatchObject({ folder: "Inbox", act: { to: "Done" } });
  f.put("Inbox/a.txt"); await f.settle();
  expect(f.paths()).toEqual(["Done/a.txt", "Done/o", "Inbox/k"]);
});

it("what the rules did can still be undone after a folder of it was renamed", async () => {
  const f = start({ "In/old.txt": "o", "Pics/p.png": "p" }, [rule(move("Pics"), { kinds: ["pictures"] })]);
  await f.run(); f.put("In/new.png", "n");
  const id = (await f.settle()).runs[0] ?? "";
  await worker["files.rename.v1"]({ path: "Pics", name: "Photos" }, f.ctx);
  await worker["files.rename.v1"]({ path: "In", name: "Inbox" }, f.ctx);
  expect(f.record(id)).toMatchObject({ folder: "Inbox", entries: [{ from: "Inbox/new.png", to: "Photos/new.png" }] });
  expect(await f.undo(id)).toMatchObject({ back: 1, left: [], text: "All of it is undone.", folder: "Inbox" });
  expect(f.paths()).toEqual(["Inbox/new.png", "Inbox/old.txt", "Photos/p.png"]);
});

it("a folder a rule made goes once its last file is back, also when that took two tries", async () => {
  const f = start({ "In/old.txt": "o" }, [rule(move("Out/Texts"))]);
  await f.run(); f.put("In/a.txt", "a"); f.put("In/b.txt", "b");
  const id = (await f.settle()).runs[0] ?? "";
  f.put("In/b.txt", "another");
  expect(await f.undo(id)).toMatchObject({ back: 1, left: [{ name: "b.txt" }] });
  expect(f.dirs.has("Out/Texts")).toBe(true);
  f.files.delete("In/b.txt");
  expect(await f.undo(id)).toMatchObject({ back: 1, left: [] });
  expect([...f.dirs]).toEqual([]);
  // A folder of that name the person makes later is theirs.
  f.dirs.add("Out"); await f.undo(id);
  expect([...f.dirs]).toEqual(["Out"]);
});
