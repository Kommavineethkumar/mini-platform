// Settings › Labs, under Patch cables while it is on: the cables plugged in this window, live or parked, each with what
// crossed it (Undo where it still can), Hold or Let it go on, and Unplug (state/cablesStore.ts). The drawn cable and its
// own list are frame/CableLayer.tsx.
import { Button } from "@mini/kit";
import { cableLine } from "../../state/cables";
import { cables, crossingLine, crossings, liveCables, pauseCable, undoCrossing, unplugCable } from "../../state/cablesStore";
import { appById } from "../../state/store";

const nameOf = (app: string): string => appById.value.get(app)?.manifest.name ?? app;
const clock = (at: number): string => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export function CablesNow() {
  const list = cables.value;
  const live = new Set(liveCables.value.map((c) => c.id));
  return (
    <div class="set-help" role="note" aria-label="Cables now" data-cables-now>
      <div><strong>Cables now</strong></div>
      {list.length === 0
        ? <div>No cable is plugged in. Open two panes, then drag from a filled dot in one pane's header to a ring in another's.</div>
        : list.map((c) => {
          const mine = crossings.value.filter((x) => x.cable === c.id).slice().reverse();
          return (
            <div key={c.id} data-cable-row={c.id} style={{ marginTop: "var(--sp-2)" }}>
              <div>{cableLine(c, nameOf)}: {c.paused === "busy" ? "held, too much crossed too fast" : c.paused ? "held by you" : live.has(c.id) ? "plugged in" : "parked until both panes are on screen"}</div>
              {mine.slice(0, 5).map((x) => (
                <div key={x.id} data-crossing={x.id} style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
                  <span style={{ flex: 1 }}>{clock(x.at)} {crossingLine(x)}{x.note && x.state === "landed" ? ` (${x.note})` : ""}</span>
                  {x.state === "landed" && <Button size="sm" kind="ghost" onClick={() => void undoCrossing(x.id)}>Undo</Button>}
                </div>
              ))}
              {mine.length > 5 && <div>And {mine.length - 5} earlier.</div>}
              <div style={{ display: "flex", gap: "var(--sp-2)", marginTop: "var(--sp-1)" }}>
                <Button size="sm" onClick={() => pauseCable(c.id, !c.paused)}>{c.paused ? "Let it go on" : "Hold"}</Button>
                <Button size="sm" kind="ghost" onClick={() => unplugCable(c.id)}>Unplug</Button>
              </div>
            </div>
          );
        })}
      <div>Supported now: Selected text from any app pane, and Next event from Schedule, into a new line in Notes or a draft in the Agent's message box. Only you plug a cable; nothing leaves this device and the Agent never sends a cable's draft. Kept in this window only, and forgotten when you turn this off or close Mini.</div>
    </div>
  );
}
