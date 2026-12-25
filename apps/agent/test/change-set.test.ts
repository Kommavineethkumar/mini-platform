// Prompt 27: an Agent's file edits as one change set on a disposable git repo. A mock model proposes writes in a dry run;
// the whole write set goes through the Editor's review; approving applies it one file at a time, rejecting writes nothing;
// a revert stops on a file someone else changed; an injected failure mid-apply is reported file by file.
// (The temp-repo host is modelled on the one in p12-parent-workers' test/parent-workers.test.ts, rewritten here.)
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CLAIM_TIMEOUT_MS, decideChangeSet, proposeChangeSet, revertChangeSet, writesFromRun, type ChangeSetRecord } from "../src/core/change-set";
import { AgentStore } from "../src/core/store";
import { HELD_ELSEWHERE, decideRunChangeSet as decideReviewedChangeSet, interruptedChangeSet, proposeRunChangeSet, revertRunChangeSet, type ChangeSetDeps } from "../src/ui/changeSetActions";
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
function host(failWrite: (path: string) => "refuse" | "throw" | "hold" | undefined = () => undefined) {
  const held = new Set<string>();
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
        // Like the real host: the first call waits for a person in Requests; the approval is used by the next call.
        if (f === "hold" && !held.has(i.path)) {
          held.add(i.path);
          return { status: "pending", request: `req_${i.path}`, expiresAt: 0, invocation: "inv" };
        }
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
    writeFileSync(join(repo, "src/greet.ts"), `${PATCHED}// reviewed by Sam\n`);
    writeFileSync(join(repo, "notes.txt"), "unrelated, edited\n");
    const writesBefore = h.writes.length;

    const back = await revertChangeSet(h.p, rec);
    expect(back.status).toBe("revert_blocked");
    expect(back.files.find((f) => f.path === "src/greet.ts")).toMatchObject({ outcome: "conflict" });
    // nothing was put back: not the conflicting file, not the clean one, and no unrelated file was touched
    expect(h.writes.length).toBe(writesBefore);
    expect(read("src/greet.ts")).toBe(`${PATCHED}// reviewed by Sam\n`);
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

  it("waits for the person's OK in Requests, as a real host asks, and writes once it is given", async () => {
    const h = host(() => "hold");
    const cs = await propose(h);
    const rec = await decideChangeSet(h.p, cs, "approved");
    expect(rec).toMatchObject({ status: "applied", atomic: false });
    expect(h.p.waits).toEqual(["req_src/greet.ts", "req_README.md", "req_docs/USAGE.md"]);
    // each approved write ran once: the approval was used by the one call after it, never replayed
    expect(h.writes).toEqual(["src/greet.ts", "README.md", "docs/USAGE.md"]);
    expect(read("src/greet.ts")).toBe(PATCHED);
  });

  it("a write the person denies in Requests stops the apply and puts back what was written", async () => {
    const h = host((path) => (path === "README.md" ? "hold" : undefined));
    h.p.waitImpl = () => ({ status: "denied", note: "not now" });
    const cs = await propose(h);
    const rec = await decideChangeSet(h.p, cs, "approved");
    expect(outcomes(rec)).toEqual({ "src/greet.ts": "reverted", "README.md": "failed", "docs/USAGE.md": "untouched" });
    expect(rec.files.find((f) => f.path === "README.md")?.reason).toMatch(/Not allowed: not now/);
    expect(status()).toBe("");
  });

  it("an approval the host may already have run is not run again; the file is re-read to see what happened", async () => {
    const h = host((path) => (path === "README.md" ? "hold" : undefined));
    h.p.waitImpl = () => ({ status: "allowed" });
    const cs = await propose(h);
    const rec = await decideChangeSet(h.p, cs, "approved");
    expect(outcomes(rec)).toEqual({ "src/greet.ts": "reverted", "README.md": "failed", "docs/USAGE.md": "untouched" });
    expect(rec.files.find((f) => f.path === "README.md")?.reason).toMatch(/did not run it again/);
    expect(h.writes).toEqual(["src/greet.ts", "src/greet.ts"]);
  });
});

