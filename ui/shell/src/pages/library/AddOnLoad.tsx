// Add-on performance warning (Portal flow LIB-15, D32; Labs: labs.addonperf). Two places show it: the Library's sheet for a
// host app (AppDetail) and the host's own settings, under Add-ons (AppSettings). Both read the same count, the add-on frames
// open in this window (state/addOnLoad.ts), and show nothing below three. "Open System Monitor" opens Diagnostics on those
// add-ons; "Turn off" and the Add-ons switches use the app's usual Enabled switch (`api.enable`), the same path as Library ›
// Installed, which asks nothing first. Nothing is refused and nothing is sent anywhere.
import { useEffect } from "preact/hooks";
import { Banner, Button, ErrorNote, Section, SettingRow, Toggle, textPx } from "@mini/kit";
import { api } from "../../api/client";
import { appById, apps } from "../../state";
import { labAddonPerf } from "../../state/labSignals";
import { SYSMON_APP } from "../../state/labs";
import { liveFrames } from "../../state/liveFrames";
import { addOnHosts, addOnWarning, hostLoad, kindOf, monitorParams, refreshAddOnHosts, type HostLoad } from "../../state/addOnLoad";
import { useAction } from "../common/hooks";

type OpenApp = (appId: string, viewId?: string, params?: unknown) => void;

const nameOf = (id: string) => appById.value.get(id)?.manifest.name ?? id;
const framesText = (n: number) => (n === 1 ? "1 frame open" : `${n} frames open`);

/** The add-on frames open in `hostId` while the lab is on (null while it is off), keeping the add-ons' hosts read. */
export function useAddOnLoad(hostId: string): HostLoad | null {
  const on = labAddonPerf.value;
  const list = apps.value;
  useEffect(() => { if (on) void refreshAddOnHosts(list, (id) => api.app(id)); }, [on, list]);
  if (!on) return null;
  return hostLoad(hostId, liveFrames.value, addOnHosts.value, nameOf);
}

/**
 * The warning, when three or more add-on frames are open in the host: how many, that each costs memory and processor time,
 * a link to System Monitor and (with `offButtons`) a Turn off button for each add-on with frames open.
 */
export function AddOnWarningNote(props: { hostId: string; hostName: string; openApp: OpenApp; offButtons?: boolean; onTurnedOff?: (id: string) => void; toast?: (t: string) => void }) {
  const load = useAddOnLoad(props.hostId);
  const off = useAction();
  const w = load ? addOnWarning(load, props.hostName) : null;
  if (!load || !w) return null;
  const monitor = appById.value.get(SYSMON_APP);
  const turnOff = async (id: string) => {
    const ok = await off.run(() => api.enable(id, false));
    if (ok === undefined) return;
    props.toast?.(`${nameOf(id)} turned off`);
    props.onTurnedOff?.(id);
  };
  return (
    <div data-testid="addon-warning" data-count={w.count}>
      <Banner tone="warn" role="note" title={w.title}
        action={monitor?.enabled ? <Button size="sm" onClick={() => props.openApp(SYSMON_APP, "diagnostics", monitorParams(load, props.hostName))}>Open System Monitor</Button> : undefined}>
        {w.body}
        {props.offButtons !== false && (
          <ul data-testid="addon-warning-list" style={{ margin: "var(--sp-15) 0 0", padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: "var(--sp-1)" }}>
            {load.addOns.map((a) => (
              <li data-addon={a.id} style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", fontSize: textPx(12.5) }}>
                <span style={{ flex: 1, minWidth: 0 }}><b style={{ fontWeight: "var(--fw-semibold)" }}>{a.name}</b><span class="muted"> · {framesText(a.frames)}</span></span>
                <Button size="sm" kind="ghost" disabled={off.busy || appById.value.get(a.id)?.required === true} onClick={() => { void turnOff(a.id); }}>Turn off</Button>
              </li>
            ))}
          </ul>
        )}
      </Banner>
      <ErrorNote error={off.error} />
    </div>
  );
}

/**
 * A host app's settings, Add-ons: the warning (its Turn off is the switches here), then each installed add-on for this host
 * with its frames open and its Enabled switch. Nothing while the lab is off or the host has no add-ons installed.
 */
export function HostAddOns(props: { hostId: string; hostName: string; openApp: OpenApp; onChanged?: () => void; toast?: (t: string) => void }) {
  const load = useAddOnLoad(props.hostId);
  const toggle = useAction();
  if (!load) return null;
  const hosts = addOnHosts.value;
  const mine = apps.value.filter((a) => a.id !== props.hostId && kindOf(a) === "plugin" && hosts.get(a.id)?.includes(props.hostId))
    .sort((a, b) => a.manifest.name.localeCompare(b.manifest.name));
  if (!mine.length && !load.frames) return null;
  const open = new Map(load.addOns.map((a) => [a.id, a.frames]));
  return (
    <div data-app-section="addons" data-testid="host-addons">
      <Section title="Add-ons" sub={`Add-ons installed for ${props.hostName}. Each frame an add-on opens uses its own memory and processor time.`}>
        <AddOnWarningNote hostId={props.hostId} hostName={props.hostName} openApp={props.openApp} offButtons={false} />
        <div class="card" style={{ padding: "var(--sp-05) var(--sp-4)" }}>
          {mine.map((a, i) => (
            <div data-addon={a.id}>
              <SettingRow first={i === 0} title={a.manifest.name} sub={!a.enabled ? "Turned off. Its data stays." : open.get(a.id) ? framesText(open.get(a.id)!) : "No frames open"}
                control={<Toggle label={`Enable ${a.manifest.name}`} on={a.enabled} disabled={a.required || toggle.busy} onChange={async (on) => {
                  const ok = await toggle.run(() => api.enable(a.id, on));
                  if (ok === undefined) return;
                  props.toast?.(`${a.manifest.name} turned ${on ? "on" : "off"}`);
                  props.onChanged?.();
                }} />} />
            </div>
          ))}
        </div>
        <ErrorNote error={toggle.error} />
      </Section>
    </div>
  );
}
