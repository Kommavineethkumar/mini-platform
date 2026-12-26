// The answer to a sum, a conversion, a date or a time typed in the command bar, what more there is to it (instant.ts), and the ones
// before it (state/calcHistory.ts). Worked out here from what is typed: nothing is asked of an app, a server or the web.
import { useEffect, useMemo, useRef } from "preact/hooks";
import { calculate, localZone, type CalcResult } from "../../state/calc";
import { clearAnswers, forgetAnswer, noteAnswer, numberBefore, pastAnswers, reloadAnswers, type PastAnswer } from "../../state/calcHistory";
import type { PaletteItem } from "../../state/rank";
import { toast } from "../../state/store";
import type { RowAction } from "../picker/Actions";
import type { PaletteGroup } from "./bar";
import { asksForAnswers, moreAnswers, moreRows, pastOf, pastRow, placeAnswers } from "./instant";

/** An answer that stood this long was read, so it is one of the recent ones. One typed past is not. */
const READ_MS = 1500;
/** The earlier ones on the card of a new answer. */
export const EARLIER = 3;
const NONE: PaletteItem[] = [];

/** What was asked, so that it can be asked again on its own: "* 2" is kept with the number it went on from. */
export const askedAs = (q: string, c: CalcResult): string => (c.kind === "math" || /\bans\b|^\s*=?\s*[+*×÷^]/i.test(q) ? c.detail : q);
/** A bare "5 km" may be the words of a search, and "now in Tokyo" is another answer the next time. */
const worthKeeping = (q: string, c: CalcResult): boolean => !(c.unit && !/\b(?:to|in|as|into)\b|->|=/i.test(q)) && !(c.kind === "tz" && !/\d|noon|midnight/i.test(q));

export function useInstant({ on, remembers, q, opening, fill, copy, say }: {
  on: boolean;
  /** Off while Mini is locked, and while somebody else may see the screen: nothing earlier is shown or kept. */
  remembers: boolean;
  q: string; opening: number; fill: (q: string) => void; copy: (text: string) => void; say: (text: string) => void;
}) {
  useMemo(reloadAnswers, [opening]);
  const past = remembers ? pastAnswers.value : [];
  // The number a sum goes on from is the one from before the typing began, or "* 2" would go on from its own answer.
  const base = useRef<{ opening: number; n?: number }>({ opening: -1 });
  if (!q.trim() || base.current.opening !== opening || asksForAnswers(q)) base.current = { opening, n: numberBefore(past, Date.now()) };
  const before = base.current.n;
  const calc = useMemo(() => (on ? calculate(q, { before }) : null), [on, q, before]);
  const more = useMemo(() => (calc ? moreAnswers(calc, { zone: localZone() }) : []), [calc]);
  const rows = useMemo(() => (calc && more.length ? moreRows(more, calc.kind) : NONE), [more]);
  const note = () => { if (calc && remembers) noteAnswer(askedAs(q, calc), calc); };
  useEffect(() => {
    if (!calc || !remembers || !worthKeeping(q, calc)) return;
    const t = setTimeout(note, READ_MS);
    return () => clearTimeout(t);
  }, [calc, remembers]);
  const asked = on && asksForAnswers(q) && past.length > 0;
  const listed = useMemo(() => (asked ? past.map(pastRow) : NONE), [asked, past]);
  const goOn = (text: string) => { fill(`${text} `); say(`Going on from ${text}.`); };
  return {
    calc, more, rows, asked, note,
    earlier: calc ? past.filter((a) => a.q !== askedAs(q, calc)).slice(0, EARLIER) : [],
    /** One of the earlier ones, put in the field again. */
    again: (a: PastAnswer) => fill(a.q),
    copy,
    run: (it: PaletteItem | undefined): boolean => { const a = pastOf(it); if (!a) return false; copy(a.copy); return true; },
    verb: (it: PaletteItem | undefined): string | null => (pastOf(it) ? "copy" : null),
    actions: (it: PaletteItem): RowAction[] => {
      const a = pastOf(it);
      if (a) return [
        { id: "past-with", title: "Copy with the question", icon: "copy", run: () => copy(`${a.q} = ${a.display}`) },
        { id: "past-again", title: "Put the question in the field", icon: "edit", run: () => fill(a.q) },
        ...(a.value !== undefined ? [{ id: "past-on", title: "Go on from this answer", icon: "plus", run: () => goOn(a.copy) }] : []),
        { id: "past-off", title: "Remove from your recent answers", icon: "x", run: () => { forgetAnswer(a); say(`Removed ${a.display}.`); } },
        { id: "past-clear", title: "Remove all recent answers", icon: "trash", danger: true, run: () => { clearAnswers(); fill(""); toast("Your recent answers are gone.", { icon: "check" }); } },
      ];
      if (it.kind !== "calc" || !calc) return [];
      const c = it.data as CalcResult, main = it.id === "calc";
      return [
        { id: "calc-with", title: "Copy with the question", icon: "copy", run: () => { note(); copy(main ? `${askedAs(q, calc)} = ${calc.display}` : `${askedAs(q, calc)} = ${calc.display} (${c.detail}: ${c.display})`); } },
        ...(calc.kind === "math" || calc.kind === "share" ? [{ id: "calc-on", title: "Go on from this answer", icon: "plus", run: () => { note(); goOn(c.copy); } }] : []),
        ...(past.length ? [{ id: "calc-past", title: "See your recent answers", icon: "history", run: () => fill("=") }] : []),
      ];
    },
    place: (groups: PaletteGroup[]): PaletteGroup[] => placeAnswers(groups, listed, q),
    any: listed.length > 0,
  };
}
export type Instant = ReturnType<typeof useInstant>;
