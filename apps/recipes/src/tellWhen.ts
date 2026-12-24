// When a routine tells the person about a run (its "When done"), and what a new one starts with. Pure.
import type { Routine, RunRecord } from "./core";

export type TellHow = Routine["notify"];
/** Only when it needs me: a run that finished says nothing. */
export const WHEN_NEEDED = "when-needed";
const HOWS: readonly TellHow[] = ["toast", "island", WHEN_NEEDED, "none"];
const known = (v: unknown): TellHow | undefined => HOWS.find((h) => h === v);

/**
 * What a new routine starts with. One that runs when something happens can run many times a day, so it speaks only when it
 * needs the person, unless Recipes' own setting was changed to something else than the usual pop-up.
 */
export function tellAtFirst(setting: unknown, onEvent: boolean): TellHow {
  const usual = known(setting) ?? "toast";
  return onEvent && usual === "toast" ? WHEN_NEEDED : usual;
}
/** The same, when one was asked for by name. */
export const tellAsked = (asked: unknown, setting: unknown, onEvent: boolean): TellHow => known(asked) ?? tellAtFirst(setting, onEvent);

/** A run left out because another has it: there is nothing for the person to do. */
export const RAN_ALREADY = "This window already ran, so it did not run again.";
export const CHAT_BUSY = "The chat is busy with another run, so this one was skipped.";

/** `finished`: it did what it was made for. `news`: it found what the person asked to hear about (a page that changed). */
export function tells(how: TellHow, run: Pick<RunRecord, "status" | "summary" | "event" | "via" | "quiet">, finished: boolean, news = false): boolean {
  // A failure is always told. The host does it for a scheduled run (its "Routine failed" card), so the rest is said here.
  if (how === "none") return !finished && run.status !== "skipped" && !!run.event;
  // It ran by itself, only looked, and had nothing to do: that is in its history, or one that looks every hour would say so every hour.
  if (run.quiet && finished && !news && (run.via !== "manual" || run.event)) return false;
  if (how !== WHEN_NEEDED) return true;
  return news || (!finished && !(run.status === "skipped" && (run.summary === RAN_ALREADY || run.summary === CHAT_BUSY)));
}

/** The choices in a routine's sheet. "In the history" says hardly less than "Only when it needs me", so it is there only where it was chosen. */
export const tellChoices = (now: TellHow, setting: unknown): { value: TellHow; label: string }[] => [
  { value: WHEN_NEEDED, label: "Only when it needs me" },
  { value: "toast", label: "Notify me every time" },
  { value: "island", label: "Notify me every time and add to the island" },
  ...(now === "none" || setting === "none" ? [{ value: "none" as const, label: "Keep it in the history" }] : []),
];
