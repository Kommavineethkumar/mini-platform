// How Spending moves (docs/design/design-system/motion.md): amounts that a press changed roll, and what a press put on screen settles.
// Its rows follow the kit's useListMotion. Nothing here moves by itself or while someone types.
import { personActed, RollingTally, SETTLE_SM, settle } from "@mini/kit";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { type Money, spokenMoney } from "./viewMoney";

/** The words of a sentence that hold a digit: an amount stays whole, with its sign and the spaces some languages write in it. */
const FIGURE = /([^ ]*\d[^ ]*)/;
/** A sentence whose amounts roll when a press changed them. At rest it is the plain sentence, and a number being typed never rolls. */
export const Figures = ({ text }: { text: string }) => <>{text.split(FIGURE).map((part, i) => (i % 2 ? <RollingTally key={i} class="figure" value={part} /> : part))}</>;

/** An amount that may be below zero, with its sign in words for a screen reader. `about`: words only it is told. */
export const Sum = ({ money, minor, decimals, about = "" }: { money: Money; minor: number; decimals?: number; about?: string }) => {
  const shown = <RollingTally key={decimals} value={decimals === undefined ? money.say(minor) : money.column(minor, decimals)} />;
  return minor < 0 ? <><span aria-hidden="true">{shown}</span><span class="sr-only">{`${spokenMoney(money, minor)}${about}`}</span></> : <>{shown}{about && <span class="sr-only">{about}</span>}</>;
};

/** True in the render where `value` is not what the last one drew. */
export function useChanged(value: unknown): boolean {
  const last = useRef(value);
  useLayoutEffect(() => { last.current = value; });
  return last.current !== value;
}

interface Shown { /** The first-run note, the month or search. */ mode: string; month: string; filter: string }
/** What a press replaced settles, and only that: the whole under the entry line, the month under its name, or the entries beside their categories. */
export function useSettled(now: Shown, whole: RefObject<HTMLElement | null>, month: RefObject<HTMLElement | null>, entries: RefObject<HTMLElement | null>): void {
  const last = useRef(now);
  useLayoutEffect(() => {
    const was = last.current;
    last.current = now;
    if (!was.mode || !personActed()) return;
    const el = (was.mode !== now.mode ? whole : was.month !== now.month ? month : was.filter !== now.filter ? entries : null)?.current;
    if (el) settle(el, SETTLE_SM);
  }, [now.mode, now.month, now.filter]);
}
