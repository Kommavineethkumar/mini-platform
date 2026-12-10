import { Button } from "@mini/kit";
import type { CatalogEntry, ReleaseChannel } from "@mini/types";
import { api, type ShellApp } from "../../api/client";
import { dedupeCatalog } from "../../state/appList";
import { activeContext, apps, catalogVersion } from "../../state/store";
import { useLoad } from "../common/hooks";
import type { PageProps } from "../common/shell";
import { catalogKey } from "../library/logic";
import { Setting, SettingGroup } from "./SettingsUi";

const channel = (m: { releaseChannel?: ReleaseChannel; category?: string }) =>
  m.releaseChannel ?? (m.category === "labs" ? "labs" : "stable");

type Row = { id: string; label: string; offer?: CatalogEntry; installed?: ShellApp };

function packageRows(entries: CatalogEntry[], installed: ShellApp[]): Row[] {
  const rows = new Map<string, Row>();
  // An offline or withdrawn package must still have an obvious way out.
  for (const app of installed) {
    if (!app.manifest) continue;
    const label = channel(app.manifest);
    if (label !== "stable") rows.set(app.id, { id: app.id, label, installed: app });
  }
  for (const offer of dedupeCatalog(entries)) {
    const id = offer.packageId;
    const label = channel(offer);
    const app = installed.find((a) => a.id === id);
    if (app && app.source !== offer.source) continue;
    if (label === "stable" && !rows.has(id)) continue;
    if (app && !offer.updateAvailable) continue;
    rows.set(id, { id, label: rows.get(id)?.label ?? label, offer, installed: app });
  }
  return [...rows.values()];
}

export function PackageLabs({ navigate }: PageProps) {
  const installed = apps.value;
  const revision = catalogVersion.value;
  const context = JSON.stringify(activeContext.value);
  const load = useLoad(async () => ({ context, revision, entries: (await api.catalogWithStatus()).entries }), [context, revision, installed]);
  const entries = !load.error && load.data && load.data.context === context && load.data.revision === revision ? load.data.entries : [];
  const rows = packageRows(entries, installed);
  if (!rows.length && !load.error) return null;

  return (
    <SettingGroup title="Installable experiments" data-testid="package-labs"
      sub="Review permissions in the Library. You can turn an experiment off or remove it there.">
      {load.error && <Setting title="The catalog is unavailable" control={<Button disabled={load.loading} onClick={() => void load.reload()}>Retry</Button>} />}
      {rows.map(({ id, label, offer, installed: app }) => (
        <Setting key={id} id={`package-${id}`} title={app?.manifest.name ?? offer?.name}
          sub={<>{label === "beta" ? "Beta" : "Labs"} · {app ? `${app.version} · ${app.enabled ? "On" : "Off"}` : offer?.version}
            {app && offer && ` · ${channel(offer)} ${offer.version} available`}<br />{app?.manifest.description ?? offer?.description}</>}
          control={<>
            {offer && <Button size="sm" onClick={() => navigate("library", { tab: "apps", offerKey: catalogKey(offer), at: Date.now() })}>{app ? "Review update" : "Review"}</Button>}
            {app && <Button size="sm" kind="ghost" onClick={() => navigate("library", { appId: id })}>Manage</Button>}
          </>} />
      ))}
    </SettingGroup>
  );
}
