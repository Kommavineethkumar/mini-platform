// Living seams, the drawn seam (docs/design/mini-vision/shell.html#living-seams, mock screen 56), only with the lab on.
// On the divider between two side-by-side panes that something crossed this session: a quiet tint on the hairline, a
// brief glow when the count grows (none under reduced motion) and a small count button. Hovering or focusing the button,
// or pressing it (touch), shows the ledger: "Browser → Notes: 2 links, 1 file, last at 10:42". Kinds and counts only,
// never what crossed. The mark is the grip's sibling in the grid, not its child, and lets every press through except on
// its button, so the divider still resizes from anywhere else and its keys stay the grip's. The rules: state/seamDivider.ts.
import { useMemo, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { labSeams } from "../state/labs";
import { kindsLine, ledgerLine, type DividerSeam } from "../state/seamDivider";
import "./seam.css";

/** The count each divider last showed, so a mark drawn again (after a drag, a layout switch) does not glow as if something had just crossed. */
const shownCount = new Map<string, number>();
// Turning the lab off forgets the log (seamsSession.ts), and with it what the marks showed.
labSeams.subscribe((on) => { if (!on) shownCount.clear(); });

const clock = (at: number): string => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export function SeamMark({ seam, leftName, rightName, style }: { seam: DividerSeam; leftName: string; rightName: string; style: Record<string, string | number> }) {
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const open = !dismissed && (hover || focus || pinned);
  const id = `seam-ledger-${seam.index}`;
  const kinds = kindsLine(seam);
  const reset = () => { setDismissed(false); };
  const pair = `${seam.left}|${seam.right}`;
  const fresh = useMemo(() => { const was = shownCount.get(pair); shownCount.set(pair, seam.count); return was !== seam.count; }, [pair, seam.count]);
  return (
    <div class="seam-mark" style={style} data-seam={seam.index}>
      {/* Keyed on the count: a new crossing draws the line afresh, which plays its one glow. */}
      <span key={seam.count} class={`seam-line${fresh ? " fresh" : ""}`} aria-hidden="true" />
      <button type="button" class="seam-badge" aria-label={`Seam between ${leftName} and ${rightName}: ${seam.count} crossed this session`} aria-describedby={id}
        data-open={open ? "" : undefined}
        onPointerDown={(e) => e.stopPropagation()} onDblClick={(e) => e.stopPropagation()}
        onMouseEnter={() => setHover(true)} onMouseLeave={() => { setHover(false); reset(); }}
        onFocus={() => setFocus(true)} onBlur={() => { setFocus(false); setPinned(false); reset(); }}
        onClick={() => { setDismissed(false); setPinned((p) => !p); }}
        onKeyDown={(e) => { if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); setPinned(false); setDismissed(true); } }}>
        <Icon name="move" size={11} /><span class="n">{seam.count}</span>
      </button>
      <div id={id} role="tooltip" class="seam-ledger" hidden={!open}>
        <div class="lg-line">{ledgerLine(seam, leftName, rightName, clock(seam.lastAt))}</div>
        {kinds && <div class="lg-sub">{kinds}</div>}
        <div class="lg-foot">Kinds only, never what crossed. This window, this session.</div>
      </div>
    </div>
  );
}
