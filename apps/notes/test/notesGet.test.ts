// `notes.get.v1`: read one note by id, so the Agent can take the note beside its chat as a chip (docs/CONTRACT.md § 5).
// Read-only, never reaches a note in Trash, and says plainly when the note is gone.
import { describe, expect, it } from "vitest";
import worker from "../src/worker";
import manifest from "../manifest.json";
import { KEY_PREFIX, type Note } from "../src/core";
import { fakeCtx } from "./fake-ctx";

const w = worker;

describe("notes.get.v1", () => {
  it("is in the manifest as a read that changes nothing, run by the worker", () => {
    const a = manifest.actions.find((x) => x.id === "notes.get.v1");
    if (!a) throw new Error("notes.get.v1 missing");
    expect(a).toMatchObject({ sideEffect: "none", handler: "worker" });
    expect((a.input as unknown as { required: string[] }).required).toEqual(["id"]);
  });

  it("returns the note's id, text and updated time", async () => {
    const f = fakeCtx();
    const { id } = await w["notes.create.v1"]({ text: "Quarterly plan\nship it" }, f.ctx);
    const got = await w["notes.get.v1"]({ id }, f.ctx);
    expect(got.note).toMatchObject({ id, text: "Quarterly plan\nship it" });
    expect(typeof got.note.updatedAt).toBe("number");
  });

  it("changes nothing", async () => {
    const f = fakeCtx();
    const { id } = await w["notes.create.v1"]({ text: "Plan" }, f.ctx);
    const before = JSON.stringify([...f.store]);
    await w["notes.get.v1"]({ id }, f.ctx);
    expect(JSON.stringify([...f.store])).toBe(before);
  });

  it("refuses a note that is not there, one in Trash, and a missing id", async () => {
    const f = fakeCtx();
    await expect(w["notes.get.v1"]({ id: "n_nope" }, f.ctx)).rejects.toThrow("No note with id n_nope");
    const { id } = await w["notes.create.v1"]({ text: "Gone" }, f.ctx);
    const kept = f.store.get(KEY_PREFIX + id) as Note;
    f.store.set(KEY_PREFIX + id, { ...kept, trashedAt: 5 });
    await expect(w["notes.get.v1"]({ id }, f.ctx)).rejects.toThrow(/Trash/);
    await expect(w["notes.get.v1"]({} as { id: string }, f.ctx)).rejects.toThrow();
  });

  it("reads only in the workspace it was asked about", async () => {
    const f = fakeCtx();
    const { id } = await w["notes.create.v1"]({ text: "Plan" }, f.ctx);
    await expect(w["notes.get.v1"]({ id, expectedWorkspace: "local:other" }, f.ctx)).rejects.toThrow(/Workspace changed/);
  });
});
