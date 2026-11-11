// Settings › Diagnostics: a doorway to the System Monitor app (apps/sysmon), which draws the live charts, the disk use and the
// "Copy diagnostics" report. When the app has a Diagnostics page surface that is on (`settings-page`, `section: "diagnostics"`,
// CONTRACT § 3.14), the page is drawn here, in the Settings layout. Otherwise: installed, open its Diagnostics page; not
// installed, install it from here. The numbers live in the app, so there is one place to look and one place that asks for
// permission to read them. The logs below are Mini's own and stay here either way.
import { useState } from "preact/hooks";
import { Button, Section, textPx } from "@mini/kit";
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
import { SectionHead } from "./SettingsUi";
import { diagnosticsOffer, SYSMON_ID, SYSMON_VIEW } from "./diagnosticsModel";
import { replacement, surfaces } from "../../state/surfaces";
import { SurfacePage } from "./SurfacePage";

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
      <SectionHead title="Diagnostics" sub="How much memory, processor and disk space Mini itself uses, and its log files. Only Mini is measured, never your other programs." />
      {page && (
        <Section title={page.appName} sub="Live charts, disk use by folder, and a report you can copy for support, with no addresses, file names or personal data.">
          <SurfacePage page={page} />
        </Section>
      )}
      {!page && <Section title="System Monitor" sub="Live charts, disk use by folder, and a report you can copy for support, with no addresses, file names or personal data.">
        {offer.kind === "open" && (
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <Button kind="primary" icon="cpu" onClick={() => props.openApp(SYSMON_ID, SYSMON_VIEW)}>Open Diagnostics</Button>
            <span class="muted" style={{ fontSize: textPx(12.5) }}>The same app can show a small status in the sidebar and a widget on the Dashboard.</span>
          </div>
        )}
        {offer.kind === "disabled" && (
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <Button onClick={() => props.navigate("library", { appId: SYSMON_ID })}>Turn on System Monitor</Button>
            <span class="muted" style={{ fontSize: textPx(12.5) }}>It is installed but switched off.</span>
          </div>
        )}
        {offer.kind === "install" && (
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <Button kind="primary" icon="download" onClick={install}>Install System Monitor</Button>
            <span class="muted" style={{ fontSize: textPx(12.5) }}>You will be asked before it can read Mini's resource use.</span>
          </div>
        )}
        {offer.kind === "missing" && (
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <Button onClick={() => props.navigate("library", { tab: "apps" })}>Open the Library</Button>
            <span class="muted" style={{ fontSize: textPx(12.5) }}>System Monitor is not in the library this Mini can see.</span>
          </div>
        )}
      </Section>}
      <Section title="Services and background tasks" sub="What runs in the background, when it last ran and ran next, and what it costs. Pause or turn off any of it there.">
        <Button icon="refresh" onClick={() => props.navigate("settings", { section: "running" })}>Open Running</Button>
      </Section>
      <WidgetCosts />
      <Section title="Logs" sub="For when something goes wrong and you want to send support what Mini wrote down.">
        <LogActions />
        <VerboseLogs />
      </Section>
      {flow && <InstallFlow target={flow} tree={tree.data} toast={props.toast} onClose={() => setFlow(undefined)} onDone={() => { setFlow(undefined); catalog.reload(); }} />}
    </>
  );
}
