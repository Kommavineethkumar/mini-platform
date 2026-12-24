// Appearance: look (and, with the Materials lab, the Material tray), theme, motion, text size (in Accessibility under labs.a11ypreview), the sidebar (layout, colour, transparency, hover, detached windows) and the top bar (its Search entry, Relay chip and Voice button, and its island).
// Split out of General so each page holds one kind of thing; every row has an id that Settings search jumps to.
import { useEffect, useMemo, useState } from "preact/hooks";
import { Button, Checkbox, ErrorNote, Toggle, fontOptions, formatShortcut, getTextFont, getTextSize, onMotion, onTextFont, onTextSize, reducedMotion, Segmented, Select, setMotion, setTextFont, setTextSize, TEXT_SIZES, type MotionPref, type TextFont, type TextSize, Range, trackpadName } from "@mini/kit";
import { rowHere } from "../../state/desktopWords";
import { toast } from "../../state/store";
import { apps as installedApps, motionPref, themePref, type ThemePref } from "../../state";
import { switchTheme } from "../../state/themeWipeShell";
import { glassSupported, lookPref, reduceTransparency } from "../../state/glass";
import { chooseIsland } from "../../state/islandChoice";
import { presenter } from "../../state/islandWire";
import { hideSidebarOnCollapse, setSidebarCollapsed, sidebarCollapsed, sidebarHidden, sidebarHoverReveal, sidebarTint, setSidebarTint, sidebarToggleStyle, sidebarTransparency, setSidebarTransparency, topbarRelayChip, topbarSearchEntry, topbarVoiceButton, type SidebarToggleStyle } from "../../state/store";
import { detachedSidebarScope, resetRowShow, rowShow, setDetachedSidebarScope, setRowShow, setSidebarLayout, sidebarLayout, type DetachedSidebarScope } from "../../state/sidebar";
import { setToolsSide, toolsSide, type ToolsSide } from "../../state/toolsPanel";
import { DEFAULT_ROW_SHOW, ROW_PROPS, sameRowShow } from "../../state/rowFacts";
import { LAYOUTS, type SidebarLayout } from "../../state/sidebarModel";
import type { PageProps } from "../common/shell";
import { useCoreSettings } from "./core";
import { backdropNote, backdropState } from "../../state/windowBackdrop";
import { ACCENTS, DENSITIES, accentPref, colorFilterPref, contrastPref, densityPref, setAccent, setColorFilter, setContrast, setDensity, setIconPack, backdropPref, setTargets, setTransparency, setWindowBackdrop, targetsPref, transparencyPref, type WindowBackdrop, type Accent, type ColorFilter, type Contrast, type Density, type Targets, type Transparency } from "../../state/appearance";
import { labA11yPreview } from "../../state/labs";
import { AccessibilityGroup } from "./AccessibilityPreview";
import { ICON_PACKS, iconPack, type IconPack } from "../../state/iconPacks";
import { ThemePackSetting } from "./ThemePacks";
import { GlassHereSetting, LiquidGlassGroup, LookSetting } from "./LiquidGlass";
import { Loading } from "../common/ui";
import { MoreOptions, Setting, SettingGroup, SectionHead, useWanted } from "./SettingsUi";
import { api } from "../../api/client";
import { useLoad } from "../common/hooks";
import { AutoLookSettings } from "../../frame/AutoLookSettings";
import { LookBefore } from "./LookBefore";
import { AppLooksSettings } from "./AppLooks";
import { appLooks } from "../../state/appLooks";
import { autoPref } from "../../state/autoLook";
import { frameHasTopBar, frameOptionNote, frameSupports, NO_TOP_BAR_NOTE, type SidebarOption } from "../../frame/frames/capabilities";
import { packById, themePackPref } from "../../state/themePack";
import { labMaterials } from "../../state/labSignals";
import { MaterialTray } from "../../frame/MaterialTray";

