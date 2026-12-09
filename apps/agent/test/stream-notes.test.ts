// Stream reads and writes notes through the Notes app's actions; every outcome comes back as plain words, never a crash.
import { MiniApiError } from "@mini/sdk";
import { describe, expect, it, vi } from "vitest";
import { invokeAction, loadEntries, loadWords, postEntry, postWords, type StreamMini } from "../src/ui/stream/notes";
import { NOTES_LIST_LIMIT, STREAM_APP } from "../src/core/stream/entries";

function fake(answers: unknown[], requests: unknown[] = []) {
  const calls: { action: string; input: unknown; opts: unknown }[] = [];
  const paths: string[] = [];
  const mini = {
    context: { workspace: "ws1" },
    invoke: vi.fn(async (action: string, input: unknown, opts: unknown) => {
      calls.push({ action, input, opts });
      const a = answers.shift();
      if (a instanceof Error) throw a;
      return a;
    }),
    request: vi.fn(async (_m: string, path: string) => {
      paths.push(path);
      return requests.shift();
    }),
  } as unknown as StreamMini;
  return { mini, calls, paths };
}
const ok = (output: unknown) => ({ status: "ok", output, invocation: "i1" });

describe("stream notes", () => {
  it("lists notes with the action's limit and returns entries oldest first", async () => {
    const { mini, calls } = fake([ok({ notes: [{ id: "n_b", text: "b", createdAt: 2, updatedAt: 2 }, { id: "n_a", text: "a", createdAt: 1, updatedAt: 1 }] })]);
    const r = await loadEntries(mini);
    expect(calls[0]).toMatchObject({ action: "notes.list.v1", input: { limit: NOTES_LIST_LIMIT } });
    expect(r.kind === "ok" && r.value.entries.map((e) => e.id)).toEqual(["n_a", "n_b"]);
    expect(r.kind === "ok" && r.value.capped).toBe(false);
  });

  it("says when Notes is not installed, whether the host throws or answers denied", async () => {
    expect(await loadEntries(fake([new MiniApiError("not_found", "No installed app provides notes.list.v1 here.", 404)]).mini)).toEqual({ kind: "missing" });
    expect(await loadEntries(fake([{ status: "denied", error: { code: "not_found", message: "x" }, invocation: "i" }]).mini)).toEqual({ kind: "missing" });
  });

  it("says when the call was refused, and when it failed for another reason", async () => {
    expect(await loadEntries(fake([{ status: "denied", error: { code: "denied_by_rule", message: "x" }, invocation: "i" }]).mini)).toEqual({ kind: "denied" });
    expect(await loadEntries(fake([new Error("network down")]).mini)).toEqual({ kind: "failed" });
    expect(await loadEntries(fake([ok({ nope: true })]).mini)).toEqual({ kind: "failed" });
  });

  it("follows one request while the person decides, then calls again in the context it was allowed in", async () => {
    const onWaiting = vi.fn();
    const { mini, calls, paths } = fake(
      [{ status: "pending", request: "rq 1", expiresAt: 0, invocation: "i" }, ok({ notes: [] })],
      [{ status: "pending" }, { status: "allowed", detail: { context: { workspace: "ws1" } } }],
    );
    const r = await invokeAction(mini, "notes.list.v1", {}, { onWaiting });
    expect(r).toEqual({ kind: "ok", value: { notes: [] } });
    expect(onWaiting).toHaveBeenCalled();
    expect(paths).toHaveLength(2);
    expect(paths[0]).toContain("/api/v1/requests/rq%201/wait");
    expect(calls).toHaveLength(2);
    expect(calls[1]?.opts).toMatchObject({ context: { workspace: "ws1" } });
  });

  it("stops when the person says no or lets the request lapse", async () => {
    for (const status of ["denied", "expired"]) {
      const { mini, calls } = fake([{ status: "pending", request: "r", expiresAt: 0, invocation: "i" }], [{ status }]);
      expect(await invokeAction(mini, "notes.list.v1", {})).toEqual({ kind: "denied" });
      expect(calls).toHaveLength(1);
    }
  });

  it("posts as a new note marked as sent from the Agent, in the open workspace", async () => {
    const { mini, calls } = fake([ok({ id: "n_new", note: { id: "n_new", text: `Hi #x\n\n> — Source: ${STREAM_APP}`, createdAt: 5, updatedAt: 5 } })]);
    const r = await postEntry(mini, "Hi #x");
    expect(calls[0]).toMatchObject({ action: "notes.create.v1", input: { text: "Hi #x", app: STREAM_APP, expectedWorkspace: "ws1" } });
    expect(r.kind === "ok" && r.value).toMatchObject({ id: "n_new", body: "Hi #x", tags: ["x"], citation: { app: STREAM_APP } });
  });

  it("has plain words for every outcome, with no dashes", () => {
    for (const k of ["missing", "denied", "failed", "waiting"] as const) {
      for (const w of [loadWords(k), postWords(k)]) {
        expect(w.length).toBeGreaterThan(10);
        expect(w).not.toMatch(/[–—]| - /);
      }
    }
  });
});
