// Undo, Redo and going back in a chat, below the window (test/checkpoints-ui.test.tsx has that): what is kept when a reply
// changes a lot, what is said to stay, and a put-back that never takes later work away without keeping it.
import { describe, expect, it } from "vitest";
import { canCutBefore } from "../src/core/branch";
import { byThePerson, staysDone } from "../src/core/going-back";
import { reapplyScopeFiles } from "../src/core/replay";
import { mayTouchSame, runAppTakeBacks, type AppTakeBack } from "../src/core/replay-to-step-apps";
import { BETWEEN, allUndone, noteMine, restoreSnapshots } from "../src/core/rewind-files";
import { MAX_SNAPSHOT_FILES } from "../src/core/snapshots";
import { boundSnapshots, fileTextOf } from "../src/core/snapshots";
import type { AgentPlatform, Conversation, FileSnapshot, InvokeResponse, Run, Step, WaitResult } from "../src/core/types";

const snap = (path: string, before: string, after: string, at: number, o: Partial<FileSnapshot> = {}): FileSnapshot => ({ action: "editor.write.v1", app: "dev.mini.editor", path, existed: true, beforeContent: before, afterContent: after, at, ...o });
const step = (id: string, action: string | undefined, o: Partial<Step> = {}): Step => ({ id, kind: "tool", ...(action ? { action } : {}), title: `Step ${id}`, status: "ok", startedAt: 1, endedAt: 2, ...o });
const run = (id: string, steps: Step[], o: Partial<Run> = {}): Run => ({
  id, conversationId: "c", title: id, prompt: id, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps, segments: [], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});
const conv = (o: Partial<Conversation> = {}): Conversation => ({ id: "c", title: "t", createdAt: 1, updatedAt: 1, items: [], history: [], ...o });

/** Files, the Editor and Notes in memory, with their Trash. */
function host(start: Record<string, string>, ids: string[], notes: Record<string, { text: string; trashed?: boolean }> = {}) {
  const files = new Map(Object.entries(start));
  const trash = new Map<string, string>();
  const kept = new Map<string, unknown>();
  const calls: string[] = [];
  const ok = (output: unknown) => ({ status: "ok", output }) as InvokeResponse;
  const missing = { status: "denied", error: { code: "not_found", message: "Not there." } } as InvokeResponse;
  const p = {
    store: { get: async (k: string) => kept.get(k), set: async (k: string, v: unknown) => void kept.set(k, v), delete: async (k: string) => void kept.delete(k) },
    listTools: async () => ids.map((id) => ({ id, appId: `dev.mini.${id.split(".")[0]}` })),
    invoke: async (action: string, input: { path: string; id: string; content: string; text: string }) => {
      if (!/\.(read|get)\./.test(action)) calls.push(action);
      if (action === "editor.read.v1") return files.has(input.path) ? ok({ content: files.get(input.path) }) : missing;
      if (action === "editor.write.v1" || action === "files.write.v1") { files.set(input.path, input.content); return ok({}); }
      if (action === "files.trash.v1") { trash.set(input.path, files.get(input.path) ?? ""); files.delete(input.path); return ok({}); }
      const note = notes[input.id];
      if (!note) return missing;
      if (action === "notes.get.v1") return note.trashed ? missing : ok({ text: note.text });
      if (action === "notes.delete.v1") { note.trashed = true; return ok({}); }
      if (action === "notes.restore.v1") { note.trashed = false; return ok({ restored: true }); }
      return missing;
    },
  } as unknown as Pick<AgentPlatform, "invoke" | "store">;
  return { p, files, trash, kept, calls, notes };
}
const EDITOR = ["editor.read.v1", "editor.write.v1"];

describe("what a reply keeps when it changes a lot", () => {
  it("lets go of the versions in between first, so a file always goes back to how it was before the reply", () => {
    const list = [snap("a", "a0", "a1", 1), snap("a", "a1", "a2", 2), snap("a", "a2", "a3", 3), snap("b", "b0", "b1", 4)];
    const r = boundSnapshots(list, 3);
    expect(r.files.map((f) => [f.path, f.beforeContent])).toEqual([["a", "a0"], ["a", "a2"], ["b", "b0"]]);
    expect(r.lost).toEqual([]);
  });

  it("then lets go of whole files, the ones changed longest ago first, and names them", () => {
    const list = [snap("a", "a0", "a1", 1), snap("b", "b0", "b1", 2), snap("c", "c0", "c1", 3), snap("a", "a1", "a2", 4)];
    const r = boundSnapshots(list, 3);
    expect(r.lost).toEqual(["b"]);
    expect(r.files.map((f) => f.path)).toEqual(["a", "c", "a"]);
    // One that was let go is never taken up again from its second change.
    expect(boundSnapshots([...r.files, snap("b", "b1", "b2", 5)], 9, r.lost).files.map((f) => f.path)).toEqual(["a", "c", "a"]);
  });

  it("reads a file's exact text from the Editor or from Files' preview, and nothing from a table shown as rows", () => {
    expect(fileTextOf({ content: "x" })).toBe("x");
    expect(fileTextOf({ preview: { kind: "text", content: "y" } })).toBe("y");
    expect(fileTextOf({ preview: { kind: "page", source: "<p>z</p>", content: "z" } })).toBe("<p>z</p>");
    expect(fileTextOf({ preview: { kind: "table", rows: [["a"]] } })).toBeUndefined();
  });
});

