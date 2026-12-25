// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const COUNT = 5;
const notes = Array.from({ length: COUNT }, (_, i) => {
  const id = `n_${i + 1}`, text = `Note ${i + 1}\nbody of ${i + 1}`;
  return { id, text, title: `Note ${i + 1}`, pinned: false, createdAt: 1, updatedAt: 10_000 - i };
});

const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]),
  search: vi.fn(async () => [] as unknown[]),
  create: vi.fn(),
  update: vi.fn(async (_id: string, _patch: { text?: string }) => ({}) as unknown),
  remove: vi.fn(),
  restore: vi.fn(),
  trash: vi.fn(async () => [] as unknown[]),
  revisions: vi.fn(async () => [] as unknown[]),
  restoreRevision: vi.fn(),
}));
/** Per-row work the list does while it renders: the preview text and the relative time. */
const rowWork = vi.hoisted(() => ({ previewOf: vi.fn(), ago: vi.fn() }));
const sdk = vi.hoisted(() => ({ listeners: new Map<string, (a: unknown) => void>() }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("../src/core", async (original) => {
  const core = await original<typeof import("../src/core")>();
  rowWork.previewOf.mockImplementation(core.previewOf);
  return { ...core, previewOf: rowWork.previewOf };
});
vi.mock("@mini/kit", async (original) => {
  const kit = await original<typeof import("@mini/kit")>();
  rowWork.ago.mockImplementation(kit.ago);
  return { ...kit, ago: rowWork.ago };
});
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { params: { noteId: "n_1" }, slot: "pane" },
    on: (name: string, cb: (a: unknown) => void) => { sdk.listeners.set(name, cb); return () => {}; }, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
  },
}));
import { parseProjectHere, setProjectHere } from "@mini/kit";
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as never;
const host = document.createElement("div");
document.body.append(host);
beforeEach(() => {
  vi.clearAllMocks(); sdk.listeners.clear();
  apiMocks.list.mockResolvedValue(notes); apiMocks.trash.mockResolvedValue([]); apiMocks.search.mockResolvedValue([]);
  apiMocks.update.mockImplementation(async (id, patch) => ({ ...notes.find((n) => n.id === id)!, text: patch.text ?? "", title: (patch.text ?? "").split("\n")[0], updatedAt: 20_000 }));
});
afterEach(() => render(null, host));
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, host); }); await tick(); };
const rows = () => [...host.querySelectorAll<HTMLElement>(".list .item")];

it("lists the notes of the project the person is in first, under its name, and each only once", async () => {
  await mount();
  expect(host.querySelector(".sec")).toBeNull();
  await act(async () => { setProjectHere(parseProjectHere({ name: "Trip", color: "#0a84ff", ids: ["n_3", "gone"] })); });
  expect([...host.querySelectorAll(".sec")].map((e) => e.textContent)).toEqual(["In Trip", "Other notes"]);
  expect(rows().map((r) => r.dataset.row)).toEqual(["n_3", "n_1", "n_2", "n_4", "n_5"]);
  await act(async () => { setProjectHere(null); });
  expect(host.querySelector(".sec")).toBeNull();
  expect(rows().map((r) => r.dataset.row)).toEqual(["n_1", "n_2", "n_3", "n_4", "n_5"]);
});
