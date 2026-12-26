// @vitest-environment happy-dom
// Calm when the connection drops (Labs), with the SDK's real rooms and a portal that can lose one person's link: changes
// made offline are kept, counted and sent when the link is back; a change that only touches a different part of a card
// merges; the same card changed two ways comes back as two versions to choose from, and no one's words are lost.
import { capabilitiesFor, collabScopeKey, type CollabDocEntry, type CollabScope, type WireOp } from "@mini/types";
import { createCollabRoom, type CollabDriver, type CollabDriverContext, type CollabDriverEvent, type CollabHost, type CollabRoom } from "@mini/sdk";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Steady } from "../src/SteadyLayer";
import { BACK_MS, DROP_SHOW_MS, MARK_MS } from "../src/steady";

vi.mock("@mini/sdk", async (original) => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return { ...sdk, mini: { settings: { labsSteady: true }, on: () => () => {} } };
});

const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const rico = { id: "usr_rico", name: "Rico" }, ana = { id: "usr_ana", name: "Ana" };
const card = (text: string, lane: string, by: { id: string; name: string }) => ({ t: "card", text, lane, by, at: 1 });

function scopeFor(self: { id: string; name: string }): CollabScope {
  const ids = { account: "acc_1", orgId: "org_1", workspaceId: "ws_1" };
  return { kind: "workspace", key: collabScopeKey("workspace", ids), ...ids, label: { workspace: "Design", org: "Acme" }, role: "member", capabilities: capabilitiesFor("member", "workspace"), self };
}

/** Top-level fields, as the portal merges them: each side's change kept, the same field changed two ways refused. */
function merge(b: unknown, m: unknown, t: unknown): unknown | null {
  const [base, mine, theirs] = [b, m, t] as Record<string, unknown>[];
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])) {
    if (same(mine[k], theirs[k]) || same(base[k], theirs[k])) out[k] = mine[k];
    else if (same(base[k], mine[k])) out[k] = theirs[k];
    else return null;
  }
  return out;
}

/** One portal; each person's link can drop. Offline, writes wait in that person's queue (as the driver's outbox keeps
 * them, the very ops the room sent, which is how the room knows them again) and nothing reaches them; back online, the
 * queue is sent and they load what they missed. */
