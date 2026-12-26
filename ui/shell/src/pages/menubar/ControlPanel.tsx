// The control panel: the second view of the menu bar window. The first row is switches, which change things right here and say how they
// stand; the rest are ways to start, what the person pinned included. What waits and what is at work is listed under them, as at home,
// and the pinned apps come last.
import { useState } from "preact/hooks";
import { Chip, Icon } from "@mini/kit";
import { dndChoices } from "../../state/proactiveModel";
import type { GlanceAskTo } from "../../state/glanceChat";
import type { GlanceModel, GlanceSwitch } from "../../state/glanceModel";
import { sendMenubarAction } from "../../state/desktopBridge";
import { packIcon } from "../../state/iconPacks";
import { sendGlanceAct } from "../../state/glancePresenter";
import { useActs } from "./GlanceSections";

/** While its press is under way a tile keeps the keyboard: a disabled button would lose it. */
function Tile({ icon, label, sub, on, busy, onClick }: { icon: string; label: string; sub?: string; on?: boolean; busy?: boolean; onClick: () => void }) {
  return (
    <button type="button" class="mb-tile" data-on={on ? "" : undefined} aria-pressed={on} aria-disabled={busy || undefined} onClick={busy ? undefined : onClick}>
      <Icon name={icon} size={18} /><span class="t">{label}</span>{sub && <span class="s">{sub}</span>}
    </button>
  );
}

/** The person's pinned apps. An app from another publisher has no picture here (this page reads nothing from the host), so it shows its first letter. */
export function Apps({ apps }: { apps: NonNullable<GlanceModel["apps"]> }) {
  return (
    <section class="mb-sec" aria-label="Your apps">
      <h2 class="mb-h">Your apps</h2>
      <div class="mb-apps">
        {apps.map((a) => {
          const src = packIcon(a.appId) ?? packIcon(a.appId, "jelly"); // Classic keeps its pictures on the host, out of reach here: one of Mini's own beats a letter
          return (
            <button type="button" key={a.appId} class="mb-app" aria-label={`Open ${a.name}`} title={a.name} onClick={() => { void sendGlanceAct({ kind: "open", target: { appId: a.appId } }); }}>
              {src ? <img src={src} alt="" aria-hidden="true" draggable={false} width={32} height={32} class="mini-app-icon" /> : <span class="mb-app-letter" aria-hidden="true">{[...a.name][0]?.toUpperCase()}</span>}
              <span class="t">{a.name}</span>
            </button>
          );
        })}
        <button type="button" class="mb-app" aria-label="All apps" title="All apps" onClick={() => { void sendGlanceAct({ kind: "open", target: "apps" }); }}>
          <span class="mb-app-letter" aria-hidden="true"><Icon name="grid" size={16} /></span><span class="t">All apps</span>
        </button>
      </div>
    </section>
  );
}

const SWITCHES: readonly { name: GlanceSwitch; icon: string; label: string }[] = [
  { name: "dnd", icon: "bell", label: "Do Not Disturb" },
  { name: "presenting", icon: "eyeoff", label: "Presenting" },
];

const START_IN: readonly { to: GlanceAskTo; icon: string; label: string }[] = [
  { to: "agent", icon: "agent", label: "Chat" }, { to: "builder", icon: "puzzle", label: "New app" }, { to: "notes", icon: "note", label: "New note" },
];

/** Three or four to a row, whichever leaves no tile alone on the last one; a shorter last row stretches to the full width. */
export const tileColumns = (n: number): number => (n <= 4 ? Math.max(1, n) : n % 4 === 1 || n === 6 ? 3 : 4);

export interface ControlPanelProps {
  model: GlanceModel;
  /** How long background work stays paused ("40 min left"), or empty when it is not. */
  paused: string;
  modes: readonly GlanceAskTo[];
  /** Go to the box, ready for this. */
  onWrite: (to: GlanceAskTo) => void;
  /** Talk here, or in Mini where this window cannot listen. Answers with why it could not begin, or nothing. */
  onTalk: () => Promise<string | undefined> | undefined;
}

export function ControlPanel({ model, paused, modes, onWrite, onTalk }: ControlPanelProps) {
  const { busy, failed, run } = useActs();
  const sw = model.switches;
  // Turned on from here, Do Not Disturb asks how long, once, without holding anything up: it is on already.
  const [ask, setAsk] = useState(false);
  const [mute, setMute] = useState("");
  const starts: { key: string; icon: string; label: string; go: () => void }[] = [
    ...START_IN.filter((x) => modes.includes(x.to)).map((x) => ({ key: x.to, icon: x.icon, label: x.label, go: () => onWrite(x.to) })),
    ...(model.voice ? [{ key: "voice", icon: "mic", label: "Talk", go: () => { setMute(""); void Promise.resolve(onTalk()).then((why) => { if (why) setMute(why); }); } }] : []),
    { key: "search", icon: "search", label: "Search", go: () => { sendMenubarAction("palette"); } },
    { key: "running", icon: "server", label: "Background tasks", go: () => { sendMenubarAction("running"); } },
    ...model.actions.map((a) => { const key = `${a.appId}/${a.id}`; return { key, icon: a.icon ?? "zap", label: a.label, go: () => { void run(key, { kind: "action", appId: a.appId, id: a.id }); } }; }),
  ];
  const error = Object.values(failed).find(Boolean) || mute;
  return (
    <>
      <section class="mb-sec" aria-label="Switches">
        <div class="mb-tiles is-switches">
          <Tile icon={paused ? "play" : "pause"} label="Pause work" sub={paused || "Off"} on={!!paused} onClick={() => sendMenubarAction(paused ? "resume" : "pause")} />
          {sw && SWITCHES.map((s) => (
            <Tile key={s.name} icon={s.icon} label={s.label} on={sw[s.name]} busy={busy.has(s.name)} sub={sw[s.name] ? (s.name === "dnd" && sw.dndEnds) || "On" : "Off"}
              onClick={() => { if (s.name === "dnd") setAsk(!sw.dnd); void run(s.name, { kind: "switch", name: s.name, on: !sw[s.name] }); }} />
          ))}
        </div>
        {ask && sw?.dnd && !sw.dndEnds && (
          <div class="mb-quick" role="group" aria-label="Do Not Disturb for how long">
            {dndChoices(Date.now()).flatMap((c) => (c.until ? [<Chip key={c.id} onClick={() => { setAsk(false); void run("dnd", { kind: "switch", name: "dnd", on: true, until: c.until }); }}>{c.label}</Chip>] : []))}
          </div>
        )}
      </section>
      <section class="mb-sec" aria-label="Start something">
        <div class="mb-tiles" style={{ "--cols": tileColumns(starts.length) }}>
          {starts.map((t) => <Tile key={t.key} icon={t.icon} label={t.label} busy={busy.has(t.key)} onClick={t.go} />)}
        </div>
      </section>
      {error && <div class="mb-err" role="alert">{error}</div>}
    </>
  );
}
