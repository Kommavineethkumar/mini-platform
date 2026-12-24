// @vitest-environment happy-dom
// A row pressed while its app is still starting (commands.ts): an app says it is ready before it has registered what answers its
// rows, so a view that has just become ready and handles nothing yet is asked again, until a later press or another app in front ends it.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apps, boot, contexts, focusedId, focusView, layout, toasts } from "../../state/store";
import type { SbEntry } from "../../state/sidebarModel";
import type * as Bridge from "../bridge";
import { sidebarCommand } from "./commands";

const asked: string[] = [];
let handles = false;
let readyAt = 0;
let words = "";
vi.mock("../bridge", async (orig) => ({
  ...(await orig<typeof Bridge>()),
  frameById: (id: string) => { const i = layout.peek().items.find((x) => x.id === id); return i && { itemId: id, appId: i.appId, ready: true, readyAt }; },
  framesOf: (appId: string) => layout.peek().items.filter((i) => i.appId === appId).map((i) => ({ itemId: i.id, appId, ready: true, readyAt })),
  waitReady: async () => true,
  callFrame: async (_: unknown, name: string, args: { id: string }) => {
    asked.push(`${name.slice(8)} ${args.id}`);
    return handles ? { output: { ok: true } } : { error: { code: "not_found", message: words } };
  },
}));

const app = (id: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name: id, capabilities: [], views: [{ id: "main", title: id, slots: ["pane"] }] } }) as never;
const row = (appId: string, id: string): SbEntry => ({ appId, id, kind: "item", title: id });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  asked.length = 0; handles = false; words = 'This view does not handle "sidebar.activate".'; readyAt = performance.now();
  boot.value = { state: "ready" } as never;
  contexts.value = { active: { account: "a", workspace: "a/w" }, accounts: [] } as never;
  apps.value = [app("one"), app("two")];
  layout.value = { mode: 2, items: [{ id: "a", appId: "one", viewId: "main", slot: "pane" }, { id: "b", appId: "two", viewId: "main", slot: "pane" }] };
  focusedId.value = "a";
});
afterEach(() => { vi.useRealTimers(); contexts.value = null; layout.value = { mode: 1, items: [] }; toasts.value = []; vi.unstubAllGlobals(); });

it.each(["activate", "close", "action"] as const)("asks an app that has just opened again until it answers (%s)", async (cmd) => {
  const out = sidebarCommand(row("one", "r1"), cmd);
  await vi.advanceTimersByTimeAsync(500);
  handles = true;
  await vi.advanceTimersByTimeAsync(200);
  expect(await out).toEqual({ ok: true });
  const n = asked.length;
  expect(n).toBeGreaterThan(2);
  expect(new Set(asked)).toEqual(new Set([`${cmd} r1`]));
  await vi.advanceTimersByTimeAsync(2000);
  expect(asked).toHaveLength(n);
});
it("a later press wins", async () => {
  const first = sidebarCommand(row("one", "r1"), "activate");
  await vi.advanceTimersByTimeAsync(300);
  const second = sidebarCommand(row("one", "r2"), "activate");
  await vi.advanceTimersByTimeAsync(300);
  handles = true;
  asked.length = 0;
  await vi.advanceTimersByTimeAsync(300);
  expect([await first, await second]).toEqual([null, { ok: true }]);
  expect(asked).toEqual(["activate r2"]);
});
it("stops once another app is in front", async () => {
  const out = sidebarCommand(row("one", "r1"), "activate");
  await vi.advanceTimersByTimeAsync(300);
  focusView("b");
  await vi.advanceTimersByTimeAsync(200);
  expect(await out).toBeNull();
});
it("rows opened together do not end one another", async () => {
  const both = Promise.all([sidebarCommand(row("one", "r1"), "activate"), sidebarCommand(row("one", "r2"), "activate")]);
  await vi.advanceTimersByTimeAsync(300);
  handles = true;
  await vi.advanceTimersByTimeAsync(300);
  expect(await both).toEqual([{ ok: true }, { ok: true }]);
});
it("gives up after a few seconds, and asks an app that has been open for long only once", async () => {
  const out = sidebarCommand(row("one", "r1"), "activate");
  await vi.advanceTimersByTimeAsync(7000);
  expect(await out).toBeNull();
  asked.length = 0;
  expect(await sidebarCommand(row("one", "r1"), "activate")).toBeNull();
  expect(asked).toEqual(["activate r1"]);
});
it("takes an app's own not_found as its answer", async () => {
  words = "That tab is no longer open.";
  expect(await sidebarCommand(row("one", "r1"), "activate")).toBeNull();
  expect(asked).toEqual(["activate r1"]);
});