function flakyPortal() {
  let head = 0;
  const entries = new Map<string, { value?: unknown; seq: number; by: string; tomb?: true }>();
  const members = new Set<{ user: string; session: string; online: boolean; queue: WireOp[]; deliver: (m: CollabDriverEvent) => void }>();
  function apply(user: string, session: string, ops: WireOp[]) {
    const applied: { i: number; seq: number; value?: unknown }[] = [], rejected: { i: number; code: string; current?: unknown }[] = [], numbered: WireOp[] = [];
    ops.forEach((op, i) => {
      if (op.op === "arr") { applied.push({ i, seq: ++head }); return; }
      const cur = entries.get(op.id), live = cur && !cur.tomb ? cur.seq : 0;
      let value = op.op === "set" ? op.value : undefined;
      if (op.ifSeq !== undefined && op.ifSeq !== live) {
        const merged = op.op === "set" && op.base !== undefined && cur && !cur.tomb ? merge(op.base, op.value, cur.value) : null;
        if (!merged) { rejected.push({ i, code: "conflict", ...(cur ? { current: { ...copy(cur), at: 1 } } : {}) }); return; }
        value = merged;
      }
      const seq = ++head;
      entries.set(op.id, op.op === "del" ? { tomb: true, seq, by: user } : { value: copy(value), seq, by: user });
      applied.push({ i, seq, ...(op.op === "set" && !same(value, op.value) ? { value: copy(value) } : {}) });
      numbered.push(op.op === "del" ? { op: "del", id: op.id, seq, by: user, at: 1 } : { op: "set", id: op.id, value: copy(value), seq, by: user, at: 1 });
    });
    for (const m of members) if (m.session !== session && m.online && numbered.length) m.deliver({ k: "ops", head, session, ops: copy(numbered), origin: "remote" });
    return { head, applied, rejected };
  }
  const who = (user: string) => [...members].filter((m) => m.user === user);
  return {
    entries,
    drop(user: string) { for (const m of who(user)) { m.online = false; m.deliver({ k: "status", status: "offline" }); } },
    back(user: string) {
      for (const m of who(user)) {
        m.online = true;
        m.deliver({ k: "status", status: "live" });
        const ops = m.queue.splice(0);
        if (ops.length) m.deliver({ k: "flushed", ops, result: apply(m.user, m.session, ops) });
        m.deliver({ k: "resync" });
      }
    },
    driver: (ctx: CollabDriverContext): CollabDriver => {
      const listeners = new Set<(m: CollabDriverEvent) => void>();
      const me = { user: ctx.scope.self?.id ?? "", session: ctx.session, online: true, queue: [] as WireOp[], deliver: (m: CollabDriverEvent) => { for (const cb of [...listeners]) cb(m.k === "flushed" ? m : copy(m)); } };
      members.add(me);
      return {
        async load() {
          const doc = Object.fromEntries([...entries].map(([id, e]): [string, CollabDocEntry<unknown>] => [id, e.tomb ? { tomb: true, seq: e.seq, by: e.by, at: 1 } : { value: copy(e.value), seq: e.seq, by: e.by, at: 1 }]));
          return { doc: { v: 1, room: ctx.room, head, entries: doc, arrangement: {} }, head, ...(me.online ? {} : { offline: true as const, queued: copy(me.queue) }) };
        },
        async send(ops) {
          if (!me.online) { me.queue.push(...ops); return { head, applied: [], rejected: [], queued: true as const }; }
          return apply(me.user, me.session, ops);
        },
        listen(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
        close() { members.delete(me); },
      };
    },
  };
}

function kv() {
  const store = new Map<string, unknown>();
  return {
    async get(key: string) { const v = store.get(key); return v === undefined ? undefined : copy(v); },
    async set(key: string, value: unknown) { store.set(key, copy(value)); },
    async delete(key: string) { store.delete(key); },
    async compareExchange(key: string, expected: unknown, replacement: unknown) {
      if (!same(store.get(key), expected)) return false;
      if (replacement === undefined) store.delete(key); else store.set(key, copy(replacement));
      return true;
    },
    async list(prefix = "") { return [...store.keys()].filter((k) => k.startsWith(prefix)); },
  };
}

type Room = CollabRoom<any, unknown>;
function roomFor(net: ReturnType<typeof flakyPortal>, self: { id: string; name: string }): Promise<Room> {
  const scope = scopeFor(self);
  const host: CollabHost = { kv: kv() as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => "ws_1", appId: () => "dev.mini.creative" };
  return createCollabRoom(host, "board", { driver: net.driver, presenceMs: 0 }) as Promise<Room>;
}

const flush = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const value = (room: Room, id: string) => room.entries().find((e) => e.id === id);

let net: ReturnType<typeof flakyPortal>, mine: Room, theirs: Room, conflicts: { id: string; mine: unknown }[];
beforeEach(async () => {
  vi.useFakeTimers();
  net = flakyPortal();
  mine = await roomFor(net, rico);
  theirs = await roomFor(net, ana);
  conflicts = [];
  mine.subscribe("conflict", (e: { id: string; mine: unknown }) => { conflicts.push(e as { id: string; mine: unknown }); });
  await theirs.update("c1", card("Ship it Monday", "ideas", ana));
  await flush();
});
afterEach(() => { mine.close(); theirs.close(); vi.useRealTimers(); });

describe("the rooms underneath", () => {
  it("keeps what I write offline as waiting, sends it when the link is back, and loads what I missed", async () => {
    net.drop(rico.id);
    await flush();
    expect(mine.status).toBe("offline");
    await mine.update("c2", card("Bring snacks", "ideas", rico));
    expect(value(mine, "c2")?.pending).toBe(true);
    await theirs.update("c3", card("Book the room", "ideas", ana));
    await flush();
    expect(value(mine, "c3")).toBeUndefined();
    net.back(rico.id);
    await flush();
    expect(mine.status).toBe("live");
    expect(value(mine, "c2")?.pending).toBeFalsy();
    expect(value(mine, "c3")?.value.text).toBe("Book the room");
    expect(net.entries.get("c2")?.value).toMatchObject({ text: "Bring snacks" });
    expect(conflicts).toEqual([]);
  });

  it("merges an offline move with their edit to the words", async () => {
    net.drop(rico.id);
    await flush();
    const base = value(mine, "c1")!.value;
    await mine.patch("c1", { lane: "doing" }, base);
    await theirs.patch("c1", { text: "Ship it Tuesday" }, base);
    net.back(rico.id);
    await flush();
    expect(net.entries.get("c1")?.value).toMatchObject({ text: "Ship it Tuesday", lane: "doing" });
    expect(value(mine, "c1")?.value).toMatchObject({ text: "Ship it Tuesday", lane: "doing" });
    expect(conflicts).toEqual([]);
  });

  it("brings back both versions when we both changed the words, keeping mine for the choice", async () => {
    net.drop(rico.id);
    await flush();
    const base = value(mine, "c1")!.value;
    await mine.patch("c1", { text: "Ship it Friday" }, base);
    await theirs.patch("c1", { text: "Ship it Thursday" }, base);
    net.back(rico.id);
    await flush();
    expect(value(mine, "c1")?.value.text).toBe("Ship it Thursday");
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({ id: "c1", mine: { text: "Ship it Friday" } });
  });
});

/** The board's part: the room's entries and link, as Session passes them to Steady. */
function Board({ room }: { room: Room }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const offs = [room.subscribe("change", () => tick((n) => n + 1)), room.subscribe("status", () => tick((n) => n + 1))];
    return () => { for (const off of offs) off(); };
  }, [room]);
  const entries = room.entries();
  return (
    <div class="creative-app">
      {entries.filter((e) => (e.value as { t?: string }).t === "card").map((e) => <article key={e.id} class="card" data-card={e.id}>{(e.value as { text: string }).text}</article>)}
      <Steady room={room as never} entries={entries} offline={room.status === "offline"} me={rico} peers={[ana]} laneName={(id) => ({ ideas: "Ideas", doing: "Doing" })[id] ?? id} />
    </div>
  );
}

