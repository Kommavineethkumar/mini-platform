// General: where Mini opens, how it lays out (start in the strip), quicklinks, running in the background, first-run
// tips, the welcome tour. (Look and feel: Appearance.)
import { useState } from "preact/hooks";
import { ErrorNote, Icon, Select, Toggle, formatShortcut, Button } from "@mini/kit";
import { contexts, apps as installedApps, launchable } from "../../state";
import { arrangeHome } from "../../frame/homeArrangeCommands";
import { homeArranged } from "../../state/homeArrangeStore";
import { lockedStartLine, startLabel as labelOfStart, startOptions } from "../../state/startPage";
import { layoutMode, LAYOUT_MODES, setLayoutMode, type LayoutMode } from "../../state/layoutMode";
import { surfaceAppFor } from "../../state/layoutModeModel";
import { useAction } from "../common/hooks";
import { Loading } from "../common/ui";
import type { PageProps } from "../common/shell";
import { api } from "../../api/client";
import { getSetting, useCoreSettings } from "./core";
import { MoreOptions, Setting, SettingGroup, SectionHead, useWanted } from "./SettingsUi";
import { palettePins } from "../../frame/palette/pins";
import { launcherSettings } from "../../state/launcherSettings";
import { parseQuicklinks } from "../../state/quicklinks";
import { Background } from "./Background";
import { ChangedSettings } from "./ChangedSettings";
import { ProfileRows } from "./ProfileRows";
import { SettingsFileRows } from "./SettingsFileRows";
import { QuicklinksEditor } from "./Quicklinks";
import { LinkApps } from "./LinkApps";
import { WhereYouAre } from "./WhereYouAre";
import { TipsSoFar } from "./TipsSoFar";
import { openBringIn } from "../../frame/bringIn/store";
import { DEFAULTS_KEY, linkChoices } from "../../state/intents";
import { labBar, labMoving, labSeasons, SPOKEN_COMMANDS_KEY } from "../../state/labSignals";
import { voiceAvailable } from "../../frame/voice/start";
import { YourLauncher, launcherSummary } from "./YourLauncher";
import { foundWords } from "../../state/foundWords";
import { keptSearches } from "../../state/keptSearches";
import { seasonWhyNow } from "../../state/seasonsStore";
import { setTipsOff, tipsOff } from "../../state/firstHints";
import { hasSavedEdits, revertToOriginal, saved as layoutEditSaved, setLayoutEnabled, startEdit } from "../../state/layoutEdit";
import { START_IN_STRIP_KEY } from "../../state/stageModeModel";
import { startTour } from "../../state/welcomeTour";

const storedQuicklinks = async (): Promise<unknown> => getSetting<unknown>(await api.coreSettings(), "palette.quicklinks", []);

