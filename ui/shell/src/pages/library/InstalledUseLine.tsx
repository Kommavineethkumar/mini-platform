// LIB-11: the Installed row's usage line and bar, with "Uninstall…" for an app not opened in the counters' window. "Uninstall…"
// opens the app's own Uninstall confirmation (the same as Apps that grow); nothing is removed without its press.
import { Button } from "@mini/kit";
import { usageInfo } from "../../state/usage";
import { installedUse } from "./installedUse";

export function InstalledUseLine({ app, onRemove }: { app: Parameters<typeof installedUse>[0] & { manifest: { name: string } }; onRemove: (id: string) => void }) {
  const u = installedUse(app, usageInfo.value);
  if (!u) return null;
  return (
    <span class="lib-use" data-testid="installed-use" data-nudge={u.nudge ? "1" : undefined}>
      <span class="lib-use-bar" aria-hidden="true"><span class="lib-use-fill" style={{ width: `${Math.round(u.share * 100)}%` }} /></span>
      <span class="muted">{u.text}</span>
      {u.nudge && <Button size="sm" kind="ghost" label={`Uninstall ${app.manifest.name}…`} onClick={(e) => { e.stopPropagation(); onRemove(app.id); }}>Uninstall…</Button>}
    </span>
  );
}
