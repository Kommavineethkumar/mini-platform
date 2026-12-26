// A team on the SDK's real rooms, over the SDK's stand-in for the Portal. teamHarness.ts keeps the rooms simple and is right for most of what
// a trip does; here a change waits, is refused and is put together with a teammate's as in Mini itself: each change of a batch stands alone,
// one that waits for a connection is compared with what is there by then, and two changes of the same field do not go together.
import type { MiniCollab } from "@mini/sdk";
import { capabilitiesFor, collabScopeKey, type CollabScope, type WireOp } from "@mini/types";
import { createCollabRoom, mergeFields } from "../../../sdk/js/src/collab";
import { fakeCollabHost, fakeKv, fakePortal } from "../../../sdk/js/test/harness";
import { later } from "./teamHarness";

type Value = Record<string, unknown>;
type Row = { value: Value; seq: number; by: string; tomb?: true; fieldVersions?: Record<string, number> };
type Answer = { head: number; roomGeneration: string; applied: { i: number; seq: number; at: number; value?: Value }[]; rejected: { i: number; code: string; current?: unknown }[] };
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const alike = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const IDS = { account: "acc_1", orgId: "org_1", workspaceId: "local:ws_1" }, KEY = collabScopeKey("workspace", IDS);

export class PortalTeam {
  readonly kind = "workspace";
  private readonly portals = new Map<string, ReturnType<typeof fakePortal>>();
  readonly devices = new Set<Device>();
  /** Runs before the Portal takes what a device sends to a room. */
  before: ((room: string, from: Device, ops: WireOp[]) => void | Promise<void>) | null = null;
  portal(room: string) { let p = this.portals.get(room); if (!p) { p = fakePortal(); this.portals.set(room, p); } return p; }
  /** What a room holds, for everyone. */
  room(name: string): Map<string, { value: Value; by: string; seq: number }> { return new Map(Object.entries(this.portal(name).entries as Record<string, Row>).filter(([, e]) => !e.tomb).map(([id, e]) => [id, copy(e)])); }
  /** One computer of a person. Called again with the same person, it is a second one. */
  device(id: string, name: string): Device { const d = new Device(this, id, name); this.devices.add(d); return d; }

  async request(from: Device, method: string, path: string, body?: { ops?: WireOp[] }): Promise<unknown> {
    const name = decodeURIComponent(new URL(path, "http://mini.test").pathname.split("/").at(method === "GET" ? -1 : -2) ?? ""), p = this.portal(name);
    p.who = from.id;
    const since = Number(new URL(path, "http://mini.test").searchParams.get("since") ?? NaN);
    if (method === "GET" && since > 0) {
      // Asked for what came after a change, the Portal answers with that alone: the latest of each entry.
      const ops = Object.entries(p.entries as Record<string, Row>).filter(([, e]) => e.seq > since).sort(([, a], [, b]) => a.seq - b.seq).map(([id, { value, tomb, ...e }]) => ({ ...e, id, ...(tomb ? { op: "del" } : { op: "set", value }) }));
      return copy({ ops, head: p.head, roomGeneration: p.roomGeneration, restoreEpoch: p.epoch });
    }
    if (method === "GET" || !path.includes("/ops")) return copy(await p.request(method, path, body));
    await this.before?.(name, from, body?.ops ?? []);
    if (!from.online) throw new TypeError("no connection");
    const out: Answer = { head: p.head, roomGeneration: p.roomGeneration, applied: [], rejected: [] }, landed: WireOp[] = [];
    for (const [i, sent] of (body?.ops ?? []).entries()) {
      p.who = from.id;
      let op = copy(sent) as WireOp & { base?: Value; ifSeq?: number; value?: Value; id: string };
      const { base, ...rest } = op, row = p.entries[op.id] as Row | undefined, live = row && !row.tomb ? row : undefined;
      if (op.op === "set" && base) {
        // As the Portal does it: what was read is what is there, or the two changes are put together field by field.
        const both = !live ? null : alike(live.value, base) && (op.ifSeq === undefined || op.ifSeq === live.seq) ? { ok: true as const, value: op.value ?? {} } : mergeFields(base, op.value ?? {}, live.value);
        if (!both?.ok) { out.rejected.push({ i, code: "conflict", ...(row ? { current: copy(row) } : {}) }); continue; }
        op = { ...rest, value: both.value } as typeof op;
        delete op.ifSeq;
      }
      const a = await p.request(method, path, { ops: [op] }) as Answer, ok = a.applied[0];
      if (!ok) { out.rejected.push({ ...a.rejected[0], i } as Answer["rejected"][number]); continue; }
      const now = p.entries[op.id] as Row;
      if (!now.tomb) now.fieldVersions = Object.fromEntries(Object.keys(now.value).map((k) => [k, live && alike(live.value[k], now.value[k]) ? live.fieldVersions?.[k] ?? live.seq : now.seq]));
      out.applied.push({ i, seq: ok.seq, at: ok.at, ...(alike(now.value, (sent as { value?: Value }).value) || now.tomb ? {} : { value: copy(now.value) }) });
      landed.push({ ...op, seq: ok.seq, by: from.id, at: ok.at, ...(now.tomb ? {} : { fieldVersions: now.fieldVersions }) } as unknown as WireOp);
    }
    out.head = p.head;
    if (landed.length) for (const d of this.devices) if (d !== from) d.hears({ room: name, scopeKey: KEY, data: { head: p.head, session: `s_${from.name}`, ops: copy(landed) } });
    return out;
  }
}

export class Device {
  online = true;
  private readonly h: ReturnType<typeof fakeCollabHost>;
  private held: { of?: string; all: Record<string, unknown>[] } | null = null;
  constructor(team: PortalTeam, readonly id: string, readonly name: string) {
    this.h = fakeCollabHost(this.scope(), { kv: fakeKv(IDS.workspaceId), appId: "dev.mini.trips", request: async (method, path, body) => {
      await later();
      if (!this.online) throw new TypeError("no connection");
      const answer = await team.request(this, method, path, body as { ops?: WireOp[] });
      if (!this.online) throw new TypeError("no connection");
      return answer;
    } });
  }
  scope(): CollabScope { return { kind: "workspace", key: KEY, ...IDS, label: { workspace: "Mini HQ", org: "Acme" }, role: "member", capabilities: capabilitiesFor("member", "workspace"), self: { id: this.id, name: this.name } }; }
  hears(e: Record<string, unknown>): void { if (!this.online) return; if (this.held && (this.held.of ?? e.room) === e.room) this.held.all.push(e); else this.h.hostEmit("portal.collab.ops", e); }
  /** What others change, in one room or in all, is on its way to this device until the answer is called: so two people act at the same moment. */
  behind(of?: string): () => void { this.held = { of, all: [] }; return () => { const all = this.held?.all ?? []; this.held = null; for (const e of all) this.h.hostEmit("portal.collab.ops", e); }; }
  offline(): void { this.online = false; }
  back(): void { this.online = true; this.h.hostEmit("hello"); }
  readonly collab = {
    scope: () => this.scope(), onScope: () => () => {},
    room: (name: string, o: object) => createCollabRoom(this.h.host, name, o),
  } as unknown as MiniCollab;
}