describe("what stays, said before the press", () => {
  it("groups what was sent, what ran and what was done elsewhere, once each, and leaves out what goes back", () => {
    const runs = {
      r1: run("r1", [
        step("1", "mail.send.v1", { title: "Send mail to Dana", risk: "send_publish" }),
        step("2", "platform.command.run.v1", { title: "Run git", risk: "write_local", input: { command: "git", args: ["pull"] } }),
        step("3", "platform.command.run.v1", { title: "Run git", risk: "write_local", input: { command: "git", args: ["pull"] } }),
        step("4", "browser.click.v1", { title: "Press Buy", risk: "write_external" }),
        step("5", "editor.write.v1", { title: "Edit a", risk: "write_local" }),
        step("6", "teamboard.task.update.v1", { title: "Rename a task", risk: "write_local" }),
        step("7", "teamboard.task.create.v1", { title: "Add a task", risk: "write_local" }),
        step("8", "mail.read.v1", { title: "Read mail", risk: "read" }),
        step("9", "mail.send.v1", { title: "Send another", risk: "send_publish", status: "error" }),
      ]),
      r2: run("r2", [{ ...step("1", "local_agent.edit", { title: "Edit main.rs" }), kind: "agent" }, { ...step("2", "local_agent.read", { title: "Read main.rs" }), kind: "agent" }]),
    };
    expect(staysDone(runs, ["r1", "r2"], () => new Set(["editor.write.v1"]), new Set(["r1:7"]))).toEqual([
      { kind: "sent", titles: ["Send mail to Dana"] },
      { kind: "ran", titles: ["git pull (2 times)"] },
      { kind: "assistant", titles: ["Edit main.rs"] },
      { kind: "elsewhere", titles: ["Press Buy"] },
      { kind: "here", titles: ["Rename a task"] },
    ]);
  });

  it("looks into the helpers a reply started, and names a background command by what it ran", () => {
    const runs = {
      r1: run("r1", [step("1", undefined, { title: "Helper", subRunId: "kid" })], { bgTasks: [{ command: "npm run watch" }] as never }),
      kid: run("kid", [step("1", "mail.send.v1", { title: "Send mail", risk: "send_publish" })]),
    };
    expect(staysDone(runs, ["r1"], () => new Set())).toEqual([{ kind: "sent", titles: ["Send mail"] }, { kind: "ran", titles: ["npm run watch"] }]);
  });

  it("says when the person deleted what a reply did, instead of saying nothing stays", () => {
    expect(staysDone({ r1: run("r1", [], { title: "Pay the rent", cleared: 5 }) }, ["r1"], () => new Set())).toEqual([{ kind: "gone", titles: ["Pay the rent"] }]);
  });

  it("can't go back past the part of a chat that was summarised", () => {
    const user = (id: string) => ({ kind: "user" as const, id, text: id, at: 1 });
    const c = conv({ items: [user("m1"), user("m2")], history: [{ role: "user", content: "m1" }, { role: "assistant", content: [{ type: "text", text: "ok" }] }, { role: "user", content: "m2" }] });
    expect([canCutBefore(c, "m1"), canCutBefore(c, "m2"), canCutBefore(c, "nope")]).toEqual([true, true, false]);
    expect(canCutBefore({ ...c, history: [{ role: "user", content: "m2" }] }, "m1")).toBe(false);
  });
});

