// The parts of a form or a dialog that a press shows, takes away or replaces (docs/design/design-system/motion.md, useMakesRoom):
// the note under Only me, the fields a repeat asks for, the box to write a point in. Several can change at one press, and only
// the ones that are new come in; the rest slide to where they are now.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { useMakesRoom } from "@mini/kit";

const NOWHERE: RefObject<HTMLElement> = { current: null };
const NONE = ":not(*)";

/** The selectors of the parts that were not there before; one that matches nothing when none is new. */
export function newParts(before: readonly string[], now: Readonly<Record<string, string | false>>): string {
  return Object.entries(now).flatMap(([name, at]) => (at && !before.includes(name) ? [at] : [])).join(", ") || NONE;
}

/**
 * `parts`: each part by name, with the selector that finds it inside `ref`, or false while it is not there. A name that says what
 * the part holds ("which/one") makes it arrive again when that changes. Until a render with `ready` was drawn, parts are simply there.
 */
export function useParts(ref: RefObject<HTMLElement | null>, parts: Readonly<Record<string, string | false>>, ready = true): void {
  const names = Object.keys(parts).filter((name) => parts[name]), all = names.join("|");
  const drawn = useRef<{ names: string[]; ready: boolean }>({ names, ready: false });
  useMakesRoom(drawn.current.ready ? ref : NOWHERE, all, newParts(drawn.current.names, parts));
  useLayoutEffect(() => { drawn.current = { names, ready }; }, [all, ready]);
}
