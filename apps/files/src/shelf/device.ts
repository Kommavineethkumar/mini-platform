// What this device remembers about shared files, in this app's own storage: which ones the person has looked at, which version they
// saved, where their own file is, and which copies still have to be cleared away. None of it goes into a shared room.
import { mini } from "@mini/sdk";
import { KEPT_PREFIX, MINE_PREFIX } from "./shelf";

const KINDS = ["seen", "asked", "saved", "kept", "mine", "loose", "folded", "told"] as const;
type Kind = typeof KINDS[number];
/** The person's own file behind a share, as it was when its copy was made. */
export interface OwnFile { path: string; size: number; mtime: number | null }
/** The copy this person saved: where, which version, and what was in it then. */
export interface Kept { path: string; version: number; sha256: string }
/** A room whose content should go: `drop` at once, otherwise only when nothing came of it (an app closed half way through). */
export interface Loose { at: number; drop?: true }
/** `seen`: the version looked at, by share. `asked`: when a request was first on screen. `folded`: groups that are shut. `told`: what the person said "Got it" to. */
interface Shapes { seen: number; asked: number; saved: number; kept: Kept; mine: OwnFile; loose: Loose; folded: number; told: number }

const isMap = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const good: { [K in Kind]: (v: unknown) => boolean } = {
  seen: (v) => typeof v === "number",
  asked: (v) => typeof v === "number",
  saved: (v) => typeof v === "number",
  kept: (v) => isMap(v) && typeof v.path === "string" && typeof v.version === "number" && typeof v.sha256 === "string",
  mine: (v) => isMap(v) && typeof v.path === "string" && typeof v.size === "number" && (v.mtime === null || typeof v.mtime === "number"),
  loose: (v) => isMap(v) && typeof v.at === "number",
  folded: (v) => typeof v === "number",
  told: (v) => typeof v === "number",
};

export interface Device {
  /** What is noted, once the changes made so far are in it. */
  read<K extends Kind>(kind: K): Promise<Record<string, Shapes[K]>>;
  /** Change one map. Changes to it wait for each other, so none is lost. */
  change<K extends Kind>(kind: K, edit: (now: Record<string, Shapes[K]>) => void): Promise<void>;
  /** Forget what Mini kept of this room on the device. Looking at a shared file leaves no copy of it behind. */
  forget(room: string): Promise<void>;
}

/** The notes for one workspace or project. Every read and write is refused by the host once the workspace has changed. */
export function deviceFor(workspace: string | undefined, scopeKey: string): Device {
  const key = (kind: Kind) => kind === "mine" ? MINE_PREFIX + scopeKey : kind === "kept" ? KEPT_PREFIX + scopeKey : `shelf:${kind}:${scopeKey}`;
  const queue = new Map<Kind, Promise<unknown>>();
  const read = async <K extends Kind>(kind: K): Promise<Record<string, Shapes[K]>> => {
    const saved = await mini.kv.get(key(kind), workspace);
    return Object.fromEntries(isMap(saved) ? Object.entries(saved).filter(([, v]) => good[kind](v)) : []) as Record<string, Shapes[K]>;
  };
  return {
    read: (kind) => (queue.get(kind) ?? Promise.resolve()).catch(() => {}).then(() => read(kind)),
    change(kind, edit) {
      const next = (queue.get(kind) ?? Promise.resolve()).catch(() => {}).then(async () => {
        const now = await read(kind), before = JSON.stringify(now);
        edit(now);
        if (JSON.stringify(now) !== before) await mini.kv.set(key(kind), now, workspace);
      });
      queue.set(kind, next);
      return next;
    },
    async forget(room) {
      // `t` holds what Mini fetched, `u` what it could not send.
      for (const prefix of [`collab/v1/t/${scopeKey}/${room}/`, `collab/v1/u/${scopeKey}/${room}`]) {
        const keys = await mini.kv.list(prefix, workspace);
        for (let i = 0; i < keys.length; i += 16) await Promise.all(keys.slice(i, i + 16).map((k) => mini.kv.delete(k, workspace)));
      }
    },
  };
}
