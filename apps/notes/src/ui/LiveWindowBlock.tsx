// Live windows (Labs): a Creative session's link on a line of its own in the preview, drawn as a small live window on the
// session (kit LiveWindow). The windows' state comes from App (useLiveWindows) through a context, so a card landing in a
// session redraws its window and not the whole note.
import { createContext, type ComponentChildren } from "preact";
import { useContext } from "preact/hooks";
import { LiveWindow } from "@mini/kit";
import { readGlanceLink, type GlanceLinkTarget } from "@mini/sdk";
import { hopIn, kindOfGlance, type LiveWindowState } from "../liveWindows";

export const LiveWindowsContext = createContext<ReadonlyMap<string, LiveWindowState>>(new Map());

/** What the window says while Creative is not running, and what it says before it has ever seen the session. */
export const OFFLINE_WORDS = "Open Creative to watch it live.";
export const NEVER_SEEN = "A Creative session. Hop in to see it, then it shows here live.";

export function LiveWindowBlock({ target }: { target: GlanceLinkTarget }) {
  const w = useContext(LiveWindowsContext).get(target.session);
  const g = w?.glance;
  if (!g) {
    return (
      <section class="livewin-unseen" aria-label="Creative session">
        <span>{NEVER_SEEN}</span>
        <button type="button" class="btn sm" onClick={() => hopIn(target)}>Hop in</button>
      </section>
    );
  }
  const kind = kindOfGlance(g.kind);
  return (
    <LiveWindow title={g.title} kind={kind.label} icon={kind.icon} lanes={g.lanes} latest={g.latest} last={g.last} here={g.here ?? null}
      live={!!w.live} seenAt={w.seenAt} offline={OFFLINE_WORDS} onHopIn={() => hopIn(target)} />
  );
}

/** For Markdown's `block`: a line that is a Creative session link becomes its window; any other line stays as it is. */
export const liveWindowBlock = (line: string): ComponentChildren | null => {
  const t = readGlanceLink(line);
  return t ? <LiveWindowBlock target={t} /> : null;
};
