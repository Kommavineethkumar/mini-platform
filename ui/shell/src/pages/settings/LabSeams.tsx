// Settings › Labs, under Living seams while it is on: what crossed between panes in this window this session, one line per
// pair of panes (state/seamsSession.ts). Kinds and counts only, never what was moved. The drawn seam on the divider is frame/SeamMark.tsx.
import { seamPairsNow } from "../../state/seamsSession";
import { pairLine } from "../../state/seams";
import { appById } from "../../state/store";

/** The most pairs listed here; the log itself keeps more. */
export const SEAMS_SHOWN = 8;

const nameOf = (app: string): string => appById.value.get(app)?.manifest.name ?? app;
const clock = (at: number): string => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export function SeamsThisSession() {
  const pairs = seamPairsNow.value;
  return (
    <div class="set-help" role="note" aria-label="Seams this session" data-seams-session>
      <div><strong>Seams this session</strong></div>
      {pairs.length === 0
        ? <div>Nothing has crossed between panes yet. Send something from one app to another, or let the Agent change or read the app in a pane beside it, and it shows here.</div>
        : pairs.slice(0, SEAMS_SHOWN).map((p) => <div key={p.key} data-seam-pair>{pairLine(p, nameOf)}, last at {clock(p.lastAt)}</div>)}
      {pairs.length > SEAMS_SHOWN && <div>And {pairs.length - SEAMS_SHOWN} more.</div>}
      <div>Kept in this window only, and forgotten when you turn this off or close Mini.</div>
    </div>
  );
}
