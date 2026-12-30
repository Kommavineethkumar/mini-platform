import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { gitHost, refusal } from "./gitHost";
import { patchUnder } from "@mini/kit/src/gitPatchUnder";
import { readPatch } from "../src/gitchanges/patch";

type Host = ReturnType<typeof gitHost>;
/** The workspace folder, and the hosts of the repositories in it by folder; "" is the workspace folder itself. */
let top: Host, repos: Record<string, Host>;
const asked: { op: string; o: { repo?: string; paths?: string[]; message?: string } }[] = [];
const hostOf = (o: { repo?: string }): Host => {
  const dir = o.repo === undefined ? "" : o.repo.replace(/^\$\{workspace\}\//, "").replace(`${top.dir}/`, ""), h = repos[dir];
  if (!h) throw refusal("not_found", "that folder is not inside a git repository", { reason: "not_a_repository" });
  return h;
};
const call = <O extends { repo?: string }, R>(op: string, run: (h: Host, o: O) => R) => async (o: O = {} as O): Promise<R> => { asked.push({ op, o }); return run(hostOf(o), o); };
vi.mock("@mini/sdk", () => ({ mini: {
  git: {
    status: call("status", (h) => h.git.status()), diff: call("diff", (h, o) => h.git.diff(o)), log: call("log", (h, o: { repo?: string; paths?: string[] }) => h.git.log(o)),
    blame: call("blame", (_h, o: { repo?: string; path?: string }) => ({ path: o.path, rev: null, sha: "s", state: "ok", truncated: false, ranges: [{ start: 1, end: 1, commit: "s", path: "src/was.ts" }], commits: [{ sha: "s", previous: { sha: "p", path: "src/was.ts" } }] })),
    commitInfo: call("commitInfo", (_h, o: { repo?: string; rev?: string }) => ({ sha: o.rev })),
    stage: call("stage", (h, o: { repo?: string; paths?: string[] }) => h.run("add", "--", ...(o.paths ?? []))),
    commit: call("commit", (h, o: { repo?: string; paths?: string[]; message?: string }) => { h.run("commit", "-qm", o.message ?? "", "--", ...(o.paths ?? [])); return { short: "x" }; }),
  },
  fs: {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the host's own placeholder
    list: async (p: string) => readdirSync(join(top.dir, p.replace("${workspace}", "")), { withFileTypes: true }).map((e) => ({ name: e.name, kind: e.isDirectory() ? "dir" : "file" })),
    stat: (p: string) => top.fs.stat(p),
  },
} }));

const { gitHere, repoHere, repoName } = await import("../src/repos/here");
const add = (dir: string): Host => {
  mkdirSync(join(top.dir, dir), { recursive: true });
  const h = gitHost(join(top.dir, dir));
  h.run("init", "-qb", "main"); h.put("src/cart.ts", `${dir}\n`); h.put("-odd.txt", "x\n"); h.commit();
  repos[dir] = h;
  return h;
};
const paths = async () => (await gitHere.status()).files.map((f) => f.path);

beforeEach(() => { top = gitHost(); repos = {}; asked.length = 0; repoHere.reset(); });
afterEach(() => top.end());

it("the workspace folder is the repository: every call goes on as it came", async () => {
  repos[""] = top; top.run("init", "-qb", "main"); top.put("a.ts", "1\n"); top.commit(); top.put("a.ts", "2\n");
  repoHere.follow("a.ts");
  expect(await paths()).toEqual(["a.ts"]);
  await gitHere.diff({ base: "HEAD", paths: ["a.ts"] });
  expect(asked.map((a) => a.o)).toEqual([{}, { base: "HEAD", paths: ["a.ts"] }]);
  expect([repoHere.dir, repoHere.all]).toEqual(["", []]);
});

it("no repository at all: the same refusal as ever", async () => {
  top.put("notes.md", "x");
  await expect(gitHere.status()).rejects.toMatchObject({ detail: { reason: "not_a_repository" } });
});

it("follows the file in front from project to project, and a file of none leaves it where it is", async () => {
  add("api").put("src/cart.ts", "api now\n"); add("web").put("src/cart.ts", "web now\n");
  repoHere.follow("web/src/cart.ts");
  expect(await paths()).toEqual(["web/src/cart.ts"]);
  const moved = vi.fn(), off = repoHere.subscribe(moved);
  repoHere.follow("api/src/cart.ts");
  await vi.waitFor(() => expect(moved).toHaveBeenCalledOnce());
  expect(await paths()).toEqual(["api/src/cart.ts"]);
  repoHere.follow("notes.md");
  await new Promise((r) => setTimeout(r, 20));
  expect(repoHere.dir).toBe("api");
  off();
});

it("with no file in front, the first project with something to look at", async () => {
  add("api"); add("web").put("src/cart.ts", "web now\n");
  expect(await paths()).toEqual(["web/src/cart.ts"]);
  expect((await repoHere.look(true)).map((r) => [r.dir, r.branch, r.changed])).toEqual([["api", "main", 0], ["web", "main", 1]]);
});

it("a project that is gone makes way for the next one", async () => {
  add("api"); add("web").put("src/cart.ts", "web now\n");
  repoHere.follow("api/src/cart.ts");
  expect(await paths()).toEqual([]);
  rmSync(join(top.dir, "api"), { recursive: true }); delete repos.api;
  expect(await paths()).toEqual(["web/src/cart.ts"]);
});

it("a diff names files from the workspace folder, and asks git by its own names", async () => {
  const web = add("group/my web");
  web.put("src/cart.ts", "now\n"); web.put("-odd.txt", "y\n"); web.put("new é.ts", "--- a/x\n+++ b/x\n");
  await gitHere.status(); asked.length = 0;
  const d = await gitHere.diff({ base: "HEAD", includeUntracked: true, paths: ["group/my web/src/cart.ts", "./group/my web/-odd.txt", "group/my web/new é.ts"] });
  expect(asked[0]?.o.paths).toEqual(["src/cart.ts", "./-odd.txt", "new é.ts"]);
  expect(d.files.map((f) => f.path).sort()).toEqual(["group/my web/-odd.txt", "group/my web/new é.ts", "group/my web/src/cart.ts"]);
  expect(readPatch(d.patch ?? "").map((f) => f.now?.slice(2)).sort()).toEqual(["group/my web/-odd.txt", "group/my web/new é.ts", "group/my web/src/cart.ts"]);
});

it("a write goes to the repository it was shown, also when another project came to the front meanwhile", async () => {
  add("api").put("src/cart.ts", "api now\n"); add("web").put("src/cart.ts", "web now\n");
  repoHere.follow("api/src/cart.ts");
  const { repo } = await gitHere.status();
  repoHere.pick("web");
  await gitHere.stage({ repo, paths: ["api/src/cart.ts"] });
  await gitHere.commit({ repo, message: "Of api", paths: ["api/src/cart.ts"] });
  expect(repos.api?.run("log", "-1", "--format=%s").trim()).toBe("Of api");
  expect(repos.web?.run("log", "-1", "--format=%s").trim()).toBe("x");
});

it("names a project by its folder, or by all of the way when two have the same", () => {
  expect([repoName("a/web", ["a/web", "api"]), repoName("a/web", ["a/web", "b/web"])]).toEqual(["web", "a/web"]);
});

it("a patch keeps its lines: only the names of files move", () => {
  const p = 'diff --git a/x.sql b/x.sql\n--- a/x.sql\n+++ b/x.sql\n@@ -1,2 +1,2 @@\n--- a/x\n+++ b/x\n c\ndiff --git a/o.ts b/n.ts\nsimilarity index 100%\nrename from o.ts\nrename to n.ts\ndiff --git "a/\\303\\251" "b/\\303\\251"\nnew file mode 100644\n--- /dev/null\n+++ "b/\\303\\251"\n';
  const [sql, moved, odd] = readPatch(patchUnder(p, "shop"));
  expect([sql?.now, sql?.hunks[0]?.lines.map((l) => l.text)]).toEqual(["b/shop/x.sql", ["-- a/x", "++ b/x", "c"]]);
  expect([moved?.old, moved?.now, odd?.now]).toEqual(["shop/o.ts", "shop/n.ts", "b/shop/é"]);
  expect(patchUnder(p, "")).toBe(p);
});

it("a line's history is asked of the project its file is in, also when nothing has looked for projects yet", async () => {
  add("api"); add("web");
  const said = await gitHere.blame({ path: "web/src/cart.ts", startLine: 1, endLine: 1 });
  expect(asked.filter((a) => a.op === "blame").map((a) => a.o)).toEqual([
    { path: "web/src/cart.ts", startLine: 1, endLine: 1 },
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the host's own placeholder
    { path: "src/cart.ts", startLine: 1, endLine: 1, repo: "${workspace}/web" },
  ]);
  expect([said.path, said.ranges[0]?.path, said.commits[0]?.previous?.path]).toEqual(["web/src/cart.ts", "web/src/was.ts", "web/src/was.ts"]);
  await gitHere.commitInfo({ rev: "s" }, "api/src/cart.ts");
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the host's own placeholder
  expect(asked.at(-1)).toEqual({ op: "commitInfo", o: { rev: "s", repo: "${workspace}/api" } });
});

it("a workspace folder that is the repository is asked as before, and one with none says so", async () => {
  await expect(gitHere.blame({ path: "a.ts" })).rejects.toMatchObject({ detail: { reason: "not_a_repository" } });
  repos[""] = top;
  asked.length = 0;
  expect((await gitHere.blame({ path: "a.ts" })).ranges[0]?.path).toBe("src/was.ts");
  expect(asked.map((a) => a.o)).toEqual([{ path: "a.ts" }]);
});
