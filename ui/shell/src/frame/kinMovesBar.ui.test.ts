// @vitest-environment happy-dom
// Kin, round ninety: a rename the shell ran itself, from the bar or as the bar's Undo of a rename (frame/paneRun.ts
// `runAction`), reaches the Editor as a rename in Files' own dialog does. The paths are the ones the host answered for
// Files' own `files.rename.v1`; the workspace is the one it was asked in. Nothing else counts: another app's action, another
// Files action, a held or failed call, an answer without two paths, or Kin off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionInfo, InvokeRequest } from "@mini/types";
import { contexts } from "../state/store";
import { labKin, labsKnown } from "../state/labSignals";
import { markReady, registerFrame } from "./bridge";
import { EDITOR_APP, FILES_APP, KIN_MOVED_COMMAND, noteBarRename, pendingMovesForTest, resetKinMovesForTest, wireKinMoves } from "./kinMoves";
import { runAction } from "./paneRun";

const answers: Record<string, { status: string; output?: unknown; request?: string; error?: unknown }> = {};
const invokes: InvokeRequest[] = [];
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, invoke: async (r: InvokeRequest) => { invokes.push(r); return { invocation: "i", ...(answers[r.action] ?? { status: "ok", output: {} }) }; }, requests: async () => [] } };
});

const HOST = "http://127.0.0.1:7410";
const regs: { unregister(): void }[] = [];
function editor(itemId: string, workspace = "ws-a") {
  const got: Record<string, unknown>[] = [];
  const win = { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window;
  const r = registerFrame({ itemId, appId: EDITOR_APP, win, hostOrigin: HOST, handler: () => {}, context: { workspace } });
  regs.push(r);
  markReady(r.ctx);
  return { told: () => got.filter((m) => m.type === "command" && m.name === KIN_MOVED_COMMAND).map((m) => m.args) };
}
const action = (appId: string, id: string): ActionInfo => ({ id, appId, appName: "Files", title: "Rename a workspace file or folder", sideEffect: "local", handler: "worker", input: { type: "object" } }) as unknown as ActionInfo;
const RENAME = action(FILES_APP, "files.rename.v1");

beforeEach(() => {
  localStorage.clear(); labsKnown.value = true; labKin.value = true; resetKinMovesForTest(); wireKinMoves();
  contexts.value = { active: { workspace: "ws-a" } } as never;
  for (const k of Object.keys(answers)) delete answers[k];
  invokes.length = 0;
});
afterEach(() => { regs.splice(0).forEach((r) => { r.unregister(); }); labKin.value = false; labsKnown.value = false; resetKinMovesForTest(); localStorage.clear(); });

describe("a rename the bar ran reaches the Editor", () => {
  it("passes the two paths Files answered, in the workspace it was asked in, to one Editor of it", async () => {
    const ed = editor("editor-1"), other = editor("editor-b", "ws-b");
    // The bar's Undo of a rename: Files renames roadmap.md back to plan.md and answers {path, from}.
    answers["files.rename.v1"] = { status: "ok", output: { path: "plan.md", from: "roadmap.md" } };
    expect(await runAction(RENAME, { path: "roadmap.md", name: "plan.md" })).toBe("ok");
    expect(ed.told()).toEqual([{ workspace: "ws-a", from: "roadmap.md", to: "plan.md" }]);
    expect(other.told()).toEqual([]);
  });

  it("keeps it for an Editor that is not open yet", async () => {
    answers["files.rename.v1"] = { status: "ok", output: { path: "docs", from: "notes" } };
    await runAction(RENAME, { path: "notes", name: "docs" });
    expect(pendingMovesForTest()).toEqual([{ workspace: "ws-a", from: "notes", to: "docs" }]);
  });

  it("says nothing for a held or failed call, another app's or another Files action, an answer without two paths, or Kin off", async () => {
    const ed = editor("editor-1");
    answers["files.rename.v1"] = { status: "pending", request: "rq1" };
    await runAction(RENAME, { path: "a.md", name: "b.md" });
    answers["files.rename.v1"] = { status: "denied", error: { code: "denied", message: "No" } };
    await runAction(RENAME, { path: "a.md", name: "b.md" });
    answers["notes.rename.v1"] = { status: "ok", output: { path: "b.md", from: "a.md" } };
    await runAction(action("dev.mini.notes", "notes.rename.v1"), {});
    answers["files.write.v1"] = { status: "ok", output: { path: "b.md", from: "a.md" } };
    await runAction(action(FILES_APP, "files.write.v1"), {});
    for (const output of [{ path: "a.md", from: "a.md" }, { path: "/etc/x", from: "a.md" }, { path: "b.md" }, null, "b.md"]) {
      answers["files.rename.v1"] = { status: "ok", output };
      await runAction(RENAME, { path: "a.md", name: "b.md" });
    }
    labKin.value = false;
    answers["files.rename.v1"] = { status: "ok", output: { path: "b.md", from: "a.md" } };
    await runAction(RENAME, { path: "a.md", name: "b.md" });
    expect(ed.told()).toEqual([]);
    expect(pendingMovesForTest()).toEqual([]);
  });

  it("says nothing before the shell wired Kin's moves (another window)", () => {
    resetKinMovesForTest();
    expect(noteBarRename(RENAME, { path: "b.md", from: "a.md" }, "ws-a")).toBe(false);
  });
});
