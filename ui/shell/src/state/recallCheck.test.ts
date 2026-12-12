// @vitest-environment happy-dom
// Half-remembered, is it still there? (state/recallCheck.ts): a kept note, Editor file or Files folder is looked up through its
// own app's read-only action before it opens again; one that is gone, in Trash or in another workspace says so.
import { describe, expect, it, vi } from "vitest";
import type { ActionInfo, InvokeRequest, InvokeResponse } from "@mini/types";
import type { RecallView } from "./layoutRecall";
import { NOTES_PAGE, blocks, checkOf, leftOutPhrase, listed, mayNeedCheck, presenceMessage, recallPresence } from "./recallCheck";

const act = (appId: string, id: string, sideEffect: ActionInfo["sideEffect"] = "none") => ({ appId, appName: appId, id, title: id, sideEffect }) as unknown as ActionInfo;
const ACTIONS = [
  act("dev.mini.notes", "notes.list.v1"), act("dev.mini.notes", "notes.trash.list.v1"),
  act("dev.mini.editor", "editor.files.recent.v1"), act("dev.mini.files", "files.list.v1"),
];
const note = (noteId: string, title?: string): RecallView => ({ appId: "dev.mini.notes", viewId: "main", app: "Notes", params: { noteId }, ...(title ? { title } : {}) });
const file = (path: string): RecallView => ({ appId: "dev.mini.editor", viewId: "main", app: "Editor", params: { path } });
const folder = (path: string): RecallView => ({ appId: "dev.mini.files", viewId: "main", app: "Files", params: { path } });
const page = (url: string): RecallView => ({ appId: "dev.mini.browser", viewId: "main", app: "Browser", params: { url } });
const ok = (output: unknown): InvokeResponse => ({ status: "ok", output, invocation: "i" });
const denied = (code: "not_found" | "worker_error"): InvokeResponse => ({ status: "denied", error: { code, message: "no" }, invocation: "i" });

/** A fake host: Notes has n1 live and n2 in Trash; the Editor has only a.ts; Files has only the docs folder. */
function host(over: Partial<Record<string, (input: Record<string, unknown>) => InvokeResponse>> = {}) {
  const base: Record<string, (input: Record<string, unknown>) => InvokeResponse> = {
    "notes.list.v1": () => ok({ notes: [{ id: "n1" }] }),
    "notes.trash.list.v1": () => ok({ notes: [{ id: "n2" }] }),
    "editor.files.recent.v1": (i) => ok({ workspace: "", files: [{ path: i.path, exists: i.path === "src/a.ts" }] }),
    "files.list.v1": (i) => (i.path === "docs" ? ok({ path: "docs", entries: [] }) : denied("not_found")),
    ...over,
  };
  return vi.fn(async (r: InvokeRequest) => {
    const f = base[r.action];
    if (!f) throw new Error(`unexpected ${r.action}`);
    return f((r.input ?? {}) as Record<string, unknown>);
  });
}

describe("which views are checked", () => {
  it("only a note id, or a path in the Editor or Files; never a web page or a PDF", () => {
    expect(mayNeedCheck(note("n1"))).toBe(true);
    expect(mayNeedCheck(file("src/a.ts"))).toBe(true);
    expect(mayNeedCheck(folder("docs"))).toBe(true);
    expect(mayNeedCheck(page("https://example.com"))).toBe(false);
    expect(mayNeedCheck({ appId: "dev.mini.reader", params: { path: "/x.pdf" } })).toBe(false);
    expect(mayNeedCheck({ appId: "dev.mini.notes", params: {} })).toBe(false);
  });
  it("only through a read-only action of the view's own app", () => {
    expect(checkOf(note("n1"), ACTIONS)).toEqual({ kind: "note", id: "n1" });
    expect(checkOf(note("n1"), [act("dev.mini.notes", "notes.list.v1", "local")])).toBeUndefined();
    expect(checkOf(note("n1"), [act("dev.other.notes", "notes.list.v1")])).toBeUndefined();
    expect(checkOf(file("a"), ACTIONS)).toEqual({ kind: "file", path: "a" });
    expect(checkOf(folder("docs"), ACTIONS)).toEqual({ kind: "folder", path: "docs" });
  });
});

