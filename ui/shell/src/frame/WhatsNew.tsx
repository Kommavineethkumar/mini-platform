// The post-update "What's new" note (flow UPD-06; the model is state/whatsNew.ts). After Mini comes back on a new version, the
// restored-session strip carries a "What's new in 1.4.2" button; when the strip does not show (turned off, nothing restored),
// a toast offers it instead. The note names the version, the one before and the apps that changed with it; "Got it" puts it
// away for good. Mounted once per window; only the main window compares versions. It says the panes came back only when this
// start did restore some (the same resume info the strip reads), since the note is also offered when nothing was restored.
import { useEffect } from "preact/hooks";
import { Button, Dialog } from "@mini/kit";
import { apps, boot, isAuxiliaryWindow, isRuntimeWindow, resumeInfo, status, toast } from "../state/store";
import { resumeSummary } from "../state/resumeModel";
import { changeLine, dismissWhatsNew, openWhatsNew, whatsNew, whatsNewOpen, wireWhatsNew } from "../state/whatsNew";
import { resumeShown } from "./ResumeStrip";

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
  return (
    <Dialog title={`What’s new in Mini ${note.to}`} sub={`Updated from ${note.from}.${restored ? " Your panes came back as you left them." : ""}`} width={420} onClose={dismissWhatsNew}
      footer={<Button kind="primary" onClick={dismissWhatsNew}>Got it</Button>}>
      {note.apps.length > 0 ? (
        <div data-testid="whats-new">
          <div class="muted" style={{ fontSize: "var(--fs-sm)", marginBottom: "var(--sp-15)" }}>Apps that came back on a new version:</div>
          <ul style={{ margin: 0, paddingLeft: "var(--sp-35)", display: "flex", flexDirection: "column", gap: "var(--sp-05)" }}>
            {note.apps.map((c) => <li key={c.name}>{changeLine(c)}</li>)}
            {note.more > 0 && <li class="muted">and {note.more} more {note.more === 1 ? "app" : "apps"}</li>}
          </ul>
        </div>
      ) : <div data-testid="whats-new" class="muted" style={{ fontSize: "var(--fs-sm)" }}>Your apps are on the versions they were on before.</div>}
    </Dialog>
  );
}
