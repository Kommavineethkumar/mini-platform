// The document actions in the worker, for whoever calls them past the chat's own loop: an agent outside Mini, the command line,
// a routine, and Notes' own button. The loop carries the first two out itself (loop.ts `execDocument`).
import type { ActionInfo, KvStore } from "../types";
import {
  type Again, NOTE_GET, NOTE_UPDATE, prepareDocument, type Reader, readRecord, refreshed, refreshedWords, saveRecord, writtenWords,
} from "./index";
import { isLinkedRead, type Where } from "./places";
import type { Trouble } from "./work";

const NOTES_APP = "dev.mini.notes";
export interface Caller { kind?: string; appId?: string }
export interface DocumentHost {
  store: KvStore;
  actor?: Caller;
  /** The run the call belongs to. */
  task?: string;
  actions(): Promise<ActionInfo[]>;
  /** A call as whoever asked: their rules and questions apply. */
  invoke(action: string, input: unknown): Promise<unknown>;
  /** A read as the person's agent, under the agent's rules, that asks nobody. */
  readAsAgent(action: string, input: unknown): Promise<unknown>;
  now: number;
  tz: number;
  where?: Where;
}

const fail = (message: string, code = "invalid_input") => Object.assign(new Error(message), { code });
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const why = (e: unknown): string => String((e as Error)?.message ?? e).replace(/^Error:\s*/, "").slice(0, 300) || "It could not be read.";

const reader = async (h: DocumentHost, call: (action: string, input: unknown) => Promise<unknown>, attended = false): Promise<Reader> => ({
  actions: await h.actions(), now: h.now, tz: h.tz, ...(h.where ? { where: h.where } : {}),
  read: async (a, input) => {
    const takes = attended && !!rec(rec(a.input).properties).unattended;
    // For the person, a call goes out as from this app, and an app never tells another what its things are called. The Agent may ask.
    const by = h.actor?.kind === "user" && isLinkedRead(a.id) ? h.readAsAgent : call;
    try { return { output: await by(a.id, takes ? { ...input, unattended: false } : input) }; } catch (e) { return { why: why(e) }; }
  },
});

export async function serveWrite(h: DocumentHost, input: unknown): Promise<{ id: string; said: string }> {
  // Another app would get to read whatever the Agent may, by way of a note. A person or an agent reads by their own rules.
  if (h.actor?.kind === "app") throw fail("Only the person or an agent writes a document from facts.", "forbidden");
  const before = await readRecord(h.store, rec(input).id);
  const made = await prepareDocument(input, await reader(h, h.invoke), { said: "", ...(before ? { before } : {}) });
  if ("error" in made) throw fail(made.error);
  const note = rec(await h.invoke(made.save.action, made.save.input)).id;
  if (typeof note !== "string") throw fail("Notes did not say which note it saved.", "internal");
  await saveRecord(h.store, made.record(note));
  return { id: note, said: writtenWords(note, made) };
}

const UNKNOWN = "Mini has no record of where the facts of that note come from.";

export async function serveRefresh(h: DocumentHost, input: unknown): Promise<{ id: string; changed: Again["changed"]; kept: string[]; notRead: Trouble[]; said: string }> {
  const record = await readRecord(h.store, rec(input).id);
  if (!record) throw fail(UNKNOWN, "not_found");
  const note = rec(rec(await h.invoke(NOTE_GET, { id: record.note })).note);
  if (typeof note.text !== "string") throw fail("That note could not be read.", "not_found");
  const { next, record: after, troubles } = await refreshed(record, note.text, await reader(h, h.actor?.kind === "app" ? h.readAsAgent : h.invoke));
  if (next.text !== note.text) await h.invoke(NOTE_UPDATE, { id: record.note, text: next.text, ...(typeof note.updatedAt === "number" ? { expectedUpdatedAt: note.updatedAt } : {}) });
  await saveRecord(h.store, after);
  return { id: record.note, changed: next.changed, kept: next.kept, notRead: troubles, said: refreshedWords({ changed: next.changed, kept: next.kept, troubles, facts: after.facts.length }) };
}

export interface NoteFacts { known: boolean; at?: number; count?: number; text?: string; changed?: Again["changed"]; kept?: string[]; notRead?: Trouble[] }
/**
 * For the note that is open in Notes, on the person's press: is it such a document, and its text with the facts read again. Notes
 * puts the text in itself, so what is typed and not saved yet is in it and Undo works as for any edit. Only Notes' own call with
 * no run behind it, or the person: the text holds what other apps answered.
 */
export async function serveFacts(h: DocumentHost, input: unknown): Promise<NoteFacts> {
  if (h.task || !(h.actor?.kind === "user" || (h.actor?.kind === "app" && h.actor.appId === NOTES_APP))) throw fail("Only Notes asks this, for the note that is open.", "forbidden");
  const { id, text } = rec(input), record = await readRecord(h.store, id);
  if (!record) return { known: false };
  if (typeof text !== "string") return { known: true, at: record.at, count: record.facts.length };
  const { next, record: after, troubles } = await refreshed(record, text, await reader(h, h.readAsAgent, record.asked === true));
  await saveRecord(h.store, after);
  return { known: true, at: after.at, count: after.facts.length, text: next.text, changed: next.changed, kept: next.kept, notRead: troubles };
}