describe("recallPresence", () => {
  const ctx = { workspace: "" } as never;

  it("finds a live note, one in Trash and one deleted, with one list call each", async () => {
    const invoke = host();
    const p = await recallPresence([note("n1"), note("n2"), note("n3")], "", { actions: ACTIONS, invoke, context: ctx });
    expect(p).toEqual(["there", "trash", "gone"]);
    expect(invoke.mock.calls.map((c) => c[0].action).sort()).toEqual(["notes.list.v1", "notes.trash.list.v1"]);
    expect(invoke.mock.calls.every((c) => c[0].context === ctx)).toBe(true);
  });

  it("reads Editor files and Files folders", async () => {
    const p = await recallPresence([file("src/a.ts"), file("src/b.ts"), folder("docs"), folder("old")], "", { actions: ACTIONS, invoke: host(), context: ctx });
    expect(p).toEqual(["there", "gone", "there", "gone"]);
  });

  it("calls a thing missing here but kept in another workspace elsewhere, not gone", async () => {
    const p = await recallPresence([note("n3"), file("src/b.ts")], "atlas", { actions: ACTIONS, invoke: host(), context: ctx });
    expect(p).toEqual(["elsewhere", "elsewhere"]);
  });

  it("never says gone when it can't be sure", async () => {
    // A full page of notes without n3: older notes were not listed.
    const full = Array.from({ length: NOTES_PAGE }, (_, i) => ({ id: `x${i}` }));
    expect(await recallPresence([note("n3")], "", { actions: ACTIONS, invoke: host({ "notes.list.v1": () => ok({ notes: full }) }), context: ctx })).toEqual(["unknown"]);
    // Trash could not be read.
    expect(await recallPresence([note("n3")], "", { actions: ACTIONS, invoke: host({ "notes.trash.list.v1": () => denied("worker_error") }), context: ctx })).toEqual(["unknown"]);
    // The app failed, threw, or answered in a shape it doesn't know.
    expect(await recallPresence([note("n1")], "", { actions: ACTIONS, invoke: host({ "notes.list.v1": () => { throw new Error("down"); } }), context: ctx })).toEqual(["unknown"]);
    expect(await recallPresence([folder("old")], "", { actions: ACTIONS, invoke: host({ "files.list.v1": () => denied("worker_error") }), context: ctx })).toEqual(["unknown"]);
    expect(await recallPresence([file("x")], "", { actions: ACTIONS, invoke: host({ "editor.files.recent.v1": () => ok({ files: [] }) }), context: ctx })).toEqual(["unknown"]);
    // No such action: nothing is called.
    const invoke = host();
    expect(await recallPresence([note("n9"), page("https://example.com")], "", { actions: [], invoke, context: ctx })).toEqual(["unknown", "unknown"]);
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("what it says", () => {
  const e = { workspaceName: "Atlas" };
  it("names the thing and where it is, in plain words", () => {
    expect(presenceMessage(note("n2", "Launch plan"), "trash", e, "Notes")).toBe("“Launch plan” is in Trash in Notes. Restore it there to open it again.");
    expect(presenceMessage(note("n3"), "gone", e, "Notes")).toBe("That note is no longer there. It was deleted, so Mini didn't open it.");
    expect(presenceMessage(file("src/b.ts"), "gone", e, "Editor")).toBe("b.ts is no longer there. It was moved or deleted, so Mini didn't open it.");
    expect(presenceMessage(folder("old"), "elsewhere", e, "Files")).toBe("old was kept in the Atlas workspace, not this one. Switch there to open it again.");
    expect(presenceMessage(folder("old"), "elsewhere", {}, "Files")).toBe("old was kept in another workspace, not this one. Switch there to open it again.");
    expect(presenceMessage(note("n1"), "there", e, "Notes")).toBeNull();
    expect(presenceMessage(note("n1"), "unknown", e, "Notes")).toBeNull();
  });
  it("says in a few words why a pane was left out", () => {
    expect(listed([leftOutPhrase(file("src/b.ts"), "gone", e), leftOutPhrase(note("n2", "Plan"), "trash", e), leftOutPhrase(note("n3"), "gone", e)]))
      .toBe("b.ts (moved or deleted), “Plan” (in Trash) and that note (deleted)");
    expect(blocks("there")).toBe(false);
    expect(blocks("unknown")).toBe(false);
    expect(blocks(undefined)).toBe(false);
    expect(["gone", "trash", "elsewhere"].every((p) => blocks(p as never))).toBe(true);
  });
});
