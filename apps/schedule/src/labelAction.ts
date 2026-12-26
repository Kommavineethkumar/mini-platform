// The person's labels (labels.ts) for an assistant: which label an event has, putting one on and taking it off (schedule.event.label.v1).
// A label is written beside the events, on this device, so it goes on any event the asker may read: also one that repeats, or a team's
// event that this person cannot change, and nobody hears of it.
//
// Who is told: the person, and an assistant at work for them. Not another app, which would learn what the person thinks of a meeting,
// and a recipe or a run nobody is in only when they may read what only the person can see. A list that names a label on a shared event
// says `private: true`, as one with Only me events does, so that a chat which holds it is kept out of shared places.
import { isAssistant, type Asker } from "./about";
import { byRecipes, recipesReadPrivate } from "./agentEvents";
import type { WayBack } from "./askedChange";
import { isPerson } from "./askedEvent";
import { LABELS_KEY, addLabel, labelNamed, labelOf, nameOf, nameProblem, nextColor, readLabels, setLabel, writeLabels, type Kept } from "./labels";

export const LABEL_ACTION = "schedule.event.label.v1";
interface Asking { actor?: Asker | undefined; task?: string | undefined; settings?: unknown }
export const mayTellLabels = (ctx: Asking, input?: unknown): boolean =>
  byRecipes(ctx, input) ? recipesReadPrivate(ctx.settings) : isPerson(ctx.actor, ctx.task) || isAssistant(ctx.actor, ctx.task);

export interface LabelAsk { id?: string; label?: string; create?: boolean; expected?: string; unattended?: boolean }
/** `changed: false` always has a `message` in plain words. `label` is what the event has now, empty for none. */
export interface LabelAnswer { changed: boolean; id?: string; title?: string; label?: string; undo?: WayBack | { action: string; input: LabelAsk; title: string }; message?: string }
export interface LabelStore { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<unknown> }

const named = (k: Kept): string => (k.labels.length ? `The labels are: ${k.labels.map((l) => l.name).join(", ")}.` : "There are no labels yet.");
/** Which label a name means, made when it is asked for; or why not. */
function wanted(k: Kept, name: string, create: boolean, id: string): { kept: Kept; label: string | null; said: string } | { message: string } {
  if (!name.trim()) return { kept: k, label: null, said: "" };
  const there = labelNamed(k, name);
  if (there) return { kept: k, label: there.id, said: there.name };
  if (!create) return { message: `There is no label called ${nameOf(name)}. ${named(k)}` };
  const problem = nameProblem(k, name);
  if (problem) return { message: problem };
  try { return { kept: addLabel(k, { id, name, color: nextColor(k) }), label: id, said: nameOf(name) }; } catch (e) { return { message: (e as Error).message }; }
}

/** Puts a label on an event, `events` being all the entries it is kept as (one for each weekday). The one who calls has checked that the asker may read it. */
export async function labelAsked(input: LabelAsk, of: { id: string; title: string; events: readonly string[] }, store: LabelStore, newId: string): Promise<LabelAnswer> {
  if (typeof input.label !== "string") return { changed: false, message: "Give the label by its name, or an empty one to take it off." };
  const stored = (await store.get(LABELS_KEY)) ?? undefined, was = readLabels(stored), before = labelOf(was, of.id)?.name ?? "";
  if (typeof input.expected === "string" && input.expected !== before) return { changed: false, label: before, message: "The label was changed since, so it was left as it is." };
  const to = wanted(was, input.label, input.create === true, newId);
  if ("message" in to) return { changed: false, label: before, message: to.message };
  if (to.said === before) return { changed: false, id: of.id, title: of.title, label: before, message: before ? `It has the label ${before} already.` : "It has no label." };
  await store.set(LABELS_KEY, writeLabels(setLabel(to.kept, of.events, to.label), stored));
  return { changed: true, id: of.id, title: of.title, label: to.said, undo: { action: LABEL_ACTION, input: { id: of.id, label: before, expected: to.said }, title: before ? `Put the label ${before} back` : "Take the label off" } };
}

/** For an event that was just added: the label it was asked with, or in `message` why it has none. The event stands either way. */
export async function labelMade<T extends { created: boolean; id?: string; message?: string }>(made: T, label: unknown, store: LabelStore, newId: string): Promise<T & { label?: string }> {
  if (!made.created || !made.id || typeof label !== "string" || !label.trim()) return made;
  const got = await labelAsked({ label }, { id: made.id, title: "", events: [made.id] }, store, newId).catch((): LabelAnswer => ({ changed: false, message: "Its label could not be kept." }));
  return got.changed && got.label ? { ...made, label: got.label } : { ...made, message: [made.message ?? "Added.", `It has no label. ${got.message ?? ""}`.trim()].join(" ") };
}
/** The names of the labels by event, for a list. */
export const labelNames = (stored: unknown): ((event: string) => string | undefined) => { const k = readLabels(stored); return (event) => labelOf(k, event)?.name; };
