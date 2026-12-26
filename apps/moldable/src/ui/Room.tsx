// A part of a page that a press shows, takes away or replaces: the result under a script, the strip of first steps. It draws no box
// of its own, so it adds no gap while it is empty. What appears fades in, and what stands under it slides the distance it was pushed.
import type { ComponentChildren } from "preact";
import { useRef } from "preact/hooks";
import { useMakesRoom } from "@mini/kit";

/** `shows` names what is in it; "" is nothing. */
export function Room({ shows, children }: { shows: string; children?: ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null);
  useMakesRoom(ref, shows);
  return <div ref={ref} class="mo-room">{children}</div>;
}

/**
 * What the room under a script shows, by the state of its run, and whether this is one more run of the same. The first result comes
 * in; a run after it, with a result of the same kind, takes its place where it stands: a script that is run again and again must not
 * send what is under it up and down each time.
 */
export function useResultRoom(state: string): { shows: string; again: boolean } {
  const now = useRef({ state: "", shows: "", again: false });
  const was = now.current;
  if (state !== was.state) {
    const shows = state === "idle" ? "" : state === "running" && was.shows ? was.shows : state;
    now.current = { state, shows, again: shows !== "" && shows === was.shows };
  }
  return now.current;
}
