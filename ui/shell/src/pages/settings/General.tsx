// General: theme, motion, text size, start page, sidebar.
import { useEffect, useState } from "preact/hooks";
import { Button, ErrorNote, Locked, formatShortcut, getTextSize, onMotion, onTextSize, reducedMotion, Segmented, Select, SettingRow, setMotion, setTextSize, TEXT_SIZES, type TextSize } from "@mini/kit";
import { apps as installedApps, launchable, motionPref, setTheme, themePref, type ThemePref } from "../../state";
import { chooseIsland } from "../../state/islandChoice";
import { presenter } from "../../state/islandWire";
import { sidebarCollapsed, sidebarHidden, sidebarHoverReveal, sidebarTint, setSidebarTint, sidebarTransparency, setSidebarTransparency } from "../../state/store";
import { startOptions } from "../../state/startPage";
import { detachedSidebarScope, setDetachedSidebarScope, setSidebarLayout, sidebarLayout, type DetachedSidebarScope } from "../../state/sidebar";
import { LAYOUTS, type SidebarLayout } from "../../state/sidebarModel";
import { useAction } from "../common/hooks";
import { Loading } from "../common/ui";
import type { PageProps } from "../common/shell";
import { useCoreSettings } from "./core";
import { SectionHead } from "./SettingsUi";
import { Background } from "./Background";
import { QuicklinksEditor } from "./Quicklinks";
import { layoutMode, LAYOUT_MODES, setLayoutMode, type LayoutMode } from "../../state/layoutMode";
import { surfaceAppFor } from "../../state/layoutModeModel";

