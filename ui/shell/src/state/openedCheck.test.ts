// "Pick up again" asks a thing's own app whether it is still there before it opens it.
import { describe, expect, it, vi } from "vitest";
import type { ActionInfo, InvokeRequest, InvokeResponse } from "@mini/types";
import { checkOpened } from "./openedCheck";
import type { CrossHit } from "./crossSearch";

const act = (id: string, appId: string) => ({ id, appId, appName: appId, title: id, sideEffect: "none" }) as unknown as ActionInfo;
const ACTIONS = [act("notes.search.v1", "dev.mini.notes"), act("notes.list.v1", "dev.mini.notes"), act("files.list.v1", "dev.mini.files"), act("teamboard.tasks.list.v1", "dev.mini.teamboard"), act("browser.tabs.list.v1", "dev.mini.browser")];
const deps = (out: Record<string, unknown>, actions = ACTIONS) => {
  const invoke = vi.fn(async (r: InvokeRequest): Promise<InvokeResponse> => {
    const o = out[r.action];
    if (o instanceof Error) throw o;
    return { status: "ok", output: o ?? {}, invocation: "i" };
  });
  return { actions, invoke, context: () => ({ workspace: "a" }) as never, installed: () => true };
};
const note: CrossHit = { id: "note:n:1", kind: "note", title: "Budget", appId: "dev.mini.notes", ref: "1", workspace: "a" };
const file: CrossHit = { id: "file:f:docs/a.md", kind: "file", title: "a.md", appId: "dev.mini.files", ref: "docs/a.md", workspace: "a" };
const task: CrossHit = { id: "task:t:T-1", kind: "task", title: "Call", appId: "dev.mini.teamboard", ref: "T-1", workspace: "a" };

describe("checkOpened", () => {
  it("opens a note that is still there, also one that has a new name", async () => {
    expect(await checkOpened(note, deps({ "notes.search.v1": { notes: [{ id: "1" }] } }))).toEqual({ ok: true, target: { appId: "dev.mini.notes", params: { noteId: "1" } } });
    expect(await checkOpened(note, deps({ "notes.list.v1": { notes: [{ id: "1" }] } }))).toMatchObject({ ok: true });
  });
  it("says a note, a file or a task is gone", async () => {
    expect(await checkOpened(note, deps({}))).toEqual({ ok: false, message: '"Budget" is no longer there. The note was moved or deleted.', gone: true });
    expect(await checkOpened(file, deps({ "files.list.v1": { entries: [{ path: "docs/b.md" }] } }))).toMatchObject({ ok: false, gone: true });
    expect(await checkOpened(file, deps({ "files.list.v1": Object.assign(new Error("no folder"), { code: "not_found" }) }))).toMatchObject({ ok: false, gone: true });
    expect(await checkOpened(task, deps({ "teamboard.tasks.list.v1": { tasks: [{ id: "T-2" }] } }))).toMatchObject({ ok: false, gone: true });
  });
  it("looks for a file in its own folder", async () => {
    const d = deps({ "files.list.v1": { entries: [{ path: "docs/a.md" }] } });
    expect(await checkOpened(file, d)).toMatchObject({ ok: true });
    expect(d.invoke).toHaveBeenCalledWith({ action: "files.list.v1", input: { path: "docs", includeHidden: true }, context: { workspace: "a" } });
  });
  it("does not open, and does not call it gone, when it could not be checked", async () => {
    const failed = await checkOpened(note, deps({ "notes.search.v1": new Error("down") }));
    expect(failed).toEqual({ ok: false, message: "Mini couldn't check that this note is still there, so it didn't open it." });
    expect(await checkOpened(note, deps({}, []))).not.toHaveProperty("gone");
    const many = Array.from({ length: 500 }, (_, i) => ({ id: `x${i}` }));
    expect(await checkOpened(note, deps({ "notes.list.v1": { notes: many } }))).not.toHaveProperty("gone");
  });
  it("leaves the rest to the search's own check: another workspace, a closed tab", async () => {
    const d = deps({ "browser.tabs.list.v1": { tabs: [{ id: "t", private: true }] } });
    expect(await checkOpened({ ...note, workspace: "b" }, d)).toMatchObject({ ok: false, message: expect.stringContaining("another workspace") });
    expect(d.invoke).not.toHaveBeenCalled();
    expect(await checkOpened({ id: "tab:b:t", kind: "tab", title: "Page", appId: "dev.mini.browser", ref: "t", workspace: "a" }, d)).toMatchObject({ ok: false, gone: true });
  });
});
