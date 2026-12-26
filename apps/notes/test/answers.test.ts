// The answers keep to the schemas in manifest.json, which other apps, Mini's agent and Builder read (developer/app-actions/notes.md).
import { answerProblems } from "@mini/sdk/testing";
import { expect, it } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

type Made = { id: string; note: { id: string; text: string; title: string } };

it("answers what the manifest says", async () => {
  const { ctx } = fakeCtx();
  const ask = async <T>(id: keyof typeof worker, input: unknown = {}): Promise<T> => {
    const answer = await (worker[id] as (i: unknown, c: typeof ctx) => Promise<T>)(input, ctx);
    expect(answerProblems(manifest.actions.find((a) => a.id === id)?.output, answer), id).toEqual([]);
    return answer;
  };
  const { id, note } = await ask<Made>("notes.create.v1", { text: "Plumber\n- [ ] call her", pinned: true });
  expect(note).toMatchObject({ id, title: "Plumber", text: "Plumber\n- [ ] call her" });
  await ask("notes.create.v1", { text: "A page", url: "https://example.com/a" });
  expect((await ask<{ notes: unknown[] }>("notes.list.v1", { total: true })).notes).toHaveLength(2);
  expect((await ask<{ notes: { snippet: string }[] }>("notes.search.v1", { query: "call" })).notes[0]?.snippet).toContain("call");
  expect((await ask<Made>("notes.get.v1", { id })).note.text).toBe("Plumber\n- [ ] call her");
  await ask("notes.update.v1", { id, pinned: false });
  expect(await ask<{ created: boolean }>("notes.append.v1", { title: "Log", text: "Rang at ten" })).toMatchObject({ created: true });
  expect(await ask<{ created: boolean }>("notes.append.v1", { id, text: "Rang at ten" })).toMatchObject({ created: false });
  await ask("notes.copy.v1", { id });
  // Showing one opens the view at it, asked for by its id or its title.
  expect(await ask("notes.show.v1", { title: "page 9", as: "slides" }).catch((e: Error) => e.message)).toContain("no note called");
  // An icon and a cover come with the way back, which leaves a later one alone.
  type Look = { note: { look?: object }; undo?: { action: string; input: object } };
  const looked = await ask<Look>("notes.update.v1", { id, look: { icon: "🌿", cover: "gradient:meadow" } });
  expect(looked.undo).toMatchObject({ action: "notes.update.v1", input: { id, look: { icon: "", cover: "" }, expectedLook: { icon: "🌿", cover: "gradient:meadow" } } });
  await ask("notes.update.v1", { id, look: { icon: "🚿" } });
  await expect(ask("notes.update.v1", looked.undo?.input)).rejects.toThrow("changed since");
  const cover = await ask<Look>("notes.update.v1", { id, look: { cover: "" } });
  expect((await ask<Look>("notes.update.v1", cover.undo?.input)).note.look).toEqual({ icon: "🚿", cover: "gradient:meadow" });
  const cap = ctx.cap, opened: unknown[] = [];
  ctx.cap = (async (c: string, op: string, args: { params?: unknown }) => { if (c !== "shell.views") return cap(c, op, args); opened.push([op, args.params]); return {}; }) as typeof ctx.cap;
  expect(await ask("notes.show.v1", { id, as: "slides" })).toEqual({ shown: true, id, title: "Plumber", as: "slides" });
  expect(await ask("notes.show.v1", { id })).toMatchObject({ as: "page" });
  expect(opened).toEqual([["open", { noteId: id, show: "slides", at: expect.any(Number) }], ["open", { noteId: id }]]);
  await ask("notes.todo.add.v1", { text: "Buy milk" });
  await ask("notes.delete.v1", { id });
  expect((await ask<{ notes: { trashedAt: number }[] }>("notes.trash.list.v1")).notes[0]?.trashedAt).toBeGreaterThan(0);
  expect(await ask<{ restored: boolean }>("notes.restore.v1", { id })).toMatchObject({ restored: true });
});
