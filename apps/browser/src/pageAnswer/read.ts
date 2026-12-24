// What a page says to one ask: read off it when that is certain, else asked of the person's model, when they said yes to that.
import { dayOf } from "../core/backgroundLimits";
import { MEMORY_CHARS, type Reading } from "../watch/core/types";
import { answerFrom, questionFor, roundsOf, SYSTEM } from "./core/ask";
import { everyLine, findPlain } from "./core/find";
import type { PageAnswer } from "./core/types";

export interface Reader {
  /** A model is set up and the person agreed that the page's text goes to it. */
  may(): Promise<boolean>;
  ask(system: string, text: string): Promise<unknown>;
  /** Times it may still be asked. */
  left: number;
}
export type ReadResult = { answer: PageAnswer; asks: number } | { problem: "no_model" | "model_failed" | "enough"; asks: number };

/** All of a page in one list, its menus and its foot after its own lines: where the hours and the phone number stand. */
export const whole = (r: Reading): Reading => ({ ...r, lines: everyLine(r), extra: [] });
/** As much of it as is remembered between two looks. */
export function kept(r: Reading): Reading {
  let left = MEMORY_CHARS, n = 0;
  while (n < r.lines.length && left >= (r.lines[n]?.length ?? 0) + 1) left -= (r.lines[n++]?.length ?? 0) + 1;
  return n === r.lines.length ? r : { ...r, lines: r.lines.slice(0, n) };
}

const LOADING = /^(?:loading|please wait|one moment|wird geladen|bitte warten|chargement|cargando|caricamento|carregando|laden)\b.{0,24}$/i;
/** A line of the page says that it is still being filled in. */
export const stillLoading = (r: Reading): boolean => everyLine(r).some((l) => l.length <= 40 && LOADING.test(l));
/** Whether a page whose text holds still can be read for this ask. */
export const enoughFor = (ask: string) => (r: Reading): boolean => !stillLoading(r) || findPlain(ask, r)?.says === "found";

/** `page` is a `whole` one. */
export async function readFor(ask: string, page: Reading, reader: Reader, last?: PageAnswer): Promise<ReadResult> {
  const own = findPlain(ask, page);
  if (own) return { answer: own, asks: 0 };
  if (!(await reader.may())) return { problem: "no_model", asks: 0 };
  const rounds = roundsOf(ask, page.lines);
  let asks = 0, sent = 0;
  for (const round of rounds) {
    if (asks >= reader.left) return { problem: "enough", asks };
    asks++;
    let raw: unknown;
    try { raw = await reader.ask(SYSTEM, questionFor(ask, page.title, page.lines, round, dayOf(Date.now()), last)); } catch { return { problem: "model_failed", asks }; }
    sent += round.length;
    const answer = answerFrom(raw, page.lines, round);
    // Only when these lines do not say it is the rest of a long page worth asking about.
    if (answer.says !== "none") return { answer, asks };
  }
  if (stillLoading(page)) return { answer: { says: "unsure", parts: [], by: "model", late: true }, asks };
  return { answer: { says: "none", parts: [], by: "model", ...(sent < page.lines.length ? { partly: true as const } : {}) }, asks };
}
