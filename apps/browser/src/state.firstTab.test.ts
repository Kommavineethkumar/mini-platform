// Which tab a view is on from its first moment. The shared list names the tab in front last, in whichever view that was; a view that
// began there took that page from the pane it belongs to, and that pane then said that its page is open in another Browser view.
import { afterEach, expect, it, vi } from "vitest";
import { KV } from "./core/types";

const tab = (id: string, url: string, extra = {}) => ({ id, url, title: id, createdAt: 1, lastActive: 1, pinned: false, private: false, group: null, ...extra });
const LIST = [tab("mine", "https://mine.example/"), tab("other", "https://other.example/"), tab("asleep", "https://asked.example/", { snoozedUntil: Date.now() + 1e9 }), tab("asked", "https://asked.example/")];

async function start(params: Record<string, unknown>, front?: string | null) {
  vi.resetModules();
  const kv = new Map<string, unknown>([[KV.tabs, { tabs: LIST, groups: [], activeId: "other", rev: 1 }]]);
  vi.doMock("./mini", () => ({
    viewInstance: () => "v_1", viewParams: () => params, standalone: false, ready: async () => ({ settings: {} }),
    mini: {
      app: { id: "dev.mini.browser" }, context: { workspace: "desk" }, ui: { toast: () => {}, toastError: () => {} }, on: () => () => {}, cap: async () => ({}),
      kv: { get: async (key: string) => structuredClone(kv.get(key)), set: async () => {}, delete: async () => {}, list: async () => [] },
    },
  }));
  const state = await import("./state");
  await state.boot({ wipePrivate: false, ...(front === undefined ? {} : { front }) });
  return state.tabs.value.activeId;
}
afterEach(() => { vi.doUnmock("./mini"); });

it("a pane that starts again is on the tab it had, also when it was opened with another", async () => {
  expect(await start({}, "mine")).toBe("mine");
  expect(await start({ tabId: "other" }, "mine")).toBe("mine");
});
it("a view opened at an address is on the open tab that shows it, never one that is snoozed", async () => {
  expect(await start({ url: "https://asked.example/" })).toBe("asked");
});
it("else it is on the tab in front last: nothing kept, the tab gone, or a copy of its own asked for", async () => {
  expect(await start({})).toBe("other");
  expect(await start({}, "closed")).toBe("other");
  expect(await start({ url: "https://asked.example/", fresh: true })).toBe("other");
});
