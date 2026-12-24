// Settings › Diagnostics: a doorway to the System Monitor app (apps/sysmon), which draws the live charts, the disk use and the
// "Copy diagnostics" report. When the app has a Diagnostics page surface that is on (`settings-page`, `section: "diagnostics"`,
// CONTRACT § 3.14), the page is drawn here, in the Settings layout. Otherwise: installed, open its Diagnostics page; not
// installed, install it from here. The numbers live in the app, so there is one place to look and one place that asks for
// permission to read them. Above it, a short Host and Shell summary from what the shell already reads, with an inline Copy
// diagnostics (flow SET-29, DiagnosticsSummary.tsx). The logs below are Mini's own and stay here either way. Last, under
// "More options", one row records a slow moment for support (SlowMomentRow.tsx).
import { useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { api } from "../../api/client";
import { apps as appsSignal, catalogVersion } from "../../state";
import { InstallFlow, type InstallTarget } from "../library/InstallFlow";
import { installSource, type RichEntry } from "../library/logic";
import { useContexts } from "../common/data";
import { useLoad } from "../common/hooks";
import type { PageProps } from "../common/shell";
import { LogActions } from "./LogActions";
import { WidgetCosts } from "./WidgetCosts";
import { VerboseLogs } from "./VerboseLogs";
import { MoreOptions, SectionHead, Setting, SettingGroup } from "./SettingsUi";
import { diagnosticsOffer, SYSMON_ID, SYSMON_VIEW } from "./diagnosticsModel";
import { replacement, surfaces } from "../../state/surfaces";
import { SurfacePage } from "./SurfacePage";
import { HostShellSummary } from "./DiagnosticsSummary";
import { SlowMomentRow } from "./SlowMomentRow";

export function Diagnostics(props: PageProps) {
  const tree = useContexts();
  const catalog = useLoad(() => api.catalog().catch(() => [] as unknown[]), [catalogVersion.value, appsSignal.value]);
  const [flow, setFlow] = useState<InstallTarget | undefined>();
  const offer = diagnosticsOffer(appsSignal.value ?? [], catalog.data);
  const page = replacement(surfaces.value, "diagnostics");

  const install = () => {
    if (offer.kind !== "install") return;
    const e = offer.entry;
    setFlow({ source: installSource(e as unknown as RichEntry), name: e.name, icon: e.icon, category: e.category });
  };

  return (
    <>
      <SectionHead title="Diagnostics" sub="Mini's own memory, processor and disk use, and its logs." />
      <HostShellSummary toast={props.toast} />
      {page && (
        <SettingGroup id="system-monitor" title={page.appName} sub="Live charts, disk use by folder, and a report you can copy for support.">
          <SurfacePage page={page} />
        </SettingGroup>
      )}
      {!page && <SettingGroup id="system-monitor-group" title="System Monitor" sub="Live charts, disk use by folder, and a report you can copy for support.">
        {offer.kind === "open" && (
          <Setting id="system-monitor" title="Open Diagnostics" sub="Also shows a small status in the sidebar and a widget on the Dashboard."
            help="Only Mini is measured, never your other programs. The report you can copy has no addresses, file names or personal data."
            control={<Button kind="primary" icon="cpu" onClick={() => props.openApp(SYSMON_ID, SYSMON_VIEW)}>Open Diagnostics</Button>} />
        )}
        {offer.kind === "disabled" && (
          <Setting id="system-monitor" title="System Monitor is off" sub="It is installed but switched off."
            control={<Button onClick={() => props.navigate("library", { appId: SYSMON_ID })}>Turn on System Monitor</Button>} />
        )}
        {offer.kind === "install" && (
          <Setting id="system-monitor" title="Install System Monitor" sub="You will be asked before it can read Mini's resource use."
            control={<Button kind="primary" icon="download" onClick={install}>Install System Monitor</Button>} />
        )}
        {offer.kind === "missing" && (
          <Setting id="system-monitor" title="System Monitor" sub="It is not in the library this Mini can see."
            control={<Button onClick={() => props.navigate("library", { tab: "apps" })}>Open the Library</Button>} />
        )}
      </SettingGroup>}
      <SettingGroup id="services-link" title="Services and background tasks">
        <Setting id="open-running" title="Background tasks" sub="What runs in the background and what it costs." help="When it last ran and runs next. Pause or turn off any of it there."
          control={<Button icon="refresh" onClick={() => props.navigate("settings", { section: "running" })}>Open Background tasks</Button>} />
      </SettingGroup>
      <WidgetCosts />
      <SettingGroup id="logs" title="Logs" sub="For when something goes wrong and you want to send support what Mini wrote down.">
        <div style={{ padding: "var(--sp-1) 0 var(--sp-15)" }}><LogActions /></div>
        <VerboseLogs />
      </SettingGroup>
      {/* Simple first: a recording for support is wanted rarely, so it waits under "More options". Search and the command bar open it. */}
      <MoreOptions groups name="slow-moment-more" summary="More options · slow-moment recording">
        <SettingGroup id="slow-moment-group" title="Slow moments" sub="When Mini feels slow, record it and send the file to support.">
          <SlowMomentRow offer={offer} navigate={props.navigate} />
        </SettingGroup>
      </MoreOptions>
      {flow && <InstallFlow target={flow} tree={tree.data} toast={props.toast} onClose={() => setFlow(undefined)} onDone={() => { setFlow(undefined); catalog.reload(); }} />}
    </>
  );
}
