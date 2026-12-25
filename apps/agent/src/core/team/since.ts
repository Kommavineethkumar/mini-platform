// Which messages of an updated shared chat are new to this reader. The device keeps where they were: how many messages there were
// and a mark of the last one, never its words. Pure.
import { hash32 } from "../skillHints";
import type { SharedTurn } from "./shared";

export interface ReadTo { n: number; last: string; /** The version that was opened. */ v?: number; /** When. */ at?: number }

const markOf = (t: SharedTurn) => `${t.who}:${t.text.length}:${hash32(t.text)}`;

/** Where someone is who has read all of version `v`. */
export const readTo = (turns: readonly SharedTurn[], v?: number, at?: number): ReadTo => { const last = turns[turns.length - 1]; return { n: turns.length, last: last ? markOf(last) : "", ...(v === undefined ? {} : { v }), ...(at === undefined ? {} : { at }) }; };

/** The place of the first message that came after what was read. Undefined when there is none, or when that message is gone, so it can't be told. */
export function newFrom(turns: readonly SharedTurn[], was: ReadTo | undefined): number | undefined {
  if (!was?.last) return undefined;
  // It is most often where it was. The sharer may have left one out since, so any other place counts too, the nearest to it first.
  let at = -1;
  for (let i = 0; i < turns.length; i++) {
    const t = turns[i];
    if (t && markOf(t) === was.last && (at < 0 || Math.abs(i - was.n + 1) < Math.abs(at - was.n + 1))) at = i;
  }
  return at >= 0 && at + 1 < turns.length ? at + 1 : undefined;
}
