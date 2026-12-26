// @vitest-environment happy-dom
// The rows that came with the first load stand in for the first read only while they are still true. The sidebar is mounted later
// where it starts closed or hidden (a tab moved to a window of its own, opened there a few seconds on): what an app published in
// between is not in them, and the tab's row named the view that had held its page.
import { beforeEach, expect, it, vi } from "vitest";
import type { MiniEvent } from "@mini/types";

const HOST = "http://127.0.0.1:7410";
const row = (ownerInstance: string) => ({ appId: "dev.mini.browser", id: "t1", kind: "tab", title: "Page", ownerInstance });
let reads = 0;

vi.setConfig({ testTimeout: 30_000 }); // each test loads the shell's state afresh
beforeEach(() => { vi.resetModules(); reads = 0; });

async function start(at: string) {
  (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(`${HOST}${at}`);
  (window as unknown as Record<string, unknown>).__MINI__ = { token: "shell-token", hostUrl: HOST };
  vi.stubGlobal("fetch", async (u: string | URL | Request) => {
    const url = String(u instanceof Request ? u.url : u);
    if (url.includes("/api/v1/sidebar?")) { reads++; return Response.json({ entries: [row("pop_win_2")] }); }
    return Response.json({});
  });
  await (await import("../api/client")).bootstrap();
  const store = await import("./store");
  const sb = await import("./sidebar");
  store.contexts.value = { active: { workspace: "w" }, accounts: [], local: [{ id: "w", name: "W" }] } as never;
  sb.seedSidebar({ entries: [row("v_old")] }, "w");
  const said = (ev: Record<string, unknown>) => { for (const tap of [...store.eventTaps]) tap(ev as unknown as MiniEvent); };
  const open = async () => { sb.wireSidebar(); store.boot.value = { state: "ready" } as never; await new Promise((r) => setTimeout(r, 30)); };
  return { sb, said, open };
}

it("the first sidebar of a window draws what the first load brought, and asks for nothing", async () => {
  const w = await start("/");
  await w.open();
  expect(reads).toBe(0);
  expect(w.sb.sidebarEntries.value).toEqual([row("v_old")]);
});

it("a change before the sidebar is mounted is read, not missed", async () => {
  const w = await start("/");
  w.said({ type: "sidebar.changed", appId: "dev.mini.browser", workspace: "other", op: "upsert", entries: [] });
  w.said({ type: "sidebar.changed", appId: "dev.mini.browser", workspace: "w", op: "upsert", entries: [row("pop_win_2")] });
  await w.open();
  await vi.waitFor(() => expect(w.sb.sidebarEntries.value).toEqual([row("pop_win_2")]));
  expect(reads).toBe(1);
});

it("a change of another workspace leaves them as they are", async () => {
  const w = await start("/");
  w.said({ type: "sidebar.changed", appId: "dev.mini.browser", workspace: "other", op: "upsert", entries: [] });
  await w.open();
  expect(reads).toBe(0);
});

it("a window of its own always reads: the tab it was opened for was on its way as its rows were", async () => {
  const w = await start("/?pop=dev.mini.browser/main");
  await w.open();
  await vi.waitFor(() => expect(w.sb.sidebarEntries.value).toEqual([row("pop_win_2")]));
  expect(reads).toBe(1);
});
