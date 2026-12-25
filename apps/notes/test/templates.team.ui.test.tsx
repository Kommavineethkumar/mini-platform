// @vitest-environment happy-dom
// "Your own templates" (labs) in a shared room: a person starts a shared note from a template kept on this device, and nothing
// of the template itself goes to the room; where the notes are view only nothing is offered. The room is the SDK's real one
// over a stand-in for the portal.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { showWords } from "./showWords";
import { capabilitiesFor, collabScopeKey, type CollabRole, type CollabScope, type WireOp } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, context: { workspace: "ws_1", account: "acc_1" }, stored: new Map<string, unknown>()}));
vi.mock("../src/api", () => ({ api: { list: vi.fn(async () => []), trash: vi.fn(async () => []), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), revisions: vi.fn(async () => []) }, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    get context() { return mocks.context; }, get collab() { return mocks.collab; }, settings: { labsTemplates: true }, view: { params: {}, slot: "pane" },
    kv: {
      get: async (key: string) => mocks.stored.get(key), list: async () => [], set: async (key: string, v: unknown) => { mocks.stored.set(key, v); }, delete: async (key: string) => { mocks.stored.delete(key); },
      getPrefix: async (prefix: string) => [...mocks.stored].filter(([k]) => k.startsWith(prefix)).map(([key, value]) => ({ key, value })),
    },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} }, request: vi.fn(async () => ({})),
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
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
const button = (words: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === words);
const press = async (words: string) => { const b = button(words); if (!b) throw new Error(`no ${words}`); await act(async () => { b.click(); }); await tick(); };
const body = (d: number) => `# Weekly review ${d} Dec\n\n## Wins\n\n- ${d}\n\n## Next\n`;

beforeEach(() => {
  mocks.stored.clear();
  mocks.stored.set("template:t", { id: "t", name: "Our call", text: "# Call with {Client}\n", createdAt: 1, updatedAt: 1, used: [] });
  log = [5, 12, 19].map((d, i) => ({ op: "set", ns: "e", id: `n_${d}`, value: { id: `n_${d}`, text: body(d), pinned: false, createdAt: i, updatedAt: i }, seq: i + 1 }) as unknown as WireOp);
});
afterEach(() => { render(null, host); mocks.collab = undefined; });

describe("your own templates in a shared room", () => {
  it("starts an ordinary shared note from one; the template stays on this device, and no offer is made about the team's notes", async () => {
    await mount("member");
    const row = host.querySelector<HTMLElement>(".item");
    expect(row).toBeTruthy();
    await act(async () => { row?.click(); }); await tick(1_100);
    expect(host.querySelector(".tpl-offer")).toBeNull();
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "n", metaKey: true })); }); await tick(40);
    await press("Our call"); await tick(40);
    const ta = host.querySelector<HTMLTextAreaElement>("textarea.body");
    expect(ta?.value).toBe("# Call with {Client}\n");
    await tick(800);
    const sent = JSON.stringify(log.slice(3));
    expect(sent).toContain("# Call with {Client}"); expect(sent).not.toContain("Our call");
  });
  it("where the notes are view only nothing is offered", async () => {
    await mount("viewer");
    await act(async () => { host.querySelector<HTMLElement>(".item")?.click(); }); await tick(1_100);
    expect(host.querySelector(".tpl-offer, .tpl-line, .fill-strip")).toBeNull();
    await showWords(host);
    expect(host.querySelector("textarea.body")).toBeTruthy();
    expect(host.querySelector(".tpl-offer, .tpl-line, .fill-strip")).toBeNull();
    await press("More");
    expect([...document.querySelectorAll('[role="menuitem"]')].some((b) => b.textContent?.startsWith("Make a template"))).toBe(false);
  });
});
