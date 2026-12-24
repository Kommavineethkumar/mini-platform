// A saved reply whose record is not here: it is read again once, and when that fails the person is told and can try again.
import { Button, Skeleton } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Controller } from "./controller";

/** A missing record may only be temporarily unreadable; rereading it does not run the agent again. */
export function UnreadReply({ c, id }: { c: Controller; id: string }) {
  const [unavailable, setUnavailable] = useState(false);
  const retry = useRef<() => void>();
  useEffect(() => {
    let here = true, pending = false;
    const finish = (found: boolean) => {
      pending = false;
      if (here && !found) setUnavailable(true);
    };
    const read = () => {
      if (!here || pending) return;
      pending = true;
      setUnavailable(false);
      void Promise.resolve().then(() => here ? c.loadRun(id) : undefined)
        .then(run => finish(!!run), () => finish(false));
    };
    retry.current = read;
    read();
    return () => { here = false; retry.current = undefined; };
  }, [c, id]);
  return unavailable
    ? <div class="ag-unread">
      <p role="status">This saved reply could not be read.</p>
      <Button size="sm" kind="ghost" onClick={() => retry.current?.()}>Retry reading reply</Button>
    </div>
    : <Skeleton width="50%" />;
}
