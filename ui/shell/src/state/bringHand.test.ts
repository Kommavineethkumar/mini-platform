// @vitest-environment happy-dom
// Handing brought files to an app: one view gets them once, only real files go, and what went wrong is said in words.
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ call: vi.fn(async (..._a: unknown[]): Promise<{ output?: unknown; error?: { code?: string } }> => ({ output: { ok: true } })), ready: true }));
vi.mock("../frame/bridge", async (real) => ({ ...(await real<typeof import("../frame/bridge")>()), callFrame: calls.call, frameById: (id: string) => ({ itemId: id, appId: layout.peek().items.find((i) => i.id === id)?.appId, ready: calls.ready }) }));

import { handFiles, OPEN_WAIT_MS, resetHandForTest } from "./bringHand";
import { columns } from "./layout";
import { apps, focusedId, layout, winW } from "./store";

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "user" }, version: "1.0.0", manifest: { id, name, views: [{ id: "main", slots: ["pane"] }], entry: {}, actions: [], capabilities: [] } });
const N = "dev.mini.notes", B = "dev.mini.teamboard", S = "dev.mini.schedule";
const file = (path = "a.md") => ({ file: new File(["x"], path.replace(/^.*\//, "")), path });
const shown = () => columns(layout.value).map((i) => i.appId);

beforeEach(() => {
  resetHandForTest();
  calls.call.mockClear(); calls.ready = true;
  apps.value = [app(N, "Notes"), app(B, "Board"), app(S, "Schedule")] as never;
  winW.value = 1600; focusedId.value = "page";
  layout.value = { mode: 1, items: [{ id: "page", appId: "core", viewId: "bring", slot: "pane" }] };
});
afterEach(() => { vi.useRealTimers(); });

it("opens the app beside the list and gives that one view the files", async () => {
  const f = file("Vault/a.md");
  expect(await handFiles(N, [f])).toEqual({ ok: true });
  expect(shown()).toEqual(["core", N]);
  expect(calls.call).toHaveBeenCalledTimes(1);
  const [ctx, name, args] = calls.call.mock.calls[0] ?? [];
  expect((ctx as { appId: string }).appId).toBe(N);
  expect([name, args]).toEqual(["files.brought", { files: [f] }]);
});
it("the next app takes the place of the last one, never of the list", async () => {
  await handFiles(N, [file()]);
  focusedId.value = "page";
  await handFiles(B, [file()]);
  focusedId.value = "page";
  await handFiles(S, [file()]);
  expect(shown()).toEqual(["core", S]);
});
it("sends nothing that is not a file, and never more than the bounds", async () => {
  expect(await handFiles(N, [{ file: { name: "x", size: 1 } as File, path: "x" }])).toMatchObject({ ok: false });
  const big = file(); Object.defineProperty(big.file, "size", { value: 2 ** 31 });
  expect((await handFiles(N, [big])) as { reason: string }).toEqual({ ok: false, reason: "That is more than can be handed over at once. Bring fewer files." });
  expect(calls.call).not.toHaveBeenCalled();
});
it("says the app's own reason, or what to do when it has none", async () => {
  calls.call.mockResolvedValueOnce({ output: { ok: false, reason: "You can only look at this board." } });
  expect(await handFiles(B, [file()])).toEqual({ ok: false, reason: "You can only look at this board." });
  calls.call.mockResolvedValueOnce({ error: { code: "not_found" } });
  expect(await handFiles(B, [file()])).toMatchObject({ ok: false, reason: expect.stringContaining("Board did not take the files. Update it") });
});
it("gives up on a view that never opens", async () => {
  vi.useFakeTimers();
  calls.ready = false;
  const answer = handFiles(N, [file()]);
  await vi.advanceTimersByTimeAsync(OPEN_WAIT_MS + 200);
  expect(await answer).toMatchObject({ ok: false, reason: expect.stringContaining("taking long") });
  expect(calls.call).not.toHaveBeenCalled();
});
