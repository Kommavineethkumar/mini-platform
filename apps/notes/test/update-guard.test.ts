// A guarded change to a note's text (Stain's "Swap in the note too" and its Undo in the Agent): notes.update.v1 with
// expectedUpdatedAt writes only while the note is exactly as it was read, so a press never writes over an edit made since.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { CHANGED_SINCE } from "../src/core";
import type { Note } from "../src/core";
import { fakeCtx } from "./fake-ctx";

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_000_000); });
afterEach(() => { vi.useRealTimers(); });

type Ctx = ReturnType<typeof fakeCtx>["ctx"];
type Result = { id: string; note: { updatedAt: number; text: string } };
const run = (id: string, input: unknown, ctx: Ctx) =>
  (worker[id as keyof typeof worker] as (i: unknown, c: unknown) => Promise<Result>)(input, ctx);

describe("notes.update.v1 with expectedUpdatedAt", () => {
  it("writes while the note is as it was read, and leaves it alone once it changed", async () => {
    const { ctx, store } = fakeCtx();
    const made = await run("notes.create.v1", { text: "Booking\nemail refunds@claims.example" }, ctx);
    vi.setSystemTime(1_000_500);
    const swapped = await run("notes.update.v1", { id: made.id, text: "Booking\nemail me@home.example", expectedUpdatedAt: made.note.updatedAt }, ctx);
    expect(swapped.note.text).toBe("Booking\nemail me@home.example");

    // An edit since: the guarded write (an undo with the old time) changes nothing.
    vi.setSystemTime(1_001_000);
    await run("notes.update.v1", { id: made.id, text: "Booking\nemail me@home.example, done" }, ctx);
    await expect(run("notes.update.v1", { id: made.id, text: "Booking\nemail refunds@claims.example", expectedUpdatedAt: swapped.note.updatedAt }, ctx)).rejects.toThrow(CHANGED_SINCE);
    expect((store.get(`note:${made.id}`) as Note).text).toBe("Booking\nemail me@home.example, done");
  });

  it("is in the action's input schema", () => {
    const props = manifest.actions.find((x) => x.id === "notes.update.v1")?.input.properties as Record<string, unknown> | undefined;
    expect(props?.expectedUpdatedAt).toMatchObject({ type: "integer", minimum: 0 });
  });
});
