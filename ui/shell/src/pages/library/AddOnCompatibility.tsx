// AK4. GET /apps?context=current returns one effective install per app, including
// its full manifest. Slim bootstrap rows lack both the extension points and links.
import { Button, textPx } from "@mini/kit";
import type { InstalledApp, Manifest } from "@mini/types";
import { api } from "../../api/client";
import { activeContext, apps } from "../../state/store";
import { useLoad } from "../common/hooks";
import { Cap } from "../common/ui";
import { attachedAddOns, dataLinks, matchPoint, type Match } from "./extensionMatches";
import type { RichEntry } from "./logic";

export function useAddOnInstalls(check: boolean) {
  const snapshot = apps.value;
  const context = activeContext.value;
  const load = useLoad(async () => ({ snapshot, context, rows: check ? await api.apps() : undefined }), [check, snapshot, context]);
  // Never use another workspace's last successful answer during a refresh.
  const rows = load.data?.snapshot === snapshot && load.data.context === context && !load.error && !load.loading ? load.data.rows : undefined;
  return { rows, error: load.error, retry: load.reload };
}

const status: Record<Match, string> = {
  missing: "Dormant. Install this app separately to use the add-on here.",
  disabled: "Dormant. Turn this app on in Library to use the add-on.",
  point: "Dormant. This version of the app does not provide the required extension point.",
  version: "Dormant. The installed extension point version is outside the required range. Check for updates.",
  calls: "Dormant. The app does not support the required calls. Check for updates.",
  compatible: "Point version and calls match. Mini checks permissions when the add-on runs.",
};

interface Props {
  manifest: Partial<Manifest>;
  enabled?: boolean;
  all?: RichEntry[];
  onRelated?: (entry: RichEntry) => void;
  heading?: string;
}

export function CompatibilityRows({ manifest, enabled, all, onRelated, heading, installs }: Props & { installs: ReturnType<typeof useAddOnInstalls> }) {
  const links = dataLinks(manifest);
  if (!links.length) return null;
  return (
    <div data-testid="addon-compatibility" style={{ fontSize: textPx(12.5), overflowWrap: "anywhere" }}>
      <Cap>{heading ?? "Add-on requirements"}</Cap>
      {installs.error ? <div role="status">Mini could not check installed apps. <Button size="sm" onClick={installs.retry}>Try again</Button></div>
        : !installs.rows ? <div role="status">Checking installed apps…</div>
        : links.map((link) => {
          const host = installs.rows?.find((a) => a.id === link.app);
          const entry = all?.find((e) => e.packageId === link.app);
          const match = matchPoint(manifest, link, host);
          const name = host?.manifest.name ?? entry?.name ?? link.app;
          const point = host?.manifest.extensionPoints?.find((p) => p.id === link.point);
          return (
            <div key={link.app + "/" + link.point} data-match={match} style={{ marginTop: "var(--sp-15)" }}>
              <b>{name}</b> · {link.point} {link.range}{point && ` · installed point ${point.version}`}
              <div class="muted">{enabled === false ? "Add-on turned off. " : ""}{status[match]}</div>
              {entry && onRelated && match !== "compatible" &&
                <Button size="sm" onClick={() => onRelated(entry)}>Review {name}</Button>}
            </div>
          );
        })}
    </div>
  );
}

export function AddOnRequirements(props: Props) {
  const installs = useAddOnInstalls(!!dataLinks(props.manifest).length);
  return <CompatibilityRows {...props} installs={installs} />;
}

export function HostConnections({ host, installs, removing = false }: {
  host: InstalledApp; installs: ReturnType<typeof useAddOnInstalls>; removing?: boolean;
}) {
  if (!host.manifest.extensionPoints?.length && !apps.value.some((a) => a.kind === "plugin")) return null;
  const others = installs.rows && attachedAddOns(host.id, installs.rows);
  if (!others) return <div class="muted" role="status">{installs.error ? "Could not check which add-ons depend on this app." : "Checking for installed add-ons…"}</div>;
  if (!others.length) return null;
  return (
    <div data-testid={removing ? "addon-removal" : "addon-connections"} style={{ fontSize: textPx(12.5) }}>
      <Cap>Installed add-ons</Cap>
      {others.map((a) => (
        <div key={a.id}>
          <b>{a.manifest.name}</b>
          {!removing && dataLinks(a.manifest).filter((link) => link.app === host.id).map((link) => (
            <div key={link.point} class="muted">{link.point} {link.range} · {a.enabled ? status[matchPoint(a.manifest, link, host)] : "Add-on turned off."}</div>
          ))}
        </div>
      ))}
      <div class="muted">{removing
        ? "These add-ons stay installed. Their features here will be dormant until a compatible copy of this app is enabled."
        : "Turning this app off leaves its add-ons installed."}</div>
    </div>
  );
}