export function General(props: PageProps) {
  const cs = useCoreSettings();
  const act = useAction();
  // Goes up when something was put back from Changed from default: the rows that read the host then read it again.
  const [putBack, setPutBack] = useState(0);
  const apps = launchable.value;
  const startChoices = startOptions(apps.map((a) => ({ id: a.id, name: a.manifest.name })));
  // The host's default ("home") and apps that are gone behave like "restore" (see state/store.ts), so show that.
  const rawStart = cs.get<string>("general.startPage", "restore");
  const start = startChoices.some((o) => o.value === rawStart) ? rawStart : "restore";
  // The organization fixed where Mini opens in its workspaces (dashboard.startPage): the host says so, and saving would be refused.
  const startLocked = cs.get<boolean>("general.startPageLocked", false) === true;
  // Flow ACC-22's locked copy: "Fieldwork Studio · Dashboard", the organisation in front and what it chose.
  const lockedLine = lockedStartLine(contexts.value, labelOfStart(rawStart, startChoices));
  /** Keep the new start page and say where Mini opens next time (the mock's "Saved." toast). */
  const saveStart = async (v: string) => {
    if (v === rawStart) return;
    const ok = await act.run(() => cs.save("general.startPage", v));
    if (ok !== undefined) props.toast("Saved. Mini opens there next time.");
  };
  const mode = LAYOUT_MODES.find((m) => m.id === layoutMode.value);
  const keys = `${formatShortcut("Mod+K")} and ${formatShortcut("Mod+\\")} still reach everything.`;
  const loading = cs.loading && !cs.data;
  const stripOn = cs.get<unknown>(START_IN_STRIP_KEY, false) === true;
  const linksAsked = useWanted("link-apps");
  const moreSet = stripOn || layoutMode.value !== "shell" || hasSavedEdits.value || parseQuicklinks(cs.get<unknown>("palette.quicklinks", [])).length > 0 || (labBar.value && palettePins.value.length > 0) || launcherSummary({ ...launcherSettings.value, pins: [] }, foundWords.value.length, keptSearches.value.length) !== "";
  return (
    <>
      <SectionHead title="General" sub="Where Mini opens and how it is laid out." />
      {loading ? <Loading rows={3} /> : (
        <SettingGroup>
          {/* What a person wants on the first day comes first: their own things, and a look round. */}
          <Setting id="bring-in" title="Bring your things from other apps" sub="Notes, tasks, calendars, contacts, passwords and more, from files those apps exported. Mini finds the app here for each."
            control={<Button onClick={() => openBringIn()}>Choose files</Button>} />
          {labMoving.value && (
            <Setting id="move-in" title="Move in from another browser" sub="Bring in the bookmarks your old browser exported."
              control={<Button onClick={() => props.navigate("moving")}>Start moving in</Button>} />
          )}
          {/* Flow ONB-15: the tour over the shell as it is, not first-time setup again (that stays in the palette as "Welcome to Mini"). */}
          <Setting id="welcome-tour" title="Welcome tour" sub="A short walk through the sidebar, the command bar and the agent. Nothing is changed."
            control={<Button onClick={() => startTour()}>Replay tour</Button>} />
          <Setting id="start-page" title="Start page"
            sub={startLocked
              ? <><span style={{ display: "block" }}>Set by your organisation</span><span style={{ display: "block" }}>Your admin chose this. You can still open a new tab any time.</span></>
              : "What Mini shows when it opens."}
            control={startLocked
              ? <span style={{ display: "inline-flex", alignItems: "center", gap: "var(--sp-15)", fontSize: "var(--fs-body)", color: "var(--muted)" }}><Icon name="lock" size={13} /><span>{lockedLine}</span></span>
              : <Select width={220} value={start} onChange={(v) => void saveStart(v)} options={startChoices} />} />
          <Setting id="reopen-windows" title="Reopen windows and tabs" sub="Bring back what was open when you last closed Mini." control={
            <Toggle label="Reopen windows and tabs" on={cs.get("general.reopenWindowsAndTabs", true)} disabled={act.busy}
              onChange={(on) => void act.run(() => cs.save("general.reopenWindowsAndTabs", on))} />} />
          {labSeasons.value && (
            <Setting id="seasons" title="Seasons" sub={`${seasonWhyNow.value.title}.`} help="Name a few seasons of your week, like Work and Weekend. Each has its own room, start page, quiet and schedule."
              control={<Button onClick={() => props.navigate("seasons")}>Edit seasons</Button>} />
          )}
          {/* Flow BRW-24: which app a link sent from another app opens in, per kind of link, as chosen in the link chooser. There is
              nothing to change here until something was chosen there, so until then only a search or a link shows the row. */}
          {(linksAsked || linkChoices(cs.get<unknown>(DEFAULTS_KEY, {})).length > 0) && <LinkApps get={cs.get} save={(k, v) => act.run(() => cs.save(k, v))} busy={act.busy} />}
          {/* It came out of Labs: whoever had it off keeps it off. Only where the Voice app can hear. */}
          {voiceAvailable() && (
            <Setting id="spoken-commands" title="Spoken commands" sub="Say what to open or do. Mini shows what it heard first."
              help={`Press ${formatShortcut("Mod+Alt+Y")}, or the microphone in the command bar. Opening things happens right away. Anything that deletes, sends or shares waits for you to press a button.`}
              control={<Toggle label="Spoken commands" on={cs.get(SPOKEN_COMMANDS_KEY, true)} disabled={act.busy}
                onChange={(on) => void act.run(() => cs.save(SPOKEN_COMMANDS_KEY, on))} />} />
          )}
          {/* Worded positively so on means tips show; the stored value stays `tipsOff` (and the id "tips"), so it is inverted here. */}
          <Setting id="tips" title="Show tips" sub="A key or a next step, the first time it is useful."
            help="A tip can show a key, or do something for you in one press, when it can help: one a day at most. In your first week the command bar also suggests a step or two."
            control={<Toggle label="Show tips" on={!tipsOff.value} onChange={(v) => setTipsOff(!v)} />} />
          <TipsSoFar />
        </SettingGroup>
      )}
      {!loading && <WhereYouAre busy={act.busy} save={(k, v) => act.run(async () => { await cs.save(k, v); return true; })} />}
      <Background key={putBack} toast={props.toast} />
      {!loading && <ChangedSettings navigate={props.navigate} onChanged={() => { void cs.reload(); setPutBack((n) => n + 1); }} />}
      {!loading && <ProfileRows onChanged={() => { void cs.reload(); setPutBack((n) => n + 1); }} />}
      {!loading && <SettingsFileRows toast={props.toast} onChanged={() => { void cs.reload(); setPutBack((n) => n + 1); }} />}
      {/* Simple first: the rows most people never change. Open by itself once one of them is in use (a layout mode other than
          Workspace, an edited layout, starting with the sidebar only, a quicklink, a pin, a change to the command bar); search and links open it too (focusSetting). */}
      {!loading && (
        <MoreOptions groups name="general-more" summary="More options · layout, quicklinks, command bar" open={moreSet}>
          <SettingGroup title="Layout">
            <Setting id="layout-mode" title="Layout mode" sub={layoutMode.value === "shell" ? "Workspace shows everything." : `${mode?.hint ?? mode?.label}.`}
            help={layoutMode.value === "shell" ? `Workspace shows the sidebar, panes and every app. The others give one app the whole window; ${keys}` : `${mode?.hint}. ${keys}`}
            control={<Select<LayoutMode> ariaLabel="Layout mode" width={220} value={layoutMode.value} onChange={setLayoutMode}
              options={LAYOUT_MODES.filter((m) => m.id === "shell" || m.id === layoutMode.value || surfaceAppFor(m.id, installedApps.value)).map((m) => ({ value: m.id, label: m.label }))} />} />
            <Setting id="my-layout" title="My layout" sub={!hasSavedEdits.value ? "Change spacing, sizes, order and what shows, anywhere in Mini." : layoutEditSaved.value.enabled ? "On: your edited layout is in use." : "Off: Mini uses its original layout. Your edits are kept."}
            help={`Press ${formatShortcut("Mod+Shift+E")} anywhere, or the layout button in the top bar.`}
            control={<span style={{ display: "inline-flex", gap: "var(--sp-2)", flexWrap: "wrap" }}>
              <Button onClick={() => startEdit()}>Edit layout…</Button>
              {hasSavedEdits.value && (layoutEditSaved.value.enabled
                ? <Button kind="ghost" onClick={() => void revertToOriginal()}>Revert to original</Button>
                : <Button kind="ghost" onClick={() => void setLayoutEnabled(true)}>Use my layout</Button>)}
            </span>} />
            <Setting id="arrange-home" title="Arrange Home" sub={homeArranged.value ? "Home is arranged your way here." : "Choose what Home shows, in which order, and its cover."}
              help="Each workspace has a Home of its own. You can put it back as it was at any time."
              control={<Button onClick={() => arrangeHome()}>Arrange Home…</Button>} />
            {/* Flow SHL-25: the core setting the stage reads once, when the window starts (state/stageMode.ts), so the row says so. */}
            <Setting id="start-in-strip" title="Start with the sidebar only" sub="From the next start, when there is nothing to reopen."
              help="Mini opens as a narrow window with only the sidebar. Pick an app and it opens to the right. When there are tabs to reopen, the full window opens."
              control={<Toggle label="Start with the sidebar only" on={stripOn} disabled={act.busy}
                onChange={(on) => void act.run(() => cs.save(START_IN_STRIP_KEY, on))} />} />
          </SettingGroup>
          <SettingGroup>
            <div class="set-row" data-setting="quicklinks" style={{ flexDirection: "column", alignItems: "stretch", gap: "var(--sp-25)", borderTop: 0 }}>
              <div>
                <div class="ti">Quicklinks</div>
                <div class="su">Open a site from {formatShortcut("Mod+K")} by name; {"{query}"} searches it.</div>
              </div>
              <QuicklinksEditor value={cs.get<unknown>("palette.quicklinks", [])} save={cs.save} current={storedQuicklinks} />
            </div>
          </SettingGroup>
          {/* Pinned results lead the window's bar, so they are listed while "The bar knows the pane" is on (flow SRC-15). */}
          <YourLauncher toast={props.toast} pins={labBar.value} />
        </MoreOptions>
      )}
      <ErrorNote error={act.error ?? cs.error} />
    </>
  );
}
