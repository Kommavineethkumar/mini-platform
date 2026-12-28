// A shared "notes" room as the portal keeps it: writes are compared with the version they were made on, everyone hears of
// everyone else's, and each device can lose its connection. The rooms on top of it are the SDK's real ones.
import { capabilitiesFor, collabScopeKey, type CollabRole, type CollabScope, type WireOp } from "@mini/types";
import type { CollabHost } from "@mini/sdk";
import { fakeCollabHost, fakeKv, fakePortal } from "../../../sdk/js/test/harness";
import type { Note } from "../src/core";

export function noteScope(role: CollabRole, name = "Me"): CollabScope {
  const ids = { account: "acc_1", orgId: "org_1", workspaceId: "ws_1" };
  return { kind: "workspace", key: collabScopeKey("workspace", ids), ...ids, label: { workspace: "Design", org: "Acme" }, role, capabilities: capabilitiesFor(role, "workspace"), self: { id: `usr_${name.toLowerCase()}`, name } };
}

export const note = (id: string, text: string): Note => ({ id, text, pinned: false, createdAt: 1, updatedAt: 1 });

export function sharedNotes() {
  const portal = fakePortal();
  /** The other rooms Notes keeps beside it ("notes-past", "note-comments"), each with entries of its own. */
  const beside = new Map<string, ReturnType<typeof fakePortal>>();
  const roomOf = (path: string): string => /\/collab\/[^/]+\/[^/]+\/([a-z0-9][a-z0-9._-]*)/.exec(path)?.[1] ?? "notes";
  const portalOf = (room: string) => { let p = room.endsWith("-past") || room === "note-comments" ? beside.get(room) : portal; if (!p) { p = fakePortal(); beside.set(room, p); } return p; };
  const devices = new Set<Device>();
  type Device = {
    h: ReturnType<typeof fakeCollabHost>; host: CollabHost; online: boolean;
    /** Wait before an answer to a write reaches this device (the write itself has arrived). */
    answers: null | (() => Promise<void>);
    /** Wait before a write of this device reaches the portal. */
    sends: null | (() => Promise<void>);
    offline(): void; back(): void;
  };
  const tell = (from: Device | null, ops: WireOp[], room = "notes") => {
    for (const d of devices) if (d !== from && d.online) d.h.hostEmit("portal.collab.ops", { room, scopeKey: noteScope("member").key, data: { head: portalOf(room).head, session: from ? "s_other" : "", ops: JSON.parse(JSON.stringify(ops)) } });
  };
  const device = (scope: CollabScope, kv = fakeKv("ws_1")): Device => {
    const down = () => { throw new TypeError("no connection"); };
    const d: Device = {
      online: true, answers: null, sends: null,
      h: fakeCollabHost(scope, { kv, appId: "dev.mini.notes", request: async (method, path, body) => {
        const writes = method === "POST" && path.includes("/ops");
        if (writes && d.sends) await d.sends();
        if (!d.online) down();
        const room = roomOf(path), at = portalOf(room);
        if (at !== portal) at.who = scope.self?.id ?? "";
        const answer = await at.request(method, path, body) as { applied?: { i: number; seq: number }[] };
        if (writes) {
          const sent = (body as { ops: WireOp[] }).ops;
          const ops = (answer.applied ?? []).flatMap(({ i, seq }) => (sent[i] ? [{ ...sent[i], seq, by: scope.self?.id ?? "" } as WireOp] : []));
          if (ops.length) tell(d, ops, at === portal ? "notes" : room);
          if (d.answers) await d.answers();
          if (!d.online) down();
        }
        return answer;
      } }),
      get host() { return d.h.host; },
      offline() { d.online = false; },
      back() { d.online = true; d.h.hostEmit("hello"); },
    };
    devices.add(d);
    return d;
  };
  return {
    portal, device,
    /** Everyone's device here, for a connection that goes for all of them. */
    devices: () => [...devices],
    /** What is kept of the notes, as the portal has it. */
    get past() { return portalOf("notes-past"); },
    /** What was said about the notes' words. */
    get comments() { return portalOf("note-comments"); },
    text: (id: string): string | undefined => (portal.entries[id]?.value as Note | undefined)?.text,
    /** A teammate on a device of their own changes the text of a note, on top of what it says now. */
    teammate(id: string, change: (text: string) => string) {
      const cur = portal.entries[id]?.value as Note;
      const value = { ...cur, text: change(cur.text) };
      const row = portal.set(id, value);
      tell(null, [{ op: "set", id, value, seq: row.seq, by: "usr_asha", at: row.at } as WireOp]);
    },
  };
}
