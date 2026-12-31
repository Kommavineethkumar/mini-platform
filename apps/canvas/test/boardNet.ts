// One board, several people, and a connection each of them can lose: a stand-in for the portal behind the SDK's real team
// room with its real offline queue, and the board's own edits (edits.ts) for each person. `hold` makes what the others wrote
// reach somebody late.
import { createCollabRoom, MiniApiError, type CollabHost } from "@mini/sdk";
import type { MiniEvent, WireOp } from "@mini/types";
import { vi } from "vitest";
import { coordsOf, readRoom, type CanvasRoom } from "../src/collab";
import { boardEdits, type IncompleteEdit } from "../src/edits";
import { validShape, type Shape, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import { keepStrays } from "../src/strays";
import { fakeKv, merge, teamScope } from "./teamNet";

const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
type Row = { value?: unknown; seq: number; by: string; at: number; tomb?: true };

export function boardNet() {
  let head = 0;
  const entries = new Map<string, Row>(), arrangement: Record<string, unknown> = { coords: { value: { relativeAfter: 0 }, seq: ++head, by: "seed" } };
  const people: { user: string; hear(session: string, ops: WireOp[]): void; see(session: string, peer: unknown): void }[] = [];
  const scopeKey = teamScope("member").key;
  const take = (user: string, session: string, ops: WireOp[]) => {
    const applied: unknown[] = [], rejected: unknown[] = [], numbered: WireOp[] = [];
    ops.forEach((op, i) => {
      if (op.op === "arr") { applied.push({ i, seq: ++head }); return; }
      const cur = entries.get(op.id), live = cur && !cur.tomb ? cur.seq : 0;
      let value = op.op === "set" ? op.value : undefined;
      if ((op.ifSeq !== undefined && op.ifSeq !== live) || (op.op === "set" && op.base !== undefined && !live)) {
        const merged = op.op === "set" && op.base !== undefined && cur && !cur.tomb ? merge(op.base, op.value, cur.value) : null;
        if (!merged) { rejected.push({ i, code: "conflict", ...(cur ? { current: copy(cur) } : {}) }); return; }
        value = merged;
      }
      const seq = ++head, at = head;
      entries.set(op.id, op.op === "del" ? { tomb: true, seq, by: user, at } : { value: copy(value), seq, by: user, at });
      applied.push({ i, seq, at, ...(op.op === "set" && !same(value, op.value) ? { value: copy(value) } : {}) });
      numbered.push(op.op === "del" ? { op: "del", id: op.id, seq, by: user, at } : { op: "set", id: op.id, value: copy(value), seq, by: user, at });
    });
    if (numbered.length) for (const p of people) if (p.user !== user) p.hear(session, numbered);
    return { head, applied, rejected };
  };

  return {
    entries,
    /** The board as the portal holds it. */
    doc: () => new Map([...entries].flatMap(([id, e]): [ShapeId, Shape][] => (e.tomb ? [] : [[id as ShapeId, e.value as Shape]]))),
    /** `kv`: what is kept on their computer, for somebody who closed Canvas and opens it again. */
    async join(name: string, kv = fakeKv()) {
      const self = { id: `usr_${name}`, name }, scope = teamScope("member", self);
      const events = new Map<string, Set<(e: MiniEvent) => void>>();
      const emit = (type: string, e: object) => { for (const cb of events.get(type) ?? []) cb({ type, at: 1, ...e } as MiniEvent); };
      let online = true, held: (() => void)[] | null = null;
      const ops = (session: string, list: WireOp[]) => emit("portal.collab.ops", { room: "canvas", scopeKey, data: { head: list.at(-1)?.seq ?? head, session, ops: copy(list) } });
      people.push({ user: self.id, see(session, peer) { if (online) emit("portal.collab.presence", { room: "canvas", scopeKey, data: { session, peer } }); }, hear(session, list) { if (!online) return; if (held) held.push(() => ops(session, list)); else ops(session, list); } });
      const host: CollabHost = {
        kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas",
        hostEvent(type, cb) { const s = events.get(type) ?? new Set(); events.set(type, s.add(cb)); return () => { s.delete(cb); }; },
        async request<T>(method: string, path: string, body?: unknown) {
          if (!online) throw new MiniApiError("network_error", "No connection.");
          if (method === "GET") return { doc: { v: 1, room: "canvas", head, entries: copy(Object.fromEntries(entries)), arrangement: copy(arrangement) }, head } as T;
          if (path.includes("/presence")) { for (const p of people) if (p.user !== self.id) p.see((body as { session: string }).session, copy(body)); return {} as T; }
          const { ops: list, session } = body as { ops: WireOp[]; session: string };
          return take(self.id, session, list) as T;
        },
      };
      const room = (await createCollabRoom<Shape, never>(host, "canvas", { validate: validShape })) as unknown as CanvasRoom;
      if (!coordsOf(room.arrangement())) throw new Error("The board has no marker.");
      const failed = vi.fn(), incomplete = vi.fn<(e: IncompleteEdit) => void>(), doc = () => readRoom(room).doc;
      const steps = { undo: 0, redo: 0 };
      const edits = boardEdits(room, {
        doc, roomFor: () => true, current: () => room.status !== "closed", failed, incomplete,
        changed: (undo, redo) => { steps.undo = undo; steps.redo = redo; },
      });
      // As the board on screen follows its room (App.tsx).
      let layout = new Layout(doc());
      const strays = keepStrays(room, { layout: () => layout, idle: () => true, settle: (ops) => edits.settle(ops), kept: { get: () => kv.get("held"), set: (v) => (v ? kv.set("held", v) : kv.delete("held")) } });
      room.subscribe("change", (e) => { strays.leaving(e.removed, e.entries); layout = new Layout(doc()); strays.changed(); });
      return {
        name, kv, room, edits, doc, failed, incomplete, steps,
        async offline() { online = false; emit("portal.resync", { data: { orgId: scope.orgId } }); await vi.waitFor(() => { if (room.status !== "offline") throw new Error(room.status); }); },
        async back() {
          online = true; held = null; emit("portal.resync", { data: { orgId: scope.orgId } });
          await vi.waitFor(() => { if (room.status !== "live" || room.entries().some((e) => e.pending) || room.waiting?.().length) throw new Error("still sending"); }, { timeout: 5000 });
        },
        /** They close Canvas. */
        close() { strays.stop(); room.close(); },
        hold() { held ??= []; },
        release() { const list = held ?? []; held = null; for (const go of list) go(); },
      };
    },
  };
}
export type BoardPerson = Awaited<ReturnType<ReturnType<typeof boardNet>["join"]>>;
export const settle = (ms = 15) => new Promise((r) => setTimeout(r, ms));
