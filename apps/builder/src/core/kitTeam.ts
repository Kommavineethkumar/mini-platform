// Board kits that a team shares: a room of Builder's own in the workspace or project that Builder is open in, with one entry for each kit
// and person. A kit goes there only when someone presses Share. What comes back was written by others: it is checked like any kit, never
// run, and drawn as a picture. Using or copying one puts it with the person's own kits, so taking it back later changes no one's boards.
import type { BoardKit } from "@mini/boardkit";
import type { CollabRoomOptions, MiniCollab } from "@mini/sdk";
import type { CollabEntry } from "@mini/types";

export interface TeamKit { key: string; kit: BoardKit; /** Who shared it, as they were called then. */ by: string; mine: boolean; /** Kept on this device until there is a connection. */ waiting?: true }
export interface KitTeam {
  /** The workspace or project, by its name. */
  name: string;
  canWrite(): boolean;
  list(): TeamKit[];
  share(kit: BoardKit): Promise<void>;
  takeBack(key: string): Promise<void>;
  onChange(f: () => void): () => void;
  close(): void;
}
interface Shared { v: 1; by: string; kit: BoardKit }

export const KITS_ROOM = "board-kits";
/** The most that one entry of a room may hold. */
const ENTRY_MOST = 64 * 1024;
const line = (v: unknown): string => (typeof v === "string" ? v.replace(/[\p{Cc}\u2028\u2029\s]+/gu, " ").trim().slice(0, 60) : "");
/** One entry for each person's kit, so that nobody shares over a teammate's. */
const keyOf = (kit: BoardKit, me: string): string => `${kit.id}~${me}`.slice(0, 256);

/** The shelf of the team that this Builder is open in, or null in a person's own copy. */
export async function openKitTeam(collab: Pick<MiniCollab, "scope" | "room">): Promise<KitTeam | null> {
  const scope = collab.scope(), me = scope.self?.id;
  if (scope.kind === "personal" || !me) return null;
  const { checkKit } = await import("@mini/boardkit");
  const read = (v: unknown): Shared | undefined => {
    const e = v as Partial<Shared> | null, c = e && typeof e === "object" && e.v === 1 ? checkKit(e.kit, { kept: true }) : undefined;
    return c && "kit" in c ? { v: 1, by: line(e?.by), kit: c.kit } : undefined;
  };
  const options: CollabRoomOptions<Shared> = { scope: "team", presenceMs: 0, maxEntryBytes: ENTRY_MOST, validate: (_id, v) => (read(v) ? null : "not a board kit") };
  const room = await collab.room<Shared, never>(KITS_ROOM, options);
  return {
    name: scope.label.project || scope.label.workspace,
    canWrite: () => room.capabilities.canWrite && room.status !== "closed" && room.status !== "access-removed",
    list: () => room.entries().flatMap((e: CollabEntry<Shared>): TeamKit[] => { const s = read(e.value); return s ? [{ key: e.id, kit: s.kit, by: e.by === me ? "You" : s.by || "A teammate", mine: e.by === me, ...(e.pending ? { waiting: true as const } : {}) }] : []; })
      .sort((a, b) => a.kit.name.localeCompare(b.kit.name)),
    async share(kit) {
      const value: Shared = { v: 1, by: line(scope.self?.name) || "A teammate", kit };
      if (new TextEncoder().encode(JSON.stringify(value)).length > ENTRY_MOST) throw new Error("This kit is too big to share. Take out an object or a scene.");
      try { await room.update(keyOf(kit, me), value); } catch (e) { throw said(e); }
    },
    async takeBack(key) { try { await room.remove(key); } catch (e) { throw said(e); } },
    onChange(f) { const off = (["change", "access", "status", "replaced"] as const).map((t) => room.subscribe(t, () => f())); return () => { for (const o of off) o(); }; },
    close: () => room.close(),
  };
}
/** Why the team's shelf did not take it, for the screen. */
const said = (e: unknown): Error => {
  const code = String((e as { collabCode?: unknown } | null)?.collabCode ?? "");
  if (code === "collab_forbidden") return new Error("You can look at this team's kits, but not change them. Ask someone who manages it.");
  if (code === "collab_too_large") return new Error("The team's shelf is full, or this kit is too big for it. Take a kit back, or take out an object or a scene.");
  return new Error("The team's kits could not be changed. Check your connection and try again.");
};
