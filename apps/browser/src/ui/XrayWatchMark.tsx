// Labs: X-ray (browse.html#xray), Watch's mark on a row or a thread's end (core/xrayWatch.ts `watchMarkOf`): "new 0:04"
// for a site first reached since the press, with when it turned up, or "+6" for more requests to one already reached.
// Shown only while watching; it only tells, and the words a screen reader hears are on the row's own label.
import { watchMarkOf, type FirstSeen, type WatchDelta } from "../core/xrayWatch";

export function XrayWatchMark({ delta, seen, sites }: { delta: WatchDelta | null; seen: FirstSeen; sites: readonly string[] }) {
  const m = watchMarkOf(delta, seen, sites);
  if (!m) return null;
  if (m.kind === "new") return <span class="xray-new" title={m.title} style={{ color: "var(--accent-text)", fontSize: "var(--fs-meta)", whiteSpace: "nowrap" }}>{m.text}</span>;
  return <span class="muted xray-grew" title={m.title}>{m.text}</span>;
}
