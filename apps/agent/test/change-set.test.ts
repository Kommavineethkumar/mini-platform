// Prompt 27: an Agent's file edits as one change set on a disposable git repo. A mock model proposes writes in a dry run;
// the whole write set goes through the Editor's review; approving applies it one file at a time, rejecting writes nothing;
// a revert stops on a file someone else changed; an injected failure mid-apply is reported file by file.
// (The temp-repo host is modelled on the one in p12-parent-workers' test/parent-workers.test.ts, rewritten here.)
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decideChangeSet, proposeChangeSet, revertChangeSet, writesFromRun, type ChangeSetRecord } from "../src/core/change-set";
import { runTurn } from "../src/core/loop";
import { sendChangeSetToEditor } from "../src/ui/common";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
const git = (dir: string, ...args: string[]) => execFileSync("git", args, { cwd: dir, env: GIT_ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const ORIGINAL = { "src/greet.ts": "export function greet(name: string) {\n  return 'hi ' + name;\n}\n", "README.md": "# Greeter\n", "notes.txt": "unrelated\n" };
const PATCHED = "export function greet(name: string) {\n  return `Hello, ${name}!`;\n}\n";

let repo: string;
beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "mini-p27-"));
  for (const [p, c] of Object.entries(ORIGINAL)) {
    mkdirSync(dirname(join(repo, p)), { recursive: true });
    writeFileSync(join(repo, p), c);
  }
  git(repo, "init", "-q", "-b", "main");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "init");
});
afterEach(() => rmSync(repo, { recursive: true, force: true }));

const read = (p: string) => readFileSync(join(repo, p), "utf8");
const status = () => execFileSync("git", ["status", "--porcelain"], { cwd: repo, env: GIT_ENV, encoding: "utf8" }).replace(/\n$/, "");

/** Mini's Editor on the real disposable repo: reads, writes (with an injectable failure), and the review it is sent. */
function host(failWrite: (path: string) => "refuse" | "throw" | undefined = () => undefined) {
  const reviews: { path: string; review: { id: string; diff: string } }[] = [];
  const writes: string[] = [];
  const p = new FakePlatform({
    actions: [action("editor.read.v1", "none"), action("editor.write.v1", "local")],
    invoke: (a, input) => {
      const i = input as { path: string; content?: string; review?: { id: string; diff: string } };
      const abs = join(repo, i.path);
      if (a === "editor.read.v1") {
        if (!existsSync(abs)) return { status: "denied", error: { code: "not_found", message: `${i.path} not found` }, invocation: "inv" };
        return { status: "ok", output: { path: i.path, content: readFileSync(abs, "utf8") } };
      }
      if (a === "editor.write.v1") {
        const f = failWrite(i.path);
        if (f === "refuse") return { status: "denied", error: { code: "upstream_error", message: "disk full" }, invocation: "inv" };
        if (f === "throw") throw new Error("host crashed mid-write");
        mkdirSync(dirname(abs), { recursive: true });
        writeFileSync(abs, i.content ?? "");
        writes.push(i.path);
        return { status: "ok", output: { path: i.path, bytes: (i.content ?? "").length } };
      }
      if (a === "editor.open.v1") {
        reviews.push({ path: i.path, review: i.review! });
        return { status: "ok", output: { opened: true, review: "shown" } };
      }
      throw new Error(`unexpected ${a}`);
    },
  });
  const ctl = { mini: { invoke: (a: string, input: unknown) => p.invokeImpl(a, input, 0) } } as never;
  return { p, ctl, reviews, writes };
}

/** A mock model proposes three writes in a dry run (two edits and one new file); none reaches the disk. */
async function propose(h: ReturnType<typeof host>) {
  h.p.script = [
    [
      tool("w1", "editor__write__v1", { path: "src/greet.ts", content: PATCHED }),
      tool("w2", "editor__write__v1", { path: "README.md", content: "# Greeter\n\nSays hello.\n" }),
      tool("w3", "editor__write__v1", { path: "docs/USAGE.md", content: "greet('you')\n" }),
      done("tool_use"),
    ],
    [text("Proposed three changes."), done()],
  ];
  const r = await runTurn(h.p, { text: "Make greet friendlier and document it.", options: opts({ dryRun: true }) });
  expect(r.run.dryRun).toBe(true);
  expect(h.writes).toEqual([]);
  expect(status()).toBe("");
  const writes = writesFromRun(r.run);
  return proposeChangeSet(h.p, `cs_${r.run.id}`, r.run.id, writes, { now: () => 5 });
}

const outcomes = (rec: ChangeSetRecord) => Object.fromEntries(rec.files.map((f) => [f.path, f.outcome]));

