// The toast after a bookmark is removed: its button puts the bookmark back, and says so when it cannot.
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const store = new Map<string, unknown>();
const context: { workspace?: string } = {};
vi.mock("./mini", () => ({
  standalone: false, isVisible: () => true, iframeRect: async () => null, refreshRect: async () => null, hostRole: async () => null, viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    context, audience: {}, call: vi.fn(), on: () => () => {}, redactWidget: (data: unknown) => ({ level: "full", data, interactive: false }),
    kv: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, structuredClone(v)); }, delete: async (k: string) => { store.delete(k); }, list: async () => [] },
    ui: { toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() }, cap: vi.fn(async () => ({})), request: vi.fn(async () => ({})),
  },
}));
const S = await import("./state");
const { mini } = await import("./mini");
const { BOOKMARK_PUT_BACK, sayBookmarkRemoved, watchBookmarkPutBack } = await import("./bookmarkActions");

const all = ["a", "b", "c"].map((id, i) => ({ id, url: `https://${id}.fixture.invalid/`, title: id, folder: i === 1 ? "f" : null, addedAt: i }));
let stop: () => void;
let press: () => Promise<void>;
beforeEach(() => {
  store.set("browser.bookmarks", { folders: [{ id: "f", name: "Travel" }], items: all });
  stop = watchBookmarkPutBack({ on: (_event, fn) => {
    press = async () => { fn({ name: "toast.action", args: { action: BOOKMARK_PUT_BACK } }); await new Promise((done) => setTimeout(done, 5)); };
    return () => {};
  } });
});
afterEach(async () => { delete context.workspace; for (let i = 0; i < 3; i++) await press(); stop(); store.clear(); vi.clearAllMocks(); });

const remove = async (id: string) => {
  let index = 0;
  const item = all.find((mark) => mark.id === id);
  if (!item) throw new Error(`no ${id}`);
  await S.mutateBookmarks((s) => { index = s.items.findIndex((mark) => mark.id === id); return S.bm.remove(s, id); });
  sayBookmarkRemoved({ item, index, workspace: mini.context.workspace });
};
const ids = () => S.bookmarks.value.items.map((mark) => mark.id);

it("puts back two bookmarks removed one after the other, each in its place", async () => {
  await remove("b");
  await remove("a");
  expect(mini.ui.toast).toHaveBeenLastCalledWith("Bookmark removed", "Put it back");
  await press();
  expect(ids()).toEqual(["a", "c"]);
  await press();
  expect(S.bookmarks.value.items).toEqual(all);
});

it("does not make a second copy of a page that was bookmarked again", async () => {
  await remove("b");
  await S.mutateBookmarks((s) => S.bm.add(s, { id: "again", url: "https://b.fixture.invalid/", title: "Again", at: 9 }));
  await press();
  expect(ids()).toEqual(["a", "c", "again"]);
  expect(mini.ui.toast).toHaveBeenLastCalledWith("That page is already in your bookmarks.");
});

it("never puts it into another workspace, and says when it could not be saved", async () => {
  await remove("b");
  context.workspace = "other";
  await press();
  expect(ids()).toEqual(["a", "c"]);
  expect(mini.ui.toastError).toHaveBeenLastCalledWith("That bookmark was in another workspace, so it was not put back.");
  delete context.workspace;
  await remove("a");
  const write = vi.spyOn(mini.kv, "set").mockRejectedValueOnce(new Error("refused"));
  try { await press(); } finally { write.mockRestore(); }
  expect(ids()).toEqual(["c"]);
  expect(mini.ui.toastError).toHaveBeenLastCalledWith("Could not bring the bookmark back. Check Bookmarks before trying again.");
});
