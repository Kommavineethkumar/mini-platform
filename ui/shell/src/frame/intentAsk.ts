// The send that waits for the person's choice of app: what the chooser (IntentDialog.tsx) shows, one at a time, later ones in turn.
import { signal } from "@preact/signals";
import type { IntentHandler } from "@mini/types";
import type { Offered } from "../state/intents";

/** The app picked, or the two or three ("Pick several"), in the order they were picked. */
export interface Choice { handlers: IntentHandler[]; always: boolean }
/** Several picked things sent at once (palette/groupSend.ts): their names, those that stay and why, and how an app would get them. */
export interface Several { names: readonly string[]; left: readonly string[]; how: (h: IntentHandler) => string }
export interface Ask {
  sequence: number;
  intent: string;
  data: Record<string, unknown>;
  /** Where it comes from, as the chooser says it ("From Notes"). */
  from: string;
  /** More than one thing goes. */
  several?: Several;
  /** In the order they are offered (`ranked`). */
  handlers: Offered[];
  /** How many of them lead for having been used here before. */
  known: number;
  /** The handler used last for this kind of thing, when it is still here: it leads, and says so. */
  last?: string;
  /** The person pressed "Send to…": Mini asks every time, so there is nothing to remember. */
  choose: boolean;
  /** What "Always use this for …" names (`choiceDoing`). */
  doing: string;
  /** Mini asks every time for this one, so there is no "Always use this" to turn on. */
  everyTime?: boolean;
  /** "Another project…" (frame/sendElsewhere.ts): asks for a place, then this window comes back with the apps of that one. */
  elsewhere?: () => void;
  /** The place whose apps these are, when it is not the one the person is in. */
  there?: string;
  /** The place is being chosen: this send keeps its turn, and its window is away meanwhile. */
  aside?: boolean;
  done: (choice: Choice | null) => void;
}

/** The chooser on screen. */
export const intentAsk = signal<Ask | null>(null);
const queue: Ask[] = [];
const MAX_QUEUED = 4;
let askSequence = 0;

export const queueFull = (): boolean => queue.length >= MAX_QUEUED;
export function showAsk(a: Omit<Ask, "sequence">): void {
  const request = { ...a, sequence: ++askSequence };
  if (!intentAsk.value) intentAsk.value = request;
  else queue.push(request);
}
export function nextAsk(): void { intentAsk.value = queue.shift() ?? null; }
