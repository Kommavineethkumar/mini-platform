// The Agent points its site-icon store at the Browser's action when it learns the installed actions, and lets go when it cannot.
import { afterEach, describe, expect, it, vi } from "vitest";
import { Controller } from "../src/ui/controller";
import { answerIcons } from "../src/ui/answerIcons";

const BROWSER_ICONS = { id: "browser.icons.v1", appId: "dev.mini.browser", sideEffect: "none" };
const PNG = "data:image/png;base64,AAAA";

const controllers: Controller[] = [];
afterEach(async () => {
  for (const c of controllers.splice(0)) await c.dispose();
  answerIcons.setSource(undefined, undefined);
  vi.useRealTimers();
});

function start(listActions: () => Promise<unknown>) {
  const kv = new Map<string, unknown>();
  const invoke = vi.fn(async (_action: string, input: unknown) => ({ status: "ok", output: { icons: Object.fromEntries((input as { urls: string[] }).urls.map((u) => [u, PNG])) } }));
  const mini = {
    context: { workspace: "w" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
    model: { models: async () => [] }, capStream: async function* () {},
    cap: async (capability: string, op: string) => (capability === "actions.invoke" && op === "list" ? listActions() : {}),
    actions: { list: listActions }, ui: { setTitle() {}, island() {}, openView: vi.fn() },
    invoke,
  };
  const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
  controllers.push(c);
  return { c, invoke };
}

describe("Controller.loadActions and site icons", () => {
  it("uses the Browser's icon action once the actions are known", async () => {
    vi.useFakeTimers();
    const { c, invoke } = start(async () => [BROWSER_ICONS]);
    await c.loadActions();
    answerIcons.want("https://example.com/a");
    await vi.advanceTimersByTimeAsync(200);
    expect(invoke).toHaveBeenCalledWith("browser.icons.v1", { urls: ["https://example.com/a"] }, { waitMs: 0 });
    expect(answerIcons.get("https://example.com/a")).toBe(PNG);
  });

  it("asks for nothing when the Browser offers no icon action", async () => {
    vi.useFakeTimers();
    const { c, invoke } = start(async () => [{ id: "files.search.v1", appId: "dev.mini.files", sideEffect: "none" }]);
    await c.loadActions();
    answerIcons.want("https://example.com/a");
    await vi.advanceTimersByTimeAsync(500);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("lets go of the icons when the actions cannot be read", async () => {
    vi.useFakeTimers();
    let fail = false;
    const { c } = start(async () => { if (fail) throw new Error("gone"); return [BROWSER_ICONS]; });
    await c.loadActions();
    answerIcons.want("https://example.com/a");
    await vi.advanceTimersByTimeAsync(200);
    expect(answerIcons.get("https://example.com/a")).toBe(PNG);
    fail = true;
    await c.loadActions();
    expect(answerIcons.get("https://example.com/a")).toBeUndefined();
  });
});
