// The control panel: the second view of the menu bar window. The first row is switches, which change things right here and say how they
// stand; the rest are ways to start, what the person pinned included. What waits and what is at work is listed under them, as at home.
import { Icon } from "@mini/kit";
import type { GlanceAskTo } from "../../state/glanceChat";
import type { GlanceModel, GlanceSwitch } from "../../state/glanceModel";
import { sendMenubarAction } from "../../state/desktopBridge";
import { useActs } from "./GlanceSections";

function Tile({ icon, label, sub, on, busy, onClick }: { icon: string; label: string; sub?: string; on?: boolean; busy?: boolean; onClick: () => void }) {
  return (
    <button type="button" class="mb-tile" data-on={on ? "" : undefined} aria-pressed={on} disabled={busy} onClick={onClick}>
      <Icon name={icon} size={18} /><span class="t">{label}</span>{sub && <span class="s">{sub}</span>}
    </button>
  );
}

const SWITCHES: readonly { name: GlanceSwitch; icon: string; label: string }[] = [
  { name: "dnd", icon: "bell", label: "Do Not Disturb" },
  { name: "presenting", icon: "eyeoff", label: "Presenting" },
];

export interface ControlPanelProps {
  model: GlanceModel;
  /** How long background work stays paused ("40 min left"), or empty when it is not. */
  paused: string;
  modes: readonly GlanceAskTo[];
  /** Go to the box, ready for this. */
  onWrite: (to: GlanceAskTo) => void;
}

export function ControlPanel({ model, paused, modes, onWrite }: ControlPanelProps) {
  const { busy, failed, run } = useActs();
  const sw = model.switches;
  const error = Object.values(failed).find(Boolean);
  return (
    <>
      <section class="mb-sec" aria-label="Switches">
        <div class="mb-tiles is-switches">
          <Tile icon={paused ? "play" : "pause"} label="Pause work" sub={paused || "Off"} on={!!paused} onClick={() => sendMenubarAction(paused ? "resume" : "pause")} />
          {sw && SWITCHES.map((s) => (
            <Tile key={s.name} icon={s.icon} label={s.label} on={sw[s.name]} busy={busy.has(s.name)} sub={sw[s.name] ? (s.name === "dnd" && sw.dndEnds) || "On" : "Off"}
              onClick={() => run(s.name, { kind: "switch", name: s.name, on: !sw[s.name] })} />
          ))}
        </div>
      </section>
      <section class="mb-sec" aria-label="Start something">
        <div class="mb-tiles">
          {modes.includes("agent") && <Tile icon="agent" label="Chat" onClick={() => onWrite("agent")} />}
          {modes.includes("builder") && <Tile icon="puzzle" label="New app" onClick={() => onWrite("builder")} />}
          {modes.includes("notes") && <Tile icon="note" label="New note" onClick={() => onWrite("notes")} />}
          {model.voice && <Tile icon="mic" label="Talk" onClick={() => sendMenubarAction("voice")} />}
          <Tile icon="search" label="Search" onClick={() => sendMenubarAction("palette")} />
          <Tile icon="server" label="Background tasks" onClick={() => sendMenubarAction("running")} />
          {model.actions.map((a) => {
            const key = `${a.appId}/${a.id}`;
            return <Tile key={key} icon={a.icon ?? "zap"} label={a.label} busy={busy.has(key)} onClick={() => run(key, { kind: "action", appId: a.appId, id: a.id })} />;
          })}
        </div>
      </section>
      {error && <div class="mb-err" role="alert">{error}</div>}
    </>
  );
}
