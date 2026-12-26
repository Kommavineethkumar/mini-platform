// Before an app is taken away from the team (docs/design/builder-team-apps.md): what goes with it, and what stays.
import { Banner, Button, Dialog } from "@mini/kit";
import { useState } from "preact/hooks";
import "./TeamApps.css";

/** `said`: the team said something about it. `suggested`: teammates suggest versions of it. `kept`: the person has the app itself here. */
export function StopShowing({ name, said, suggested, kept, onStop, onStopped, onClose }: {
  name: string; said: boolean; suggested: boolean; kept?: boolean; onStop: () => Promise<void>; onStopped: () => void; onClose: () => void;
}) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<string>();
  const stop = async () => {
    setBusy(true); setError(undefined);
    try { await onStop(); onStopped(); } catch (e) { setError(e instanceof Error ? e.message : "That didn't work. Try again in a moment."); setBusy(false); }
  };
  return (
    <Dialog title={`Stop showing ${name}?`} alert width={420} onClose={onClose}
      sub={`${said ? "The app and everything the team said about it go from here." : "The team can't open it any more."} ${kept ? "Your own app stays as it is." : "You don't have the app itself on this device, so you can't show it again from here."}${suggested ? " Versions that teammates suggested stay in the team's list." : ""}`}
      footer={<><Button onClick={onClose}>Keep showing it</Button><Button kind="danger" disabled={busy} onClick={() => void stop()}>Stop showing it</Button></>}>
      <div class="bd-team-dialog">{error && <Banner tone="warn" role="alert" title={error} />}</div>
    </Dialog>
  );
}
