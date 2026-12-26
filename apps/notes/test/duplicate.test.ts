// Passing paper's Copy in Notes (src/duplicate.ts): a duplicate is a new note "Copy of <title>" with the same text, and only a copy
// this view made, still unchanged, is ever deleted (to Trash) on the shell's discard.
import { describe, expect, it, vi } from "vitest";
import { copyText, makeNotesDuplicate, type DuplicateDeps } from "../src/duplicate";

function setup(over: Partial<DuplicateDeps> = {}) {
  const notes = new Map<string, string>([["n_1", "# Queue notes\nring buffers"]]);
  let seq = 0;
  const deps: DuplicateDeps = {
    refusal: () => null,
    open: async () => ({ id: "n_1", text: notes.get("n_1") as string }),
    create: vi.fn(async (text: string, _forkOf: string) => { const id = `n_copy${++seq}`; notes.set(id, text); return { id }; }),
    read: async (id) => notes.get(id) ?? null,
    trash: vi.fn(async (id: string) => notes.delete(id)),
    ...over,
  };
  return { notes, deps, dup: makeNotesDuplicate(() => deps) };
}

describe("copyText", () => {
  it("names the first line Copy of its title and keeps the rest", () => {
    expect(copyText("# Queue notes\nring buffers")).toBe("# Copy of Queue notes\nring buffers");
    expect(copyText("\n\n- Plan\nmore")).toBe("\n\n- Copy of Plan\nmore");
    expect(copyText("Plain")).toBe("Copy of Plain");
    expect(copyText("")).toBe("Copy of Untitled");
    expect(copyText("  \n")).toBe("Copy of Untitled");
    // CRLF line ends: the first line is still the one named, and its line end is kept.
    expect(copyText("# Queue notes\r\nring buffers")).toBe("# Copy of Queue notes\r\nring buffers");
    expect(copyText("\r\nPlan\r\nmore\r\n")).toBe("\r\nCopy of Plan\r\nmore\r\n");
  });
});

describe("a duplicate for Passing paper", () => {
  it("makes a new note with the same text and answers the params that open it", async () => {
    const { dup, notes, deps } = setup();
    const a = await dup.duplicate({ params: { noteId: "n_1" } });
    expect(a).toEqual({ params: { noteId: "n_copy1" }, title: "Copy of Queue notes" });
    expect(notes.get("n_copy1")).toBe("# Copy of Queue notes\nring buffers");
    expect(notes.get("n_1")).toBe("# Queue notes\nring buffers");
    expect(deps.trash).not.toHaveBeenCalled();
  });

  it("names the note open here as the one the copy is forked from, never a note the request names", async () => {
    const { dup, deps } = setup();
    await dup.duplicate({ params: { noteId: "n_other" } });
    expect(deps.create).toHaveBeenCalledWith("# Copy of Queue notes\nring buffers", "n_1");
  });

  it("makes nothing with no note open or when Notes refuses (a team note, view only)", async () => {
    const none = setup({ open: async () => null });
    expect(await none.dup.duplicate({ params: null })).toBeNull();
    const team = setup({ refusal: () => "Copies are made only for notes on this device." });
    expect(await team.dup.duplicate({ params: { noteId: "n_1" } })).toBeNull();
    // A Copy refused makes no note, so nothing is forked from anything.
    expect(team.deps.create).not.toHaveBeenCalled();
    expect(none.deps.create).not.toHaveBeenCalled();
  });

  it("does not create a copy if Notes becomes read-only while the draft saves", async () => {
    let finish!: (value: { id: string; text: string }) => void;
    const opening = new Promise<{ id: string; text: string }>(resolve => { finish = resolve; });
    const fixture = setup({ open: () => opening });
    let current = fixture.deps;
    const dup = makeNotesDuplicate(() => current);
    const copying = dup.duplicate({ params: null });
    current = { ...current, refusal: () => "This note is view only." };
    finish({ id: "n_1", text: "# Queue notes" });
    expect(await copying).toBeNull();
    expect(fixture.deps.create).not.toHaveBeenCalled();
    expect(dup.made.size).toBe(0);
  });

  it("deletes the copy to Trash on discard only while it is unchanged", async () => {
    const { dup, notes, deps } = setup();
    const a = await dup.duplicate({ params: null });
    notes.set("n_copy1", "# Copy of Queue notes\nring buffers, edited");
    expect(await dup.discard({ params: a?.params ?? null })).toEqual({ deleted: false, reason: "It was changed after it was made, so it stays." });
    expect(deps.trash).not.toHaveBeenCalled();
    notes.set("n_copy1", "# Copy of Queue notes\nring buffers");
    expect(await dup.discard({ params: a?.params ?? null })).toEqual({ deleted: true });
    expect(deps.trash).toHaveBeenCalledWith("n_copy1");
    expect(notes.has("n_copy1")).toBe(false);
  });

  it("reports a refused discard without retiring the copy receipt", async () => {
    const { dup, deps, notes } = setup();
    const a = await dup.duplicate({ params: null });
    const trash = vi.mocked(deps.trash);
    trash.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error("Not confirmed"));
    for (let i = 0; i < 2; i++) {
      expect(await dup.discard({ params: a?.params ?? null })).toMatchObject({ deleted: false, reason: expect.stringMatching(/couldn't confirm/) });
      expect(dup.made.has("n_copy1")).toBe(true);
      expect(notes.has("n_copy1")).toBe(true);
    }
    expect(await dup.discard({ params: a?.params ?? null })).toEqual({ deleted: true });
    expect(notes.has("n_copy1")).toBe(false);
  });

  it("never deletes a note it did not make, and only once", async () => {
    const { dup, deps } = setup();
    expect(await dup.discard({ params: { noteId: "n_1" } })).toMatchObject({ deleted: false });
    expect(await dup.discard({ params: null })).toMatchObject({ deleted: false });
    const a = await dup.duplicate({ params: null });
    expect(await dup.discard({ params: a?.params ?? null })).toEqual({ deleted: true });
    expect(await dup.discard({ params: a?.params ?? null })).toMatchObject({ deleted: false });
    expect(deps.trash).toHaveBeenCalledTimes(1);
  });
});
