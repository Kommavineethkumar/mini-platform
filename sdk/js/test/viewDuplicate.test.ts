// A real Copy for Passing paper (`mini.duplicate`, CONTRACT § 5 "Duplicating what a pane shows"): the shell's `view.duplicate` is
// answered with the params that open the copy and its name, checked by the guard before it leaves; an app that never registers
// answers `not_found` (the Copy then opens the same item); `view.duplicate.discard` is answered `{deleted}`.
import { describe, expect, it, vi } from "vitest";
import { cleanDuplicateParams, parseDiscardAnswer, parseDuplicateAnswer, parseDuplicateRequest } from "@mini/types/viewDuplicate";
import { guardDuplicate } from "../src/viewDuplicate";
import { readyMini, tick } from "./harness";

type FromApp = { type?: string; re?: unknown; output?: unknown; error?: { code?: unknown } };
const results = (fromApp: FromApp[]) => fromApp.filter((m) => m.type === "commandResult").map((m) => [m.re, m.output ?? null, m.error?.code ?? null]);

describe("the duplicate answer's check (shared with the shell)", () => {
  it("takes params and a title, and drops anything else", () => {
    expect(parseDuplicateAnswer({ params: { noteId: "n_2" }, title: "  Copy of Plan ", extra: 1 })).toEqual({ params: { noteId: "n_2" }, title: "Copy of Plan" });
    expect(parseDuplicateAnswer(null)).toBeNull();
    expect(parseDuplicateAnswer({ params: { noteId: "n_2" } })).toBeNull();
    expect(parseDuplicateAnswer({ params: {}, title: "x" })).toBeNull();
    expect(parseDuplicateAnswer({ params: ["n_2"], title: "x" })).toBeNull();
    expect(parseDuplicateAnswer({ params: { noteId: "n_2" }, title: "x".repeat(121) })).toBeNull();
    expect(parseDuplicateAnswer({ params: { noteId: "n_2" }, title: "Copy‮of" })).toBeNull();
    expect(parseDuplicateAnswer({ params: { big: "x".repeat(9000) }, title: "x" })).toBeNull();
    const cyclic: Record<string, unknown> = {}; cyclic.self = cyclic;
    expect(cleanDuplicateParams(cyclic)).toBeNull();
  });

  it("reads a discard answer as deleted only when it says so", () => {
    expect(parseDiscardAnswer({ deleted: true, reason: "x" })).toEqual({ deleted: true });
    expect(parseDiscardAnswer({ deleted: "yes" })).toEqual({ deleted: false });
    expect(parseDiscardAnswer({ deleted: false, reason: "It was changed." })).toEqual({ deleted: false, reason: "It was changed." });
    expect(parseDiscardAnswer(undefined)).toEqual({ deleted: false });
    expect(parseDuplicateRequest({ params: { noteId: "n_1" } })).toEqual({ params: { noteId: "n_1" } });
    expect(parseDuplicateRequest("x")).toEqual({ params: null });
  });

  it("the guard turns a malformed answer into no duplicate", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(guardDuplicate(undefined)).toBeNull();
    expect(guardDuplicate({ params: { noteId: "n_2" }, title: "" })).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe("mini.duplicate over the bridge", () => {
  it("answers view.duplicate through the guard, and discard with deleted", async () => {
    const { mini, shell } = await readyMini();
    const seen: unknown[] = [];
    mini.duplicate.handle((req) => { seen.push(req); return { params: { noteId: "n_2" }, title: "Copy of Plan" }; });
    mini.duplicate.onDiscard(({ params }) => ({ deleted: params?.noteId === "n_2" }));
    shell.send({ type: "command", name: "view.duplicate", id: "d1", args: { params: { noteId: "n_1" } } });
    shell.send({ type: "command", name: "view.duplicate.discard", id: "d2", args: { params: { noteId: "n_2" } } });
    shell.send({ type: "command", name: "view.duplicate.discard", id: "d3", args: {} });
    await tick(20);
    expect(seen).toEqual([{ params: { noteId: "n_1" } }]);
    expect(results(shell.fromApp)).toEqual([
      ["d1", { params: { noteId: "n_2" }, title: "Copy of Plan" }, null],
      ["d2", { deleted: true }, null],
      ["d3", { deleted: false, reason: "There is no copy to delete." }, null],
    ]);
  });

  it("a malformed answer leaves as no duplicate; an app that never registered answers not_found", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { mini, shell } = await readyMini();
    const stop = mini.duplicate.handle(() => ({ params: "n_2", title: "Copy" }) as never);
    shell.send({ type: "command", name: "view.duplicate", id: "d1", args: { params: null } });
    await tick(20);
    stop();
    await tick(150); // past the SDK's start-up window for handlers
    shell.send({ type: "command", name: "view.duplicate", id: "d2", args: { params: null } });
    await tick(20);
    expect(results(shell.fromApp)).toEqual([["d1", null, null], ["d2", null, "not_found"]]);
    warn.mockRestore();
  });
});
