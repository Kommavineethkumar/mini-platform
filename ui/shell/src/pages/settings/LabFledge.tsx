// Settings › Labs, under Fledge while it is on: the apps that have their own window and launcher on this computer
// (state/fledge.ts, docs/design/fledge.md step 6), each with its icon, whether its window is open, Open and Remove. Remove
// closes the app's own window and takes its icon out of the Dock, the taskbar or the app launcher; the app stays in Mini.
import { useState } from "preact/hooks";
import { AppIcon, Button } from "@mini/kit";
import { onLinux } from "../../state/desktopWords";
import { api } from "../../api/client";
import { listOwnApps, openOwnApp, removeOwnApp, type OwnApp } from "../../state/fledge";
import { isDesktop } from "../../state/popWindows";
import { appById, askConfirm } from "../../state/store";
import { humanError } from "../common/errors";
import { useLoad } from "../common/hooks";

const nameOf = (a: OwnApp): string => appById.value.get(a.appId)?.manifest.name ?? a.name;

export function FledgeApps({ toast }: { toast: (text: string) => void }) {
  const desktop = isDesktop();
  const list = useLoad(() => (desktop ? listOwnApps() : Promise.resolve([] as OwnApp[])), [desktop]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const act = async (a: OwnApp, f: () => Promise<unknown>, done: string) => {
    setBusy(a.appId); setError(null);
    try { await f(); toast(done); }
    catch (e) { setError(`${nameOf(a)}: ${humanError(e)}`); }
    finally { setBusy(null); void list.reload(); }
  };
  const remove = (a: OwnApp) => askConfirm({
    title: `Remove ${nameOf(a)} as an app of its own?`,
    body: `Its window closes and its icon leaves ${onLinux("the taskbar and the app launcher", "the Dock, the taskbar or the app launcher")}. The app stays in Mini, with everything in it.`,
    confirm: "Remove", danger: true,
    run: () => act(a, () => removeOwnApp(a.appId), `${nameOf(a)} is back to being part of Mini only.`),
  });

  const apps = list.data ?? [];
  return (
    <div class="set-help" role="note" aria-label="Apps on their own" data-fledge-apps>
      <div><strong>Apps on their own</strong></div>
      {!desktop ? <div>Open as an app works in the Mini desktop app.</div>
        : list.error && !list.data ? <div role="alert">Mini could not list them. {list.error}</div>
        : list.loading && !list.data ? <div>Looking…</div>
        : apps.length === 0 ? <div>No app has its own window yet. In a pane's View options, choose Open as an app.</div>
        : apps.map((a) => (
          <div key={a.appId} data-own-app={a.appId} style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", marginTop: "var(--sp-2)" }}>
            <AppIcon src={api.iconUrl(a.appId)} size={20} fallback="box" />
            <span style={{ flex: 1, minWidth: 0 }}>
              {nameOf(a)}
              {a.running && <span class="muted" data-running> · <span aria-hidden="true" style={{ color: "var(--ok)" }}>●</span> Running</span>}
            </span>
            <Button size="sm" disabled={busy === a.appId} onClick={() => void act(a, () => openOwnApp(a.appId), a.running ? `${nameOf(a)} is in front.` : `${nameOf(a)} is opening in its own window.`)}>Open</Button>
            <Button size="sm" kind="ghost" disabled={busy === a.appId} onClick={() => remove(a)}>Remove</Button>
          </div>
        ))}
      {error && <div role="alert" style={{ color: "var(--danger-ink)" }}>{error}</div>}
    </div>
  );
}
