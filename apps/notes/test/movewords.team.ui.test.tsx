// @vitest-environment happy-dom
// "Move words to another note" (labs) in a shared room: the words go to another note of the same team, the sheet says who reads
// them, and where the notes are view only nothing is offered. The room is the SDK's real one over a stand-in for the portal.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { capabilitiesFor, collabScopeKey, type CollabRole, type CollabScope, type WireOp } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, context: { workspace: "ws_1", account: "acc_1" }, stored: new Map<string, unknown>()}));
vi.mock("../src/api", () => ({ api: { list: vi.fn(async () => []), trash: vi.fn(async () => []), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), revisions: vi.fn(async () => []) }, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    get context() { return mocks.context; }, get collab() { return mocks.collab; }, settings: { labsMoveWords: true }, view: { params: {}, slot: "pane" },
    kv: {
      get: async (key: string) => mocks.stored.get(key), list: async () => [], set: async (key: string, v: unknown) => { mocks.stored.set(key, v); }, delete: async (key: string) => { mocks.stored.delete(key); },
      getPrefix: async (prefix: string) => [...mocks.stored].filter(([k]) => k.startsWith(prefix)).map(([key, value]) => ({ key, value })),
    },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} }, request: vi.fn(async () => ({})),
    ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() },
  },
}));
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const ids = { account: "acc_1", orgId: "org_1", workspaceId: "ws_1" };
const scopeOf = (role: CollabRole): CollabScope => ({ kind: "workspace", key: collabScopeKey("workspace", ids), ...ids, label: { workspace: "Design", org: "Acme" }, role, capabilities: capabilitiesFor(role, "workspace"), self: { id: "usr_me", name: "Me" } });
let log: WireOp[] = [];
const collabFor = (scope: CollabScope): MiniCollab => {
  const kv = new Map<string, unknown>();
  const host = { kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => { kv.set(k, v); }, delete: async (k: string) => { kv.delete(k); }, list: async (p = "") => [...kv.keys()].filter((k) => k.startsWith(p)) }, scope: () => scope, onScope: () => () => {}, workspace: () => "ws_1", appId: () => "dev.mini.notes" } as unknown as CollabHost;
  return {
    scope: () => scope, teamScope: () => scope, onScope: host.onScope, setMode: vi.fn(),
    room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, { ...opts, driver: () => ({
      async load() { return { ops: structuredClone(log), head: log.length }; },
      async send(ops) { const numbered = ops.map((op, i) => ({ ...structuredClone(op), seq: log.length + i + 1 }) as WireOp); log.push(...numbered); return { head: log.length, applied: numbered.map((op, i) => ({ i, seq: op.seq ?? 0 })), rejected: [] }; },
      presence() {}, listen: () => () => {}, close() {},
    }) })) as MiniCollab["room"],
  } as MiniCollab;
};
const host = document.createElement("div");
document.body.append(host);
const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const mount = async (role: CollabRole) => { mocks.collab = collabFor(scopeOf(role)); await act(async () => { render(<App />, host); }); await tick(40); };
const button = (words: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim())?.startsWith(words));
const press = async (words: string) => { const b = button(words); if (!b) throw new Error(`no ${words}`); await act(async () => { b.click(); }); await tick(); };
const DAY = "Team log\n\nThe print shop closes on Friday.\n\nLunch at one.\n", PRINT = "# Print shop\n\n## Dates\n";
const now = (id: string) => { let v: unknown; for (const op of log as unknown as { op: string; id: string; value?: { text: string } }[]) if (op.id === id) v = op.op === "set" ? op.value?.text : undefined; return v; };

beforeEach(() => {
  mocks.stored.clear();
  log = [["n_1", DAY], ["n_2", PRINT]].map(([id, text], i) => ({ op: "set", ns: "e", id, value: { id, text, pinned: false, createdAt: i, updatedAt: 10 - i }, seq: i + 1 }) as unknown as WireOp);
});
afterEach(() => { render(null, host); mocks.collab = undefined; });

describe("moving words among a team's notes", () => {
  it("says who reads them, moves them in the room, and one Undo puts both back; the places are kept for this room", async () => {
    await mount("member");
    await act(async () => { host.querySelector<HTMLElement>(".item")?.click(); }); await tick(1_100);
    const ta = host.querySelector<HTMLTextAreaElement>("textarea.body");
    expect(ta?.value).toBe(DAY);
    ta?.focus(); ta?.setSelectionRange(12, 12);
    await act(async () => { ta?.dispatchEvent(new KeyboardEvent("keydown", { key: "Y", code: "KeyY", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })); });
    for (let i = 0; i < 50 && !document.querySelector(".mw"); i++) await tick(40);
    expect(document.querySelector(".mw-shared")?.textContent).toContain("Everyone in Design can read these notes.");
    const field = document.querySelector<HTMLInputElement>(".mw-field input");
    await act(async () => { if (field) { field.value = "dates"; field.dispatchEvent(new InputEvent("input", { bubbles: true })); } }); await tick();
    await press("Move"); await tick(900);
    expect(now("n_2")).toBe(`${PRINT}\nThe print shop closes on Friday.\n`);
    expect(now("n_1")).toBe("Team log\n\nLunch at one.\n");
    expect([...mocks.stored.keys()].filter((k) => k.startsWith("movewords:"))).toHaveLength(1);
    await press("Undo"); await tick(900);
    expect([now("n_1"), now("n_2")]).toEqual([DAY, PRINT]);
  });
  it("where the notes are view only it is not offered, and the key does nothing", async () => {
    await mount("viewer");
    await act(async () => { host.querySelector<HTMLElement>(".item")?.click(); }); await tick(1_100);
    await act(async () => { host.querySelector("textarea.body")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Y", code: "KeyY", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })); }); await tick(100);
    expect(document.querySelector(".mw")).toBeNull();
    await press("More");
    expect(button("Move to another note")).toBeUndefined();
  });
});
