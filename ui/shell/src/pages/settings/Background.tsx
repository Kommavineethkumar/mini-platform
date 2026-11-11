// Settings > General > Background (AK20, D27): keep Mini running with no window, and start Mini at login. Both default off; the
// organization's `background.allow` locks both off. The words come from state/backgroundLogic.ts; the host decides what is true.
import { useEffect } from "preact/hooks";
import { Button, ErrorNote, Locked, Section, SettingRow, Toggle, textPx } from "@mini/kit";
import { api } from "../../api/client";
import { eventTaps } from "../../state/store";
import { backgroundOf, blocker, DOCK_HELP, keepView, KEEP_KEY, loginView, LOGIN_KEY, pauseLine, patchFor, WHAT_KEEPS_RUNNING } from "../../state/backgroundLogic";
import { useAction, useLoad } from "../common/hooks";
import type { PageProps } from "../common/shell";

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
  const lock = info ? blocker(info) : undefined;
  const paused = info ? pauseLine(info) : undefined;

  const set = async (key: typeof KEEP_KEY | typeof LOGIN_KEY, on: boolean, done: string) => {
    const ok = await act.run(() => api.saveCoreSettings(patchFor(key, on)));
    await load.reload();
    if (ok !== undefined) props.toast(done);
  };
  const control = (v: typeof keep, label: string, key: typeof KEEP_KEY | typeof LOGIN_KEY, on: string, off: string) =>
    v?.locked
      ? <Locked text="Set by your organization" />
      : <Toggle label={label} on={!!v?.on} disabled={!v || v.disabled || act.busy} onChange={(next) => void set(key, next, next ? on : off)} />;

  return (
    <Section title="Background" sub="Keep Mini working when its window is closed">
      <div class="card" style={{ padding: "2px 16px" }}>
        <SettingRow first title="Keep Mini running in the background" sub={keep?.sub ?? "Loading..."}
          control={control(keep, "Keep Mini running in the background", KEEP_KEY, "Mini keeps running when you close its window.", "Mini quits with its last window.")} />
        <SettingRow title="Start Mini at login" sub={login?.sub ?? "Loading..."}
          control={control(login, "Start Mini at login", LOGIN_KEY, "Mini starts when you sign in.", "Mini no longer starts at login.")} />
        {info?.keepRunning && !lock && (
          <div class="muted" style={{ padding: "10px 0 14px", fontSize: textPx(12.5), display: "flex", flexDirection: "column", gap: 6 }}>
            <div>{WHAT_KEEPS_RUNNING}</div>
            {info.dock && <div>{DOCK_HELP}</div>}
          </div>
        )}
        {paused && (
          <div style={{ padding: "10px 0 14px", display: "flex", gap: 10, alignItems: "center", fontSize: textPx(12.5) }}>
            <span style={{ flex: 1 }}>{paused}</span>
            <Button onClick={() => void act.run(() => api.backgroundResume()).then(() => load.reload())}>Resume</Button>
          </div>
        )}
      </div>
      <ErrorNote error={act.error ?? load.error} />
    </Section>
  );
}
