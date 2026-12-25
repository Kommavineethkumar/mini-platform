// @vitest-environment happy-dom
// Several views of one app at work at once (commands.ts): a row brings its own hidden view back, and an app that is busy gets another
// view, with the busy one kept alive behind it.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { activeContext, apps, boot, contexts, focusedId, layout, openView, toasts, winW } from "../../state/store";
import { setFrameReuseCheck } from "../../state/frameLru";
import { busyViews, parked, startFrameLifecycle } from "../../state/frames";
import { resetOpenAppsForTest, wireOpenApps, openRows, closeOpenApp } from "../../state/openApps";
import { endedViews, entries, sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { sidebarCommand, sidebarCreate } from "./commands";
import type * as Bridge from "../bridge";

let answer: (itemId: string, name: string, args: unknown) => unknown = () => ({ ok: true });
const asked: { to: string; name: string; args: unknown }[] = [];
const frame = (itemId: string) => ({ itemId, appId: itemId === "n1" ? "notes" : "builder", ready: true });
vi.mock("../bridge", async (orig) => ({
  ...(await orig<typeof Bridge>()),
  frameById: (id: string) => frame(id),
  framesOf: (appId: string) => [...layout.peek().items, ...parked.peek().map((p) => p.item)].filter((i) => i.appId === appId).map((i) => frame(i.id)),
  waitReady: async () => true,
  callFrame: async (ctx: { itemId: string }, name: string, args: unknown) => { asked.push({ to: ctx.itemId, name, args }); return { output: answer(ctx.itemId, name, args) }; },
}));

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, capabilities: [], views: [{ id: "main", title: name, slots: ["full-page", "pane"], default: "full-page" }] } }) as never;
const row = (id: string, ownerInstance?: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "builder", id, kind: "item", title: id, ...(ownerInstance ? { ownerInstance } : {}), ...extra });
const kept = (n: number): SbEntry => sidebarEntries.value[n] as SbEntry;
const front = () => layout.value.items.find((i) => i.id === focusedId.value);

beforeEach(() => {
  localStorage.clear(); asked.length = 0; answer = () => ({ ok: true });
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  resetOpenAppsForTest();
  boot.value = { state: "ready" } as never;
  contexts.value = { active: { account: "a", workspace: "a/w" }, accounts: [] } as never;
  apps.value = [app("notes", "Notes"), app("builder", "Builder")];
  layout.value = { mode: 1, items: [] }; focusedId.value = null; parked.value = []; sidebarEntries.value = []; endedViews.value = new Set();
  startFrameLifecycle(); setFrameReuseCheck(() => true); wireOpenApps();
});
afterEach(() => { resetOpenAppsForTest(); contexts.value = null; layout.value = { mode: 1, items: [] }; parked.value = []; toasts.value = []; vi.unstubAllGlobals(); });

it("opens another view when the app is at work, and keeps the one at work", async () => {
  const first = openView({ appId: "builder" }) as string;
  sidebarEntries.value = [row("app:a", first, { state: { active: true, loading: true } }), row("app:b")];
  answer = () => ({ another: { project: "b" } });
  await sidebarCommand(kept(1), "activate");
  expect(front()).toMatchObject({ appId: "builder", params: { project: "b" } });
  expect(front()?.id).not.toBe(first);
  expect(parked.value.map((p) => p.item.id)).toEqual([first]);
  expect(busyViews.value.has(first)).toBe(true);
  expect(openRows.value.map((r) => [r.appId, r.working])).toEqual([["builder", true]]);
});

it("going back to a place in an item opens another view when the asked one shows something else", async () => {
  const first = openView({ appId: "builder" }) as string;
  sidebarEntries.value = [row("app:a", first), row("app:b", undefined, { pinned: true })];
  answer = (_to, name) => (name === "sidebar.action" ? { another: { project: "b", place: 1 } } : { ok: true });
  await sidebarCommand(kept(1), "action", { action: "place" });
  expect(front()).toMatchObject({ appId: "builder", params: { project: "b", place: 1 } });
  expect(parked.value.map((p) => p.item.id)).toEqual([first]);
  // Only for a place: any other action's answer opens nothing.
  await sidebarCommand(kept(1), "action", { action: "unpin" });
  expect(layout.value.items).toHaveLength(1);
  expect(parked.value.map((p) => p.item.id)).toEqual([first]);
});

it("going back to a place in an item brings back the hidden view that shows it", async () => {
  const first = openView({ appId: "builder" }) as string;
  const second = openView({ appId: "builder", newInstance: true, placement: "replace" }) as string;
  sidebarEntries.value = [row("app:a", first, { pinned: true }), row("app:b", second)];
  await sidebarCommand(kept(0), "action", { action: "place" });
  expect(front()?.id).toBe(first);
  expect(asked.at(-1)).toMatchObject({ to: first, name: "sidebar.action", args: { id: "app:a", action: "place" } });
  expect(parked.value.map((p) => p.item.id)).toEqual([second]);
});

