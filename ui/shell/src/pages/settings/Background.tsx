// Settings > General > Background (AK20, D27): keep Mini running with no window, and start Mini at login. Both default off; the
// organization's `background.allow` locks both off. The words come from state/backgroundLogic.ts; the host decides what is true.
import { useEffect } from "preact/hooks";
import { Button, ErrorNote, Toggle } from "@mini/kit";
import { api } from "../../api/client";
import { contexts, eventTaps } from "../../state/store";
import { backgroundOf, blocker, DOCK_HELP, islandView, ISLAND_KEY, keepView, KEEP_KEY, loginView, LOGIN_KEY, pauseLine, patchFor, WHAT_KEEPS_RUNNING, type BackgroundKey } from "../../state/backgroundLogic";
import { useAction, useLoad } from "../common/hooks";
import { ErrorState } from "../common/ui";
import type { PageProps } from "../common/shell";
import { activeOrgName, Setting, SettingGroup, SettingsSubsection, type OrgLockInfo } from "./SettingsUi";

export function Background(props: { toast: PageProps["toast"] }) {
  const load = useLoad(async () => backgroundOf(await api.background()), []);
  const act = useAction();
  // The desktop reports its tray and login item after it starts, and the icon menu can pause work: refresh when either changes.
  useEffect(() => {
    const tap = (ev: { type: string; keys?: unknown }) => {
      if (ev.type !== "settings.changed") return;
      const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
      if (!keys.length || keys.some((k) => typeof k === "string" && k.startsWith("background."))) void load.reload();
    };
    eventTaps.add(tap as never);
    return () => { eventTaps.delete(tap as never); };
  }, []);
  const info = load.data;
  const keep = info ? keepView(info) : undefined;
  const login = info ? loginView(info) : undefined;
  const island = info ? islandView(info) : undefined;
  const lock = info ? blocker(info) : undefined;
  const paused = info ? pauseLine(info) : undefined;

  const set = async (key: BackgroundKey, on: boolean, done: string) => {
    const ok = await act.run(() => api.saveCoreSettings(patchFor(key, on)));
    await load.reload();
    if (ok !== undefined) props.toast(done);
  };
  // Locked by the organisation's `background.allow` (flow SET-35): the switch stays in view, off and out of reach, under the lock line.
  const control = (v: typeof keep, label: string, key: BackgroundKey, on: string, off: string) =>
    <Toggle label={label} on={!!v?.on} disabled={!v || v.disabled || v.locked || act.busy} onChange={(next) => void set(key, next, next ? on : off)} />;
  /** A switch that cannot be turned on here says why on the row itself, not only behind its "?". A locked one has its own line. */
  const whyOff = (v: typeof keep) => (v?.disabled && !v.on && !v.locked ? v.sub : undefined);
  const lockOf = (v: typeof keep): OrgLockInfo | undefined => (v?.locked ? { who: activeOrgName(contexts.value) } : undefined);

  return (
    <SettingsSubsection title="Background" sub="Keep Mini working when its window is closed.">
      {/* STA-14: settings Mini could not read are not drawn as "Off". */}
      {!info && load.error ? <ErrorState error={load.error} cause={load.cause} onRetry={load.reload} title="Mini cannot read its background settings" safe="Your background settings were not changed." /> : (
      <SettingGroup id="background">
        <Setting id="keep-running" lock={lockOf(keep)} title="Keep Mini running in the background" sub={whyOff(keep) ?? (keep?.on ? "On: Mini stays up with no window." : "Off: Mini quits with its last window.")} help={<>{keep?.sub}{info?.keepRunning && !lock && <><br />{WHAT_KEEPS_RUNNING}{info.dock && <><br />{DOCK_HELP}</>}</>}</>}
          control={control(keep, "Keep Mini running in the background", KEEP_KEY, "Mini keeps running when you close its window.", "Mini quits with its last window.")} />
        <Setting id="login-start" lock={lockOf(login)} title="Start Mini at login" sub={whyOff(login) ?? (login?.on ? "On: Mini starts when you sign in." : "Off: Mini starts when you open it.")} help={login?.sub}
          control={control(login, "Start Mini at login", LOGIN_KEY, "Mini starts when you sign in.", "Mini no longer starts at login.")} />
        {island && (
          <Setting id="island-notch" lock={lockOf(island)} title="Show the island at the notch" sub={island.on ? "On: live activity shows at the notch." : "Off: no island."} help={island.sub}
            control={control(island, "Show the island at the notch", ISLAND_KEY, "The island shows at the notch when Mini has something live.", "The island is off.")} />
        )}
        {paused && (
          <div class="set-row" style={{ gap: "var(--sp-25)", fontSize: "var(--fs-sm)" }}>
            <span style={{ flex: 1 }}>{paused}</span>
            <Button onClick={() => void act.run(() => api.backgroundResume()).then(() => load.reload())}>Resume</Button>
          </div>
        )}
      </SettingGroup>
      )}
      <ErrorNote error={act.error ?? (info ? load.error : undefined)} />
    </SettingsSubsection>
  );
}
