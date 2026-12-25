// @vitest-environment node
// A person's Keep press is represented by inert tab metadata and a held fake dispatch result. No history, host or split is performed.
import { computed, signal } from "@preact/signals";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Tab, TabsState } from "../core/types";
import type { Owners } from "../core/ownership";

const h = vi.hoisted(() => ({
  save: vi.fn(), record: vi.fn(), split: vi.fn(async (_id: string) => {}),
  toast: vi.fn(), deny: vi.fn((): never => { throw new Error("No host in Peek receipt test"); }),
  context: { account: "fixture-account", org: "fixture-org", workspace: "fixture-a", project: "fixture-project" },
  contextListeners: new Set<() => void>(),
}));
const tabs = signal<TabsState>({ tabs: [], groups: [], activeId: null, rev: 0 });
const owners = signal<Owners>({});
const visible = signal(true);
vi.mock("../state", () => ({
  tabs, activeTab: computed(() => tabs.value.tabs.find(t => t.id === tabs.value.activeId)),
  dispatch: h.save, noteVisit: h.record,
}));
vi.mock("../pages", () => ({ owners, visible, pages: signal({}), hidePageNow: h.deny }));
vi.mock("../tabActions", () => ({ closeActions: h.deny, splitTab: h.split }));
vi.mock("../peekLink", () => ({ peekLink: h.deny }));
vi.mock("../webview", () => ({ wv: { onEvent: h.deny } }));
vi.mock("../live", () => ({ quietToast: h.toast }));
vi.mock("@mini/kit", () => ({ Button: h.deny, IconButton: h.deny }));
vi.mock("../mini", () => ({
  viewInstance: () => "fixture-pane",
  mini: {
    context: h.context,
    on(name: string, listener: () => void) {
      if (name !== "context") return h.deny();
      h.contextListeners.add(listener);
      return () => h.contextListeners.delete(listener);
    },
  },
}));

const { keepPeek } = await import("./Peek");
const parent: Tab = { id: "parent", url: "https://fixture.invalid/parent", title: "Parent", openedAt: 1, lastActive: 1, pinned: false, private: false, agent: false };
const preview: Tab = { ...parent, id: "preview", url: "https://fixture.invalid/preview", title: "Preview", peek: true, parentId: parent.id, openedAt: 2 };
const promoted = { ...preview, peek: undefined };
const session = (rows: Tab[], activeId: string): TabsState => ({ tabs: rows, groups: [], activeId, rev: 1 });

beforeEach(() => {
  vi.clearAllMocks();
  h.context.workspace = "fixture-a";
  h.contextListeners.clear();
  tabs.value = session([parent, preview], preview.id);
  owners.value = {};
  visible.value = true;
});
afterEach(() => {
  expect(h.deny).not.toHaveBeenCalled();
  expect(h.contextListeners.size).toBe(0);
});

/** Hold the returned dispatch snapshot after publishing the same optimistic UI state as the real reducer. */
function held(split: boolean) {
  let finish!: (state: TabsState) => void;
  const receipt = new Promise<TabsState>(resolve => { finish = resolve; });
  const saved = session([parent, promoted], split ? parent.id : preview.id);
  h.save.mockImplementationOnce(() => { tabs.value = saved; return receipt; });
  const result = keepPeek(preview, split);
  expect(h.save).toHaveBeenCalledTimes(1);
  return { result, finish: (state = saved) => finish(state), saved };
}
const changedContext = (workspace: string) => {
  h.context.workspace = workspace;
  for (const f of h.contextListeners) f();
};

it("records the matching current preview once, without splitting", async () => {
  const run = held(false);
  // Choosing a different tab after a matching Keep result does not negate the matching original preview history.
  tabs.value = { ...run.saved, activeId: parent.id };
  run.finish();
  await run.result;
  expect(h.record.mock.calls).toEqual([[promoted, promoted.url, promoted.title]]);
  expect(h.split).not.toHaveBeenCalled();
});

it("splits the matching preview from its still-current parent", async () => {
  const run = held(true);
  run.finish();
  await run.result;
  expect(h.record).toHaveBeenCalledTimes(1);
  expect(h.split.mock.calls).toEqual([[preview.id]]);
});

it.each([
  { kind: "url", patch: { url: "https://fixture.invalid/replacement" } },
  { kind: "profile", patch: { profile: "another-fictional-profile" } },
  { kind: "incarnation", patch: { openedAt: 3 } },
])("does not record or split a replaced preview after the dispatch result ($kind)", async ({ patch }) => {
  const run = held(true);
  tabs.value = session([parent, { ...promoted, ...patch }], parent.id);
  run.finish();
  await run.result;
  expect(h.record).not.toHaveBeenCalled();
  expect(h.split).not.toHaveBeenCalled();
});

it("does not record or split a preview from an observed retired context", async () => {
  const run = held(true);
  changedContext("fixture-b");
  changedContext("fixture-a");
  run.finish();
  await run.result;
  expect(h.record).not.toHaveBeenCalled();
  expect(h.split).not.toHaveBeenCalled();
});

it("does not record or split a result that still shows a preview", async () => {
  const run = held(true);
  run.finish(session([parent, preview], parent.id)); // still a preview in the fake returned snapshot
  await run.result;
  expect(h.record).not.toHaveBeenCalled();
  expect(h.split).not.toHaveBeenCalled();
});

it("keeps the matching tab but does not split from a replaced parent", async () => {
  const run = held(true);
  tabs.value = session([{ ...parent, openedAt: 30 }, promoted], parent.id);
  run.finish();
  await run.result;
  expect(h.record).toHaveBeenCalledTimes(1);
  expect(h.split).not.toHaveBeenCalled();
});

it("keeps the matching tab but does not split it after another pane took ownership", async () => {
  const run = held(true);
  owners.value = { [preview.id]: { at: Date.now(), instance: "other-fixture-pane" } };
  run.finish();
  await run.result;
  expect(h.record).toHaveBeenCalledTimes(1);
  expect(h.split).not.toHaveBeenCalled();
});
