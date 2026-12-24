// @vitest-environment happy-dom
// Go through a checklist (labs) with a shared note: where a person is stays their own, on this device and never in the room. Someone
// who may write puts the result among the team's notes; view only, it goes among the person's own. The rooms are the SDK's real ones over a relay standing in for the portal.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { capabilitiesFor, collabScopeKey, type CollabRole, type CollabScope, type WireOp, type WirePresence } from "@mini/types";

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
    api: { list: vi.fn(async () => [{ id: "n_a", text: "Only mine", title: "Only mine", kind: "note", pinned: false, createdAt: 1, updatedAt: 1 }]), trash: vi.fn(async () => []), search: vi.fn(async () => []), create: vi.fn(async (text: string) => ({ id: "n_mine", note: { id: "n_mine", text } })), revisions: vi.fn(async () => []) },
  };
});
vi.mock("../src/api", () => ({ api: mocks.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "ws_1", account: "acc_1" }, get collab() { return mocks.collab; }, kv: mocks.kv, request: async () => ({}),
    settings: { labsGoThrough: true }, view: { params: {}, slot: "pane" }, on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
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
const LIST = "Launch checks\n- [ ] Pages\n- [ ] Prices\n- [ ] Forms";

it.each(["member", "viewer"] as const)("a %s goes through a shared list for themselves", async (role) => {
  const priya = await teammate();
  await priya.write("n_a", LIST);
  await start(role);
  const before = priya.room.get("n_a")?.seq;
  await open("n_a"); await tick(200);
  await press(host.querySelector('.editor .bar [aria-label="More"]'));
  await press(named("Go through this list…")); await tick(300);
  for (let i = 0; i < 3; i++) await press(host.querySelector(".go-main"));
  expect([...mocks.stored.keys()].filter((k) => k.startsWith("going"))).toEqual([expect.stringMatching(/^goingteam:.*usr_me:n_a$/)]);
  expect(priya.room.get("n_a")?.seq).toBe(before);
  const choices = [...host.querySelectorAll('[role="radio"]')].map((r) => r.textContent);
  expect(choices).toHaveLength(role === "member" ? 3 : 0);
  expect(host.querySelector(".go-where")?.textContent).toContain(role === "member" ? "Everyone in Design can read it." : "Only you see it.");
  await press(named("Write the result")); await tick(50);
  expect(host.querySelector(".go-end")?.textContent).toContain("ready for next time");
  const shared = priya.room.entries().map((e) => e.value.text);
  expect(shared).toHaveLength(role === "member" ? 2 : 1);
  if (role === "member") expect(shared.join()).toContain("From [[Launch checks]]. 3 done.");
  else expect(mocks.api.create).toHaveBeenCalledWith(expect.stringContaining("From “Launch checks”. 3 done."), false, "ws_1");
});
