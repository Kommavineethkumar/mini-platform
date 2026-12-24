// "Pick several" in the "Send to…" chooser: one thing to two or three apps. The order they are handed it, and the one notice that names them.
import type { IntentHandler } from "@mini/types";

/** The most apps one send goes to: more would be a list to manage, not a send. */
export const MOST_PLACES = 3;

/** What only does something first, then what opens a view, so the last view is the one in front; each as they were picked. */
export const inTurn = (handlers: readonly IntentHandler[]): IntentHandler[] => [...handlers.filter((h) => h.kind === "action"), ...handlers.filter((h) => h.kind === "view")];

/** `id` picked, or no longer. One more than fits changes nothing. */
export const togglePlace = (picked: readonly string[], id: string): string[] =>
  picked.includes(id) ? picked.filter((p) => p !== id) : picked.length < MOST_PLACES ? [...picked, id] : [...picked];

const names = (list: readonly string[]) => (list.length < 2 ? list[0] ?? "" : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`);

export interface Handed { name: string; status: "ok" | "pending" | "failed" }
/** The notice: every app by name, and what became of the ones that did not take it at once. */
export function handedWords(all: readonly Handed[]): { text: string; ok: boolean } {
  const of = (s: Handed["status"]) => all.filter((h) => h.status === s).map((h) => h.name);
  const sent = of("ok"), waiting = of("pending"), failed = of("failed");
  const said = [
    sent.length ? `Sent to ${names(sent)}.` : "",
    waiting.length ? `${names(waiting)} ${waiting.length > 1 ? "are" : "is"} waiting for your approval in Requests.` : "",
    failed.length ? `${names(failed)} could not take it.` : "",
  ];
  return { text: said.filter(Boolean).join(" "), ok: !waiting.length && !failed.length };
}
