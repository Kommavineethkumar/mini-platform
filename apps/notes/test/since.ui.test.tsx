// @vitest-environment happy-dom
// What changed since you last read a shared note, with two people in one room: the mark in the list, the line over the text,
// the changed lines, and that writing is never held up. The rooms are the SDK's real ones over a relay standing in for the portal.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { showWords } from "./showWords";
import { capabilitiesFor, collabScopeKey, personalCollabScope, type CollabRole, type CollabScope, type WireOp, type WirePresence } from "@mini/types";

const mocks = vi.hoisted(() => {
  const stored = new Map<string, unknown>();
  return {
    stored, collab: undefined as unknown,
    /** Reading what this device keeps waits for this. */
    slow: undefined as Promise<void> | undefined, broken: false,
    kv: {
      get: async (key: string) => stored.get(key),
      list: async (prefix = "") => { if (prefix.startsWith("read:")) { await mocks.slow; if (mocks.broken) throw new Error("no storage"); } return [...stored.keys()].filter((k) => k.startsWith(prefix)); },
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
    settings: {}, view: { params: {}, slot: "pane" }, on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
  },
}));
import { createCollabRoom, type CollabDriver, type CollabDriverContext, type CollabDriverEvent, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { applyFrameHidden } from "@mini/kit";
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
beforeEach(() => { net = relay(); mocks.stored.clear(); mocks.slow = undefined; mocks.broken = false; });
afterEach(() => { applyFrameHidden(false); render(null, host); for (const r of rooms.splice(0)) r.close(); mocks.collab = undefined; });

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
const quit = async () => { await act(async () => { render(null, host); }); await tick(); };
const teammate = async (name = "Priya") => {
  const room = await collabFor(scopeOf("member", name)).room<Note, NotesArrangement>("notes") as NotesRoom;
  rooms.push(room);
  room.setPresence({ selection: [] });
  return {
    room,
    /** The regular word that they are here. */
    async beat() { room.setPresence({ selection: [] }); await tick(400); },
    async write(id: string, text: string, more: Partial<Note> = {}) {
      const was = room.get(id)?.value;
      await room.update(id, { id, pinned: false, createdAt: 1, ...was, text, updatedAt: Date.now(), ...more });
      await tick();
    },
  };
};
const rowOf = (id: string) => host.querySelector<HTMLElement>(`[data-row="${id}"]`);
const marked = () => [...host.querySelectorAll('[data-row] [aria-label="Changed since you read it"]')].map((e) => e.closest<HTMLElement>("[data-row]")?.dataset.row);
const open = async (id: string) => { await act(async () => { rowOf(id)?.click(); }); await tick(); };
const line = () => host.querySelector('section[aria-label="Changed since you read it"]');
const words = () => line()?.querySelector(".since-words")?.textContent;
const press = async (name: string) => {
  const b = [...(line()?.querySelectorAll("button") ?? [])].find((x) => x.textContent === name || x.getAttribute("aria-label") === name);
  expect(b, name).toBeTruthy();
  await act(async () => { b?.click(); }); await tick();
};
const text = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note text"]') as HTMLTextAreaElement;
const type = async (value: string, wait = 15) => { await act(async () => { const ta = text(); ta.value = value; ta.dispatchEvent(new Event("input", { bubbles: true })); }); await tick(wait); };
const drawn = () => [...(line()?.querySelectorAll(".since-row") ?? [])].map((r) => `${r.classList[1]} ${r.querySelector(".since-text")?.textContent}`);

describe("a shared note changed since you read it", () => {
  it("is marked in the list, says who, shows the lines, and is read once opened", async () => {
    const priya = await teammate();
    await priya.write("n_a", "Launch plan\nShip on Monday\nCall the printer");
    await priya.write("n_b", "Another note");
    await start();
    // Never opened here: nothing is said about them.
    expect(marked()).toEqual([]);
    await open("n_a");
    expect(line()).toBeNull();
    await open("n_b");
    await priya.write("n_a", "Launch plan\nShip on Tuesday\nCall the printer\nBook the room");
    expect(marked()).toEqual(["n_a"]);
    expect(rowOf("n_b")?.textContent).not.toContain("Changed since");
    await open("n_a");
    expect(marked()).toEqual([]);
    expect(words()).toBe("Priya changed this since you read it");
    expect(host.querySelector('[role="status"][aria-live="polite"]')?.textContent).toBe("Priya changed this since you read it.");
    await press("Show changes");
    expect(drawn()).toEqual(["same Launch plan", "removed Removed: Ship on Monday", "added Added: Ship on Tuesday", "same Call the printer", "added Added: Book the room"]);
    expect(line()?.querySelector('[role="document"]')?.getAttribute("aria-label")).toBe("What changed: 2 lines added, 1 line removed");
    expect(text().value).toBe("Launch plan\nShip on Tuesday\nCall the printer\nBook the room");
    await press("Hide changes");
    expect(drawn()).toEqual([]);
    await press("Close");
    expect(line()).toBeNull();
    await open("n_b"); await open("n_a");
    expect(line()).toBeNull();
  });

  it("is remembered on this device, with the name of someone who is not here any more", async () => {
    const priya = await teammate();
    // The pinned one is first, so it is what Notes opens with.
    await priya.write("n_a", "One"); await priya.write("n_b", "Other", { pinned: true });
    await start(); await priya.beat(); await open("n_a"); await open("n_b"); await quit();
    await priya.write("n_a", "Two");
    priya.room.close();
    await start();
    for (let i = 0; i < 40 && !marked().length; i++) await tick(25);
    expect(marked()).toEqual(["n_a"]);
    await open("n_a");
    expect(words()).toBe("Priya changed this since you read it");
  });

  it("says Someone when this device never learned the name", async () => {
    const priya = await teammate();
    await priya.write("n_a", "One");
    await start(); await open("n_a"); await quit();
    await priya.write("n_a", "Two");
    priya.room.close();
    for (const key of [...mocks.stored.keys()]) if (key.startsWith("readnames:")) mocks.stored.delete(key);
    await start(); await open("n_a");
    expect(words()).toBe("Someone changed this since you read it");
  });

  it("does not count my own edits, a pin, or what came in while I had it open", async () => {
    const priya = await teammate();
    await priya.write("n_a", "One"); await priya.write("n_b", "Other");
    await start(); await open("n_a");
    await type("One, and mine", 800);
    expect(priya.room.get("n_a")?.value.text).toBe("One, and mine");
    await priya.write("n_a", "One, and mine, and hers");
    expect(text().value).toBe("One, and mine, and hers");
    expect(line()).toBeNull();
    await open("n_b");
    expect(marked()).toEqual([]);
    await priya.write("n_a", "One, and mine, and hers", { pinned: true, updatedAt: 5 });
    expect(marked()).toEqual([]);
    // Me on another device: read as it was written there.
    const mine = await teammate("Me");
    await mine.write("n_a", "From my laptop");
    expect(marked()).toEqual([]);
    await priya.write("n_a", "From my laptop\nHers");
    await open("n_a"); await press("Show changes");
    expect(drawn()).toEqual(["same From my laptop", "added Added: Hers"]);
  });

  it("goes when I start to write, and keeps every letter", async () => {
    const priya = await teammate();
    await priya.write("n_a", "One"); await priya.write("n_b", "Other");
    await start(); await open("n_a"); await open("n_b");
    await priya.write("n_a", "One\nTwo");
    await open("n_a"); await press("Show changes");
    expect(text().disabled || text().readOnly).toBe(false);
    await type("One\nTwo\nMine", 800);
    expect(line()).toBeNull();
    expect(text().value).toBe("One\nTwo\nMine");
    expect(priya.room.get("n_a")?.value.text).toBe("One\nTwo\nMine");
  });

  it("does not come up under someone who writes before the last read is known", async () => {
    const priya = await teammate();
    await priya.write("n_a", "One");
    await start(); await open("n_a"); await quit();
    await priya.write("n_a", "Two");
    let ready = () => {};
    mocks.slow = new Promise<void>((r) => { ready = r; });
    await start(); await open("n_a");
    await type("Two and"); await type("Two");
    ready(); await tick(60);
    expect(line()).toBeNull();
    await type("Two and mine", 800);
    expect(line()).toBeNull();
    expect(text().value).toBe("Two and mine");
    expect(priya.room.get("n_a")?.value.text).toBe("Two and mine");
  });

  it("says only who and when once the older text is gone", async () => {
    const priya = await teammate();
    await priya.write("n_a", "One");
    await start(); await priya.beat(); await open("n_a"); await quit();
    for (const [key, v] of mocks.stored) if (key.startsWith("read:")) { const { text: _text, ...rest } = v as { text: string }; mocks.stored.set(key, rest); }
    await priya.write("n_a", "Two");
    await start(); await open("n_a");
    expect(words()).toBe("Priya changed this since you read it");
    expect(line()?.querySelector(".since-when")?.textContent).toBe("Just now");
    expect([...(line()?.querySelectorAll("button") ?? [])].map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["Close"]);
  });

  it("works for a viewer, who is not offered two comparisons at once", async () => {
    const priya = await teammate();
    await priya.write("n_a", "One"); await priya.write("n_b", "Other");
    await start("viewer"); await open("n_a"); await open("n_b");
    await priya.write("n_a", "Two");
    expect(marked()).toEqual(["n_a"]);
    await open("n_a"); await press("Show changes");
    expect(drawn()).toEqual(["removed Removed: One", "added Added: Two"]);
    await showWords(host);
    expect(text().readOnly).toBe(true);
    await priya.write("n_a", "Three");
    expect(drawn()).toEqual(["removed Removed: One", "added Added: Three"]);
    expect(host.querySelector('[aria-label="Shared note changes"]')).toBeNull();
  });

  it("tells of a note left open while the person was elsewhere", async () => {
    const priya = await teammate();
    await priya.write("n_a", "One");
    await start(); await open("n_a");
    await act(async () => { applyFrameHidden(true); }); await tick();
    await priya.write("n_a", "Two");
    expect(line()).toBeNull();
    await act(async () => { applyFrameHidden(false); }); await tick();
    expect(words()).toBe("Priya changed this since you read it");
  });

  it("hands the keyboard to the note when it is closed from the keyboard", async () => {
    const priya = await teammate();
    await priya.write("n_a", "One"); await priya.write("n_b", "Other");
    await start(); await open("n_a"); await open("n_b");
    await priya.write("n_a", "Two");
    await open("n_a");
    line()?.querySelector<HTMLButtonElement>('[aria-label="Close"]')?.focus();
    await press("Close");
    expect(document.activeElement).toBe(text());
  });

  it("keeps no text of a deleted note", async () => {
    const priya = await teammate();
    await priya.write("n_a", "Secret plan"); await priya.write("n_b", "Other");
    await start(); await open("n_a"); await open("n_b");
    await priya.room.remove("n_a");
    await tick(); await quit();
    expect(JSON.stringify([...mocks.stored].filter(([k]) => k.startsWith("read:")))).not.toContain("Secret plan");
  });

  it("leaves Notes as it was when storage cannot be read, and in a personal workspace", async () => {
    const priya = await teammate();
    await priya.write("n_a", "One");
    mocks.broken = true;
    await start(); await open("n_a");
    expect(text().value).toBe("One");
    await quit();
    mocks.broken = false;
    await start("owner", personalCollabScope("ws_1", { workspace: "Mine" })); await open("n_a");
    expect(text().value).toBe("Only mine");
    await quit();
    expect([...mocks.stored.keys()].filter((k) => k.startsWith("read"))).toEqual([]);
  });
});
