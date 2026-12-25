// What this device remembers about shared chats, in the Agent's own storage: which of the person's own chats is behind each one
// they shared, which messages they left out, and which copies still have to be cleared away. None of it goes into a shared room.
import { copyRoom } from "./shared";
import type { ReadTo } from "./since";

export interface DeviceKv {
  get(key: string, workspace?: string): Promise<unknown>;
  set(key: string, value: unknown, workspace?: string): Promise<unknown>;
  delete(key: string, workspace?: string): Promise<unknown>;
  list(prefix: string, workspace?: string): Promise<string[]>;
}

/** The person's own chat behind a share: the messages that went, and those they chose to keep. */
export interface Mine { chat: string; sent: string[]; kept: string[]; /** Teammates may see when its agent is working. */ tells?: true }
/** A room whose words should go: `drop` at once, otherwise only when nothing came of it (an app closed half way through). */
export interface Loose { at: number; drop?: true }
/** What a question to the team was asked for: the chat, the agent's step that waits, and which part of it, when it asked several things. */
export interface Asked { chat: string; step: string; part?: string; /** Who was told of it, by name. */ told?: string[]; /** The answer the person used last. */ used?: string; /** Closed then, with answers, and nobody told yet how it ended. */ over?: number }
interface Shapes { mine: Mine; loose: Loose; seen: number; /** The version of a chat that was put away on the page a new chat starts on. */ away: number; /** How far the person read in each. */ read: ReadTo; asks: Asked }
type Kind = keyof Shapes;

const isMap = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isIds = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === "string");
const good: { [K in Kind]: (v: unknown) => boolean } = {
  mine: (v) => isMap(v) && typeof v.chat === "string" && isIds(v.sent) && isIds(v.kept) && (v.tells === undefined || v.tells === true),
  loose: (v) => isMap(v) && typeof v.at === "number",
  seen: (v) => typeof v === "number",
  away: (v) => typeof v === "number",
  read: (v) => isMap(v) && typeof v.n === "number" && typeof v.last === "string",
  asks: (v) => isMap(v) && typeof v.chat === "string" && typeof v.step === "string" && (v.part === undefined || typeof v.part === "string") && (v.told === undefined || isIds(v.told)) && (v.used === undefined || typeof v.used === "string") && (v.over === undefined || typeof v.over === "number"),
};

export interface Device {
  read<K extends Kind>(kind: K): Promise<Record<string, Shapes[K]>>;
  /** Change one map. Changes to it wait for each other, so none is lost. */
  change<K extends Kind>(kind: K, edit: (now: Record<string, Shapes[K]>) => void): Promise<void>;
  /** Forget what Mini kept of this room on the device. Reading a shared chat leaves no copy of it behind. */
  forget(room: string): Promise<void>;
  /** The same for copies an earlier visit left, when Mini closed before they were gone. */
  forgetOld(): Promise<void>;
}

/** Mini may still be putting down what it fetched when a room is closed, so what it kept is looked for again after this long. */
const AGAIN_MS = [250, 1000, 4000];

/** The notes for one workspace or project. */
export function deviceFor(kv: DeviceKv, workspace: string | undefined, scopeKey: string): Device {
  const key = (kind: Kind) => `teamchats/${kind}/${scopeKey}`;
  const queue = new Map<Kind, Promise<unknown>>();
  const read = async <K extends Kind>(kind: K): Promise<Record<string, Shapes[K]>> => {
    const saved = await kv.get(key(kind), workspace);
    return Object.fromEntries(isMap(saved) ? Object.entries(saved).filter(([, v]) => good[kind](v)) : []) as Record<string, Shapes[K]>;
  };
  const drop = async (prefix: string) => {
    const keys = await kv.list(prefix, workspace);
    for (let i = 0; i < keys.length; i += 16) await Promise.all(keys.slice(i, i + 16).map((k) => kv.delete(k, workspace)));
  };
  return {
    read,
    change(kind, edit) {
      const next = (queue.get(kind) ?? Promise.resolve()).catch(() => {}).then(async () => {
        const now = await read(kind), before = JSON.stringify(now);
        edit(now);
        if (JSON.stringify(now) !== before) await kv.set(key(kind), now, workspace);
      });
      queue.set(kind, next);
      return next;
    },
    async forget(room) {
      // `t` holds what Mini fetched, `u` what it could not send.
      const fetched = `collab/v1/t/${scopeKey}/${room}/`;
      for (const prefix of [fetched, `collab/v1/u/${scopeKey}/${room}`]) await drop(prefix);
      for (const ms of AGAIN_MS) setTimeout(() => void drop(fetched).catch(() => {}), ms);
    },
    forgetOld: () => drop(`collab/v1/t/${scopeKey}/${copyRoom("")}`),
  };
}
