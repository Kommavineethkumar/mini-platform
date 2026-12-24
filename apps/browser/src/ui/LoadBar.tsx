import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { loadPercent } from "../core/progress";

/** Finish the line only on a completed document. Stop and failure simply clear it. `title`: the page's, said when it has loaded. */
export function LoadBar({ loading, progress, completion = 0, title }: { loading: boolean; progress?: number; completion?: number; title?: string }) {
  const before = useRef(completion);
  useLayoutEffect(() => { if (loading) before.current = completion; }, [loading, completion]);
  const finished = !loading && completion > before.current;
  const percent = loading ? loadPercent(progress) : undefined;
  // A page often names itself only as it finishes, so the words wait a moment for the name. Loading itself is not said.
  const [said, setSaid] = useState("");
  const name = useRef(title);
  name.current = title;
  useEffect(() => {
    if (loading) { setSaid(""); return; }
    if (!finished) return;
    const t = setTimeout(() => setSaid(name.current ? `${name.current} loaded` : "Page loaded"), 400);
    return () => clearTimeout(t);
  }, [loading, finished]);
  return (
    <>
      <div class="loadbar" role="progressbar" aria-label="Page loading" aria-hidden={!loading} aria-valuenow={percent}>
        {loading && <span class={percent === undefined ? "pending" : ""} style={percent === undefined ? undefined : { width: `${percent}%` }} />}
        {finished && <span class="complete" />}
      </div>
      <span class="sr-only" role="status">{said}</span>
    </>
  );
}
