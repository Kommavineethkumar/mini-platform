// LIB-10: the apps whose new version is on probation, one note each over Library › Installed: "Updated, trying it out", how long
// is left, and (labs.librollback) Roll back. The probation list is the host's (GET /updates, state/probation.ts).
import { useEffect, useState } from "preact/hooks";
import { Banner, Button, Dialog } from "@mini/kit";
import type { ShellApp } from "../../api/client";
import { labLibRollBack } from "../../state/labSignals";
import { probation, probationLine, probationOf, rollBack } from "../../state/probation";
import { failToast } from "../../state/store";
import { refreshUpdates } from "../../state/updates";

export function ProbationNotes({ apps, onChanged, toast, now = Date.now() }: {
  apps: readonly ShellApp[]; onChanged: () => void; toast: (text: string, action?: { label: string; run: () => void }, tone?: "error") => void; now?: number;
}) {
  const [asking, setAsking] = useState<ShellApp | undefined>();
  const [busy, setBusy] = useState(false);
  const enabled = labLibRollBack.value;
  useEffect(() => { if (!enabled) setAsking(undefined); }, [enabled]);
  const rows = probation.value;
  const on = apps.flatMap((a) => { const r = probationOf(a, rows); return r ? [{ app: a, row: r }] : []; });
  if (!on.length) return null;
  const go = async (a: ShellApp) => {
    // A settings event can turn the lab off before the dialog leaves the screen.
    if (!labLibRollBack.peek()) return;
    setBusy(true);
    try {
      const back = await rollBack(a);
      if ("version" in back) toast(`${a.manifest.name} is back on ${back.version}.`);
      else toast(`Rolling back needs a newer Mini. ${a.manifest.name} was not changed. Update Mini, then try again.`, undefined, "error");
    } catch (e) {
      failToast(e, { lead: `${a.manifest.name} was not rolled back: ` });
      void refreshUpdates(); // its probation may have ended since the note was drawn
    }
    finally { setBusy(false); setAsking(undefined); onChanged(); }
  };
  return (
    <>
      {on.map(({ app: a, row }) => (
        <Banner key={`${a.id}:${row.version}`} tone="info" icon="refresh" role="note" title="Updated, trying it out." attrs={{ "data-probation": a.id }}
          action={enabled ? <Button size="sm" disabled={busy} onClick={() => setAsking(a)}>Roll back</Button> : undefined}>
          {probationLine(a.manifest.name, row, now)}
        </Banner>
      ))}
      {enabled && asking && <Dialog title={`Roll back ${asking.manifest.name}?`} width={440} alert onClose={() => !busy && setAsking(undefined)}
        footer={<>
          <Button disabled={busy} onClick={() => setAsking(undefined)}>Cancel</Button>
          <Button kind="primary" disabled={busy} onClick={() => void go(asking)}>Roll back</Button>
        </>}>
        <p>Mini puts the version before {asking.version} back, with the access it had then. The app's saved data stays as it is. If {asking.version} moved that data to a new shape and has changed it since, Mini can't go back, says so and keeps {asking.version}.</p>
        <p class="muted">The app's update history will say you rolled it back. Mini won't install {asking.version} again unless you ask.</p>
      </Dialog>}
    </>
  );
}
