// @vitest-environment happy-dom
// The list holds the newest notes. When there are more it says so, and brings them in; its numbers are never a part passed off as all.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { view, type NoteView } from "../src/core";

const lib = vi.hoisted(() => ({ notes: [] as unknown[], count: 0, tooMany: 9999 }));
const api = vi.hoisted(() => ({
  list: vi.fn(async (_kind?: string, limit = 200) => { if (limit > lib.tooMany) throw new Error("too much"); return structuredClone(lib.notes.slice(0, limit)); }),
  count: vi.fn(async () => lib.count),
  trash: vi.fn(async () => []), search: vi.fn(async () => []), get: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(), restore: vi.fn(), revisions: vi.fn(async () => []),
}));
vi.mock("../src/api", () => ({ api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "local:ws_1" }, settings: {}, view: { params: {}, slot: "full-page" }, on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
  ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
import { App } from "../src/App";
import { keepSame } from "../src/ui/moreNotes";

const DAY = 86_400_000, NOW = 1_760_000_000_000;
const make = (n: number): NoteView[] => Array.from({ length: n }, (_, i) => view({ id: `n_${i}`, text: `Note ${i}\n${i === 900 ? "#rare" : "#common"}`, pinned: false, createdAt: NOW - i * DAY, updatedAt: NOW - i * DAY }));
let root: HTMLElement;
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const rows = () => root.querySelectorAll("button.item").length;
const line = () => root.querySelector(".list-more")?.textContent ?? "";
const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name);
const open = async (n: number) => { lib.notes = make(n); lib.count = n; await act(async () => { render(<App />, root); }); await settle(); };

beforeEach(() => { lib.tooMany = 9999; root = document.body.appendChild(document.createElement("div")); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.clearAllMocks(); });

it("says nothing when the list is every note", async () => {
  await open(20);
  expect(rows()).toBe(20);
  expect(line()).toBe("");
});

it("says how many notes there are, gives no count of a part, and brings in more", async () => {
  await open(1200);
  expect(rows()).toBe(200);
  expect(line()).toContain("Showing 200 of 1,200 notes.");
  expect(root.querySelector('[aria-label="Filter by tag"]')?.textContent).toBe("#common");
  await act(async () => { button("Show more notes")?.click(); });
  await settle();
  expect(rows()).toBe(500);
  expect(line()).toContain("Showing 500 of 1,200 notes.");
  expect((document.activeElement as HTMLElement).dataset.row).toBe("n_200");
  for (let i = 0; i < 2; i++) { await act(async () => { button("Show more notes")?.click(); }); await settle(); }
  expect(rows()).toBe(1200);
  expect(line()).toBe("");
});

it("goes back to what it held when there is too much for one answer", async () => {
  lib.tooMany = 400;
  await open(1200);
  await act(async () => { button("Show more notes")?.click(); });
  await settle();
  expect(rows()).toBe(200);
  expect(root.querySelector('[role="alert"]')?.textContent).toContain("Search finds the rest");
  expect(line()).toContain("Showing 200 of 1,200 notes. More could not be listed here. Search finds the rest.");
  // What one press brought stays when the next brings nothing.
  lib.tooMany = 600;
  await act(async () => { button("Show more notes")?.click(); });
  await settle();
  expect(rows()).toBe(500);
  expect(line()).not.toContain("could not be listed");
  await act(async () => { button("Show more notes")?.click(); });
  await settle();
  expect(rows()).toBe(500);
  expect(line()).toContain("Showing 500 of 1,200 notes. More could not be listed here.");
});

it("keeps the notes that are as they were as the same objects", () => {
  const was = make(3), now = structuredClone(was);
  expect(keepSame(was, now)).toBe(was);
  now[1] = view({ ...(now[1] as NoteView), text: "Changed", updatedAt: NOW });
  const next = keepSame(was, now);
  expect(next[0]).toBe(was[0]);
  expect(next[1]?.text).toBe("Changed");
  expect(next[2]).toBe(was[2]);
});
