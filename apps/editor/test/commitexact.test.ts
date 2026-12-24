// Review and commit (Labs, `labsCommit`): the commit as the host's one step, against git itself, and the way back to the longer
// one where a Mini does not have it.
import { afterEach, beforeEach, expect, it } from "vitest";
import { makeExactly } from "../src/commit/exactly";
import { type Change, changesOf } from "../src/commit/model";
import { type Picks, partsOf } from "../src/commit/parts";
import { PartsRefused } from "../src/commit/stageParts";
import { gitHost, refusal } from "./gitHost";

const LINES = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`), text = (l: readonly string[]) => `${l.join("\n")}\n`;
const edited = (at: Record<number, string>) => text(LINES.map((l, i) => at[i + 1] ?? l));
let h: ReturnType<typeof gitHost>;
beforeEach(() => { h = gitHost(); h.run("init", "-q", "-b", "main"); h.put("a.txt", text(LINES)); h.put("b.txt", "b\n"); h.put("c.txt", "c\n"); h.commit(); });
afterEach(() => h.end());

const slow = 40_000;
type Asked = Parameters<typeof makeExactly>[0];
const over = (more: object = {}) => makeExactly((() => ({ ...h.git, ...more })) as unknown as Asked);
const chosen = async (...paths: string[]): Promise<Change[]> => changesOf(await h.git.status()).filter((c) => paths.includes(c.path));
const some = async (path: string, ...n: number[]): Promise<Picks> => { const ps = partsOf((await h.git.diff({ base: "HEAD", paths: [path] })).patch ?? "", path) ?? []; return { parts: ps.map(({ id, a, an }) => ({ id, a, an })), off: ps.flatMap((p, i) => (n.includes(i) ? [] : [p.id])) }; };
const wanted = (over: object) => ({ repo: "", head: h.run("rev-parse", "HEAD").trim(), message: "Part of it", amend: false, chosen: [] as Change[], picks: new Map<string, Picks>(), untrack: new Set<string>(), ...over });

it("whole files and parts of one go in together, with one command that writes, and the rest is as it was", async () => {
  h.put("a.txt", edited({ 5: "FIVE", 30: "THIRTY" })); h.put("new.txt", "n\n"); h.remove("b.txt"); h.put("c.txt", "C\n"); h.run("add", "c.txt");
  const made = await over()(wanted({ chosen: await chosen("a.txt", "new.txt", "b.txt"), picks: new Map([["a.txt", await some("a.txt", 1)]]) }));
  expect(made?.short).toBe(h.run("rev-parse", "--short", "HEAD").trim());
  expect(h.run("show", "HEAD:a.txt")).toBe(edited({ 30: "THIRTY" }));
  expect(h.run("show", "--name-status", "--format=", "HEAD").trim().split("\n")).toEqual(["M\ta.txt", "D\tb.txt", "A\tnew.txt"]);
  expect(h.run("status", "--porcelain").trimEnd().split("\n")).toEqual([" M a.txt", "M  c.txt"]);
  expect(h.asked.filter((a) => /stage|commit|amend/i.test(a))).toEqual(["commitExactly"]);
}, slow);
it("a file git stops following stays on disk, and what was ticked goes into the last commit when that is asked", async () => {
  h.run("rm", "-q", "--cached", "b.txt");
  await over()(wanted({ amend: true, chosen: await chosen("b.txt"), untrack: new Set(["b.txt"]) }));
  expect([h.run("ls-files").trim().split("\n"), h.text("b.txt"), h.run("rev-list", "--count", "HEAD").trim()]).toEqual([["a.txt", "c.txt"], "b\n", "1"]);
}, slow);
it("parts of a file that reads otherwise by now are refused before anything is asked of git, and in its own step too", async () => {
  h.put("a.txt", edited({ 5: "FIVE", 30: "THIRTY" }));
  const w = wanted({ chosen: await chosen("a.txt"), picks: new Map([["a.txt", await some("a.txt", 0)]]) });
  h.put("a.txt", edited({ 5: "FIVE!", 30: "THIRTY" }));
  await expect(over()(w)).rejects.toBeInstanceOf(PartsRefused);
  h.put("a.txt", edited({ 5: "FIVE", 30: "THIRTY" }));
  for (const [reason, words] of [["patch_stale", "changed since you picked its parts"], ["staged_apart", "staged outside Mini"]]) {
    await expect(over({ commitExactly: async () => { throw refusal("conflict", "no", { reason, path: "a.txt" }); } })(w)).rejects.toThrow(words);
  }
  expect(h.run("rev-list", "--count", "HEAD").trim()).toBe("1");
}, slow);
it("a Mini without the step is asked once, and any other refusal is passed on", async () => {
  h.put("c.txt", "C\n");
  let asked = 0;
  const w = wanted({ chosen: await chosen("c.txt") }), old = over({ commitExactly: async () => { asked++; throw refusal("invalid_input", "host.git has no operation 'commitExactly'"); } });
  expect([await old(w), await old(w), asked]).toEqual([null, null, 1]);
  expect(await over({ commitExactly: undefined })(w)).toBeNull();
  await expect(over({ commitExactly: async () => { throw refusal("git_error", "the hook said no"); } })(w)).rejects.toThrow("the hook said no");
}, slow);
it("when another command kept git's index, the files are told apart again so they do not read as staged back", async () => {
  h.put("c.txt", "C\n");
  const undone: unknown[] = [];
  const at = over({ commitExactly: async () => ({ commit: { short: "abc" }, was: null, settled: false }), unstage: async (o: { paths: string[] }) => { undone.push(o.paths); } });
  expect(await at(wanted({ chosen: await chosen("c.txt") }))).toEqual({ short: "abc" });
  expect(undone).toEqual([["c.txt"]]);
}, slow);
