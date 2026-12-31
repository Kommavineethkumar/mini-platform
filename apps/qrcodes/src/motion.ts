// What moves in QR codes, on the kit's blocks (docs/design/design-system/motion.md). All of it answers a press: while someone types, the
// code is simply drawn anew, and what the Agent or another window saved is simply there. The saved codes follow the kit's useListMotion.
import { personActed, SETTLE_SM, settle, useMakesRoom } from "@mini/kit";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/** What the form holds: the saved code in it ("" is a new one), what the code is for, whether it asks for a password, and whether a code shows. */
interface Holds { of: string; kind: string; password: boolean; /** An event that takes all day asks for no times. */ allDay: boolean; code: boolean }

/** The fields a choice asks for drop in under it, a saved code settles into the form as one, and what is under the form follows its height. */
export function useMaker(box: RefObject<HTMLElement | null>, now: Holds): void {
  const last = useRef(now), was = last.current;
  const came = was.of !== now.of ? ":not(*)"
    : was.kind !== now.kind ? ":scope > .qr-form > :not(:first-child)"
    : was.password !== now.password && now.password ? ":scope > .qr-form > :last-child"
    : was.code !== now.code ? ":scope > .qr-out > *" : ":not(*)";
  useMakesRoom(box, JSON.stringify(now), came);
  useLayoutEffect(() => {
    if (was.of !== now.of && box.current && personActed()) settle(box.current, SETTLE_SM);
    last.current = now;
  });
}
