// What the rooms of Voice's team have in common (handoffs, messages, words): each is a room of Voice's own in the workspace Voice is
// open in, never one in a person's own workspace, and each says in the same words why something did not go.
import type { CollabRoomOptions, CollabStatus, MiniCollab } from "@mini/sdk";
import { isPerson, plain, type RoomEntry } from "../core/teamHandoff";

export type TeamStatus = CollabStatus;

/** Where a room is, for the screen. */
export interface TeamPlace {
  /** The scope this room belongs to. */
  key: string;
  name: string;
  noun: "workspace" | "project";
  /** What this person is called there, and their id at the portal. */
  me: string; myId: string;
  canWrite(): boolean;
  status(): TeamStatus;
  onChange(f: () => void): () => void;
  close(): void;
}

/** `cannot` and `full`: what a person may not do here, and what has to happen when there is no room left. Null in a person's own workspace. */
export async function openTeamRoom(collab: Pick<MiniCollab, "scope" | "room">, name: string, o: Pick<CollabRoomOptions, "maxEntryBytes" | "validate"> & { cannot: string; full: string }) {
  const scope = collab.scope(), id = scope.self?.id;
  if (scope.kind === "personal" || !id || !isPerson(id)) return null;
  const { cannot, full, ...limits } = o;
  const room = await collab.room<unknown, never>(name, { scope: "team", presenceMs: 0, notifySetConfirmation: true, ...limits });
  if (room.scope.key !== scope.key) { room.close(); throw new Error("Voice is in another workspace now."); }
  const noun = scope.kind === "project" ? "project" as const : "workspace" as const;
  const place: TeamPlace = {
    key: scope.key, name: plain(scope.label.project || scope.label.workspace, 80) || "your team", noun, me: plain(scope.self?.name, 80) || "A teammate", myId: id,
    canWrite: () => room.capabilities.canWrite && room.status !== "closed" && room.status !== "access-removed",
    status: () => room.status,
    onChange(f) { const off = (["change", "access", "status", "replaced"] as const).map((t) => room.subscribe(t, () => f())); return () => { for (const o of off) o(); }; },
    close: () => room.close(),
  };
  /** Why the workspace did not take it, for the screen. */
  const said = (e: unknown): Error => {
    switch (codeOf(e)) {
      case "collab_forbidden": return new Error(`${cannot} Ask someone who manages the ${noun}.`);
      case "collab_too_large": return new Error(`There is no room left for this. ${full}`);
      case "collab_conflict": return new Error("Someone changed this at the same moment. Look at it and try again.");
      default: return new Error("That did not go through. Check your connection and try again.");
    }
  };
  return {
    id, room, place, said,
    // A write on its way while there is a connection is not "waiting": it is there a moment later.
    entries: (): RoomEntry[] => (room.status === "live" ? room.entries().map(({ pending: _, ...e }) => e) : room.entries()),
    attempt: async (write: () => Promise<unknown>): Promise<void> => { try { await write(); } catch (e) { throw said(e); } },
    drop: async (ids: string[]): Promise<void> => { if (ids.length) await room.batch(ids.map((x) => ({ op: "del" as const, id: x }))); },
    /**
     * What this person wrote without a connection and the portal then refused, also in an earlier session or before anyone listened
     * here: `read` makes of it what goes back to them, or null. A press that still waits for its answer says itself what went wrong.
     */
    givenBack<R>(read: (id: string, value: unknown) => R | null): (f: (r: R) => void) => () => void {
      const kept: R[] = [], listeners = new Set<(r: R) => void>();
      const back = (writes: readonly { op: string; id: string; value?: unknown }[]) => {
        for (const w of writes) {
          const r = w.op === "set" ? read(w.id, w.value) : null;
          if (r === null) continue;
          if (listeners.size) for (const f of listeners) f(r); else kept.push(r);
        }
      };
      room.subscribe("refused", ({ writes }) => back(writes));
      // The room keeps what a deleted or restored portal refused. Its words go back to the person, so no second copy stays here.
      const unsent = () => {
        const writes = room.unsent();
        back(writes);
        if (writes.length) void room.discardUnsent(writes).catch(() => { /* asked again the next time it opens */ });
      };
      room.subscribe("unsent", unsent);
      unsent();
      return (f) => { listeners.add(f); for (const r of kept.splice(0)) f(r); return () => { listeners.delete(f); }; };
    },
  };
}

export const codeOf = (e: unknown) => String((e as { collabCode?: unknown } | null)?.collabCode ?? "");
