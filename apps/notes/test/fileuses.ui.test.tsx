// @vitest-environment happy-dom
// A file moved in Files while a note that names it is open here: the open text follows, what is being typed stays, and the next
// save does not write the old path back (fileuses/useMovedFiles.ts). The real worker answers, so both sides are the real ones.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { createTestHost } from "@mini/sdk/testing";
import manifest from "../manifest.json";
import worker from "../src/worker";

const sdk = vi.hoisted(() => ({ listeners: new Map<string, Set<(e: unknown) => void>>(), call: async (_id: string, _input: unknown): Promise<unknown> => undefined, get: async (_key: string): Promise<unknown> => undefined, params: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", async (original) => ({
  ...await original<typeof import("@mini/sdk")>(),
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, get view() { return { params: sdk.params, slot: "pane" }; },
    typed: () => ({ call: (id: string, input: unknown) => sdk.call(id, input) }), call: (id: string, input: unknown) => sdk.call(id, input),
    on: (event: string, cb: (e: unknown) => void) => { const set = sdk.listeners.get(event) ?? new Set(); sdk.listeners.set(event, set); set.add(cb); return () => { set.delete(cb); }; },
    handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
    kv: { get: (key: string) => sdk.get(key), set: vi.fn(async () => {}), delete: vi.fn(async () => {}) },
  },
}));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const root = document.createElement("div");
document.body.append(root);
const FILES = { actor: { kind: "app", appId: "dev.mini.files" } as const };
const NOTES = { actor: { kind: "app", appId: "dev.mini.notes" } as const };
const TEXT = "Garden\n\n![Beds](Pictures/a%20b.png)\n\nWater the beds.";
let host: ReturnType<typeof createTestHost>;
const tick = async (n = 12) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const wait = async (ms: number) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await tick(4); };
const area = () => root.querySelector("textarea") as HTMLTextAreaElement;
const stored = () => (host.kv.get("note:n_1") as { text: string }).text;
const type = async (text: string) => { const ta = area(); ta.value = text; await act(async () => { ta.dispatchEvent(new Event("input", { bubbles: true })); }); };
/** Files says that the picture moved; the host then tells the open view which keys changed. */
const moved = async (from = "Pictures/a b.png", to = "Pictures/Beds.png") => {
  const out = await host.run(worker, "notes.file.moved.v1", { moves: [{ from, to }] }, FILES);
  await act(async () => { for (const key of ["note:n_1", "filemoves"]) for (const cb of sdk.listeners.get("storage.changed") ?? []) cb({ type: "storage.changed", at: 1, appId: "dev.mini.notes", workspace: "local:ws_1", key }); });
  await tick();
  return out;
};

describe("a note open while a file it shows is renamed", () => {
  beforeEach(async () => {
    host = createTestHost({ manifest, kv: { "note:n_1": { id: "n_1", text: TEXT, pinned: false, createdAt: 1, updatedAt: 1 } }, caps: { "storage.docs": () => { throw new Error("Unknown capability storage.docs."); }, "shell.sidebar": () => ({ entries: [] }) } });
    sdk.call = (id, input) => host.run(worker, id, input, NOTES);
    sdk.get = async (key) => host.kv.get(key);
    sdk.params = { noteId: "n_1" };
    await act(async () => { render(<App />, root); });
    await tick();
    expect(area().value).toBe(TEXT);
  });
  afterEach(() => { render(null, root); sdk.listeners.clear(); });

  it("shows the new name at once, and saves nothing by itself", async () => {
    expect(await moved()).toMatchObject({ changed: 1 });
    expect(area().value).toBe(TEXT.replace("a%20b", "Beds"));
    const at = JSON.stringify(host.kv.get("note:n_1"));
    await wait(800);
    expect(JSON.stringify(host.kv.get("note:n_1"))).toBe(at);
    // The next words are saved on top of it, not over it.
    await type(`${area().value} Twice a day.`);
    await wait(800);
    expect(stored()).toBe(`${TEXT.replace("a%20b", "Beds")} Twice a day.`);
  });

  it("keeps what was typed and not saved yet, and saves both", async () => {
    await type(`${TEXT} Twice a day.`);
    await moved();
    expect(area().value).toBe(`${TEXT.replace("a%20b", "Beds")} Twice a day.`);
    await wait(900);
    expect(stored()).toBe(`${TEXT.replace("a%20b", "Beds")} Twice a day.`);
  });

  it("follows a path that was only just typed, which no stored note has", async () => {
    await type(`${TEXT}\nSee Pictures/new.png`);
    expect(await moved("Pictures/new.png", "Pictures/old.png")).toMatchObject({ changed: 0 });
    await wait(900);
    expect(stored()).toBe(`${TEXT}\nSee Pictures/old.png`);
  });

  it("leaves a note that names another file alone", async () => {
    await moved("Pictures/other.png", "x.png");
    expect(area().value).toBe(TEXT);
    expect(stored()).toBe(TEXT);
  });
});

it("opens a note at the line that was asked for", async () => {
  host = createTestHost({ manifest, kv: { "note:n_1": { id: "n_1", text: TEXT, pinned: false, createdAt: 1, updatedAt: 1 } }, caps: { "storage.docs": () => { throw new Error("Unknown capability storage.docs."); }, "shell.sidebar": () => ({ entries: [] }) } });
  sdk.params = { noteId: "n_1", line: 2 };
  await act(async () => { render(<App />, root); });
  await tick();
  expect(area().selectionStart).toBe(TEXT.indexOf("\n\nWater"));
  render(null, root); sdk.listeners.clear();
});
