// A part of an app that most openings never show (a session, a dialog, a sheet), read when it is first shown instead of with
// the app's first screen. The app opens with less code; the part is in the app's own package, so it is there in an instant.
//
//   export const Session = laterPart(() => import("./Session").then((m) => m.Session), { soon: true });
//   // Tests draw a screen and look at once. Left out of the build.
//   if (import.meta.env.MODE === "test") await partsReady(Session);
//
// Put the parts of an app in one file (`later.ts`), and import it where the part itself was imported: the app's stylesheet
// keeps its order that way. A part that anything else on the first screen still imports plainly is read at the start anyway.
import type { ComponentChildren, ComponentType } from "preact";
import { useLayoutEffect, useState } from "preact/hooks";
import { Button } from "./components";

export type LaterPart<P extends object> = ComponentType<P> & {
  /** Reads the part now, so that showing it draws it in the same turn. Refused when it cannot be read; the next call tries again. */
  ready(): Promise<void>;
};

export interface LaterPartOptions {
  /** Read it once the app is open and has nothing to do: for what the person most likely presses next. */
  soon?: boolean;
  /** Drawn until the part is here. Nothing by default: it is a few milliseconds away. */
  waiting?: ComponentChildren;
}

/** How long a `soon` part waits after the app's code has run: past the first screen and its data. */
export const SOON_MS = 1200;

/** After that wait, and once the page is idle where the browser can say so (WebKit cannot). */
function whenQuiet(fn: () => void): void {
  setTimeout(() => { if (typeof requestIdleCallback === "function") requestIdleCallback(fn, { timeout: SOON_MS }); else fn(); }, SOON_MS);
}

/** `load` as a component that is read when it is first drawn. Where it cannot be read it says so, with a button to try again. */
export function laterPart<P extends object>(load: () => Promise<ComponentType<P>>, { soon, waiting = null }: LaterPartOptions = {}): LaterPart<P> {
  let Part: ComponentType<P> | undefined, reading: Promise<void> | undefined;
  const ready = (): Promise<void> => (reading ??= load().then((c) => { Part = c; }, (e) => { reading = undefined; throw e; }));
  function Later(props: P) {
    const [failed, fail] = useState(false), [, draw] = useState(0);
    useLayoutEffect(() => {
      if (Part || failed) return;
      let here = true;
      ready().then(() => { if (here) draw((n) => n + 1); }, () => { if (here) fail(true); });
      return () => { here = false; };
    }, [failed]);
    // Once here it is drawn the same way every time, so what is typed in it is never lost to a later draw.
    if (Part) return <Part {...props} />;
    if (!failed) return <>{waiting}</>;
    return <p role="alert" class="mini-later">This part of the app could not be opened. <Button size="sm" onClick={() => fail(false)}>Try again</Button></p>;
  }
  if (soon) whenQuiet(() => { ready().catch(() => { /* drawing it tries again, and says so */ }); });
  return Object.assign(Later, { ready });
}

/** All of them, read. For tests, and before a screen that needs several at once. */
export const partsReady = (...parts: readonly { ready(): Promise<void> }[]): Promise<void> => Promise.all(parts.map((p) => p.ready())).then(() => undefined);
