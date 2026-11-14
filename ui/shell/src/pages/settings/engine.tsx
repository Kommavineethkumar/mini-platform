// Settings › Browser engine: which engine the Browser uses, downloads, and a seamless switch (CONTRACT § 3.6).
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Icon, Pill, Section, SettingRow, Tile, Toggle, textPx } from "@mini/kit";
import { api, type EngineInfo, type EngineProgress } from "../../api/client";
import { bytes } from "../common/format";
import { useAction, useLoad } from "../common/hooks";
import type { PageProps } from "../common/shell";
import { ConfirmDialog, ErrorState, Loading } from "../common/ui";
import { useCoreSettings } from "./core";
import { engineBus, switchWatcher } from "./engineLive";
import {
  ASK_KEY, BROWSER_APP, SYSTEM, applyProgress, currentEngineId, engineStatus, engineTitle, featureRows, platformOf, previewNote, progressFraction, progressText, ramNote, shortName,
  sizeText, startProblem, switchCopy, switchToast, switchWarnings, type EngineStatus, type ProgressMap,
} from "./engineLogic";
import { RowMenu, SectionHead } from "./SettingsUi";

const platform = () => platformOf(typeof navigator !== "undefined" ? navigator.userAgent : "");

export function Engine(props: PageProps) {
  const list = useLoad(() => api.engines(), []);
  const cs = useCoreSettings();
  const browser = useLoad(() => api.settings(BROWSER_APP).then((s) => ({ ok: true as const, s })).catch(() => ({ ok: false as const, s: {} as Record<string, unknown> })), []);
  const [progress, setProgress] = useState<ProgressMap>({});
  const [confirm, setConfirm] = useState<EngineInfo | undefined>();
  const [remove, setRemove] = useState<EngineInfo | undefined>();
  const act = useAction();
  const sw = useAction();
  const cancel = useAction();

  useEffect(() => engineBus.subscribe((ev) => {
    if (ev.type === "engine.progress") {
      setProgress((p) => applyProgress(p, ev));
      if (ev.phase === "ready" || ev.phase === "error" || ev.phase === "cancelled") void list.reload();
    } else { void list.reload(); void cs.reload(); }
  }), []);
  useEffect(() => { void switchWatcher.resume(); }, []);

  const engines = list.data ?? [];
  const current = currentEngineId(engines, cs.get<string | undefined>("browser.engine", undefined));
  const now = engines.find((e) => e.id === current);
  const offered = useRef<unknown>();
  useEffect(() => {
    if (props.params?.switchEngine !== SYSTEM || offered.current === props.params || !engines.length) return;
    const builtIn = engines.find((e) => e.id === SYSTEM && e.builtIn);
    if (builtIn) { offered.current = props.params; setConfirm(builtIn); }
  }, [props.params, list.data]);
  const ordered = useMemo(() => [...engines].sort((a, b) => Number(b.builtIn) - Number(a.builtIn) || Number(b.available) - Number(a.available)), [engines]);
  const ask = browser.data?.s?.[ASK_KEY] !== false;

  const download = (e: EngineInfo) => act.run(async () => {
    setProgress((p) => ({ ...p, [e.id]: { id: e.id, phase: "downloading", received: 0, total: e.downloadBytes } }));
    try { await api.downloadEngine(e.id); } catch (err) { setProgress((p) => applyProgress(p, { id: e.id, phase: "ready" })); throw err; }
  });
  const stop = (e: EngineInfo) => cancel.run(async () => {
    await api.cancelEngineDownload(e.id);
    switchWatcher.cancel();
    setProgress((p) => applyProgress(p, { id: e.id, phase: "ready" }));
    await list.reload();
  });
  const doSwitch = async (to: EngineInfo) => {
    const r = await sw.run(() => api.switchEngine(to.id, true));
    if (!r) return;
    setConfirm(undefined);
    props.toast(switchToast(r, to));
    for (const w of switchWarnings(r)) props.toast(w);
    switchWatcher.cancel();
    await Promise.all([list.reload(), cs.reload()]);
  };
  // "Try again" on an engine that would not start: start it now. The host keeps the reason of the last failure, so the row shows
  // the real one either way.
  const check = async (e: EngineInfo) => {
    const r = await act.run(() => api.checkEngine(e.id));
    await list.reload();
    if (r) props.toast(`${shortName(e)} started`);
  };
  // "Use Built-in": back to the engine that always works. No cookies are carried (the engine that failed cannot hand them over).
  const useBuiltIn = async () => {
    const r = await act.run(() => api.switchEngine(SYSTEM, false));
    if (!r) return;
    props.toast("Using Built-in");
    switchWatcher.cancel();
    await Promise.all([list.reload(), cs.reload()]);
  };
  const saveAsk = (on: boolean) => act.run(async () => {
    const cur = await api.settings(BROWSER_APP);
    await api.saveSettings(BROWSER_APP, { ...cur, [ASK_KEY]: on });
    await browser.reload();
  });

  return (
    <>
      <SectionHead title="Browser engine" sub="Choose the default engine for new tabs. Running tabs keep their current engine." />
      {list.error && !list.data ? <ErrorState error={list.error} onRetry={list.reload} title="Mini cannot list the engines" />
        : list.loading && !list.data ? <Loading rows={3} />
        : (
          <>
            <div class="card" data-testid="engine-current" style={{ padding: "12px 16px", display: "flex", alignItems: "center", gap: 12 }}>
              <Tile icon="globe" size={34} radius={10} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Default engine for new tabs</div>
                <div style={{ fontSize: "var(--fs-title)", fontWeight: 600 }}>{now ? engineTitle(now, platform()) : "Built-in"}</div>
              </div>
              {now && startProblem(now) ? <Pill kind="warn">Cannot start</Pill> : <Pill kind="ok" dot>Active</Pill>}
            </div>
            {now && startProblem(now) && (
              <div class="card" role="alert" data-testid="engine-current-problem" style={{ padding: "12px 16px", display: "flex", flexDirection: "column", gap: 8, borderColor: "var(--warn-ink)" }}>
                <div style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: "var(--fs-body)" }}><Icon name="warn" size={14} /><span>{shortName(now)} is selected, but it cannot start. {startProblem(now)}</span></div>
                <div style={{ display: "flex", gap: 8 }}>
                  <Button size="sm" onClick={() => void check(now)} disabled={act.busy || sw.busy}>Try again</Button>
                  <Button size="sm" kind="primary" onClick={() => void useBuiltIn()} disabled={act.busy || sw.busy}>Use Built-in</Button>
                </div>
              </div>
            )}

            <Section title="Engines on this computer" sub="Only engines this computer can run are listed">
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {ordered.map((e) => {
                  const pr = progress[e.id] ?? (e.download?.phase ? ({ id: e.id, ...e.download } as EngineProgress) : undefined);
                  return (
                  <EngineRow key={e.id} e={e} status={engineStatus(e, current, pr)} progress={pr} busy={act.busy || sw.busy || cancel.busy} cancelBusy={cancel.busy}
                    onDownload={() => void download(e)} onStop={() => void stop(e)} onSwitch={() => { sw.setError(undefined); setConfirm(e); }}
                    onRemove={() => { act.setError(undefined); setRemove(e); }} onGet={() => props.navigate("library", { appId: e.id })}
                    onCheck={() => void check(e)} onBuiltIn={() => void useBuiltIn()} inUse={e.id === current} />
                  );
                })}
                {ordered.length === 0 && <div class="muted" style={{ fontSize: "var(--fs-body)" }}>This version of Mini did not list any engines.</div>}
              </div>
            </Section>

            <div class="card" style={{ padding: "2px 16px" }}>
              <SettingRow first title="Ask before opening a tab in another engine"
                sub={browser.data?.ok === false ? "Install the Browser app to use this." : "When a site you set to always open in another engine is visited, the Browser asks first."}
                control={<Toggle on={ask} label="Ask before opening a tab in another engine" disabled={browser.data?.ok === false || act.busy} onChange={(v) => void saveAsk(v)} />} />
            </div>
            <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>One profile is shared by every engine: tabs, history, bookmarks and passwords stay in Mini, and cookies are carried across when you switch.</div>
          </>
        )}
      <ErrorNote error={act.error ?? cancel.error} />

      {confirm && <SwitchDialog from={now} to={confirm} busy={sw.busy} error={sw.error} onClose={() => setConfirm(undefined)} onConfirm={() => void doSwitch(confirm)} />}
      {remove && (
        <ConfirmDialog title={`Remove ${shortName(remove)}?`} sub={`Frees ${bytes(remove.diskBytes ?? remove.downloadBytes)} on this computer.`} confirm="Remove download" danger busy={act.busy} error={act.error} onClose={() => setRemove(undefined)}
          onConfirm={async () => { const ok = await act.run(() => api.dropEngineDownload(remove.id)); if (ok !== undefined) { setRemove(undefined); props.toast(`${shortName(remove)} removed`); void list.reload(); } }}>
          <div style={{ fontSize: "var(--fs-body)" }}>The engine stays in your Library, so you can download it again any time. Your tabs, history, bookmarks and passwords are not touched.</div>
        </ConfirmDialog>
      )}
    </>
  );
}