/**
 * Materials, not themes (lab `labs.materials`), next to Look: the same Material tray as Quick Style, one shared component and
 * one live state, so a choice, its Undo and Glass's note read the same in both. Nothing here while the lab is off.
 */
export function MaterialSetting() {
  if (!labMaterials.value) return null;
  return (
    <Setting id="material" title="Material" sub="Paper, slate or linen for Mini's own bars and heads. Apps keep their colours."
      help={`Each material has a light and a dark face, and Theme picks which. Theme from a photo is read on this device and never uploaded; only the colours taken from it are kept, once every text on them passes a contrast check. Also in the Look panel (${formatShortcut("Mod+Shift+L")}).`}
      control={<div class="mt-set"><MaterialTray place="settings" /></div>} />
  );
}

/** Row details: one box per property a sidebar row may draw (state/rowFacts.ts), and a way back to the defaults once one differs. */
function RowDetails() {
  const show = rowShow.value;
  return (
    <div class="set-checks">
      {ROW_PROPS.map((p) => <Checkbox key={p.id} label={p.label} sub={p.hint} checked={show[p.id]} onChange={(on) => setRowShow(p.id, on)} />)}
      {!sameRowShow(show, DEFAULT_ROW_SHOW) && <Button onClick={resetRowShow}>Reset</Button>}
    </div>
  );
}

