// Code that is fetched when it is first used, so the board opens without it: a side panel, presenting, an earlier version of the board,
// a dialog, writing an export. Nothing shows for the moment that takes, and after that it is there at once. When it cannot be loaded
// (Mini was updated while the board was open, or stopped answering) a plain line says so, with a way to try again.
import type { ComponentType } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Button, IconButton } from "@mini/kit";
import "./late.css";

export interface Late<T> {
  /** What came, once it has. */
  readonly now: T | undefined;
  /** Fetches it, once for everyone who asks at the same time. After a failure the next call tries again. */
  load(): Promise<T>;
}

const every: Late<unknown>[] = [];

export function late<T>(from: () => Promise<T>): Late<T> {
  let now: T | undefined, coming: Promise<T> | undefined;
  const part: Late<T> = {
    get now() { return now; },
    load() {
      if (now !== undefined) return Promise.resolve(now);
      if (!coming) coming = from().then((came) => { now = came; coming = undefined; return came; }, (e: unknown) => { coming = undefined; throw e; });
      return coming;
    },
  };
  every.push(part);
  return part;
}

/** Fetches everything that is left for later: a test that is about what a part does, not about its coming, starts with this. */
export const loadEvery = (): Promise<unknown> => Promise.all(every.map((part) => part.load()));

export interface LateState<T> { now: T | null; /** How many times in a row it could not be loaded. */ failed: number; again(): void }

/** `part`, fetched the first time `wanted` is true. */
export function useLate<T>(part: Late<T>, wanted: boolean): LateState<T> {
  const [, came] = useState(0);
  const [failed, setFailed] = useState(0);
  const [turn, setTurn] = useState(0);
  const waiting = wanted && part.now === undefined;
  useEffect(() => {
    if (!waiting) { setFailed(0); return; }
    let here = true;
    part.load().then(() => { if (here) { setFailed(0); came((n) => n + 1); } }, () => { if (here) setFailed((n) => n + 1); });
    return () => { here = false; };
  }, [part, waiting, turn]);
  return { now: part.now ?? null, failed: waiting ? failed : 0, again: () => setTurn((n) => n + 1) };
}

/** Said in place of what could not be loaded. `what` starts the sentence: "Presenting". */
export function LateNote({ what, failed, again, close }: { what: string; failed: number; again: () => void; close: () => void }) {
  return (
    <div class="late-note" role="alert" key={failed}>
      <span>{lateWords(what, failed)}</span>
      <Button size="sm" onClick={again}>Try again</Button>
      <IconButton icon="x" label="Close" onClick={close} />
    </div>
  );
}
export const lateWords = (what: string, failed: number): string => failed > 1 ? `${what} still could not be loaded. Your board is safe. Close Canvas and open it again.` : `${what} could not be loaded.`;

/** A component of `part`, drawn when it has come. `close` is how what holds it stops asking for it. */
export function lateView<P extends object>(what: string, from: () => Promise<ComponentType<P>>, close: (props: P) => void): ComponentType<P> {
  const part = late(from);
  return function LateView(props: P) {
    const { now: View, failed, again } = useLate(part, true);
    if (View) return <View {...props} />;
    return failed ? <LateNote what={what} failed={failed} again={again} close={() => close(props)} /> : null;
  };
}