describe("putting files back", () => {
  it("sends a file the agent made to Trash through Files, and Redo writes it again", async () => {
    const h = host({ "new.md": "made" }, [...EDITOR, "files.trash.v1"]);
    const files = [snap("new.md", "", "made", 1, { existed: false })];
    const r = await restoreSnapshots(h.p, "cp", files, undefined);
    expect([r.deleted, r.changed]).toEqual([1, ["new.md"]]);
    expect(h.trash.get("new.md")).toBe("made");
    expect((await reapplyScopeFiles(h.p, conv(), files, r.changed, "cp")).changed).toEqual(["new.md"]);
    expect(h.files.get("new.md")).toBe("made");
  });

  it("covers a file written through the Files app", async () => {
    const h = host({ "a.md": "v2" }, [...EDITOR, "files.read.v1", "files.write.v1"]);
    const files = [snap("a.md", "v1", "v2", 1, { action: "files.write.v1", app: "dev.mini.files" })];
    expect((await restoreSnapshots(h.p, "cp", files, undefined)).changed).toEqual(["a.md"]);
    expect(h.files.get("a.md")).toBe("v1");
    expect(h.calls).toEqual(["files.write.v1"]);
  });

  it("moves a note the agent made to Trash, and brings the same note back", async () => {
    const h = host({}, ["notes.get.v1", "notes.update.v1", "notes.delete.v1", "notes.restore.v1"], { n1: { text: "Budget" } });
    const files: FileSnapshot[] = [{ action: "notes.create.v1", app: "dev.mini.notes", id: "n1", title: "Budget", existed: false, afterContent: "Budget", deleteAction: "notes.delete.v1", at: 1 }];
    const r = await restoreSnapshots(h.p, "cp", files, undefined);
    expect([r.changed, h.notes.n1?.trashed]).toEqual([["notes/n1"], true]);
    expect((await reapplyScopeFiles(h.p, conv(), files, r.changed, "cp")).changed).toEqual(["notes/n1"]);
    expect(h.notes.n1?.trashed).toBe(false);
  });

  it("says a file is already as it was, not that someone changed it, and never writes it", async () => {
    const h = host({ "a.md": "v1" }, EDITOR);
    const r = await restoreSnapshots(h.p, "cp", [snap("a.md", "v1", "v2", 1)], undefined);
    expect(r.plan).toMatchObject([{ op: "skip", already: true, reason: "Already as it was." }]);
    expect([r.conflicts, h.calls]).toEqual([[], []]);
  });

  it("replaces the person's own version only on their word, once a copy is kept, and undoing brings theirs back", async () => {
    const h = host({ "a.md": "my edit" }, EDITOR);
    const c = conv({ checkpoints: [{ id: "cp", runId: "r", label: "", itemCount: 1, historyLength: 0, createdAt: 1, files: [snap("a.md", "v1", "v2", 1)] }] });
    const files = c.checkpoints?.[0]?.files ?? [];
    const look = await restoreSnapshots(h.p, "cp", files, undefined, { dryRun: true });
    expect(look.conflicts).toMatchObject([{ path: "a.md", reason: "modified_since_run" }]);
    const r = await restoreSnapshots(h.p, "cp", files, undefined, { reviewed: look.reviewedFiles });
    expect([h.files.get("a.md"), r.mine?.map((m) => m.path)]).toEqual(["v1", ["a.md"]]);
    noteMine(c, r.mine);
    expect((await reapplyScopeFiles(h.p, c, files, r.changed, "cp", ["a.md"])).changed).toEqual(["a.md"]);
    expect(h.files.get("a.md")).toBe("my edit");
  });

  it("says that what somebody else wrote in between goes too, and undoing brings it back", async () => {
    // v1, the agent's v2, the person's own words, and the agent's next change on top of them.
    const h = host({ "a.md": "v2, my words, v3" }, EDITOR);
    const files = [snap("a.md", "v1", "v2", 1), snap("a.md", "v2, my words", "v2, my words, v3", 2)];
    const look = await restoreSnapshots(h.p, "cp", files, undefined, { dryRun: true });
    expect(look.plan).toMatchObject([{ op: "restore", between: true, reason: BETWEEN }]);
    const r = await restoreSnapshots(h.p, "cp", files, undefined);
    expect(h.files.get("a.md")).toBe("v1");
    await reapplyScopeFiles(h.p, conv(), files, r.changed, "cp");
    expect(h.files.get("a.md")).toBe("v2, my words, v3");
  });

  it("does not say so of the agent's own changes one after the other, nor of one that was undone and made anew", async () => {
    const plan = async (now: string, files: FileSnapshot[]) => (await restoreSnapshots(host({ "a.md": now }, EDITOR).p, "cp", files, undefined, { dryRun: true })).plan[0];
    expect((await plan("v3", [snap("a.md", "v1", "v2", 1), snap("a.md", "v2", "v3", 2)]))?.between).toBeUndefined();
    expect((await plan("v3", [snap("a.md", "v1", "v2", 1), snap("a.md", "v1", "v3", 2)]))?.between).toBeUndefined();
    // Too many changes to keep a copy of each: the ones in the middle are gone, and nobody can tell.
    const many = Array.from({ length: MAX_SNAPSHOT_FILES }, (_, i) => snap(`${i}.md`, "x", "y", 10 + i, { contentRef: `snap:r1:${i}:before` }));
    const kept = [snap("a.md", "v1", "v2", 1, { contentRef: "snap:r1:90:before", sha256: undefined }), snap("a.md", "v8", "v9", 2, { contentRef: "snap:r1:91:before" })];
    expect((await plan("v9", [...kept, ...many].map((f) => (f.path === "a.md" ? { ...f, contentRef: f.contentRef } : f)))) ?.between).toBeUndefined();
  });

  it("leaves the person's version alone when no copy of it can be kept", async () => {
    const h = host({ "a.md": "x".repeat(300_000) }, EDITOR);
    const files = [snap("a.md", "v1", "v2", 1)];
    const look = await restoreSnapshots(h.p, "cp", files, undefined, { dryRun: true });
    const r = await restoreSnapshots(h.p, "cp", files, undefined, { reviewed: look.reviewedFiles });
    expect(r.changed).toEqual([]);
    expect(r.errors[0]).toContain("no copy of your version could be kept");
    expect(h.calls).toEqual([]);
  });

  it("knows when a reply is wholly undone", () => {
    const files = [snap("a", "", "", 1), snap("b", "", "", 2)];
    expect(allUndone({ files })).toBe(false);
    expect(allUndone({ files, undone: { files: ["a"] } })).toBe(false);
    expect(allUndone({ files, undone: { files: ["a", "b"] } })).toBe(true);
  });
});