describe("Agent change set kept on the run record", () => {
  /** A window over the platform's store; a second call is a reopened window (new store object, nothing in memory). */
  const window = (h: ReturnType<typeof host>, owner = "w1", now = () => 7): ChangeSetDeps => ({ mini: (h.ctl as { mini: ChangeSetDeps["mini"] }).mini, store: new AgentStore(h.p.store), platform: h.p, busy: new Set(), owner, now });

  // These tests model the current run record already rendered in each window.
  async function decideRunChangeSet(d: ChangeSetDeps, runId: string, decision: "approved" | "rejected") {
    const shown = (await d.store.getRun(runId))?.changeSet?.proposal;
    return decideReviewedChangeSet(d, runId, decision, shown);
  }

  async function dryRun(h: ReturnType<typeof host>) {
    h.p.script = [
      [
        tool("w1", "editor__write__v1", { path: "src/greet.ts", content: PATCHED }),
        tool("w2", "editor__write__v1", { path: "README.md", content: "# Greeter\n\nSays hello.\n" }),
        done("tool_use"),
      ],
      [text("Proposed two changes."), done()],
    ];
    const r = await runTurn(h.p, { text: "Make greet friendlier.", options: opts({ dryRun: true }) });
    return r.run.id;
  }

  it("keeps the write set and outcome across a reload, and a revert after reopening still works", async () => {
    const h = host();
    const runId = await dryRun(h);

    const shown = await proposeRunChangeSet(window(h), runId);
    expect(shown).toMatchObject({ ok: true, shown: ["src/greet.ts", "README.md"] });
    expect(h.reviews.map((r) => r.path)).toEqual(["src/greet.ts", "README.md"]);
    expect(h.writes).toEqual([]);

    // Reopen: the proposal is read back from the run record, then approved.
    const applied = await decideRunChangeSet(window(h), runId, "approved");
    expect(applied.ok).toBe(true);
    expect(read("src/greet.ts")).toBe(PATCHED);

    // Reopen again: the record survived with every file's outcome and `atomic: false`.
    const kept = await window(h).store.getRun(runId);
    expect(kept?.changeSet?.proposal.files.map((f) => f.path)).toEqual(["src/greet.ts", "README.md"]);
    expect(kept?.changeSet?.record).toMatchObject({ status: "applied", atomic: false });
    expect(outcomes(kept!.changeSet!.record!)).toEqual({ "src/greet.ts": "applied", "README.md": "applied" });
    expect(interruptedChangeSet(kept?.changeSet, false, "w1", 7)).toBe(false);
    expect((await decideRunChangeSet(window(h), runId, "rejected")).ok).toBe(false); // decided once only

    writeFileSync(join(repo, "notes.txt"), "unrelated, edited\n");
    const back = await revertRunChangeSet(window(h), runId);
    expect(back.ok).toBe(true);
    expect(read("src/greet.ts")).toBe(ORIGINAL["src/greet.ts"]);
    expect(read("notes.txt")).toBe("unrelated, edited\n");
    const after = await window(h).store.getRun(runId);
    expect(after?.changeSet?.record?.status).toBe("reverted");
  });

  it("does not apply a dry run's write set after its chat moves to another project", async () => {
    const h = host();
    const runId = await dryRun(h);
    const w = window(h);
    const run = await w.store.getRun(runId);
    if (!run) throw new Error("Missing dry run before project change");
    const scope = { workspace: "fixture/workspace", project: "fixture/original" };
    await w.store.modifyConversation(run.conversationId, c => { c.projectWorkspace = scope.workspace; c.projectId = scope.project; });
    await w.store.saveRun({ ...run, skillsContext: scope });
    expect((await proposeRunChangeSet(w, runId)).ok).toBe(true);
    await w.store.modifyConversation(run.conversationId, c => { c.projectId = "fixture/replacement"; });
    const before = h.p.invocations.length;
    const result = await decideRunChangeSet(w, runId, "approved");
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("original project") });
    expect(h.p.invocations.length).toBe(before);
    expect(h.writes).toEqual([]);
    expect((await w.store.getRun(runId))?.changeSet?.applyingSince).toBeUndefined();
    expect((await decideRunChangeSet(w, runId, "rejected")).ok).toBe(true);
  });

  it("rejecting through the run writes nothing and is kept as rejected", async () => {
    const h = host();
    const runId = await dryRun(h);
    await proposeRunChangeSet(window(h), runId);
    const r = await decideRunChangeSet(window(h), runId, "rejected");
    expect(r.ok).toBe(true);
    expect(h.writes).toEqual([]);
    expect(status()).toBe("");
    expect((await window(h).store.getRun(runId))?.changeSet?.record?.status).toBe("rejected");
  });

  it("an apply cut off before its record was saved is reported as unknown after a reload, not as done", async () => {
    const h = host();
    const runId = await dryRun(h);
    await proposeRunChangeSet(window(h), runId);
    const w = window(h);
    const run = (await w.store.getRun(runId))!;
    await w.store.saveRun({ ...run, changeSet: { ...run.changeSet!, applyingSince: 6, applyingOwner: "w1" } });
    const reopened = await window(h).store.getRun(runId);
    // the same window reopened, or any window once the claim has gone stale
    expect(interruptedChangeSet(reopened?.changeSet, false, "w1", 7)).toBe(true);
    expect(interruptedChangeSet(reopened?.changeSet, false, "w2", 6 + CLAIM_TIMEOUT_MS + 1)).toBe(true);
    // another window while the claim is still fresh: it is being written, not cut off
    expect(interruptedChangeSet(reopened?.changeSet, false, "w2", 7)).toBe(false);
  });

  it("an injected failure through the run is kept per file after a reload", async () => {
    const h = host((path) => (path === "README.md" ? "refuse" : undefined));
    const runId = await dryRun(h);
    await proposeRunChangeSet(window(h), runId);
    const r = await decideRunChangeSet(window(h), runId, "approved");
    expect(r.ok).toBe(true);
    const rec = (await window(h).store.getRun(runId))?.changeSet?.record;
    expect(rec?.status).toBe("partial");
    expect(rec?.summary).toContain("not as one transaction");
    expect(outcomes(rec!)).toEqual({ "src/greet.ts": "reverted", "README.md": "failed" });
    expect(status()).toBe("");
  });

  /** Hold every `editor.write.v1` until `open()`, so two windows' actions overlap. */
  function gateWrites(h: ReturnType<typeof host>) {
    const inner = h.p.invokeImpl;
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    let started!: () => void;
    const firstWrite = new Promise<void>((r) => (started = r));
    h.p.invokeImpl = async (a, input, n) => {
      if (a === "editor.write.v1") {
        started();
        await gate;
      }
      return inner(a, input, n);
    };
    return { open: () => open(), firstWrite };
  }

  it("two windows racing to approve: one claims and applies once, the other is told another window is applying", async () => {
    const h = host();
    const runId = await dryRun(h);
    await proposeRunChangeSet(window(h, "w1"), runId);
    const g = gateWrites(h);
    const first = decideRunChangeSet(window(h, "w1"), runId, "approved");
    await g.firstWrite; // w1 holds the claim and is mid-apply
    const second = await decideRunChangeSet(window(h, "w2"), runId, "approved");
    expect(second).toMatchObject({ ok: false, error: HELD_ELSEWHERE });
    const rejected = await decideRunChangeSet(window(h, "w2"), runId, "rejected");
    expect(rejected).toMatchObject({ ok: false, error: HELD_ELSEWHERE });
    g.open();
    expect((await first).ok).toBe(true);
    expect(h.writes).toEqual(["src/greet.ts", "README.md"]); // each file written once
    const kept = await window(h, "w2").store.getRun(runId);
    expect(kept?.changeSet?.record?.status).toBe("applied");
    // once w1 is done the claim is released: w2 sees the decision, not a held claim
    expect(await decideRunChangeSet(window(h, "w2"), runId, "approved")).toMatchObject({ ok: false, error: "This change set was already decided." });
  });

  it("two windows starting an approve at the same instant: exactly one wins the compare-and-swap", async () => {
    const h = host();
    const runId = await dryRun(h);
    await proposeRunChangeSet(window(h, "w1"), runId);
    const results = await Promise.all([decideRunChangeSet(window(h, "w1"), runId, "approved"), decideRunChangeSet(window(h, "w2"), runId, "approved")]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const loser = results.find((r) => !r.ok)!;
    expect([HELD_ELSEWHERE, "This change set was already decided."]).toContain(loser.error);
    expect(h.writes).toEqual(["src/greet.ts", "README.md"]);
  });

  it("two windows racing to revert: one puts the files back, the other waits", async () => {
    const h = host();
    const runId = await dryRun(h);
    await proposeRunChangeSet(window(h, "w1"), runId);
    expect((await decideRunChangeSet(window(h, "w1"), runId, "approved")).ok).toBe(true);
    h.writes.length = 0;
    const g = gateWrites(h);
    const first = revertRunChangeSet(window(h, "w2"), runId);
    await g.firstWrite;
    expect(await revertRunChangeSet(window(h, "w1"), runId)).toMatchObject({ ok: false, error: HELD_ELSEWHERE });
    g.open();
    expect((await first).ok).toBe(true);
    expect(h.writes).toEqual(["README.md", "src/greet.ts"]); // put back once each, newest change first
    expect(status()).toBe("");
    expect((await window(h, "w1").store.getRun(runId))?.changeSet?.record?.status).toBe("reverted");
  });

  it("a claim left by a crashed window blocks others until it goes stale, then another window takes over", async () => {
    const h = host();
    const runId = await dryRun(h);
    await proposeRunChangeSet(window(h, "w1"), runId);
    const w = window(h, "w0");
    const run = (await w.store.getRun(runId))!;
    // w0 claimed at t=100 and crashed before writing anything (no heartbeat since)
    await w.store.saveRun({ ...run, changeSet: { ...run.changeSet!, applyingSince: 100, applyingOwner: "w0", applyingHeartbeat: 100 } });
    const fresh = await decideRunChangeSet(window(h, "w2", () => 100 + CLAIM_TIMEOUT_MS), runId, "approved");
    expect(fresh).toMatchObject({ ok: false, error: HELD_ELSEWHERE });
    expect(h.writes).toEqual([]);
    const later = await decideRunChangeSet(window(h, "w2", () => 101 + CLAIM_TIMEOUT_MS), runId, "approved");
    expect(later.ok).toBe(true);
    expect(read("src/greet.ts")).toBe(PATCHED);
    const kept = (await window(h, "w2").store.getRun(runId))?.changeSet;
    expect(kept?.record?.status).toBe("applied");
    expect(interruptedChangeSet(kept, false, "w9", 10 ** 12)).toBe(false); // the claim ended with the record
  });

  it("a window holding the claim keeps it fresh while it writes", async () => {
    const h = host();
    const runId = await dryRun(h);
    await proposeRunChangeSet(window(h, "w1"), runId);
    const g = gateWrites(h);
    const d = { ...window(h, "w1", () => Date.now()), heartbeatMs: 5 };
    const first = decideRunChangeSet(d, runId, "approved");
    await g.firstWrite;
    const since = (await d.store.getRun(runId))?.changeSet?.applyingSince ?? 0;
    await new Promise((r) => setTimeout(r, 40));
    const held = (await d.store.getRun(runId))?.changeSet;
    expect(held?.applyingOwner).toBe("w1");
    expect(held?.applyingHeartbeat ?? 0).toBeGreaterThan(since);
    g.open();
    expect((await first).ok).toBe(true);
  });
});
