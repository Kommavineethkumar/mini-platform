// General: theme, start page, sidebar.
import { Button, ErrorNote, Segmented, Select, SettingRow } from "@mini/kit";
import { launchable, setTheme, themePref, type ThemePref } from "../../state";
import { sidebarCollapsed } from "../../state/store";
import { setSidebarLayout, sidebarLayout } from "../../state/sidebar";
import { LAYOUTS, type SidebarLayout } from "../../state/sidebarModel";
import { useAction } from "../common/hooks";
import { Loading } from "../common/ui";
import type { PageProps } from "../common/shell";
import { useCoreSettings } from "./core";
import { SectionHead } from "./SettingsUi";

export function General(props: PageProps) {
  const cs = useCoreSettings();
  const act = useAction();
  const start = cs.get<string>("general.startPage", "restore");
  const apps = launchable.value;
  const collapsed = sidebarCollapsed.value;
  return (
    <>
      <SectionHead title="General" sub="How Mini looks and where it opens" />
      {cs.loading && !cs.data ? <Loading rows={3} /> : (
        <div class="card" style={{ padding: "2px 16px" }}>
          <SettingRow first title="Theme" sub="System follows your Mac."
            control={<Segmented<ThemePref> label="Theme" value={themePref.value} onChange={setTheme} items={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }, { value: "system", label: "System" }]} />} />
          <SettingRow title="Start page" sub="What Mini shows when it opens."
            control={<Select width={240} value={start} onChange={(v) => void act.run(() => cs.save("general.startPage", v))}
              options={[{ value: "restore", label: "Where I left off" }, { value: "library", label: "Library" }, ...apps.map((a) => ({ value: `app:${a.id}`, label: a.manifest.name }))]} />} />
          <SettingRow title="Sidebar" sub="Collapse it to a narrow rail to give panes more room."
            control={<Segmented<"full" | "rail"> label="Sidebar" value={collapsed ? "rail" : "full"} onChange={(v) => { sidebarCollapsed.value = v === "rail"; }} items={[{ value: "full", label: "Expanded" }, { value: "rail", label: "Collapsed" }]} />} />
          <SettingRow title="Sidebar layout" sub="Browser lists favourites, tabs and your apps' sections; Day puts today on a timeline; Stacks keeps one pile on screen. Each window remembers its own."
            control={<Segmented<SidebarLayout> label="Sidebar layout" value={sidebarLayout.value} onChange={(v) => setSidebarLayout(v, "default")} items={LAYOUTS.map((l) => ({ value: l.id, label: l.label }))} />} />
          <SettingRow title="Welcome tour" sub="Run first-time setup again to add apps, a model or an organisation." control={<Button onClick={() => props.navigate("onboarding")}>Open</Button>} />
        </div>
      )}
      <ErrorNote error={act.error ?? cs.error} />
    </>
  );
}
