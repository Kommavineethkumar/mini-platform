// @vitest-environment happy-dom
// "Linked items" for the person's own notes: Mini is told which one is open, and a link from another app opens one.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const note = (id: string, title: string) => ({ id, text: `${title}\nwords`, title, pinned: false, createdAt: 1, updatedAt: 2 });
const api = vi.hoisted(() => ({ list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn() }));
const sdk = vi.hoisted(() => ({ linkable: [] as unknown[], shown: [] as unknown[], open: undefined as ((key: string) => void) | undefined }));
vi.mock("../src/api", () => ({ api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { params: {}, slot: "pane" },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {}, list: async () => [], upsert: async () => 1 },
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    shared: { show: (i: unknown) => { sdk.shown.push(i); }, linkable: (i: unknown) => { sdk.linkable.push(i); }, onOpen: (f: (key: string) => void) => { sdk.open = f; return () => {}; } },
    ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() },
  },
}));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 8) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
beforeEach(async () => {
  sdk.linkable.length = 0; sdk.shown.length = 0;
  api.list.mockResolvedValue([note("n_1", "Rent notes"), note("n_2", "Trip")]);
  await act(async () => { render(<App />, host); });
  await tick();
});
afterEach(() => { render(null, host); });

it("opens the note a link names, tells Mini it can be linked, and tells the team nothing", async () => {
  expect(sdk.linkable).toEqual([null]);
  await act(async () => { sdk.open?.("mine:n_1"); });
  await tick();
  expect(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note text"]')?.value).toContain("Rent notes");
  expect(sdk.linkable.at(-1)).toEqual({ key: "mine:n_1", title: "Rent notes" });
  expect(sdk.shown.filter(Boolean)).toEqual([]);
});
it("says so when the note is gone, and does not take a bare key for one of the person's own", async () => {
  await act(async () => { sdk.open?.("mine:n_9"); });
  await tick();
  expect(host.textContent).toContain("That note no longer exists.");
  await act(async () => { sdk.open?.("n_2"); });
  await tick();
  expect(host.textContent).toContain("That note is in a team's notes.");
  expect(sdk.linkable.filter(Boolean)).toEqual([]);
});
