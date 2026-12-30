// @vitest-environment happy-dom
// One tab opened or closed among hundreds gives every row under it a new place. The host says so in one small event (`op: "change"`),
// and the shell applies it without reading the whole list again.
import { beforeEach, expect, it, vi } from "vitest";
import type { MiniEvent } from "@mini/types";

const HOST = "http://127.0.0.1:7410";
const APP = "dev.mini.browser";
const row = (id: string, order: number) => ({ appId: APP, id, kind: "tab", title: `Page ${id}`, order });
const other = { appId: "dev.mini.notes", id: "a", kind: "item", title: "A note" };
let reads = 0;

vi.setConfig({ testTimeout: 30_000 }); // the shell's state is loaded afresh
beforeEach(() => { vi.resetModules(); reads = 0; });

async function start(on: string[] = []) {
  (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(`${HOST}/`);
  (window as unknown as Record<string, unknown>).__MINI__ = { token: "shell-token", hostUrl: HOST };
  vi.stubGlobal("fetch", async (u: string | URL | Request) => {
    const url = String(u instanceof Request ? u.url : u);
    if (url.includes("/api/v1/sidebar?")) { reads++; return Response.json({ entries: [row("read", 0)] }); }
    return Response.json({});
  });
  await (await import("../api/client")).bootstrap();
  const store = await import("./store");
  const sb = await import("./sidebar");
  store.contexts.value = { active: { workspace: "w" }, accounts: [], local: [{ id: "w", name: "W" }] } as never;
  store.apps.value = on.map((id) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name: id, capabilities: [], views: [{ id: "main" }] } })) as never;
  sb.seedSidebar({ entries: [row("a", 0), row("b", 1), row("c", 2), other] }, "w");
  sb.wireSidebar();
  store.boot.value = { state: "ready" } as never;
  await new Promise((r) => setTimeout(r, 30));
  const change = (ev: Record<string, unknown>) => { for (const tap of [...store.eventTaps]) tap({ type: "sidebar.changed", appId: APP, workspace: "w", op: "change", ...ev } as unknown as MiniEvent); };
  return { sb, change };
}

it("takes a row out, puts one in and moves the others in one step, with no read", async () => {
  const w = await start();
  const seen: string[][] = [];
  const stop = w.sb.sidebarEntries.subscribe((list) => { seen.push(list.map((e) => `${e.id}:${e.order ?? "-"}`)); });
  w.change({ entries: [row("new", 0)], ids: ["a"], places: { b: 1, c: 2 } });
  stop();
  expect(seen).toEqual([["a:0", "b:1", "c:2", "a:-"], ["b:1", "c:2", "new:0", "a:-"]]);
  expect(w.sb.sidebarEntries.value.find((e) => e.id === "b")?.title).toBe("Page b");
  expect(w.sb.sidebarEntries.value.at(-1)).toBe(other); // another app's row with the id of the one that went
  expect(reads).toBe(0);
});

it("reads the list when a row that moved is not one it has", async () => {
  const w = await start();
  w.change({ entries: [], ids: [], places: { missed: 4 } });
  await vi.waitFor(() => expect(w.sb.sidebarEntries.value.map((e) => e.id)).toEqual(["read"]));
  expect(reads).toBe(1);
});

it("keeps a tab that was just snoozed where it went while the Browser and other apps say other things", async () => {
  const w = await start([APP, other.appId]);
  const until = Date.now() + 3_600_000;
  const b = () => w.sb.entries.value.find((e) => e.id === "b")?.snoozedUntil;
  w.sb.snoozeOptimistically(row("b", 1) as never, until);
  expect(b()).toBe(until);
  w.change({ appId: other.appId, entries: [{ ...other, title: "Another word" }] });
  w.change({ entries: [{ ...row("c", 2), title: "Loaded" }] });
  expect(b()).toBe(until);
  // The Browser has it: from now on its own word counts, a tab that is taken back out too.
  w.change({ entries: [{ ...row("b", 1), snoozedUntil: until + 1 }] });
  expect(b()).toBe(until + 1);
  w.change({ entries: [row("b", 1)] });
  expect(b()).toBeUndefined();
});

it("shows a tab again whose snooze the Browser never took", async () => {
  const w = await start([APP]);
  vi.useFakeTimers();
  try {
    w.sb.snoozeOptimistically(row("b", 1) as never, Date.now() + 3_600_000);
    vi.advanceTimersByTime(w.sb.SNOOZE_ANSWER_MS);
    expect(w.sb.entries.value.find((e) => e.id === "b")?.snoozedUntil).toBeUndefined();
  } finally { vi.useRealTimers(); }
});