export function Appearance(props: PageProps) {
  const cs = useCoreSettings();
  // Accessibility that previews (labs.a11ypreview): motion, text size, transparency and contrast move into their own group,
  // where each choice previews on the real UI before it is kept. Off, the rows stay here; the two settings that lab added
  // show only while they are on, so they can always be turned off.
  const a11yLab = labA11yPreview.value;
  const collapsed = sidebarCollapsed.value;
  // A theme pack's frame draws its own side surface: the sidebar options it ignores are hidden, and one line says why (D-08).
  const frame = packById(themePackPref.value)?.frame ?? "classic";
  const can = (o: SidebarOption) => frameSupports(frame, o);
  const sidebarNote = frameOptionNote(frame);
  // The island lives in Mini's own top bar; a frame without one says so instead of offering it (D-08).
  const topBar = frameHasTopBar(frame);
  // The applied preference, live: a choice saved on another device arrives through `settings.changed`, and "system" shows what the OS asks for.
  const [osReduced, setOsReduced] = useState(() => reducedMotion());
  useEffect(() => {
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const change = () => setOsReduced(reducedMotion());
    media?.addEventListener?.("change", change);
    const off = onMotion(change);
    return () => { media?.removeEventListener?.("change", change); off(); };
  }, []);
  const pref = motionPref.value;
  const motion: "full" | "reduced" | "off" = pref === "system" ? (osReduced ? "reduced" : "full") : pref;
  const transparency = sidebarTransparency.value ?? (reduceTransparency.value ? 0 : 100);
  // Text size (NU8): kept on this device; live, so another window's choice shows here too.
  const [textSize, setTextSizeShown] = useState<TextSize>(() => getTextSize());
  useEffect(() => { const off = onTextSize(setTextSizeShown); return () => { off(); }; }, []);
  // Font: kept on this device like the text size. The installed families are probed once, when the page opens.
  const [textFont, setTextFontShown] = useState<TextFont>(() => getTextFont());
  useEffect(() => { const off = onTextFont(setTextFontShown); return () => { off(); }; }, []);
  const fonts = useMemo(() => fontOptions(textFont), [textFont]);
  const pickMotion = (v: MotionPref) => { setMotion(v); void cs.save("general.motion", v).catch(() => { toast("Mini could not save the motion setting."); }); };
  const island = chooseIsland(installedApps.value, presenter.value === "app");
  const windows = document.documentElement.classList.contains("mini-windows");
  const vibrantMac = document.documentElement.classList.contains("mini-vibrant") && document.documentElement.classList.contains("mini-macos");

  // Simple first: a "More options" opens by itself once something it holds was changed from its default.
  const autoOn = autoPref.value.enabled || autoPref.value.rules.length > 0;
  const appLooksSet = Object.keys(appLooks.value).length > 0;
  // Simple first: a row with nothing to control yet is left out, until a search or a link asks for it.
  const lookAsked = useWanted("look");
  const showLook = glassSupported.value || lookPref.value === "liquid" || lookAsked;
  const relayAsked = useWanted("topbar-relay");
  const relay = useLoad(() => api.relay().catch(() => undefined), []).data;
  const relayState = relay?.status?.state ?? "stopped";
  const remoteUsed = relayState !== "stopped" || relay?.config?.autoStart === true || !!relay?.config?.publicUrl || !!relay?.config?.publicHostname;
  const showRelay = remoteUsed || !topbarRelayChip.value || relayAsked;
  const sidebarExtrasSet = sidebarToggleStyle.value !== "overlay" || !sidebarHoverReveal.value || sidebarTint.value !== "clear" || sidebarTransparency.value !== null || detachedSidebarScope.value !== "app" || !sameRowShow(rowShow.value, DEFAULT_ROW_SHOW);

  if (cs.loading && !cs.data) return <><SectionHead title="Appearance" sub="Theme, text, colours and the sidebar." /><Loading rows={3} /></>;
  return (
    <>
      <SectionHead title="Appearance" sub="Theme, text, colours and the sidebar." />
      <SettingGroup title="Colours">
        <Setting id="theme" title="Theme" sub="Light, dark, or follow your system."
          control={<Segmented<ThemePref> kind="choice" label="Theme" value={themePref.value} onChange={switchTheme} items={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }, { value: "system", label: "System" }]} />} />
        <Setting id="accent" title="Accent colour" sub="Buttons, selection and focus rings." help={`System follows your system's accent colour. Each colour is tuned for light and dark so text on it stays readable. Also in the Look panel (${formatShortcut("Mod+Shift+L")}).`}
          control={<Select<Accent> popup ariaLabel="Accent colour" width={220} value={accentPref.value} onChange={setAccent} options={ACCENTS.map((a) => ({ value: a.id, label: a.label }))} />} />
        {/* Only where Liquid Glass can be drawn: elsewhere the row could not change anything. */}
        {rowHere("appearance", "look") && showLook && <LookSetting />}
        <MaterialSetting />
        {/* Last in the card: its "More options" (your own packs, save a pack as a file) follows it and closes the card. */}
        <ThemePackSetting />
      </SettingGroup>
      {a11yLab && <AccessibilityGroup />}
      <SettingGroup title="Text, icons and spacing">
        {!a11yLab && <>
          <Setting id="text-size" title="Text size" sub="Makes Mini's text smaller or larger." help="Small is 90 %, Large 115 % and Larger 130 % of Mini's text; rows and buttons grow with it. It is kept on this device."
            control={<Segmented<TextSize> kind="choice" label="Text size" value={textSize} onChange={setTextSize} items={TEXT_SIZES.map((s) => ({ value: s.id, label: s.label }))} />} />
        </>}
        <Setting id="font" title="Font" sub="The letters Mini's text is written in." help="Your system's font by default. Google Sans comes with Mini; the others are installed on this device. Code keeps its own font."
          control={<Select<TextFont> ariaLabel="Font" value={textFont} onChange={setTextFont} options={fonts} width={220} />} />
        <Setting id="icon-pack" title="App icons" sub={ICON_PACKS.find((p) => p.id === iconPack.value)?.about ?? ""}
          help="Changes the icon every app is drawn with, everywhere in Mini. An app the chosen set has no icon for keeps its own."
          control={<Segmented<IconPack> kind="choice" label="App icons" value={iconPack.value} onChange={setIconPack} items={ICON_PACKS.map((p) => ({ value: p.id, label: p.name }))} />} />
        <Setting id="density" title="Density" sub="Compact fits more on the screen." help={`Compact makes buttons, rows and fields a little smaller under a mouse or ${trackpadName()}. With touch, targets stay finger-sized.`}
          control={<Segmented<Density> kind="choice" label="Density" value={densityPref.value} onChange={setDensity} items={DENSITIES.map((d) => ({ value: d.id, label: d.label }))} />} />
      </SettingGroup>
      {!a11yLab && (
        <SettingGroup title="Easier to see">
          <Setting id="motion" title="Motion" sub={pref === "system" ? `Follows your system: ${motion === "reduced" ? "Reduced" : "Full"} now.` : pref === "off" ? "Nothing animates." : "Reduced keeps fades, drops movement."} help="Reduced keeps fades and drops movement, pulses and shimmer. Off makes every change instant. Mini starts from your system's Reduce motion setting."
            control={<Segmented<MotionPref> kind="choice" label="Motion" value={pref} onChange={pickMotion} items={[{ value: "system", label: "System" }, { value: "full", label: "Full" }, { value: "reduced", label: "Reduced" }, { value: "off", label: "Off" }]} />} />
          <Setting id="transparency" title="Reduce transparency" sub="Menus, the palette and glass turn solid." help="System follows your system's Reduce transparency. On always turns them solid. Off keeps the glass even when your system's Reduce transparency is on."
            control={<Segmented<Transparency> kind="choice" label="Reduce transparency" value={transparencyPref.value} onChange={setTransparency} items={[{ value: "system", label: "System" }, { value: "reduced", label: "On" }, { value: "full", label: "Off" }]} />} />
          <Setting id="contrast" title="Increase contrast" sub="Stronger borders and secondary text." help="Hairlines, borders and secondary text get stronger, glass turns solid and focus rings get thicker. On also when your system's Increase contrast is on."
            control={<Segmented<Contrast> kind="choice" label="Increase contrast" value={contrastPref.value} onChange={setContrast} items={[{ value: "system", label: "System" }, { value: "more", label: "On" }]} />} />
          {targetsPref.value !== "default" && <Setting id="targets" title="Bigger targets" sub="Finger-sized buttons and rows, even with a mouse."
            control={<Segmented<Targets> kind="choice" label="Bigger targets" value={targetsPref.value} onChange={setTargets} items={[{ value: "default", label: "Off" }, { value: "large", label: "On" }]} />} />}
          {colorFilterPref.value !== "none" && <Setting id="color-filter" title="Colour filter" sub="Draw all of Mini, apps included, in greyscale."
            control={<Segmented<ColorFilter> kind="choice" label="Colour filter" value={colorFilterPref.value} onChange={setColorFilter} items={[{ value: "none", label: "Off" }, { value: "greyscale", label: "Greyscale" }]} />} />}
        </SettingGroup>
      )}
      <LookBefore font={textFont} textSize={a11yLab ? undefined : textSize} />
      <LiquidGlassGroup />
      <MoreOptions groups name="look-more" summary="More options · automatic look, a look for one app" open={autoOn || appLooksSet}>
        {/* What this computer can draw, to read and not to choose. */}
        {rowHere("appearance", "glass-here") && <SettingGroup><GlassHereSetting /></SettingGroup>}
        <AutoLookSettings />
        <AppLooksSettings />
      </MoreOptions>
      <SettingGroup title="Sidebar" sub={sidebarNote}>
        {can("layout") && <Setting id="sidebar-layout" title="Sidebar layout" sub="How the sidebar lists your apps, tabs and day." help="Classic puts your groups on today's timeline, with Day, Groups and Tabs one tap apart, and follows the open app and your split panes; Browser lists favourites, tabs and your apps' sections; Day puts today on a timeline; Groups keeps one group on screen; To do lists open and snoozed items as an inbox. Each window remembers its own."
          control={<Select<SidebarLayout> ariaLabel="Sidebar layout" width={220} value={sidebarLayout.value} onChange={(v) => setSidebarLayout(v, "default")} options={LAYOUTS.map((l) => ({ value: l.id, label: l.label }))} />} />}
        {can("collapse") && <Setting id="sidebar" title="Sidebar" sub="Collapse the sidebar for more room."
          control={<Segmented<"full" | "rail"> kind="choice" label="Sidebar" value={collapsed || sidebarHidden.value ? "rail" : "full"} onChange={(v) => setSidebarCollapsed(v === "rail")} items={[{ value: "full", label: "Expanded" }, { value: "rail", label: "Collapsed" }]} />} />}
        {can("collapse") && <Setting id="sidebar-collapse" title="When collapsed" sub="Keep a strip of icons or hide the sidebar completely."
          control={<Segmented<"rail" | "hidden"> kind="choice" label="When collapsed" value={hideSidebarOnCollapse.value ? "hidden" : "rail"} onChange={(v) => {
            hideSidebarOnCollapse.value = v === "hidden";
            if (sidebarCollapsed.value || sidebarHidden.value) setSidebarCollapsed(true);
          }} items={[{ value: "rail", label: "Show icons" }, { value: "hidden", label: "Hide completely" }]} />} />}
        <Setting id="side-panel" title="Side panel" sub="Where a view you keep beside your work sits." help="In a narrow window it moves into the sidebar."
          control={<Segmented<ToolsSide> kind="choice" label="Side panel" value={toolsSide.value} onChange={setToolsSide} items={[{ value: "right", label: "Right of the window" }, { value: "left", label: "Inside the sidebar" }]} />} />
        {/* Windows only, and always there on Windows: it used to show only with the "Accessibility that previews" lab off. */}
        {windows && <Setting id="window-backdrop" title="Window backdrop" sub={backdropNote(backdropState.value, backdropPref.value) ?? "What shows behind the sidebar. Takes effect the next time Mini starts."} help="Mica needs Windows 11; Acrylic lags while the window is moved or resized."
          control={<Segmented<WindowBackdrop> kind="choice" label="Window backdrop" value={backdropPref.value} onChange={setWindowBackdrop} items={[{ value: "none", label: "None" }, { value: "mica", label: "Mica" }, { value: "acrylic", label: "Acrylic" }]} />} />}
        <MoreOptions name="sidebar-more" summary="More options · colour, movement, what each row shows" open={sidebarExtrasSet}>
        {can("collapse") && <Setting id="sidebar-motion" title="Sidebar toggle style" sub="How the page moves when the sidebar opens or closes."
          help="Instant changes it at once. Overlay floats the sidebar over the page until you press Keep sidebar open. Slide moves both."
          control={<Segmented<SidebarToggleStyle> kind="choice" label="Sidebar toggle style" value={sidebarToggleStyle.value} onChange={(v) => {
            sidebarToggleStyle.value = v;
            if (v === "overlay") setSidebarCollapsed(true);
          }} items={[{ value: "instant", label: "Instant" }, { value: "overlay", label: "Overlay" }, { value: "slide", label: "Slide" }]} />} />}
        <Setting id="side-panel" title="Side panel" sub="Where a view you keep beside your work sits. In a narrow window it moves into the sidebar."
          control={<Segmented<ToolsSide> kind="choice" label="Side panel" value={toolsSide.value} onChange={setToolsSide} items={[{ value: "right", label: "Right of the window" }, { value: "left", label: "Inside the sidebar" }]} />} />
        {/* Windows only, and always there on Windows: it used to show only with the "Accessibility that previews" lab off. */}
        {windows && <Setting id="window-backdrop" title="Window backdrop" sub={backdropNote(backdropState.value, backdropPref.value) ?? "What shows behind the sidebar. Takes effect the next time Mini starts."} help="Mica needs Windows 11; Acrylic lags while the window is moved or resized."
          control={<Segmented<WindowBackdrop> kind="choice" label="Window backdrop" value={backdropPref.value} onChange={setWindowBackdrop} items={[{ value: "none", label: "None" }, { value: "mica", label: "Mica" }, { value: "acrylic", label: "Acrylic" }]} />} />}
        <MoreOptions name="sidebar-more" summary="More options · show on hover, colour, separate windows, what each row shows" open={sidebarExtrasSet}>
        {can("hoverReveal") && <Setting id="sidebar-hover" title="Sidebar hover reveal" sub="Show it when the pointer rests at the edge." help="Off while presenting, while locked and while Mini hides details from others."
          control={<Segmented<"on" | "off"> kind="choice" label="Sidebar hover reveal" value={sidebarHoverReveal.value ? "on" : "off"} onChange={(v) => { sidebarHoverReveal.value = v === "on"; }} items={[{ value: "on", label: "On" }, { value: "off", label: "Off" }]} />} />}
        {can("colour") && <Setting id="sidebar-color" title="Sidebar colour" sub="Tint the glass."
          control={<Select ariaLabel="Sidebar colour" width={220} value={sidebarTint.value} onChange={setSidebarTint} options={[{ value: "clear", label: "Clear" }, { value: "orange", label: "Orange" }, { value: "green", label: "Green" }, { value: "blue", label: "Blue" }]} />} />}
        {vibrantMac && can("transparency") && <Setting id="sidebar-transparency" title="Sidebar transparency" sub="0% is opaque; 100% removes the overlay." help="The native material may remain opaque, especially with Reduce Transparency turned on in macOS."
          control={<Range ariaLabel="Sidebar transparency" min={0} max={100} step={1} value={transparency} onInput={setSidebarTransparency} format={(v) => `${v}%`} />} />}
        <Setting id="detached-sidebar" title="Sidebar in separate windows" sub="What the sidebar shows in a window opened on its own."
          control={<Segmented<DetachedSidebarScope> kind="choice" label="Sidebar in separate windows" value={detachedSidebarScope.value} onChange={setDetachedSidebarScope} items={[{ value: "app", label: "Current app only" }, { value: "workspace", label: "Full workspace" }]} />} />
        {/* A list of boxes, not a control: it takes the width under its title, in columns, instead of a tall strip at the end of the row. */}
        <div class="set-wide">
          <Setting id="sidebar-rows" title="What each row shows" sub="The details drawn on each row in the sidebar."
            help="Applies to the rows of every sidebar layout and to the collapsed rail. A page asking for permission always shows."
            control={<RowDetails />} />
        </div>
        </MoreOptions>
      </SettingGroup>
      <SettingGroup title="Top bar" id={topBar ? undefined : "island"} sub={topBar ? undefined : NO_TOP_BAR_NOTE}>
        {/* SET-09: the band's own entries, each shown or hidden at once (kept on this device). */}
        {topBar && <>
          <Setting id="topbar-search" title="Search in the top bar" sub={`Shows Search and ${formatShortcut("Mod+K")} in the top bar.`} help={`It opens the same bar as ${formatShortcut("Mod+K")} and the sidebar's search.`}
            control={<Toggle label="Search in the top bar" on={topbarSearchEntry.value} onChange={(v) => { topbarSearchEntry.value = v; }} />} />
          {showRelay && <Setting id="topbar-relay" title="Remote sessions in the top bar" sub="Shows which other devices are connected now." help="Hidden, remote access is still in the top bar's Controls menu while it runs."
            control={<Toggle label="Remote sessions in the top bar" on={topbarRelayChip.value} onChange={(v) => { topbarRelayChip.value = v; }} />} />}
          <Setting id="topbar-voice" title="Voice button in the top bar" sub="Starts Voice." help="Hidden, the talk shortcut in Settings › Voice still starts Voice, and the top bar still says when the microphone is in use."
            control={<Toggle label="Voice button in the top bar" on={topbarVoiceButton.value} onChange={(v) => { topbarVoiceButton.value = v; }} />} />
        </>}
        {topBar && <Setting id="island" title="Live activity in the top bar" sub={island.text}
          control={<Button onClick={() => props.navigate("library", { tab: island.kind === "island" ? "installed" : "apps", sub: "" })}>{island.kind === "island" ? "Manage" : "Install Island"}</Button>} />}
      </SettingGroup>
      <ErrorNote error={cs.error} />
    </>
  );
}
