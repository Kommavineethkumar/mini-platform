// @vitest-environment happy-dom
// Bring a note back later (labs) with a shared note: the day is this person's own, on this device and never in the room, and it
// works view only. The rooms are the SDK's real ones over a relay standing in for the portal.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { capabilitiesFor, collabScopeKey, personalCollabScope, type CollabRole, type CollabScope, type WireOp, type WirePresence } from "@mini/types";

const mocks = vi.hoisted(() => {
  const stored = new Map<string, unknown>();
  return {
    stored, collab: undefined as unknown,
    kv: {
      get: async (key: string) => stored.get(key),
      list: async (prefix = "") => { return [...stored.keys()].filter((k) => k.startsWith(prefix)); },
      set: async (key: string, value: unknown) => { stored.set(key, JSON.parse(JSON.stringify(value))); },
      delete: async (key: string) => { stored.delete(key); },
    },
    api: { list: vi.fn(async () => [{ id: "n_a", text: "Only mine", title: "Only mine", kind: "note", pinned: false, createdAt: 1, updatedAt: 1 }]), trash: vi.fn(async () => []), search: vi.fn(async () => []), revisions: vi.fn(async () => []) },
  };
});
vi.mock("../src/api", () => ({ api: mocks.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "ws_1", account: "acc_1" }, get collab() { return mocks.collab; }, kv: mocks.kv, request: async () => ({}),
    settings: { labsBringBack: true }, view: { params: {}, slot: "pane" }, on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
  },
}));
import { createCollabRoom, type CollabDriver, type CollabDriverContext, type CollabDriverEvent, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import type { NotesArrangement, NotesRoom } from "../src/collab";
import type { Note } from "../src/core";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as never;
const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));

function scopeOf(role: CollabRole, name: string): CollabScope {
  const ids = { account: "acc_1", orgId: "org_1", workspaceId: "ws_1" };
  return { kind: "workspace", key: collabScopeKey("workspace", ids), ...ids, label: { workspace: "Design", org: "Acme" }, role, capabilities: capabilitiesFor(role, "workspace"), self: { id: `usr_${name.toLowerCase()}`, name } };
}

/** The portal: it numbers what is written and passes it, and who is here, to the others. */
function relay() {
  let head = 0;
  const log: WireOp[] = [], members = new Set<(m: CollabDriverEvent) => void>();
  return (ctx: CollabDriverContext): CollabDriver => {
    let hear: (m: CollabDriverEvent) => void = () => {};
    const me = (m: CollabDriverEvent) => hear(copy(m));
    members.add(me);
    const others = (m: CollabDriverEvent) => { for (const other of members) if (other !== me) other(m); };
    return {
      load: async () => ({ ops: copy(log), head }),
      async send(ops) {
        const numbered = ops.map((op) => ({ ...copy(op), seq: ++head }) as WireOp);
        log.push(...numbered);
        others({ k: "ops", head, session: ctx.session, ops: numbered, origin: "remote" });
        return { head, applied: numbered.map((op, i) => ({ i, seq: op.seq as number })), rejected: [] };
      },
      presence(peer: WirePresence) { others({ k: "presence", peer }); },
      listen(cb) { hear = cb; return () => { hear = () => {}; }; },
      close() { members.delete(me); },
    };
  };
}

let net: ReturnType<typeof relay>;
const host = document.createElement("div");
document.body.append(host);
const rooms: { close(): void }[] = [];
beforeEach(() => { net = relay(); mocks.stored.clear(); });
afterEach(() => { render(null, host); for (const r of rooms.splice(0)) r.close(); mocks.collab = undefined; });

const tick = async (ms = 15) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const collabFor = (scope: CollabScope): MiniCollab => {
  const h: CollabHost = { kv: mocks.kv as never, scope: () => scope, onScope: () => () => {}, workspace: () => "ws_1", appId: () => "dev.mini.notes" };
  return {
    scope: () => scope, teamScope: () => scope, onScope: () => () => {}, setMode: vi.fn(),
    room: ((name: string, o: CollabRoomOptions<unknown> = {}) => createCollabRoom(h, name, scope.kind === "personal" || o.scope === "personal" ? o : { ...o, driver: net })) as MiniCollab["room"],
  };
};
const start = async (role: CollabRole = "member", scope = scopeOf(role, "Me")) => {
  mocks.collab = collabFor(scope);
  await act(async () => { render(<App />, host); });
  await tick(30);
};
const teammate = async (name = "Priya") => {
  const room = await collabFor(scopeOf("member", name)).room<Note, NotesArrangement>("notes") as NotesRoom;
  rooms.push(room);
  room.setPresence({ selection: [] });
  return {
    room,
    async write(id: string, text: string, more: Partial<Note> = {}) {
      const was = room.get(id)?.value;
      await room.update(id, { id, pinned: false, createdAt: 1, ...was, text, updatedAt: Date.now(), ...more });
      await tick();
    },
  };
};
const rowOf = (id: string) => host.querySelector<HTMLElement>(`[data-row="${id}"]`);
const open = async (id: string) => { await act(async () => { rowOf(id)?.click(); }); await tick(); };
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await tick(30); };
const named = (words: string) => [...document.querySelectorAll<HTMLElement>('button, [role="menuitem"]')].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === words);
const days = () => [...mocks.stored.keys()].filter((k) => k.startsWith("back"));

it.each(["member", "viewer"] as const)("a %s keeps a day of their own for a shared note: nothing of it reaches the room", async (role) => {
  const priya = await teammate();
  await priya.write("n_a", "Launch plan\nShip on Monday");
  await start(role);
  const before = priya.room.get("n_a")?.seq;
  await open("n_a");
  await press(host.querySelector('.editor .bar [aria-label="More"]'));
  await press(named("Bring back…"));
  await press(document.querySelector('[role="dialog"] .btn.primary'));
  expect(host.querySelector(".back-strip")?.textContent).toContain("Back tomorrow");
  expect(days()).toHaveLength(1);
  expect(days()[0]).toMatch(/^backteam:.*usr_me:n_a$/);
  expect(priya.room.get("n_a")?.seq).toBe(before);
  // Its day has come; a note deleted by the team is not shown, whatever is kept.
  const [key = ""] = days(), kept = mocks.stored.get(key) as object;
  await act(async () => { render(null, host); });
  mocks.stored.set(key, { ...kept, day: "2020-01-01", why: "Ask Priya" });
  await start(role);
  await tick(200);
  expect(host.querySelector(".back-today")?.textContent).toContain("Ask Priya");
  await act(async () => { await priya.room.remove("n_a"); }); await tick(200);
  expect(host.querySelector(".back-today")).toBeNull();
});
