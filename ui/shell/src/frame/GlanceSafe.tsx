// Glance-safe (Labs, `labs.glance`): the band's audience chip and the away card. The chip always says who Mini thinks may be looking;
// one tap goes back to "just you" (or, from just you, to the last quieter audience you picked), and the arrow beside it lists all
// four with what each changes and why Mini is where it is. The away card covers the window while you said you are stepping away:
// the time and counts only, never what they are, until you press I'm back. The model is state/glanceSafe.ts.

import { useEffect, useRef, useState } from "preact/hooks";
import { Icon, MenuItem, MenuSep, Popover, useOverlayHold, useLeaving } from "@mini/kit";
import { AUDIENCES, AUDIENCE_LABEL, awayLine, type Audience } from "../state/glanceSafe";
import { glanceAudience, glanceManual, glanceState, setGlanceAudience, tapGlance } from "../state/glanceSafeStore";
import { labGlance } from "../state/labSignals";
import { livePending, navigate, toasts } from "../state/store";
import { focusOrigin, returnFocus } from "./focusReturn";
import "./glanceSafe.css";

/** What the chip's tap does, in words. */
function tapWords(a: Audience): string {
  return a === "you" ? "Press to hide private details while someone could see" : "Press to show everything again (just you)";
}

export function GlanceChip() {
  // Drop the open menu with the chip so re-enabling the lab cannot reopen it and take focus.
  return labGlance.value ? <AudienceChip /> : null;
}

function AudienceChip() {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const st = glanceState.value;
  const a = st.audience;
  const L = AUDIENCE_LABEL[a];
  const why = st.reasons[0]?.text;
  const open = (e: MouseEvent) => {
    if (at) { setAt(null); return; }
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setAt({ x: Math.max(8, r.right - 280), y: r.bottom + 6 });
  };
  const pick = (v: Audience) => { setAt(null); setGlanceAudience(v); };
  return (
    <span class="gl-chip nodrag" data-audience={a} data-testid="glance-chip">
      <button type="button" class="gl-chip-main" aria-label={`Who's looking: ${L.name}. ${tapWords(a)}`} title={`${L.name}${why ? `: ${why}` : ""}. ${tapWords(a)}.`} onClick={() => tapGlance()}>
        <Icon name={L.icon} size={12} /><span class="gl-chip-t">{L.chip}</span>
      </button>
      <button type="button" class="gl-chip-more" aria-label="Choose who's looking" aria-haspopup="menu" aria-expanded={!!at} title="Choose who's looking" onClick={(e) => open(e as unknown as MouseEvent)}>
        <Icon name="down" size={10} />
      </button>
      {at && (
        <Popover x={at.x} y={at.y} width={280} label="Who's looking" onClose={() => setAt(null)}>
          <div class="gl-menu-head">Who might be looking</div>
          {AUDIENCES.map((v) => (
            <MenuItem key={v} icon={AUDIENCE_LABEL[v].icon} check={a === v} sub={AUDIENCE_LABEL[v].sub} onClick={() => pick(v)}>{AUDIENCE_LABEL[v].name}</MenuItem>
          ))}
          {st.reasons.length > 0 && <MenuSep />}
          {st.reasons.map((r) => (
            <div class="gl-menu-why" key={r.kind}><span class="gl-why-tag">{r.detected ? "Noticed" : "You set"}</span>{r.text}</div>
          ))}
          <MenuSep />
          <MenuItem icon="gear" onClick={() => { setAt(null); navigate("settings/privacy"); }}>Settings for hiding details…</MenuItem>
        </Popover>
      )}
    </span>
  );
}

function clock(now: Date): string {
  return now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function AwayCard() {
  useOverlayHold("glance");
  const back = useRef<HTMLButtonElement>(null);
  const leaving = useLeaving<HTMLDivElement>();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const previous = focusOrigin();
    const button = back.current;
    button?.focus();
    const timer = setInterval(() => setNow(new Date()), 20_000);
    return () => {
      clearInterval(timer);
      const current = document.activeElement;
      // The card should return the keyboard only if it still owns it, not override a newer focus move.
      if (current !== button && current !== document.body && current?.isConnected) return;
      if (returnFocus(previous) || !labGlance.peek()) return;
      // The previous tab may have been closed or parked while the card was up.
      returnFocus(document.querySelector<HTMLButtonElement>(".gl-chip-main"));
    };
  }, []);
  const line = awayLine({ requests: livePending.value.length, notices: toasts.value.length });
  return (
    <div ref={leaving} class="gl-away" role="dialog" aria-modal="true" aria-label="Mini is set to away" data-testid="glance-away"
      onKeyDown={(e) => { if (e.key === "Tab") { e.preventDefault(); back.current?.focus(); } else if (e.key === "Escape") { e.preventDefault(); setGlanceAudience("you"); } }}>
      <div class="gl-away-card">
        <span class="gl-away-time num">{clock(now)}</span>
        <b class="gl-away-t">Mini is set to away</b>
        <span class="gl-away-line" role="status">{line}</span>
        <span class="gl-away-note">Only counts show here. What they are waits until you are back.</span>
        <button type="button" class="btn primary" ref={back} onClick={() => setGlanceAudience("you")}>I'm back</button>
      </div>
    </div>
  );
}

/** Mounted with the window's overlays: the away card while you said you are stepping away. */
export function GlanceAwayMount() {
  if (!labGlance.value || glanceManual.value !== "away" || glanceAudience.value !== "away") return null;
  return <AwayCard />;
}