describe("taking changes back through their apps", () => {
  const back = (id: string, input: Record<string, unknown>): AppTakeBack => ({ id, title: id, turn: 1, scope: { hint: { action: "notes.delete.v1", input, line: null }, appName: "Notes", step: { id } } as never });

  it("a refused one holds back only older changes to the same thing", async () => {
    const asked: string[] = [];
    const p = { invoke: async (_a: string, input: { id: string }) => {
      asked.push(input.id);
      return (input.id === "n1" ? { status: "denied", error: { code: "conflict", message: "That note changed since." } } : { status: "ok", output: {} }) as InvokeResponse;
    } } as unknown as Pick<AgentPlatform, "invoke">;
    const r = await runAppTakeBacks(p, conv(), [back("newest", { id: "n1" }), back("other", { id: "n2" }), back("older", { id: "n1" })], () => undefined, true);
    expect(asked).toEqual(["n1", "n2"]);
    expect([r.done.map((d) => d.id), r.refused?.map((d) => d.id), r.left.map((d) => d.id)]).toEqual([["other"], ["newest"], ["older"]]);
  });

  it("is careful about what may be the same thing", () => {
    expect(mayTouchSame({ input: { path: "a/b.md" } }, { input: { path: "a" } })).toBe(true);
    expect(mayTouchSame({ input: { id: "1" } }, { input: { id: "2" } })).toBe(false);
    expect(mayTouchSame({ input: { id: "1", expectedHash: "x" } }, { input: { id: "2", expectedHash: "x" } })).toBe(false);
  });
});

describe("the person's own press", () => {
  const platform = (first: InvokeResponse, wait?: WaitResult) => {
    const seen: { task: unknown; mode: unknown }[] = [];
    const p = {
      store: {}, listTools: async () => [],
      invoke: async (_a: string, _i: unknown, task?: string, mode?: string) => { seen.push({ task, mode }); return seen.length === 1 ? first : ({ status: "ok", output: { n: seen.length } } as InvokeResponse); },
      waitRequest: async () => wait ?? { status: "pending" },
    } as unknown as AgentPlatform;
    return { p, seen };
  };

  it("carries no task or mode, so it is not taken for the agent's own work", async () => {
    const { p, seen } = platform({ status: "ok", output: {} } as InvokeResponse);
    await byThePerson(p).invoke("editor.write.v1", {}, "rewind:cp", "ask");
    expect(seen).toEqual([{ task: undefined, mode: undefined }]);
  });

  it("where a rule asks first, waits for the answer and only then runs the change", async () => {
    let asked = 0;
    const yes = platform({ status: "pending", request: "q", expiresAt: 1 } as InvokeResponse, { status: "allowed", execution: "not_run" });
    expect(await byThePerson(yes.p, () => { asked++; }).invoke("editor.write.v1", {}, "t")).toMatchObject({ status: "ok", output: { n: 2 } });
    const no = platform({ status: "pending", request: "q", expiresAt: 1 } as InvokeResponse, { status: "denied" });
    expect(await byThePerson(no.p, () => { asked++; }).invoke("editor.write.v1", {}, "t")).toMatchObject({ status: "denied" });
    expect([asked, no.seen.length]).toEqual([2, 1]);
  });
});
