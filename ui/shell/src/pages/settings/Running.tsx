// Settings > Running (AK11, D27): every service and background task with its state, last run and result, next run, trigger and
// what it uses, plus Pause, Resume, Run now and Turn off. A third-party service stays off until it is turned on here. The page
// follows `running.changed` and checks again every few seconds so "next run" stays honest.
import { useEffect, useState } from "preact/hooks";
import { Banner, Button, EmptyPanel, ErrorNote, Pill } from "@mini/kit";
import type { RunningRow } from "@mini/types";
import { api } from "../../api/client";
import { eventTaps, runningTick, scheduleTick } from "../../state/store";
import { visibleInterval } from "../../state/visibleInterval";
import { useAction, useLoad, useWatch } from "../common/hooks";
import type { PageProps } from "../common/shell";
import { ErrorState, Loading } from "../common/ui";
import { SectionHead, Setting, SettingGroup } from "./SettingsUi";
import { agoText, offNote, pauseBanner, pillText, resultText, rowButtons, rowNext, sortRows, stateKind, summaryLine, usageText } from "./runningModel";

export function Running(props: { toast: PageProps["toast"] }) {
  const load = useLoad(() => api.running(), []);
  const act = useAction();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    // Not while the window is hidden; on show it asks at once if a period went by, so "next run" is honest again.
    const stop = visibleInterval(() => { setNow(Date.now()); void load.reload(); }, 5000);
    const tap = (ev: { type: string; keys?: unknown }) => {
      if (ev.type !== "settings.changed") return;
      const keys = Array.isArray(ev.keys) ? ev.keys : [];
      if (!keys.length || keys.some((k) => typeof k === "string" && (k === "background" || k.startsWith("background.") || k.startsWith("schedule.") || k.startsWith("services.") || k.startsWith("running.")))) {
        void load.reload();
      }
    };
    eventTaps.add(tap as never);
    return () => { stop(); eventTaps.delete(tap as never); };
  }, []);
  // running.changed, service.exited, schedule.fired and schedule.paused (and a resync after missed events) bump these.
  useWatch(() => [runningTick.value, scheduleTick.value], () => { void load.reload(); });
  const list = load.data;
  const banner = pauseBanner(list, now);
  const paused = !!banner;
  const rows = sortRows(list?.items ?? []);

  const press = async (r: RunningRow, id: "enable" | "disable" | "pause" | "resume" | "run") => {
    const done = await act.run(async () => {
      if (id === "run") {
        const out = await api.runningRun(r.appId);
        return out.skipped ? `${r.name} is already running.` : `${r.name} started.`;
      }
      await api.runningAct(r.appId, id);
      return { enable: `${r.name} is on.`, disable: `${r.name} is off.`, pause: `${r.name} is paused.`, resume: `${r.name} resumed.` }[id];
    });
    if (typeof done === "string") props.toast(done);
    void load.reload();
  };

  const resumeAll = async () => {
    const ok = await act.run(async () => { await api.backgroundResume(); return true; });
    if (ok) props.toast("Background work is on again.");
    void load.reload();
  };

  return (
    <>
      <SectionHead title="Background tasks" sub="Services and tasks that run in the background, and what they use." />
      {banner && <Banner tone="warn" role="status" attrs={{ "data-testid": "running-paused" }}
        action={<Button size="sm" disabled={act.busy} onClick={() => void resumeAll()}>Resume now</Button>}>{banner}</Banner>}
      {list && !list.policy.allowThirdParty && <Banner tone="warn" role="status" attrs={{ "data-testid": "running-blocked" }}>Your organisation does not allow services from outside Mini.</Banner>}
      {/* With nothing in the list, the empty note below says so; the line above the table would only say it twice. */}
      <SettingGroup id="running-list" title="Services and tasks" sub={list?.items.length ? summaryLine(list) : undefined}>
        <Setting id="running-how" title="When they run" sub="While Mini is running. Apps from outside Mini stay off until you turn them on."
          help="They run while Mini is running, even with no window open when you keep Mini in the background, and stop when you quit Mini." />
        {/* STA-14: a failed read is never drawn as "Loading…" or as an empty list; the page reads again every few seconds too. */}
        {!list && load.error && <ErrorState error={load.error} cause={load.cause} onRetry={load.reload} title="Mini cannot list what is running" safe="Nothing was paused, stopped or started. Mini was only reading the list." />}
        {!list && !load.error && <Loading rows={2} />}
        {list && rows.length === 0 && <EmptyPanel size="compact" icon={null} title="Nothing here works in the background yet." body="An app that does shows up here after you install it." />}
        {rows.length > 0 && <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-25)", padding: "var(--sp-1) 0 var(--sp-35)" }}>
          {rows.map((r) => <Row key={r.appId} r={r} now={now} paused={paused} busy={act.busy} onPress={(id) => void press(r, id)} />)}
        </div>}
        <ErrorNote error={act.error} />
      </SettingGroup>
    </>
  );
}

function Row(props: { r: RunningRow; now: number; paused: boolean; busy: boolean; onPress: (id: "enable" | "disable" | "pause" | "resume" | "run") => void }) {
  const { r, now } = props;
  const u = usageText(r);
  const note = offNote(r);
  const buttons = rowButtons(r, props.paused);
  return (
    <div data-testid={`running-${r.appId}`} style={{ background: "var(--wash)", boxShadow: "inset 0 0 0 1px var(--hair)", borderRadius: "var(--r-md)", padding: "var(--sp-3) var(--sp-35)", display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-25)" }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <b style={{ fontWeight: "var(--fw-semibold)" }}>{r.name}</b>
          <span class="muted" style={{ display: "block", fontSize: "var(--fs-sm)" }}>{r.publisher}{r.firstParty ? "" : " (not from Mini)"}</span>
        </div>
        <Pill kind={stateKind(r.state)}>{pillText(r)}</Pill>
        {buttons.map((b) => <Button key={b.id} size="sm" kind={b.id === "enable" ? "primary" : undefined} disabled={props.busy} onClick={() => props.onPress(b.id)}>{b.label}</Button>)}
      </div>
      {note && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{note}</div>}
      {r.state === "paused" && r.pausedDetail && <div style={{ fontSize: "var(--fs-sm)" }}>{r.pausedDetail} Press Resume to let it try again.</div>}
      <dl style={{ display: "grid", gridTemplateColumns: "max-content 1fr", gap: "var(--sp-1) var(--sp-35)", margin: 0, fontSize: "var(--fs-sm)" }}>
        <dt class="muted">Last run</dt><dd data-testid="last-run" style={{ margin: 0 }}>{agoText(r.lastAt, now)}{r.lastAt ? `, ${resultText(r)}` : ""}</dd>
        <dt class="muted">Next run</dt><dd data-testid="next-run" style={{ margin: 0 }}>{rowNext(r, props.paused, now)}</dd>
        <dt class="muted">Runs when</dt>
        <dd style={{ margin: 0 }}>{r.triggers.map((t) => t.describe).join(" · ")}</dd>
      </dl>
      <details class="muted" style={{ fontSize: "var(--fs-sm)" }}>
        <summary>What it uses</summary>
        <div>Last run: {u.last}.</div>
        <div>{u.limits}</div>
      </details>
      {r.usage.throttled && r.state !== "paused" && <div style={{ fontSize: "var(--fs-sm)" }}>Slowed down: the last run {r.usage.overrunReason}.</div>}
    </div>
  );
}
