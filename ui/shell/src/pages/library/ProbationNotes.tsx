// LIB-10: the apps whose new version is on probation, over Library › Installed. One app has a note of its own: "Updated, trying it
// out", how long is left, and (labs.librollback) Roll back. Several share one line, and "Show them" lists each with the same. The probation list is the host's (GET /updates, state/probation.ts).
import { useEffect, useState } from "preact/hooks";
import { Banner, Button, Dialog } from "@mini/kit";
import type { ShellApp } from "../../api/client";
import { labLibRollBack } from "../../state/labSignals";
import { keptLine, probation, probationLine, probationOf, rollBack, severalLine } from "../../state/probation";
import { failToast } from "../../state/store";
import { refreshUpdates } from "../../state/updates";
import { AppIcon } from "../common/ui";

export function ProbationNotes({ apps, onChanged, toast, now = Date.now() }: {
  apps: readonly ShellApp[]; onChanged: () => void; toast: (text: string, action?: { label: string; run: () => void }, tone?: "error") => void; now?: number;
}) {
  const [asking, setAsking] = useState<ShellApp | undefined>();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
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
  const back = (a: ShellApp) => (enabled ? <Button size="sm" disabled={busy} label={on.length > 1 ? `Roll back ${a.manifest.name}` : undefined} onClick={() => setAsking(a)}>Roll back</Button> : undefined);
  return (
    <>
      {on.length === 1 ? on.map(({ app: a, row }) => (
        <Banner key={`${a.id}:${row.version}`} tone="info" icon="refresh" role="note" title="Updated, trying it out." attrs={{ "data-probation": a.id }}
          action={back(a)}>
          {probationLine(a.manifest.name, row, now)}
        </Banner>
      )) : <div class="lib-trials">
        <Banner tone="info" icon="refresh" role="note"
          action={<Button size="sm" kind="ghost" expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide them" : "Show them"}</Button>}>
          <b>{severalLine(on.map((x) => x.row), now)}</b> The version before is kept for a day, in case one fails to start.
        </Banner>
        {open && <ul aria-label="Apps updated in the last day">
          {[...on].sort((x, y) => x.app.manifest.name.localeCompare(y.app.manifest.name)).map(({ app: a, row }) => (
            <li key={a.id} data-probation={a.id}>
              <AppIcon appId={a.id} name={a.manifest.name} category={a.manifest.category} size={20} />
              <span class="lib-trial-t"><b>{a.manifest.name}</b> <span class="num">{row.version}</span> {keptLine(row, now) && <span class="muted">· {keptLine(row, now)}</span>}</span>
              {back(a)}
            </li>
          ))}
        </ul>}
      </div>}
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
