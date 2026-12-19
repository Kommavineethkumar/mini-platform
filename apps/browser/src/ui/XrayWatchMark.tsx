// Labs: X-ray (browse.html#xray), Watch's mark on a row or a thread's end (core/xrayWatch.ts `watchMarkOf`): "new 0:04"
// for a site first reached since the press, with when it turned up, or "+6" for more requests to one already reached.
// Shown only while watching. Threads hides this marker and supplies its own description on the row.
import { watchMarkOf, type FirstSeen, type WatchDelta } from "../core/xrayWatch";

export function XrayWatchMark({ delta, seen, sites }: { delta: WatchDelta | null; seen: FirstSeen; sites: readonly string[] }) {
  const m = watchMarkOf(delta, seen, sites);
  if (!m) return null;
  return (
    <>
      {m.kind === "new"
        ? <span class="xray-new" aria-hidden="true" title={m.title} style={{ color: "var(--accent-text)", fontSize: "var(--fs-meta)", whiteSpace: "nowrap" }}>{m.text}</span>
        : <span class="muted xray-grew" aria-hidden="true" title={m.title}>{m.text}</span>}
      <span class="sr-only xray-watch-description">{m.heard}</span>
    </>
  );
}
