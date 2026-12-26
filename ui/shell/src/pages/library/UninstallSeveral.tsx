// One question for uninstalling several apps: it names every one of them, and asks once what to do with their data. They then go
// one at a time, each marked in the list as it is done. It cannot be closed while they go.
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon, Radio, Spinner } from "@mini/kit";
import type { ContextsTree } from "@mini/types";
import { api, type ShellApp } from "../../api/client";
import { announce } from "../../state/announce";
import { bytes } from "../common/format";
import { useLoad } from "../common/hooks";
import { scopeLabel } from "../common/scopes";
import { AppIcon, ConfirmDialog } from "../common/ui";
import { appCount, type TidyRun } from "./installedTidy";
import { uninstallSub } from "./logic";
import { oneByOne, uninstallOne } from "./tidyRun";

export function UninstallSeveral({ apps, tree, onBusy, onClose, onDone }: {
  apps: readonly ShellApp[]; tree?: ContextsTree; onBusy: (b: boolean) => void; onClose: () => void; onDone: (run: TidyRun, purged: boolean) => void;
}) {
  const [purge, setPurge] = useState(false);
  const [at, setAt] = useState(-1);
  const busy = at >= 0;
  const running = useRef(false);
  const gone = useRef(false);
  useEffect(() => () => { gone.current = true; }, []);
  // How much Delete my data now erases, when the host can say.
  const sizes = useLoad(() => Promise.all(apps.map((a) => api.app(a.id).then((x) => x.storageBytes ?? 0, () => 0))), []);
  const size = (sizes.data ?? []).reduce((n, x) => n + x, 0);
  const one = apps.length === 1 ? apps[0] : undefined;
  const what = one ? one.manifest.name : appCount(apps.length);
  // Said once when it is the same for every app, else beside each name.
  const subs = new Set(apps.map((a) => uninstallSub({ scope: a.scope }, tree)));
  const sub = one ? uninstallSub(one, tree) : subs.size === 1 ? [...subs][0]?.replace("removes it", "removes them") : "Each one is removed from the place beside its name.";

  const go = async () => {
    if (running.current) return;
    running.current = true;
    onBusy(true);
    const run = await oneByOne(apps, uninstallOne(purge), {
      goOn: () => !gone.current,
      onStep: (i, a) => { setAt(i); announce(`Uninstalling ${a.manifest.name}, ${i + 1} of ${apps.length}`); },
    });
    onBusy(false);
    onDone(run, purge);
  };
  return (
    <ConfirmDialog title={`Uninstall ${what}?`} sub={sub} danger busy={busy} width={480}
      confirm={`Uninstall ${one ? "" : appCount(apps.length)}${purge ? `${one ? "" : " "}and delete data` : ""}`.trim()} busyLabel={`Uninstalling ${at + 1} of ${apps.length}…`}
      onConfirm={() => void go()} onClose={() => { if (!running.current) onClose(); }}>
      <ul class="lib-going" aria-label="Apps to uninstall">
        {apps.map((a, i) => {
          const others = (a.installs?.length ?? 1) > 1;
          const beside = [subs.size > 1 ? scopeLabel(a.scope, tree) : "", others ? "Your other copy stays" : ""].filter(Boolean).join(" · ");
          return (
            <li key={a.id} data-state={i < at ? "past" : i === at ? "now" : undefined}>
              <AppIcon appId={a.id} name={a.manifest.name} category={a.manifest.category} size={24} />
              <span class="lib-going-t"><span>{a.manifest.name}</span>{beside && <span class="muted">{beside}</span>}</span>
              {i === at ? <span aria-hidden="true" class="lib-going-s"><Spinner size={12} /></span> : i < at && <span aria-hidden="true" class="lib-going-s"><Icon name="check" size={13} /></span>}
            </li>
          );
        })}
      </ul>
      <fieldset class="lib-going-data" disabled={busy}>
        <legend class="sr-only">What to do with {one ? "its" : "their"} data</legend>
        <Radio name="tidy-purge" checked={!purge} onChange={() => setPurge(false)} label={<b>Keep my data</b>} sub={`It stays on this computer for 30 days, so reinstalling brings it back.`} />
        <Radio name="tidy-purge" checked={purge} onChange={() => setPurge(true)} label={<b>Delete my data now</b>}
          sub={`Everything ${one ? one.manifest.name : "these apps"} saved here${size ? ` (${bytes(size)})` : ""} is erased, ${one ? "its" : "their"} settings too. This cannot be undone.`} />
      </fieldset>
    </ConfirmDialog>
  );
}
