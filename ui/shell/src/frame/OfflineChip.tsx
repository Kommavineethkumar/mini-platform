// Pre-mended, STA-04 "Mini is offline" (design hub settings.html#premended): with labs.premended on, a quiet chip in the top
// band while this computer has no network, never a blocker. Pressing it opens the kit's three-part ErrorCard (what happened,
// what is safe, the one thing to do) and, in an organisation's workspace, when it was last synced. It stages no fix and has
// no button of its own: Mini has nothing it could change that brings a network back. When the network returns the chip goes
// and one notice says how long it was away (state/offline.ts). The panel is a kit Popover, which holds native-page occlusion.
import { useEffect, useRef, useState } from "preact/hooks";
import { ErrorCard, Icon, Popover } from "@mini/kit";
import { labPremended } from "../state/labSignals";
import { offlineOrg, offlineSince, wireOffline } from "../state/offline";
import { offlineWords } from "../state/offlineModel";
import { focusOrigin, returnFocus } from "./focusReturn";
import "./offlineChip.css";

const WIDTH = 340;

export function OfflineChip() {
  const lab = labPremended.value;
  // With the lab off nothing follows the network; turning it off stops the listeners and forgets the state.
  useEffect(() => (lab ? wireOffline() : undefined), [lab]);
  const since = offlineSince.value;
  const org = offlineOrg.value;
  const on = labPremended.value && since != null;
  const btn = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  // Back online while the panel is open: the panel goes with the chip.
  useEffect(() => { if (!on) setAt(null); }, [on]);
  // The polite region is there whenever the lab is on, so the chip's arrival is announced once.
  if (!labPremended.value) return null;
  const w = on && since != null ? offlineWords({ since, now: Date.now(), org }) : null;
  const close = () => { setAt(null); queueMicrotask(() => returnFocus(opener.current ?? btn.current)); };
  const open = () => {
    opener.current = btn.current ?? focusOrigin();
    const r = btn.current?.getBoundingClientRect();
    const x = r ? Math.max(8, Math.min(r.right - WIDTH, window.innerWidth - WIDTH - 8)) : 8;
    setAt({ x, y: r ? r.bottom + 6 : 48 });
  };
  return (
    <span class="off-wrap nodrag" aria-live="polite" data-testid="offline-chip-region">
      {w && (
        <button ref={btn} type="button" class="conn off-chip tb-chip" data-rank="0" data-testid="offline-chip" aria-label={w.label} title={w.label}
          aria-haspopup="dialog" aria-expanded={!!at} onClick={() => (at ? close() : open())}>
          <Icon name="cloudoff" size={13} /><span>{w.chip}</span>
        </button>
      )}
      {w && at && (
        <Popover x={at.x} y={at.y} width={WIDTH} role="dialog" label="You’re offline" onClose={close}>
          {/* Nothing in here can be pressed, so the panel takes the focus itself: that is what gets it read. */}
          <div class="off-panel" data-testid="offline-panel" tabIndex={-1} autofocus>
            <ErrorCard tone="warn" level={3} title={w.title} happened={w.happened} safe={w.safe} todo={w.todo} />
            {w.synced && <p class="off-synced" data-testid="offline-synced">{w.synced}</p>}
          </div>
        </Popover>
      )}
    </span>
  );
}