describe("Agent change set on a disposable repo", () => {
  it("shows the exact write set through the Editor's review, and approving applies all of it, not atomically", async () => {
    const h = host();
    const cs = await propose(h);
    expect(cs.files.map((f) => [f.path, f.existed])).toEqual([["src/greet.ts", true], ["README.md", true], ["docs/USAGE.md", false]]);
    // the review path: every file, in write order, each with its own diff
    const sent = await sendChangeSetToEditor(h.ctl, cs, { workspace: "/ws" });
    expect(sent).toEqual({ ok: true, shown: ["src/greet.ts", "README.md", "docs/USAGE.md"] });
    expect(h.reviews.map((r) => [r.path, r.review.id])).toEqual([["src/greet.ts", `${cs.id}:1`], ["README.md", `${cs.id}:2`], ["docs/USAGE.md", `${cs.id}:3`]]);
    expect(h.reviews[0].review.diff).toContain("+  return `Hello, ${name}!`;");
    expect(h.writes).toEqual([]);

    const rec = await decideChangeSet(h.p, cs, "approved");
    expect(rec).toMatchObject({ status: "applied", atomic: false });
    expect(rec.summary).toContain("not as one transaction");
    expect(outcomes(rec)).toEqual({ "src/greet.ts": "applied", "README.md": "applied", "docs/USAGE.md": "applied" });
    expect(read("src/greet.ts")).toBe(PATCHED);
    expect(status().split("\n").sort()).toEqual([" M README.md", " M src/greet.ts", "?? docs/"]);

    // a clean revert puts back what was edited; the created file stays (the Editor has no delete) and says so
    const back = await revertChangeSet(h.p, rec);
    expect(outcomes(back)).toEqual({ "src/greet.ts": "reverted", "README.md": "reverted", "docs/USAGE.md": "left" });
    expect(back.status).toBe("reverted");
    expect(back.summary).toBe("Reverted, except the files it created (the Editor cannot delete them). 2 reverted, 1 left. Applied one file at a time, not as one transaction.");
    expect(status()).toBe("?? docs/");
    expect(read("src/greet.ts")).toBe(ORIGINAL["src/greet.ts"]);
  });

  it("rejecting the whole proposal writes nothing", async () => {
    const h = host();
    const cs = await propose(h);
    const rec = await decideChangeSet(h.p, cs, "rejected");
    expect(rec.status).toBe("rejected");
    expect(rec.written).toEqual([]);
    expect(rec.files.every((f) => f.outcome === "untouched")).toBe(true);
    expect(h.p.invocations.filter((i) => i.action === "editor.write.v1")).toEqual([]);
    expect(status()).toBe("");
    // and a revert of a rejected set touches nothing either
    const back = await revertChangeSet(h.p, rec);
    expect(back.files.every((f) => f.outcome === "untouched")).toBe(true);
    expect(status()).toBe("");
  });

  it("stops applying when a file changed after the proposal, and writes nothing over it", async () => {
    const h = host();
    const cs = await propose(h);
    writeFileSync(join(repo, "README.md"), "# Someone else's README\n");
    const rec = await decideChangeSet(h.p, cs, "approved");
    // greet.ts was written first, then README.md was found changed: the apply stopped, greet.ts was rolled back
    expect(outcomes(rec)).toEqual({ "src/greet.ts": "reverted", "README.md": "conflict", "docs/USAGE.md": "untouched" });
    expect(rec.status).toBe("partial");
    expect(read("README.md")).toBe("# Someone else's README\n");
    expect(read("src/greet.ts")).toBe(ORIGINAL["src/greet.ts"]);
    expect(existsSync(join(repo, "docs/USAGE.md"))).toBe(false);
  });

  it("a revert after a third-party edit stops with the conflict and keeps every unrelated edit", async () => {
    const h = host();
    const cs = await propose(h);
    const rec = await decideChangeSet(h.p, cs, "approved");
    expect(rec.status).toBe("applied");
    // someone else edits one applied file and an unrelated one
    writeFileSync(join(repo, "src/greet.ts"), PATCHED + "// reviewed by Sam\n");
    writeFileSync(join(repo, "notes.txt"), "unrelated, edited\n");
    const writesBefore = h.writes.length;

    const back = await revertChangeSet(h.p, rec);
    expect(back.status).toBe("revert_blocked");
    expect(back.files.find((f) => f.path === "src/greet.ts")).toMatchObject({ outcome: "conflict" });
    // nothing was put back: not the conflicting file, not the clean one, and no unrelated file was touched
    expect(h.writes.length).toBe(writesBefore);
    expect(read("src/greet.ts")).toBe(PATCHED + "// reviewed by Sam\n");
    expect(read("README.md")).toBe("# Greeter\n\nSays hello.\n");
    expect(read("notes.txt")).toBe("unrelated, edited\n");
    // the blocked record still owns its writes, so it can be retried once the person resolves the file
    expect(back.written.map((w) => w.path).sort()).toEqual(rec.written.map((w) => w.path).sort());
    writeFileSync(join(repo, "src/greet.ts"), PATCHED);
    const retry = await revertChangeSet(h.p, back);
    expect(outcomes(retry)).toMatchObject({ "src/greet.ts": "reverted", "README.md": "reverted" });
    expect(read("notes.txt")).toBe("unrelated, edited\n");
  });

  for (const how of ["refuse", "throw"] as const) {
    it(`an injected failure mid-apply (${how}) reports exactly what was applied, reverted and untouched`, async () => {
      const h = host((path) => (path === "README.md" ? how : undefined));
      const cs = await propose(h);
      const rec = await decideChangeSet(h.p, cs, "approved");
      expect(rec).toMatchObject({ status: "partial", atomic: false });
      expect(outcomes(rec)).toEqual({ "src/greet.ts": "reverted", "README.md": "failed", "docs/USAGE.md": "untouched" });
      expect(rec.files.find((f) => f.path === "README.md")?.reason).toMatch(how === "refuse" ? /disk full/ : /host crashed/);
      expect(rec.summary).toMatch(/Not fully applied/);
      expect(rec.summary).toContain("not as one transaction");
      // on disk: greet.ts was written then put back, README.md never changed, USAGE.md never created
      expect(h.writes).toEqual(["src/greet.ts", "src/greet.ts"]);
      expect(status()).toBe("");
      expect(rec.written).toEqual([]);
    });
  }
});
