// @vitest-environment happy-dom
// After a send, the notice opens the very thing that was made, and takes it back where its app says how.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { must } from "../../testSupport";

const A = (id: string, appId: string, sideEffect: string) => ({ id, appId, appName: appId, title: id, sideEffect });
const ACTIONS = [A("teamboard.task.delete.v1", "dev.mini.teamboard", "destructive"), A("teamboard.task.update.v1", "dev.mini.teamboard", "external"), A("notes.delete.v1", "dev.mini.notes", "destructive")];
const invoke = vi.fn(async (_r: unknown): Promise<unknown> => ({ status: "ok", invocation: "i", output: { deleted: true } }));
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => ACTIONS, invoke: (r: unknown) => invoke(r) } };
});
const { activeWorkspaceId, apps, contexts, layout, toasts } = await import("../../state/store");
const { sayMade } = await import("./sentMade");
const { madeNotice } = await import("./quickAddMade");

const BOARD = { appId: "dev.mini.teamboard", appName: "Board" };
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const undo = (action: string) => ({ action, input: { id: "tsk_1", expectedUpdatedAt: 5 }, title: "Take it off" });
const last = () => must(toasts.value.at(-1));
const opened = (id: string) => layout.value.items.find((i) => i.appId === id)?.params;

beforeEach(() => { vi.clearAllMocks(); toasts.value = []; layout.value = { mode: 1, items: [] }; apps.value = [app("dev.mini.teamboard", "Board"), app("dev.mini.schedule", "Schedule")]; });

describe("the notice after a send", () => {
  it("opens the task itself, and takes it back with what the app answered, once", async () => {
    const context = { account: "a", workspace: "w" } as never;
    await sayMade(BOARD, { task: { id: "tsk_1" }, undo: undo("teamboard.task.delete.v1") }, context);
    expect(last()).toMatchObject({ text: "Sent to Board.", action: "Undo", undo: true, second: { label: "Open" } });
    last().second?.run();
    expect(opened("dev.mini.teamboard")).toEqual({ task: "tsk_1", taskId: "tsk_1" });
    const press = must(last().onAction);
    expect(invoke).not.toHaveBeenCalled();
    press(); press();
    await vi.waitFor(() => expect(last().text).toBe("Took it back from Board."));
    expect(invoke.mock.calls).toEqual([[{ action: "teamboard.task.delete.v1", input: { id: "tsk_1", expectedUpdatedAt: 5 }, context }]]);
  });

  it("offers Open alone when the app cannot take it back, or names a way that is not its own or sends data out", async () => {
    for (const back of [undefined, undo("notes.delete.v1"), undo("teamboard.task.update.v1"), undo("teamboard.gone.v1")]) {
      await sayMade(BOARD, { task: { id: "tsk_1" }, ...(back ? { undo: back } : {}) }, undefined);
      expect(last()).toMatchObject({ text: "Sent to Board.", action: "Open" });
      expect(last().second).toBeUndefined();
    }
  });

  it("does neither from another workspace", async () => {
    await sayMade(BOARD, { task: { id: "tsk_1" }, undo: undo("teamboard.task.delete.v1") }, undefined);
    const t = last(), was = contexts.value;
    contexts.value = { active: { account: "a", workspace: "elsewhere" }, contexts: [] } as never;
    expect(activeWorkspaceId.value).toBe("elsewhere");
    t.onAction?.(); t.second?.run();
    contexts.value = was;
    expect(invoke).not.toHaveBeenCalled();
    expect(opened("dev.mini.teamboard")).toBeUndefined();
  });

  it("says why when it could not be taken back", async () => {
    invoke.mockRejectedValueOnce(new Error("That task changed since, so it was left on the board."));
    await sayMade(BOARD, { task: { id: "tsk_1" }, undo: undo("teamboard.task.delete.v1") }, undefined);
    last().onAction?.();
    await vi.waitFor(() => expect(last().text).toBe("That task changed since, so it was left on the board."));
  });
});

describe("the notice after a typed sentence made an event", () => {
  it("opens that event on its day", () => {
    const n = madeNotice({ made: "Added.", kind: "event", appId: "dev.mini.schedule" }, { created: true, id: "e_1", start: "2026-12-25T13:00" });
    expect(n.more.action).toBe("Open");
    n.more.onAction?.();
    expect(opened("dev.mini.schedule")).toEqual({ eventId: "e_1", day: "2026-12-25" });
  });
});
