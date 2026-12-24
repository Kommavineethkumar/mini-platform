// A saved reply whose record is not here: it is read again once, and when that fails the person is told and can try again.
import { Button, Skeleton } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Controller } from "./controller";
import { messageBox } from "./keyFocus";

/** The unread replies on screen in each view, top first. What keeps one from being read mostly keeps them all: "Retry" on one tries each. */
const unread = new WeakMap<object, Set<() => void>>();

/** A missing record may only be temporarily unreadable; rereading it does not run the agent again. */
export function UnreadReply({ c, id }: { c: Controller; id: string }) {
  // Several are written each in its place and said aloud once, by the first.
  const [unavailable, setUnavailable] = useState<"said" | "quiet" | undefined>();
  const retry = useRef<() => void>();
  // Retry goes while the reply is read again: the keyboard comes back to it if that fails, and goes to the message box once the reply is there.
  const box = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  const free = () => document.hasFocus() && (!document.activeElement || document.activeElement === document.body);
  useEffect(() => {
    if (!unavailable || !pressed.current) return;
    pressed.current = false;
    if (free()) box.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [unavailable]);
  useEffect(() => () => { if (pressed.current) queueMicrotask(() => { if (free()) messageBox()?.focus({ preventScroll: true }); }); }, []);
  useEffect(() => {
    let here = true, pending = false;
    const all = unread.get(c) ?? new Set<() => void>();
    unread.set(c, all);
    const finish = (found: boolean) => {
      pending = false;
      if (here && !found) setUnavailable(all.values().next().value === read ? "said" : "quiet");
    };
    const read = () => {
      if (!here || pending) return;
      pending = true;
      setUnavailable(undefined);
      void Promise.resolve().then(() => here ? c.loadRun(id) : undefined)
        .then(run => finish(!!run), () => finish(false));
    };
    all.add(read);
    retry.current = () => { for (const again of [...all]) again(); };
    read();
    return () => { here = false; all.delete(read); retry.current = undefined; };
  }, [c, id]);
  return unavailable
    ? <div ref={box} class="ag-unread">
      <p role={unavailable === "said" ? "status" : undefined}>This saved reply could not be read.</p>
      <Button size="sm" kind="ghost" onClick={(e) => { pressed.current = document.activeElement === e.currentTarget; retry.current?.(); }}>Retry reading reply</Button>
    </div>
    : <Skeleton width="50%" />;
}
