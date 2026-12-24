/**
 * Actions an app answers from its screen (`handler: "ui"`): in Mini the shell opens that screen, hidden if need be, and asks it
 * there (ui/shell/src/frame/uiInvoke.ts). Here the app's own function answers, on what its screen would have around it.
 * An action that is not listed says what the host says when no screen answers, so a job never passes on a pretended success.
 */
import { join } from "node:path";
import { CollabConflictError } from "@mini/sdk";
import type { Actor } from "@mini/types";
import { APPS } from "./world";

export type Kv = Map<string, unknown>;
const ME = { id: "me", name: "You" };
type View = (kv: Kv, input: unknown, actor: Actor) => Promise<unknown>;

/** The last version given out in a store: every write has a new one, as in a room. */
const versions = new WeakMap<Kv, number>();
/** A collaboration room as Schedule's screen holds it, kept where Schedule's worker reads it. A write that names a version (`ifSeq`) is refused when another one is there. */
function room(kv: Kv, prefix: string) {
  type Entry = { value: unknown; by: string; seq: number; at: number };
  type Given = { ifSeq?: number };
  const at = (id: string) => `${prefix}/e/${id}`, seqOf = (id: string) => (kv.get(at(id)) as Entry | undefined)?.seq ?? 0;
  const next = () => { const n = (versions.get(kv) ?? 0) + 1; versions.set(kv, n); return n; };
  const check = (id: string, o?: Given) => { if (o?.ifSeq !== undefined && o.ifSeq !== seqOf(id)) throw new CollabConflictError(get(id) as never); };
  const set = (id: string, value: unknown) => { const seq = next(); kv.set(at(id), JSON.parse(JSON.stringify({ value, by: "me", seq, at: Date.now() }))); return seq; };
  const get = (id: string) => { const v = kv.get(at(id)) as Entry | undefined; return v && { id, pending: false, ...v }; };
  return {
    get, entries: () => [...kv.keys()].filter((k) => k.startsWith(`${prefix}/e/`)).map((k) => get(k.slice(prefix.length + 3))!),
    update: async (id: string, value: unknown, o?: Given) => { check(id, o); return { id, seq: set(id, value), pending: false }; },
    remove: async (id: string, o?: Given) => { check(id, o); kv.delete(at(id)); return { seq: next(), pending: false }; },
    batch: async (ops: ({ op: "set" | "del"; id: string; value?: unknown } & Given)[], o?: { onApplied?: (i: number, seq: number) => void }) => {
      for (const op of ops) check(op.id, op);
      ops.forEach((op, i) => { if (op.op === "del") kv.delete(at(op.id)); o?.onApplied?.(i, op.op === "del" ? next() : set(op.id, op.value)); });
    },
  };
}

const schedule = async (file: string) => (await import(/* @vite-ignore */ join(APPS, "schedule/src", file))) as Record<string, any>;

export const VIEWS: Record<string, View> = {
  "schedule.event.create.v1": async (kv, input, actor) => {
    const [asked, { ONLY_ME_ROOM }] = await Promise.all([schedule("askedEvent.ts"), schedule("widgets.ts")]);
    const message = asked.aboutRefused(input, actor) ?? asked.fromRefused(input, actor);
    if (message) return { created: false, message };
    const made = await asked.createAsked(input, {
      me: ME, now: Date.now(), remindersOn: true, newId: () => crypto.randomUUID(), inScope: () => true, roomFor: () => room(kv, ONLY_ME_ROOM),
      plan: { hasPrivate: true, privateReadOnly: false, scopeKind: "workspace", roomReadOnly: false },
    });
    // As apps/schedule/src/main.tsx: an assistant is told how to take it off again.
    return actor.kind === "agent" ? (await schedule("askedChange.ts")).addedWayBack(made, before(kv)) : made;
  },
  "schedule.event.undo.v1": async (kv, input, actor) => {
    const app = actor.kind === "app" ? actor.appId ?? null : null, own = room(kv, await onlyMe());
    return (await (await schedule("askedChange.ts")).putBackAsked(input, app, own, before(kv))) ?? { removed: false, message: "That event is not there to take back." };
  },
  "schedule.day.save.v1": async (kv, input) => {
    const [{ saveDay }, { expandEvents }] = await Promise.all([schedule("daySave.ts"), schedule("model.ts")]), own = room(kv, await onlyMe());
    const stored = own.entries().map((e) => ({ id: e.id, private: true, readOnly: false, value: e.value }));
    const { answer, written } = await saveDay(input, { me: ME, now: Date.now(), room: own, project: "", remindersOn: true, newId: () => crypto.randomUUID(), taking: (range: unknown) => expandEvents(stored, range) });
    return written.length ? { ...answer, ...await (await schedule("askedChange.ts")).planWayBack(written, before(kv)) } : answer;
  },
  "schedule.event.change.v1": async (kv, input, actor) => (await schedule("askedChange.ts")).changeAsked(input, { app: asking(actor), reads: actor.kind === "user" }, room(kv, await onlyMe()), before(kv), Date.now()),
  "schedule.event.remove.v1": async (kv, input, actor) => (await schedule("askedChange.ts")).removeAsked(input, asking(actor), room(kv, await onlyMe()), before(kv)),
};

const onlyMe = async (): Promise<string> => (await schedule("widgets.ts")).ONLY_ME_ROOM;
/** The app that asks for itself; null for the person and for the agent at work for them. */
const asking = (actor: Actor): string | null => (actor.kind === "app" ? actor.appId ?? "" : null);
/** How events were before an ask changed them, for the way back. */
const before = (kv: Kv) => ({ read: async () => (kv.get("schedule.asked.before.v1") ?? []) as unknown[], write: async (all: unknown[]) => { kv.set("schedule.asked.before.v1", all); } });
