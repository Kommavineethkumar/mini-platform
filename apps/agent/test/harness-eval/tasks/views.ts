/**
 * Actions an app answers from its screen (`handler: "ui"`): in Mini the shell opens that screen, hidden if need be, and asks it
 * there (ui/shell/src/frame/uiInvoke.ts). Here the app's own function answers, on what its screen would have around it.
 * An action that is not listed says what the host says when no screen answers, so a job never passes on a pretended success.
 */
import { join } from "node:path";
import type { Actor } from "@mini/types";
import { APPS } from "./world";

export type Kv = Map<string, unknown>;
type View = (kv: Kv, input: unknown, actor: Actor) => Promise<unknown>;

/** A collaboration room as Schedule's screen holds it, kept where Schedule's worker reads it. */
function room(kv: Kv, prefix: string) {
  type Entry = { value: unknown; by: string; seq: number; at: number };
  let seq = kv.size;
  return {
    entries: () => [...kv].filter(([k]) => k.startsWith(`${prefix}/e/`)).map(([k, v]) => ({ id: k.slice(prefix.length + 3), pending: false, ...(v as Entry) })),
    update: async (id: string, value: unknown) => { kv.set(`${prefix}/e/${id}`, JSON.parse(JSON.stringify({ value, by: "me", seq: ++seq, at: Date.now() }))); return { seq, pending: false }; },
    remove: async (id: string) => { kv.delete(`${prefix}/e/${id}`); return { seq: ++seq, pending: false }; },
  };
}

const schedule = async (file: string) => (await import(/* @vite-ignore */ join(APPS, "schedule/src", file))) as Record<string, any>;

export const VIEWS: Record<string, View> = {
  "schedule.event.create.v1": async (kv, input, actor) => {
    const [asked, { ONLY_ME_ROOM }] = await Promise.all([schedule("askedEvent.ts"), schedule("widgets.ts")]);
    const message = asked.aboutRefused(input, actor) ?? asked.fromRefused(input, actor);
    if (message) return { created: false, message };
    return asked.createAsked(input, {
      me: { id: "me", name: "You" }, now: Date.now(), remindersOn: true, newId: () => crypto.randomUUID(), inScope: () => true, roomFor: () => room(kv, ONLY_ME_ROOM),
      plan: { hasPrivate: true, privateReadOnly: false, scopeKind: "workspace", roomReadOnly: false },
    });
  },
  "schedule.event.change.v1": async (kv, input, actor) => (await schedule("askedChange.ts")).changeAsked(input, { app: asking(actor), reads: actor.kind === "user" }, room(kv, await onlyMe()), before(kv), Date.now()),
  "schedule.event.remove.v1": async (kv, input, actor) => (await schedule("askedChange.ts")).removeAsked(input, asking(actor), room(kv, await onlyMe()), before(kv)),
};

const onlyMe = async (): Promise<string> => (await schedule("widgets.ts")).ONLY_ME_ROOM;
/** The app that asks for itself; null for the person and for the agent at work for them. */
const asking = (actor: Actor): string | null => (actor.kind === "app" ? actor.appId ?? "" : null);
/** How events were before an ask changed them, for the way back. */
const before = (kv: Kv) => ({ read: async () => (kv.get("schedule.asked.before.v1") ?? []) as unknown[], write: async (all: unknown[]) => { kv.set("schedule.asked.before.v1", all); } });