const PILL: Partial<Record<EngineStatus, { kind: "ok" | "neutral" | "warn"; text: string }>> = {
  current: { kind: "ok", text: "Default" },
  unavailable: { kind: "neutral", text: "Not available" },
  error: { kind: "warn", text: "Download stopped" },
};

export function EngineRow(p: {
  e: EngineInfo; status: EngineStatus; progress?: import("../../api/client").EngineProgress; busy: boolean;
  cancelBusy?: boolean;
  onDownload: () => void; onStop: () => void; onSwitch: () => void; onRemove: () => void; onGet: () => void;
  /** Start the engine now / go back to Built-in (shown with the reason when the engine's last start failed). */
  onCheck?: () => void; onBuiltIn?: () => void; inUse?: boolean;
}) {
  const { e, status } = p;
  const grey = status === "unavailable";
  const frac = progressFraction(p.progress);
  const pill = PILL[status];
  const facts = [e.version ? `Version ${e.version}` : undefined, e.builtIn ? "0 MB to download" : e.diskBytes ? `${bytes(e.diskBytes)} on disk` : `Download ${sizeText(e)}`].filter(Boolean).join(" · ");
  return (
    <div class="card" data-engine={e.id} data-status={status} style={{ padding: "14px 16px", display: "flex", flexDirection: "column", gap: 10, opacity: grey ? 0.62 : 1 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <Tile icon={e.builtIn ? "globe" : e.family === "chromium" ? "puzzle" : "cpu"} size={34} radius={10} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span style={{ fontSize: textPx(13.5), fontWeight: 600 }}>{engineTitle(e, platform())}</span>
            {pill && <Pill kind={pill.kind} dot={status === "current"}>{pill.text}</Pill>}
          </div>
          <div class="muted" style={{ fontSize: "var(--fs-sm)", marginTop: 2 }}>{facts}</div>
        </div>
        <RowActions {...p} />
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 18px", fontSize: "var(--fs-sm)" }}>
        {featureRows(e).map((f) => (
          <span key={f.label} style={{ display: "inline-flex", gap: 5, alignItems: "center", color: f.on ? "var(--ink)" : "var(--muted)" }}>
            <Icon name={f.on ? "check" : "minus"} size={12} />{f.label}: {f.value}
          </span>
        ))}
      </div>
      <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{(e.running ?? []).reduce((n, r) => n + r.pages, 0)} running tabs · changing the default applies to new tabs</div>
      {previewNote(e) && <div style={{ fontSize: "var(--fs-sm)" }}>{previewNote(e)}</div>}
      <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{ramNote(e)}</div>

      {grey && p.e.reason && <div role="note" style={{ display: "flex", gap: 8, alignItems: "center", fontSize: textPx(12.5) }}><Icon name="info" size={13} />{p.e.reason}</div>}
      {status === "downloading" && (
        <div>
          <div role="progressbar" aria-label={`Downloading ${shortName(e)}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={frac === undefined ? undefined : Math.round(frac * 100)}
            style={{ height: 6, borderRadius: 3, background: "var(--hair2)", overflow: "hidden" }}>
            <div style={{ height: "100%", width: frac === undefined ? "35%" : `${Math.round(frac * 100)}%`, background: "var(--accent)", borderRadius: 3, transition: "width var(--t-quick) linear" }} />
          </div>
          <div class="muted num" style={{ fontSize: "var(--fs-sm)", marginTop: 5 }} aria-live="polite">{progressText(p.progress)}</div>
        </div>
      )}
      {status === "error" && <div class="muted" style={{ fontSize: textPx(12.5) }}>{progressText(p.progress)}</div>}
      {startProblem(e) && (
        <div role="alert" data-testid="engine-start-problem" style={{ display: "flex", flexDirection: "column", gap: 8, padding: "10px 12px", borderRadius: 10, background: "var(--warn-wash)", color: "var(--warn-ink)", fontSize: textPx(12.5) }}>
          <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}><Icon name="warn" size={14} /><span>{shortName(e)} could not start. {startProblem(e)}</span></div>
          <div style={{ display: "flex", gap: 8 }}>
            {p.onCheck && <Button size="sm" onClick={p.onCheck} disabled={p.busy}>Try again</Button>}
            {p.inUse && p.onBuiltIn && <Button size="sm" kind="primary" onClick={p.onBuiltIn} disabled={p.busy}>Use Built-in</Button>}
          </div>
        </div>
      )}
    </div>
  );
}

function RowActions({ e, status, busy, cancelBusy, onDownload, onStop, onSwitch, onRemove, onGet }: Parameters<typeof EngineRow>[0]) {
  switch (status) {
    case "current":
      return null;
    case "ready":
      return (
        <>
          <Button kind="primary" size="sm" onClick={onSwitch} disabled={busy}>Switch to {shortName(e)}</Button>
          {!e.builtIn && <RowMenu label={`${shortName(e)} options`} items={[{ text: "Remove download", icon: "trash", danger: true, run: onRemove }]} />}
        </>
      );
    case "downloading":
      return <Button size="sm" onClick={onStop} disabled={cancelBusy}>Cancel</Button>;
    case "error":
      return <Button size="sm" onClick={onDownload} disabled={busy}>Try again</Button>;
    case "not-downloaded":
      return <Button size="sm" icon="download" onClick={onDownload} disabled={busy}>Download {sizeText(e)}</Button>;
    case "not-installed":
      return <Button size="sm" onClick={onGet}>Get from Library</Button>;
    default:
      return null;
  }
}

/** The confirm step of a switch: what carries over, what may not, and the sign-out warning. */
export function SwitchDialog({ from, to, busy, error, onClose, onConfirm }: { from?: EngineInfo; to: EngineInfo; busy: boolean; error?: string; onClose: () => void; onConfirm: () => void }) {
  const c = switchCopy(from, to);
  return (
    <Dialog title={c.title} sub={c.lead} width={500} onClose={onClose} label="Switch engine"
      footer={<><Button onClick={onClose} disabled={busy}>Cancel</Button><Button kind="primary" onClick={onConfirm} disabled={busy}>{busy ? "Switching..." : c.confirm}</Button></>}>
      <div>
        <div class="cap" style={{ marginBottom: 6 }}>Comes with you</div>
        <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px 12px", fontSize: "var(--fs-body)" }}>
          {c.carries.map((t) => <li key={t} style={{ display: "flex", gap: 7, alignItems: "center" }}><span style={{ color: "var(--ok-ink)", display: "flex" }}><Icon name="check" size={13} /></span>{t}</li>)}
        </ul>
      </div>
      <div>
        <div class="cap" style={{ marginBottom: 6 }}>May not come with you</div>
        <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 6, fontSize: "var(--fs-body)" }}>
          {c.mayNot.map((t) => <li key={t} style={{ display: "flex", gap: 7, alignItems: "flex-start" }}><span style={{ color: "var(--warn-ink)", display: "flex", paddingTop: 2 }}><Icon name="warn" size={13} /></span>{t}</li>)}
        </ul>
      </div>
      <div role="note" style={{ display: "flex", gap: 9, padding: "10px 12px", borderRadius: 10, background: "var(--warn-wash)", color: "var(--warn-ink)", fontSize: textPx(12.5) }}>
        <Icon name="info" size={14} /><span>{c.warning}</span>
      </div>
      <ErrorNote error={error} />
    </Dialog>
  );
}