it("opens what is on another project's board in a pane beside, and the view at work stays on screen", async () => {
  winW.value = 1600;
  const here = { account: "a", org: "o", workspace: "a/w" };
  contexts.value = { active: here, local: [], accounts: [{ id: "a", orgs: [{ id: "o", workspaces: [{ id: "a/w", name: "W", projects: [{ id: "a/p2", name: "Two" }] }] }] }] } as never;
  const first = openView({ appId: "builder" }) as string;
  sidebarEntries.value = [row("far")];
  answer = () => ({ another: { task: "far" }, context: { ...here, project: "p2" } });
  await sidebarCommand(kept(0), "activate");
  expect(layout.value.items.map((i) => i.appId)).toEqual(["builder", "core"]);
  expect(layout.value.items[0]?.id).toBe(first);
  expect(front()?.params).toEqual({ context: { ...here, project: "a/p2" }, app: "builder", view: "main", params: { task: "far" } });
  expect(activeContext.value).toEqual(here);
  // No room for a pane: nothing moves, and Mini says so.
  layout.value = { mode: 1, items: layout.value.items.slice(0, 1) }; focusedId.value = first; winW.value = 500;
  await sidebarCommand(kept(0), "activate");
  expect(layout.value.items.map((i) => i.id)).toEqual([first]);
  expect(toasts.value.at(-1)?.text).toMatch(/^There is no room to show that beside this/);
  winW.value = 1600;
  // This very board: another view in the same place, as ever.
  answer = () => ({ another: { task: "near" }, context: here });
  await sidebarCommand(kept(0), "activate");
  expect(front()).toMatchObject({ appId: "builder", params: { task: "near" } });
  expect(parked.value.map((p) => p.item.id)).toEqual([first]);
});

it("a row brings back its own view, not the one used last", async () => {
  const first = openView({ appId: "builder" }) as string;
  const second = openView({ appId: "builder", newInstance: true, placement: "replace" }) as string;
  openView({ appId: "notes" });
  sidebarEntries.value = [row("app:a", first), row("app:b", second)];
  await sidebarCommand(kept(0), "activate");
  expect(front()?.id).toBe(first);
  expect(asked.at(-1)).toMatchObject({ to: first, name: "sidebar.activate", args: { id: "app:a" } });
  await sidebarCommand(kept(1), "activate");
  expect(front()?.id).toBe(second);
  expect(layout.value.items).toHaveLength(1);
});

it("the plus on the app's row asks it to make one, in another view when it is at work", async () => {
  const first = openView({ appId: "builder" }) as string;
  await sidebarCreate("builder");
  expect(asked).toEqual([{ to: first, name: "sidebar.create", args: {} }]);
  expect(front()?.id).toBe(first);
  answer = () => ({ another: { start: true } });
  await sidebarCreate("builder");
  expect(front()).toMatchObject({ params: { start: true } });
  expect(front()?.id).not.toBe(first);
});

it("ignores an answer that asks for no other view", async () => {
  const first = openView({ appId: "builder" }) as string;
  sidebarEntries.value = [row("app:a")];
  for (const a of [{ another: "x" }, { another: [1] }, null]) { answer = () => a; await sidebarCommand(kept(0), "activate"); }
  expect(front()?.id).toBe(first);
});

it("closing the app ends its work in the sidebar too", () => {
  const first = openView({ appId: "builder" }) as string;
  sidebarEntries.value = [row("app:a", first, { subtitle: "Building", state: { active: true, loading: true } })];
  expect(entries.value[0]?.state?.loading).toBe(true);
  closeOpenApp("builder");
  expect(entries.value[0]?.state?.loading).toBe(false);
  expect(entries.value[0]?.subtitle).toBeUndefined();
});

it("closing a row asks its own hidden view, and shows that view when it has a question first", async () => {
  const first = openView({ appId: "builder" }) as string;
  const second = openView({ appId: "builder", newInstance: true, placement: "replace" }) as string;
  sidebarEntries.value = [row("app:a", first), row("app:b", second)];
  answer = () => ({ closed: false });
  await sidebarCommand(kept(0), "close");
  expect(asked).toEqual([{ to: first, name: "sidebar.close", args: { id: "app:a" } }]);
  expect(front()?.id).toBe(first);
  answer = () => ({ closed: true });
  await sidebarCommand(kept(1), "close");
  expect(asked.at(-1)?.to).toBe(second);
  expect(front()?.id).toBe(first);
});

it("a row that names no view brings the one that asks to the front, and is listed again", async () => {
  const first = openView({ appId: "builder" }) as string;
  sidebarEntries.value = [row("app:a", undefined, { kind: "session" })];
  openView({ appId: "notes", placement: "replace" });
  expect(front()?.appId).toBe("notes");
  answer = () => ({ closed: false });
  const shut = sidebarCommand(kept(0), "close");
  expect(entries.value.some((e) => e.id === "app:a")).toBe(false);
  await shut;
  expect(front()?.id).toBe(first);
  expect(entries.value.some((e) => e.id === "app:a")).toBe(true);
});
