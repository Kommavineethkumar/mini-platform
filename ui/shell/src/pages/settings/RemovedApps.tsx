// Settings, Privacy and data, Backup and restore: what apps that were uninstalled with "Keep my data" left on this computer
// (host removed_apps.rs). It stays until the app comes back or the person deletes it here.
import { useState } from "preact/hooks";
import { Button, Dialog, ErrorNote } from "@mini/kit";
import { api, explain, type RemovedApp } from "../../api/client";
import { useLoad } from "../common/hooks";
import { ConfirmDialog } from "../common/ui";
import { sizeLabel } from "./privacyModel";
import { Setting } from "./SettingsUi";

const about = (a: RemovedApp): string => {
  const removed = a.removedAt ? `Uninstalled on ${new Date(a.removedAt).toLocaleDateString(undefined, { dateStyle: "long" })}. ` : "";
  return `${removed}${sizeLabel(a.bytes)}.`;
};

export function RemovedApps() {
  const left = useLoad(() => api.removedApps(), []);
  const [open, setOpen] = useState(false), [asked, setAsked] = useState<RemovedApp | undefined>();
  const [said, setSaid] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState<string | undefined>();
  const apps = left.data?.apps;
  // Nothing to say while it loads, or from a host that cannot tell.
  if (!apps) return null;
  const total = sizeLabel(apps.reduce((n, a) => n + a.bytes, 0));
  const remove = async (a: RemovedApp) => {
    setBusy(true);
    setError(undefined);
    try {
      await api.removedAppDelete(a.id);
      setAsked(undefined);
      setSaid(`Deleted the data of ${a.name}.`);
      await left.reload();
    } catch (e) { setError(explain(e)); } finally { setBusy(false); }
  };
  return (
    <>
      <Setting id="removed-apps" title="Data of removed apps"
        sub={apps.length ? `${apps.length === 1 ? "1 app that you uninstalled" : `${apps.length} apps that you uninstalled`} left ${total} here. It comes back when you install the app again.` : "No app that you uninstalled left anything here."}
        control={apps.length ? <Button onClick={() => { setSaid(""); setOpen(true); }}>See apps</Button> : undefined} />
      {open && (
        <Dialog title="Data of removed apps" sub="Install an app again and its data is there. Delete it here when you do not need it any more." width={460} onClose={() => setOpen(false)} footer={<Button kind="primary" onClick={() => setOpen(false)}>Done</Button>}>
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-4)" }}>
            <div role="status">{said || (apps.length ? "" : "Nothing is left.")}</div>
            {apps.map((a) => (
              <section key={a.id} style={{ display: "flex", alignItems: "center", gap: "var(--sp-3)" }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: "var(--fw-medium)" }}>{a.name}</div>
                  <div class="muted" style={{ fontSize: "var(--fs-sm)", lineHeight: "var(--lh)" }}>{about(a)}</div>
                </div>
                <Button size="sm" kind="ghost" label={`Delete: ${a.name}`} onClick={() => { setError(undefined); setAsked(a); }}>Delete</Button>
              </section>
            ))}
          </div>
        </Dialog>
      )}
      {asked && (
        <ConfirmDialog title={`Delete the data of ${asked.name}?`} sub="Everything you made or set in it on this computer is then gone for good. A backup you made before still has it." confirm="Delete data" danger busy={busy} error={error}
          onClose={() => setAsked(undefined)} onConfirm={() => void remove(asked)} />
      )}
    </>
  );
}
