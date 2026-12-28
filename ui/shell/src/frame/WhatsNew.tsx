// The post-update "What's new" note (flow UPD-06; the model is state/whatsNew.ts). After Mini comes back on a new version, the
// restored-session strip carries a "What's new in 1.4.2" button; when the strip does not show (turned off, nothing restored),
// a toast offers it instead. The note names the version, the one before and the apps that changed with it; "Got it" puts it
// away for good. Mounted once per window; only the main window compares versions. It says the panes came back only when this
// start did restore some (the same resume info the strip reads), since the note is also offered when nothing was restored.
// Somebody in a team also reads what the update brought for it (state/newForTeam.ts). A press on one of those puts the note away
// but not the offer, so that the others can still be read.
import { useEffect } from "preact/hooks";
import { Button, Dialog, ListRow } from "@mini/kit";
import { apps, boot, isAuxiliaryWindow, isRuntimeWindow, resumeInfo, status, toast } from "../state/store";
import { openCanDo } from "../state/canDoStore";
import { newForTeam } from "../state/newForTeam";
import { resumeSummary } from "../state/resumeModel";
import { changeLine, dismissWhatsNew, openWhatsNew, whatsNew, whatsNewOpen, wireWhatsNew } from "../state/whatsNew";
import { resumeShown } from "./ResumeStrip";
import "./teamSheet.css";
import "./whatsNew.css";

/** How long after the note appears the strip has to show before the toast offers it instead. */
export const TOAST_AFTER_MS = 1500;

export function WhatsNewMount() {
  useEffect(() => {
    if (isRuntimeWindow || isAuxiliaryWindow) return;
    return wireWhatsNew({ ready: () => boot.value.state === "ready", version: () => status.value?.version, apps: () => apps.value });
  }, []);
  const note = whatsNew.value;
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => {
      if (resumeShown.peek() || !whatsNew.peek() || whatsNewOpen.peek()) return;
      toast(`Mini was updated to ${note.to}`, { action: "What’s new", onAction: openWhatsNew, icon: "download" });
    }, TOAST_AFTER_MS);
    return () => clearTimeout(t);
  }, [note?.to]);
  if (!note || !whatsNewOpen.value) return null;
  const restored = resumeSummary(resumeInfo.value) !== null;
  const team = newForTeam(note.from);
  const go = (then: () => void) => () => { whatsNewOpen.value = false; then(); };
  return (
    <Dialog class="whats-new" title={`What’s new in Mini ${note.to}`} sub={`Updated from ${note.from}.${restored ? " Your panes came back as you left them." : ""}`} width={team.length ? 480 : 420} onClose={dismissWhatsNew}
      footer={<>{team.length > 0 && <Button class="whats-new-all flush" kind="ghost" onClick={go(() => openCanDo())}>What your team can do…</Button>}<Button kind="primary" onClick={dismissWhatsNew}>Got it</Button></>}>
      {team.length > 0 && (
        <section aria-labelledby="whats-new-team">
          <h3 id="whats-new-team" class="whats-new-head">New for your team</h3>
          <ul class="team-list">{team.map((j) => <li key={j.id}><ListRow size="lg" wrap icon={j.icon} title={j.title} sub={j.sub} onClick={go(j.open)} /></li>)}</ul>
        </section>
      )}
      <section data-testid="whats-new">
        {note.apps.length > 0 ? <>
          <h3 class="whats-new-head">Apps that came back on a new version</h3>
          <ul class="whats-new-apps">
            {note.apps.map((c) => <li key={c.name}>{changeLine(c)}</li>)}
            {note.more > 0 && <li class="muted">and {note.more} more {note.more === 1 ? "app" : "apps"}</li>}
          </ul>
        </> : <p class="whats-new-same">Your apps are on the versions they were on before.</p>}
      </section>
    </Dialog>
  );
}
