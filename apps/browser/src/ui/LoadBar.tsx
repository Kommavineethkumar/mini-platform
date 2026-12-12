import { useLayoutEffect, useRef } from "preact/hooks";
import { loadPercent } from "../core/progress";

/** Finish the line only on a completed document. Stop and failure simply clear it. */
export function LoadBar({ loading, progress, completion = 0 }: { loading: boolean; progress?: number; completion?: number }) {
  const before = useRef(completion);
  useLayoutEffect(() => { if (loading) before.current = completion; }, [loading, completion]);
  const finished = !loading && completion > before.current;
  const percent = loading ? loadPercent(progress) : undefined;
  return (
    <div class="loadbar" role="progressbar" aria-label="Page loading" aria-hidden={!loading} aria-valuenow={percent}>
      {loading && <span class={percent === undefined ? "pending" : ""} style={percent === undefined ? undefined : { width: `${percent}%` }} />}
      {finished && <span class="complete" />}
    </div>
  );
}
