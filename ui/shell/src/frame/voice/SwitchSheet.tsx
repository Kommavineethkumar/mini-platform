// "Switch to Voice and Island?" (flow VOI-11): Voice Island is now two apps. The sheet says what moves, then shows "Moving your settings"
// step by step while the switch runs (frame/voice/migration.ts `runSwitch`), then the result. Nothing runs until Switch is pressed.
import { Button, Dialog, Icon, Pill, Spinner } from "@mini/kit";
import { CARRIED_SETTINGS, MIGRATION_STEPS } from "../../state/islandMigration";
import { ISLAND_ID, VOICE_ID } from "../../state/island";
import { switchSheet } from "../../state/islandSwitch";
import { closeSwitch, runSwitch } from "./migration";
import "./switchSheet.css";

const APP_NAME: Record<string, string> = { [VOICE_ID]: "Voice", [ISLAND_ID]: "Island" };
const stepLabel = (id: string) => MIGRATION_STEPS.find((s) => s.id === id)?.label ?? id;
const MOVES = CARRIED_SETTINGS.filter((c) => ["shortcut", "provider", "speakReplies"].includes(c.key)).map((c) => c.label);

export function SwitchSheet() {
  const st = switchSheet.value;
  if (!st) return null;
  if (st.phase === "ask") {
    const names = st.installs.map((id) => APP_NAME[id] ?? id);
    return (
      <Dialog title="Switch to Voice and Island?" width={460} onClose={closeSwitch}
        sub="Voice Island is now two apps: Voice (hearing) and Island (showing). Mini can swap them in one step."
        footer={<><span style={{ flex: 1 }} /><Button kind="ghost" onClick={closeSwitch}>Not now</Button><Button kind="primary" onClick={() => void runSwitch()}>Switch</Button></>}>
        <section class="vsw-sec" aria-label="What moves">
          <h3 class="vsw-h">What moves</h3>
          <ul class="vsw-list">
            {MOVES.map((m) => <li key={m}><span>{m}</span><Pill kind="ok">Kept</Pill></li>)}
            <li><span>Your other Voice settings</span><Pill kind="ok">Kept</Pill></li>
            <li><span>History</span><Pill>Not carried over</Pill></li>
          </ul>
        </section>
        <p class="vsw-note">{names.length ? `Mini installs ${names.join(" and ")}, ` : "Mini "}removes Voice Island and keeps its settings. Nothing new is asked for: only the permissions Voice Island already had.</p>
      </Dialog>
    );
  }
  if (st.phase === "moving") {
    const at = st.steps.indexOf(st.current);
    return (
      <Dialog title="Moving your settings" width={460} label="Moving your settings">
        <ol class="vsw-steps" aria-label="Steps">
          {st.steps.map((id, i) => {
            const state = st.done.includes(id) || i < at ? "done" : id === st.current ? "now" : "next";
            return (
              <li key={id} data-state={state} aria-current={state === "now" ? "step" : undefined}>
                {state === "done" ? <Icon name="check" size={14} /> : state === "now" ? <Spinner size={14} /> : <span class="vsw-dot" aria-hidden="true" />}
                <span>{stepLabel(id)}</span>
              </li>
            );
          })}
        </ol>
        <p class="sr-only" role="status" aria-live="polite">{stepLabel(st.current)}…</p>
      </Dialog>
    );
  }
  if (st.phase === "done") {
    const kept = CARRIED_SETTINGS.filter((c) => st.kept.includes(c.key)).map((c) => c.label);
    return (
      <Dialog title="Switched to Voice and Island" width={460} onClose={closeSwitch}
        footer={<><span style={{ flex: 1 }} /><Button kind="primary" onClick={closeSwitch}>Done</Button></>}>
        <p class="vsw-note" role="status">Voice Island was removed. Voice and Island are installed, and your shortcut still works.</p>
        {kept.length > 0 && (
          <section class="vsw-sec" aria-label="Settings kept">
            <h3 class="vsw-h">Settings kept</h3>
            <ul class="vsw-list">{kept.map((k) => <li key={k}><span>{k}</span><Pill kind="ok">Kept</Pill></li>)}</ul>
          </section>
        )}
      </Dialog>
    );
  }
  return (
    <Dialog title="The switch did not finish" width={460} onClose={closeSwitch} alert
      footer={<><span style={{ flex: 1 }} /><Button kind="primary" onClick={closeSwitch}>Close</Button></>}>
      <p class="vsw-note vsw-bad" role="alert"><Icon name="warn" size={14} /> {st.reason}</p>
    </Dialog>
  );
}