export function General(props: PageProps) {
  const cs = useCoreSettings();
  const act = useAction();
  const apps = launchable.value;
  const startChoices = startOptions(apps.map((a) => ({ id: a.id, name: a.manifest.name })));
  // The host's default ("home") and apps that are gone behave like "restore" (see state/store.ts), so show that.
  const rawStart = cs.get<string>("general.startPage", "restore");
  const start = startChoices.some((o) => o.value === rawStart) ? rawStart : "restore";
  // The organization fixed where Mini opens in its workspaces (dashboard.startPage): the host says so, and saving would be refused.
  const startLocked = cs.get<boolean>("general.startPageLocked", false) === true;
  const startLabel = rawStart === "home" ? "New tab" : startChoices.find((o) => o.value === rawStart)?.label ?? "Where I left off";
  const collapsed = sidebarCollapsed.value;
  // The applied preference, live: a choice saved on another device or profile arrives through `settings.changed` (PL-20), and
  // "system" shows what the OS asks for (and follows it when that changes).
  const [osReduced, setOsReduced] = useState(() => reducedMotion());
  useEffect(() => {
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const change = () => setOsReduced(reducedMotion());
    media?.addEventListener?.("change", change);
    const off = onMotion(change);
    return () => { media?.removeEventListener?.("change", change); off(); };
  }, []);
  const pref = motionPref.value;
  const motion: "full" | "reduced" = pref === "system" ? (osReduced ? "reduced" : "full") : pref;
  const [reduceTransparency, setReduceTransparency] = useState(() => !!window.matchMedia?.("(prefers-reduced-transparency: reduce)").matches);
  useEffect(() => {
    const media = window.matchMedia?.("(prefers-reduced-transparency: reduce)");
    const change = (e: MediaQueryListEvent) => setReduceTransparency(e.matches);
    media?.addEventListener?.("change", change);
    return () => media?.removeEventListener?.("change", change);
  }, []);
  const transparency = sidebarTransparency.value ?? (reduceTransparency ? 0 : 100);
  // Text size (NU8): kept on this device (the kit's localStorage); live, so another window's choice shows here too.
  const [textSize, setTextSizeShown] = useState<TextSize>(() => getTextSize());
  useEffect(() => {
    const off = onTextSize(setTextSizeShown);
    return () => { off(); };
  }, []);
  const pickMotion = (v: "full" | "reduced") => {
    setMotion(v);
    void cs.save("general.motion", v).catch(() => {});
  };
  return (
    <>
      <SectionHead title="General" sub="How Mini looks and where it opens" />
      {cs.loading && !cs.data ? <Loading rows={3} /> : (
        <div class="card" style={{ padding: "2px 16px" }}>
          <SettingRow first title="Theme" sub="System follows your Mac."
            control={<Segmented<ThemePref> label="Theme" value={themePref.value} onChange={setTheme} items={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }, { value: "system", label: "System" }]} />} />
          <SettingRow title="Motion" sub="Reduced keeps fades and drops movement, pulses and shimmer. Mini starts from your system's Reduce motion setting."
            control={<Segmented<"full" | "reduced"> label="Motion" value={motion} onChange={pickMotion} items={[{ value: "full", label: "Full" }, { value: "reduced", label: "Reduced" }]} />} />
          <SettingRow title="Text size" sub="Small is 90 %, Large 115 % and Larger 130 % of Mini's text; rows and buttons grow with it. Kept on this device."
            control={<Segmented<TextSize> label="Text size" value={textSize} onChange={setTextSize} items={TEXT_SIZES.map((s) => ({ value: s.id, label: s.label }))} />} />
          <SettingRow title="Start page" sub={startLocked ? "Your organization decides what Mini shows when it opens in its workspaces." : "What Mini shows when it opens."}
            control={startLocked
              ? <span style={{ display: "inline-flex", alignItems: "center", gap: 10, fontSize: "var(--fs-body)" }}><span>{startLabel}</span><Locked text="Set by your organization" /></span>
              : <Select width={240} value={start} onChange={(v) => void act.run(() => cs.save("general.startPage", v))}
                options={startChoices} />} />
          <SettingRow title="Sidebar" sub="Collapse it to a narrow rail to give panes more room."
            control={<Segmented<"full" | "rail"> label="Sidebar" value={collapsed || sidebarHidden.value ? "rail" : "full"} onChange={(v) => { sidebarHidden.value = false; sidebarCollapsed.value = v === "rail"; }} items={[{ value: "full", label: "Expanded" }, { value: "rail", label: "Collapsed" }]} />} />
          <SettingRow title="Sidebar hover reveal" sub="Show the sidebar when the pointer pauses at the edge or over the collapsed rail."
            control={<Segmented<"on" | "off"> label="Sidebar hover reveal" value={sidebarHoverReveal.value ? "on" : "off"} onChange={(v) => { sidebarHoverReveal.value = v === "on"; }} items={[{ value: "on", label: "On" }, { value: "off", label: "Off" }]} />} />
          <SettingRow title="Sidebar color" sub="Tint the sidebar while keeping its glass translucent."
            control={<Select label="Sidebar color" width={180} value={sidebarTint.value} onChange={setSidebarTint} options={[{ value: "clear", label: "Clear" }, { value: "orange", label: "Orange" }, { value: "green", label: "Green" }, { value: "blue", label: "Blue" }]} />} />
          {document.documentElement.classList.contains("mini-vibrant") && document.documentElement.classList.contains("mini-macos") && <SettingRow title="Sidebar transparency" sub="Adjusts the sidebar overlay: 0% is opaque and 100% removes the overlay. The native material may remain opaque, especially with Reduce Transparency enabled."
            control={<div style={{ display: "flex", alignItems: "center", gap: 8 }}><input type="range" min="0" max="100" step="1" aria-label="Sidebar transparency" value={transparency} onInput={(e) => setSidebarTransparency(Number(e.currentTarget.value))} /><span>{transparency}%</span></div>} />}
          <SettingRow title="Sidebar layout" sub="Browser lists favourites, tabs and your apps' sections; Day puts today on a timeline; Stacks keeps one pile on screen. Each window remembers its own."
            control={<Segmented<SidebarLayout> label="Sidebar layout" value={sidebarLayout.value} onChange={(v) => setSidebarLayout(v, "default")} items={LAYOUTS.map((l) => ({ value: l.id, label: l.label }))} />} />
          <SettingRow title="Detached window sidebar" sub="Choose whether opening the sidebar in a detached window shows only that window's open app context or the full workspace."
            control={<Segmented<DetachedSidebarScope> label="Detached window sidebar" value={detachedSidebarScope.value} onChange={setDetachedSidebarScope} items={[{ value: "app", label: "Current app only" }, { value: "workspace", label: "Full workspace" }]} />} />
          <SettingRow title="Layout mode" sub={layoutMode.value === "shell" ? `Workspace shows the sidebar, panes and every app. The others give one app the whole window; ${formatShortcut("Mod+K")} and ${formatShortcut("Mod+\\")} still reach everything.` : `${LAYOUT_MODES.find((m) => m.id === layoutMode.value)?.hint}. ${formatShortcut("Mod+K")} and ${formatShortcut("Mod+\\")} still reach everything.`}
            control={<Select<LayoutMode> label="Layout mode" width={180} value={layoutMode.value} onChange={setLayoutMode}
              options={LAYOUT_MODES.filter((m) => m.id === "shell" || m.id === layoutMode.value || surfaceAppFor(m.id, installedApps.value)).map((m) => ({ value: m.id, label: m.label }))} />} />
          <SettingRow title="Top-bar island" sub={chooseIsland(installedApps.value, presenter.value === "app").text}
            control={<Button onClick={() => props.navigate("library", { tab: chooseIsland(installedApps.value, presenter.value === "app").kind === "island" ? "installed" : "apps", sub: "" })}>{chooseIsland(installedApps.value, presenter.value === "app").kind === "island" ? "Manage" : "Get Island"}</Button>} />
          <SettingRow title="Welcome tour" sub="Run first-time setup again to add apps, a model or an organisation." control={<Button onClick={() => props.navigate("onboarding")}>Open</Button>} />
        </div>
      )}
      {!(cs.loading && !cs.data) && (
        <div class="card" style={{ padding: "12px 16px", display: "flex", flexDirection: "column", gap: 10 }}>
          <div>
            <div style={{ fontSize: "var(--fs-body)", fontWeight: 500 }}>Quicklinks</div>
            <div class="muted" style={{ fontSize: "var(--fs-sm)", marginTop: 2 }}>Open a site from {formatShortcut("Mod+K")} by name. Put {"{query}"} in the address to search it: "docs sdk" opens your docs search for "sdk".</div>
          </div>
          <QuicklinksEditor value={cs.get<unknown>("palette.quicklinks", [])} save={cs.save} />
        </div>
      )}
      <Background toast={props.toast} />
      <ErrorNote error={act.error ?? cs.error} />
    </>
  );
}
