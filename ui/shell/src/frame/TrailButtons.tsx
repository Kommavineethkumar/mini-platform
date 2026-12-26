// Back and Forward between the places you have been, in any app (state/trail.ts), and the button for "Switch apps" (state/switcher.ts).
// In the top bar they are there once there is somewhere to go. A right press on either, or holding it down, lists the places.
import { useRef, useState } from "preact/hooks";
import { Icon, MenuItem, Popover } from "@mini/kit";
import { lockedNow } from "../state/audience";
import { canSwitch } from "../state/openApps";
import { keyShown } from "../state/shortcuts";
import { SWITCH_APPS, TRAIL_BACK, TRAIL_FORWARD } from "../state/shortcutsModel";
import { isRuntimeWindow } from "../state/store";
import { openSwitcher, switcherOpen } from "../state/switcher";
import { backWords, beenTo, canGoBack, canGoForward, forwardWords, goBack, goForward, goToStop } from "../state/trail";
import { stopWords } from "../state/trailModel";
import { focusFrontView } from "./focusReturn";
import { BAND_ICON } from "./PaneCount";
import { StopIcons } from "./StopIcons";
import { TipButton } from "./TipButton";
import { isRowMenuKey } from "./palette/pins";
import "./trailButtons.css";

const HOLD_MS = 450;
const LISTED = 10;

export function TrailButtons({ always, onGo }: { /** Drawn with nowhere to go too, as buttons that are off. */ always?: boolean; /** After a press that went somewhere. */ onGo?: () => void }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const hold = useRef<ReturnType<typeof setTimeout>>(), held = useRef(false);
  const can = { back: canGoBack.value, fwd: canGoForward.value };
  if (lockedNow.value || isRuntimeWindow || (!always && !can.back && !can.fwd)) return null;
  const went = (ok: boolean) => { if (!ok) return; onGo?.(); if (!onGo) focusFrontView(); };
  const list = (el: Element) => { const r = el.getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 6 }); };
  const letGo = () => clearTimeout(hold.current);
  const button = (dir: "back" | "fwd") => {
    const back = dir === "back", on = can[dir], label = back ? "Back" : "Forward", to = back ? backWords.value : forwardWords.value;
    return (
      <TipButton class="ib tb-trail" aria-label={on && to ? `${label} to ${to}` : label} tip={on && to ? `${label} to ${to}` : label} shortcut={keyShown(back ? TRAIL_BACK : TRAIL_FORWARD)} hush={!!menu} aria-disabled={on ? undefined : "true"}
        onClick={() => { if (held.current) { held.current = false; return; } if (on) went(back ? goBack() : goForward()); }}
        onPointerDownCapture={(e) => { held.current = false; letGo(); if (e.button === 0) { const el = e.currentTarget; hold.current = setTimeout(() => { held.current = true; list(el); }, HOLD_MS); } }}
        onPointerUp={letGo} onPointerCancel={letGo} onPointerOut={letGo}
        onContextMenu={(e: MouseEvent) => { e.preventDefault(); e.stopPropagation(); letGo(); list(e.currentTarget as Element); }}
        onKeyDown={(e: KeyboardEvent) => { if (isRowMenuKey(e)) { e.preventDefault(); list(e.currentTarget as Element); } }}>
        <Icon name={back ? "left" : "right"} size={BAND_ICON} />
      </TipButton>
    );
  };
  const been = menu ? beenTo(LISTED) : [];
  return (
    // biome-ignore lint/a11y/useSemanticElements: two buttons of the bar named together, not a form
    <span class="tb-trails nodrag" role="group" aria-label="Where you've been">
      {button("back")}{button("fwd")}
      {menu && (
        <Popover x={menu.x} y={menu.y} width={264} label="Where you've been" onClose={() => setMenu(null)}>
          {been.map(({ stop, index }) => {
            const [p] = stop.panes, one = stop.panes.length === 1;
            return (
              <MenuItem key={index} onClick={() => { setMenu(null); went(goToStop(index)); }}>
                <span class="tb-been"><StopIcons s={stop} /><span class="t" dir="auto">{one ? p?.title || p?.app : stopWords(stop)}</span>{one && p?.title && p.title !== p.app && <span class="s">{p.app}</span>}</span>
              </MenuItem>
            );
          })}
          {!been.length && <p class="tb-been-none">Nowhere else yet.</p>}
        </Popover>
      )}
    </span>
  );
}

/** The top bar's way to "Switch apps". There while another app is open. */
export function SwitcherButton() {
  if (!canSwitch.value || lockedNow.value || isRuntimeWindow) return null;
  return (
    <TipButton class="ib nodrag" data-testid="switch-apps" aria-label="Switch apps" tip="Switch apps" shortcut={keyShown(SWITCH_APPS)} aria-haspopup="dialog" aria-expanded={switcherOpen.value} onClick={() => openSwitcher()}>
      <Icon name="layers" size={BAND_ICON} />
    </TipButton>
  );
}