describe("what a person sees", () => {
  let root: HTMLDivElement;
  beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
  afterEach(() => { render(null, root); root.remove(); });
  const pill = () => root.querySelector<HTMLElement>("[data-steady-pill]")!;
  const mark = (id: string) => root.querySelector<HTMLElement>(`[data-card="${id}"]`)?.dataset.steady;

  it("says nothing for a blip, then counts what is kept, then says what was sent and what came in", async () => {
    await act(async () => { render(<Board room={mine} />, root); });
    net.drop(rico.id);
    await flush(DROP_SHOW_MS / 2);
    expect(pill().dataset.shown).toBeUndefined();
    await flush(DROP_SHOW_MS);
    expect(pill().dataset.shown).toBe("true");
    expect(pill().textContent).toContain("Reconnecting");

    await act(async () => { await mine.update("c2", card("Bring snacks", "ideas", rico)); });
    await theirs.update("c3", card("Book the room", "ideas", ana));
    await flush();
    expect(pill().textContent).toContain("1 change kept here");
    expect(mark("c2")).toBe("waiting");

    net.back(rico.id);
    await flush(10);
    expect(pill().dataset.state).toBe("back");
    expect(pill().textContent).toContain("Back online · 1 sent");
    expect(root.querySelector(".steady-fresh")?.textContent).toBe("Show the new card");
    expect(mark("c2")).toBe("sent");
    expect(mark("c3")).toBe("arrived");
    await flush(700);
    expect(root.querySelector("[role=status]")?.textContent).toBe("Back online. 1 change sent. 1 new card from Ana.");

    await flush(MARK_MS * 2 + 10);
    expect(mark("c2")).toBeUndefined();
    await flush(BACK_MS * 3);
    expect(pill().dataset.shown).toBeUndefined();
  });

  it("shows both versions of a card changed two ways, and keeps both when asked", async () => {
    await act(async () => { render(<Board room={mine} />, root); });
    net.drop(rico.id);
    await flush(DROP_SHOW_MS + 10);
    const base = value(mine, "c1")!.value;
    await act(async () => { await mine.patch("c1", { text: "Ship it Friday" }, base); });
    await theirs.patch("c1", { text: "Ship it Thursday" }, base);
    net.back(rico.id);
    await flush(10);

    const sheet = root.querySelector<HTMLElement>(".steady-clash")!;
    expect(sheet.querySelector("h2")?.textContent).toBe("Two versions of this card");
    expect(sheet.querySelector(".steady-clash-line")?.textContent).toBe("Ana changed this card while you were offline.");
    expect(sheet.querySelector(".steady-version.theirs mark")?.textContent).toBe("Thursday");
    expect(sheet.querySelector(".steady-version.mine mark")?.textContent).toBe("Friday");
    expect(mark("c1")).toBe("clash");
    expect([...sheet.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Keep theirs", "Use mine", "Keep both"]);

    await act(async () => { [...sheet.querySelectorAll("button")].find((b) => b.textContent === "Keep both")!.click(); });
    await flush(1000);
    const texts = [...net.entries.values()].map((e) => (e.value as { text?: string } | undefined)?.text);
    expect(texts).toEqual(expect.arrayContaining(["Ship it Thursday", "Ship it Friday"]));
    expect(root.querySelector(".steady-clash")).toBeNull();
  });

  it("writes mine over theirs from the version on the board now", async () => {
    await act(async () => { render(<Board room={mine} />, root); });
    net.drop(rico.id);
    await flush(10);
    const base = value(mine, "c1")!.value;
    await act(async () => { await mine.patch("c1", { text: "Ship it Friday" }, base); });
    await theirs.patch("c1", { text: "Ship it Thursday" }, base);
    net.back(rico.id);
    await flush(10);
    await act(async () => { [...root.querySelectorAll(".steady-clash button")].find((b) => b.textContent === "Use mine")!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flush(1000);
    expect(net.entries.get("c1")?.value).toMatchObject({ text: "Ship it Friday" });
    expect(value(theirs, "c1")?.value.text).toBe("Ship it Friday");
    expect(conflicts).toHaveLength(1);
  });
});
