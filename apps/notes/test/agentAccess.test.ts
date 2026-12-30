// A note marked "Agents can only read" (D91): the worker refuses every change that does not come from the person, by the
// actor the host stamped, and only the person sets or clears the mark.
import { describe, expect, it } from "vitest";
import worker from "../src/worker";
import { AGENTS_ONLY_READ, agentsOnlyRead, fromPerson, type NotesActions } from "../src/core";
import { fakeCtx } from "./fake-ctx";

type Id = keyof NotesActions;
const AGENT = { kind: "agent", runId: "run_1", appId: "dev.mini.agent" } as const;
const EXTERNAL = { kind: "external", agentId: "a1", name: "Codex" } as const;
const OTHER_APP = { kind: "app", appId: "dev.example.writer" } as const;
const NOTES = { kind: "app", appId: "dev.mini.notes" } as const;
const PERSON = { kind: "user" } as const;

function setup() {
  const f = fakeCtx();
  const as = <K extends Id>(actor: unknown, id: K, input: NotesActions[K]["input"]): Promise<NotesActions[K]["output"]> => {
    f.ctx.actor = actor as never;
    return (worker as unknown as Record<string, (i: unknown, c: unknown) => Promise<never>>)[id](input, f.ctx);
  };
  const stored = (id: string) => structuredClone(f.store.get(`note:${id}`)) as Record<string, unknown>;
  const marked = async () => {
    const { id } = await as(PERSON, "notes.create.v1", { text: "# Rules\nFirst version" });
    await as(PERSON, "notes.update.v1", { id, text: "# Rules\nPay on the 1st" });
    await as(NOTES, "notes.update.v1", { id, agentAccess: "read" });
    return id;
  };
  return { ...f, as, stored, marked };
}

describe("a note agents can only read", () => {
  it("is read, listed and found by agents as before, and says how it is marked", async () => {
    const t = setup();
    const id = await t.marked();
    for (const who of [AGENT, EXTERNAL]) {
      expect((await t.as(who, "notes.get.v1", { id })).note).toMatchObject({ text: "# Rules\nPay on the 1st", agentAccess: "read" });
      expect((await t.as(who, "notes.search.v1", { query: "pay" })).notes.map((n) => n.id)).toEqual([id]);
      expect((await t.as(who, "notes.list.v1", {})).notes[0]?.agentAccess).toBe("read");
    }
  });

  it("its dated to-dos say that it is locked, so that no other app offers to tick them", async () => {
    const t = setup(), id = await t.marked(), dated = { from: "2026-12-01", to: "2026-12-31", today: "2026-12-24" };
    await t.as(PERSON, "notes.update.v1", { id, text: "# Rules\n- [ ] Pay the rent 2026-12-30" });
    const { id: open } = await t.as(PERSON, "notes.create.v1", { text: "Home\n- [ ] Call the bank 2026-12-31" });
    const { todos } = await t.as(OTHER_APP, "notes.todos.dated.v1", dated);
    expect(todos.map((x) => [x.noteId, x.locked])).toEqual([[id, true], [open, undefined]]);
  });

  it("refuses every change by an agent or another app, and leaves the note exactly as it was", async () => {
    const t = setup();
    const id = await t.marked();
    const before = t.stored(id);
    const revision = (await t.as(PERSON, "notes.revisions.list.v1", { id })).revisions[0];
    for (const who of [AGENT, EXTERNAL, OTHER_APP]) {
      await expect(t.as(who, "notes.update.v1", { id, text: "changed" })).rejects.toThrow(AGENTS_ONLY_READ);
      await expect(t.as(who, "notes.update.v1", { id, pinned: true })).rejects.toThrow(AGENTS_ONLY_READ);
      await expect(t.as(who, "notes.update.v1", { id, kind: "recipe" })).rejects.toThrow(AGENTS_ONLY_READ);
      await expect(t.as(who, "notes.delete.v1", { id })).rejects.toThrow(AGENTS_ONLY_READ);
      await expect(t.as(who, "notes.delete.v1", { id, permanent: true })).rejects.toThrow(AGENTS_ONLY_READ);
      await expect(t.as(who, "notes.revisions.restore.v1", { id, revisionId: revision.id })).rejects.toThrow(AGENTS_ONLY_READ);
      expect(t.stored(id)).toEqual(before);
    }
  });

  it("stays out of an agent's hands in Trash too", async () => {
    const t = setup();
    const id = await t.marked();
    await t.as(PERSON, "notes.delete.v1", { id });
    await expect(t.as(AGENT, "notes.restore.v1", { id })).rejects.toThrow(AGENTS_ONLY_READ);
    await expect(t.as(AGENT, "notes.delete.v1", { id, permanent: true })).rejects.toThrow(AGENTS_ONLY_READ);
    expect((await t.as(PERSON, "notes.restore.v1", { id })).note.agentAccess).toBe("read");
  });

  it("is still the person's to change, and keeps its mark through edits, pins and older versions", async () => {
    const t = setup();
    const id = await t.marked();
    expect((await t.as(PERSON, "notes.update.v1", { id, text: "# Rules\nPay on the 2nd" })).note.agentAccess).toBe("read");
    expect((await t.as(NOTES, "notes.update.v1", { id, pinned: true })).note.agentAccess).toBe("read");
    const revision = (await t.as(NOTES, "notes.revisions.list.v1", { id })).revisions[0];
    expect((await t.as(NOTES, "notes.revisions.restore.v1", { id, revisionId: revision.id })).note.agentAccess).toBe("read");
  });

  it("is marked and unmarked by the person only; a claim in the call changes nothing", async () => {
    const t = setup();
    const id = await t.marked();
    for (const who of [AGENT, EXTERNAL, OTHER_APP]) {
      await expect(t.as(who, "notes.update.v1", { id, agentAccess: "change" })).rejects.toThrow("Only the person can say");
      const { id: own } = await t.as(who, "notes.create.v1", { text: "mine", agentAccess: "read" } as never);
      expect(agentsOnlyRead(t.stored(own))).toBe(false);
      await expect(t.as(who, "notes.update.v1", { id: own, agentAccess: "read" })).rejects.toThrow("Only the person can say");
    }
    await expect(t.as(PERSON, "notes.update.v1", { id, agentAccess: "write" as never })).rejects.toThrow("must be read or change");
    await t.as(PERSON, "notes.update.v1", { id, agentAccess: "change" });
    expect("agentAccess" in t.stored(id)).toBe(false);
    expect((await t.as(AGENT, "notes.update.v1", { id, text: "ok now" })).note.text).toBe("ok now");
  });

  it("marking is not an edit: the time and the place in the list stay, and no version is kept", async () => {
    const t = setup();
    const { id } = await t.as(PERSON, "notes.create.v1", { text: "a" });
    const before = t.stored(id);
    const { note } = await t.as(NOTES, "notes.update.v1", { id, agentAccess: "read" });
    expect(note.updatedAt).toBe(before.updatedAt);
    expect(t.stored(id)).toEqual({ ...before, agentAccess: "read" });
    expect((await t.as(NOTES, "notes.revisions.list.v1", { id })).revisions).toEqual([]);
  });

  it("counts only the person and Notes itself as the person", () => {
    expect([PERSON, NOTES].every(fromPerson)).toBe(true);
    expect([AGENT, EXTERNAL, OTHER_APP, { kind: "agent", appId: "dev.mini.notes" }, { kind: "system" }, {}, null, undefined].some(fromPerson)).toBe(false);
  });
});
