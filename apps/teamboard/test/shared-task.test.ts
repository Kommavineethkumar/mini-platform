import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import { SHARED_NOTES_MAX, WAITING_KEY, noteLink, readWaiting, sharedTask, withWaiting } from "../src/sharedTask";
import worker from "../src/worker";
import { columns, fakePortal } from "./fake-portal";

/** A personal board in the worker, as another app's send reaches it. */
function board() {
  const store = new Map<string, unknown>();
  const ctx = {
    actor: { kind: "app", appId: "dev.mini.notes" }, context: { workspace: "local:ws_1" }, settings: {}, log: () => {}, invoke: async () => { throw new Error("not used"); },
    async cap(_c: string, op: string, a: { key: string; value?: unknown }) {
      if (op === "get") return { value: store.has(a.key) ? structuredClone(store.get(a.key)) : null };
      if (op === "set") { store.set(a.key, structuredClone(a.value)); return {}; }
      throw new Error(`unknown op ${op}`);
    },
  } as unknown as WorkerCtx;
  return { ctx, store };
}
const share = worker["teamboard.task.share.v1"], remove = worker["teamboard.task.delete.v1"], list = worker["teamboard.tasks.list.v1"];

describe("the task shared text becomes", () => {
  it("is called what its first line says, without its marks, and keeps the rest as notes", () => {
    expect(sharedTask({ text: "\n## Book the ferry\n\nBefore **Friday**\n- two cars" })).toEqual({ title: "Book the ferry", notes: "Before **Friday**\n- two cars" });
    expect(sharedTask({ text: "- [ ] Call Sam" })).toEqual({ title: "Call Sam", notes: "" });
  });
  it("takes the sender's title, and does not say a note's title twice", () => {
    expect(sharedTask({ title: "Trip", text: "Pack\nPassport" })).toEqual({ title: "Trip", notes: "Pack\nPassport" });
    expect(sharedTask({ title: "Trip", text: "# Trip\nPack" })).toEqual({ title: "Trip", notes: "Pack" });
  });
  it("keeps every word of a first line too long for a title", () => {
    const line = "word ".repeat(60).trim(), t = sharedTask({ text: line });
    expect([...(t?.title ?? "")].length).toBeLessThanOrEqual(200);
    expect(t?.title.endsWith("…")).toBe(true);
    expect(t?.notes).toBe(line);
  });
  it("links back to the page it came from, once, and to nothing that is not a page", () => {
    expect(sharedTask({ text: "Fares\nFrom 40", url: "https://a.example/f", sourceTitle: "Ferries" })?.notes).toBe("From 40\n\nFerries: https://a.example/f");
    expect(sharedTask({ text: "See https://a.example/f", url: "https://a.example/f" })?.notes).toBe("");
    for (const url of ["javascript:alert(1)", "https://me:pw@a.example/", "file:///etc/passwd", "https://a.example/ x", 4]) expect(sharedTask({ text: "Fares", url })?.notes).toBe("");
  });
  it("cuts a very long text and says so, and still names its page", () => {
    const t = sharedTask({ title: "Log", text: "x".repeat(50_000), url: "https://a.example/" });
    expect(t?.notes.length).toBeLessThanOrEqual(SHARED_NOTES_MAX);
    expect(t?.notes).toContain("(The rest was too long for a task.)");
    expect(t?.notes.endsWith("From https://a.example/")).toBe(true);
  });
  it("is nothing without words", () => { for (const x of [null, {}, { text: "  \n#\n" }, { text: 4 }]) expect(sharedTask(x)).toBeNull(); });
});

describe("shared with Board", () => {
  it("is offered for text, by an action that takes it as it was sent", () => {
    const h = manifest.intents.find((i) => i.intent === "share.text");
    expect(h).toEqual({ intent: "share.text", title: "Add as a task", action: "teamboard.task.share.v1" });
    expect(manifest.actions.find((a) => a.id === h?.action)).toMatchObject({ sideEffect: "external", input: { required: ["text"] } });
  });
  it("adds the task, leaves the link to its note for the board, and can take the task off again", async () => {
    const { ctx, store } = board();
    const { task, undo } = await share({ title: "Roadmap", text: "Ship it", source: { kind: "note", id: "n_1", title: "Roadmap" } }, ctx);
    expect(task).toMatchObject({ title: "Roadmap", notes: "Ship it", column: "To do" });
    expect(readWaiting(store.get(WAITING_KEY))).toMatchObject([{ task: task.id, from: "notes", title: "Roadmap", back: { noteId: "n_1" } }]);
    expect(undo).toMatchObject({ action: "teamboard.task.delete.v1", input: { id: task.id } });
    await remove(undo?.input as { id: string }, ctx);
    expect((await list({}, ctx)).tasks.map((t) => t.id)).not.toContain(task.id);
  });
  it("leaves a task that was worked on since where it is when it is taken back", async () => {
    const { ctx } = board();
    const { task, undo } = await share({ text: "Ship it" }, ctx);
    await expect(remove({ id: task.id, expectedUpdatedAt: (undo?.input.expectedUpdatedAt ?? 0) - 1 }, ctx)).rejects.toThrow("That task changed since, so it was left on the board.");
    expect((await list({}, ctx)).tasks.map((t) => t.id)).toContain(task.id);
  });
  it("offers no way back on a team's board, where only its own view deletes", async () => {
    const p = fakePortal(), made = await share({ text: "Ship it" }, p.ctxFor());
    expect(made.task.column).toBe(columns[0]?.name);
    expect(made.undo).toBeUndefined();
  });
});

describe("links that wait for the board", () => {
  it("are kept once each, and what is not a link is left out", () => {
    const a = noteLink("tsk_1", { id: "n_1", title: "Roadmap" }, 1), b = noteLink("tsk_2", { id: "n_1", title: "x".repeat(300) }, 2);
    if (!a || !b) throw new Error("no link");
    expect(readWaiting(withWaiting(withWaiting([a, { key: "w:x", t: "work" }, null], b), a)).map((l) => l.task)).toEqual(["tsk_2", "tsk_1"]);
    expect(noteLink("tsk_1", { id: "../x y", title: "T" }, 1)).toBeNull();
  });
});
