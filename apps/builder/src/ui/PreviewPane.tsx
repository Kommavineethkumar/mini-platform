import { useEffect, useState } from "preact/hooks";
import { Icon, IconButton, Segmented, Tabs } from "@mini/kit";
import { draftToManifest, skillName } from "../core/generate";
import { previewTabs, type PreviewTab } from "../core/preview";
import type { Draft } from "../core/types";
import { usePreview, type RunResult } from "./usePreview";

const TAB_LABEL: Record<PreviewTab, string> = { view: "View", widget: "Widget", command: "Command", alert: "Alert", skill: "Skill" };

export function PreviewPane({ draft, theme, onTheme }: { draft: Draft; theme: "light" | "dark"; onTheme: (t: "light" | "dark") => void }) {
  const [endpointUp, setEndpointUp] = useState(true);
  const tabs = previewTabs(draft);
  const [tab, setTab] = useState<PreviewTab>(tabs[0] ?? "skill");
  useEffect(() => { if (!tabs.includes(tab)) setTab(tabs[0] ?? "skill"); }, [tabs.join(",")]);
  const p = usePreview(draft, theme, endpointUp);
  const usesNet = draft.capabilities.some((c) => c.id === "net.fetch");
  const manifest = draftToManifest(draft) as Manifest;

  return (
    <section class="preview" aria-label="Live preview">
      <div class="pv-bar">
        {tabs.length > 0 ? <Tabs label="Preview" items={tabs.map((t) => ({ value: t, label: TAB_LABEL[t] }))} value={tab} onChange={setTab} /> : <span class="muted">Turn on a surface to preview it.</span>}
        <span class="grow" />
        <Segmented label="Theme" value={theme} onChange={onTheme} items={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
        <IconButton icon="refresh" label="Reload preview" onClick={p.reload} />
      </div>

      <div class="stage" hidden={tab !== "view"}>
        {/* Opaque origin, scripts only: the person's code cannot reach Builder or the real Mini. */}
        <iframe ref={p.frame} title="Preview of the app's main view" sandbox="allow-scripts" srcDoc={p.doc} class="frame" />
      </div>
      {tab === "view" && !draft.surfaces.includes("main") && <p class="muted pad">The main view is off.</p>}

      {tab === "widget" && <WidgetStage manifest={manifest} run={p.run} />}
      {tab === "command" && <CommandStage manifest={manifest} run={p.run} view={draft.surfaces.includes("main")} />}
      {tab === "alert" && <AlertStage manifest={manifest} run={p.run} up={endpointUp} setUp={setEndpointUp} draft={draft} />}
      {tab === "skill" && <SkillStage md={draft.files.skill} />}

      {usesNet && (
        <div class="mock">
          <span class="lbl">Pretend endpoints are</span>
          <Segmented label="Mock endpoint" value={endpointUp ? "up" : "down"} onChange={(v) => setEndpointUp(v === "up")} items={[{ value: "up", label: "Up" }, { value: "down", label: "Down" }]} />
        </div>
      )}
      {p.errors.length > 0 && (
        <div class="pv-err" role="alert"><Icon name="warn" size={13} /><div>{p.errors.map((e, i) => <p key={i}>{e}</p>)}</div></div>
      )}
      {p.toast && <div class="pv-toast" role="status"><Icon name="info" size={13} />{p.toast}<IconButton icon="x" label="Dismiss message" size={12} onClick={p.clearToast} /></div>}

      <details class="calls" open>
        <summary>Pretend SDK calls <span class="muted num">{p.calls.length}</span></summary>
        {p.calls.length === 0 ? <p class="muted small pad">Nothing yet. Use the preview and the calls it makes show up here, with the permission each one needs.</p> : (
          <ol class="log" aria-label="Calls the preview made">
            {p.calls.slice(-12).map((c) => (
              <li key={c.n} class={c.kind}>
                <span class="k">{c.kind === "denied" ? "Refused" : c.kind === "cap" ? "Called" : c.kind === "log" ? "Logged" : "Used"}</span>
                <span class="mono ell">{c.what}</span>
                {c.detail !== undefined && c.detail !== null && <span class="muted mono ell">{typeof c.detail === "string" ? c.detail : JSON.stringify(c.detail)}</span>}
              </li>
            ))}
          </ol>
        )}
      </details>
    </section>
  );
}

interface Manifest {
  widgets?: { id: string; action: string; title: string; refreshSec?: number }[];
  actions?: { id: string; handler: string; title: string }[];
  topbar?: { activities?: any[] };
}
type Run = (action: string, input?: unknown) => Promise<RunResult>;

function WidgetStage({ manifest, run }: { manifest: Manifest; run: Run }) {
  const w = manifest.widgets?.[0];
  const [res, setRes] = useState<RunResult | null>(null);
  const refresh = () => { if (w) run(w.action).then(setRes); };
  useEffect(refresh, [w?.action]);
  if (!w) return <p class="muted pad">No widget yet.</p>;
  return (
    <div class="stage pad">
      <div class="wcard" role="group" aria-label={`${w.title} widget`}>
        <div class="w-h"><b>{w.title}</b><IconButton icon="refresh" label="Refresh widget" size={13} onClick={refresh} /></div>
        {!res ? <p class="muted">Loading…</p> : res.ok ? <WidgetBody data={res.output as any} /> : <p class="danger" role="alert">{res.error?.message}</p>}
      </div>
      <p class="muted small">This is how the Dashboard draws the data the widget action returns. The Dashboard refreshes it every {w.refreshSec ?? 60} seconds at most.</p>
    </div>
  );
}

export function WidgetBody({ data }: { data: { kind?: string; value?: string | number; unit?: string; caption?: string; items?: { title: string; subtitle?: string; badge?: string }[]; text?: string; progress?: number; label?: string } | null }) {
  if (!data || typeof data !== "object") return <p class="muted">Empty.</p>;
  if (data.kind === "metric") return <div class="metric"><span class="mv num">{String(data.value ?? "-")}</span>{data.unit && <span class="mu">{data.unit}</span>}{data.caption && <div class="muted">{data.caption}</div>}</div>;
  if (data.kind === "list") return <ul class="wl">{(data.items ?? []).map((i, k) => <li key={k}><span class="ell">{i.title}</span>{i.badge && <span class="muted num">{i.badge}</span>}</li>)}</ul>;
  if (data.kind === "progress") return <div><progress max={1} value={data.progress ?? 0} aria-label={data.label ?? "Progress"} /></div>;
  if (data.kind === "markdown") return <p>{data.text}</p>;
  return <pre class="mono small">{JSON.stringify(data, null, 2)}</pre>;
}

function CommandStage({ manifest, run, view }: { manifest: Manifest; run: Run; view: boolean }) {
  const a = manifest.actions?.find((x) => x.handler === "ui");
  const [res, setRes] = useState<RunResult | null>(null);
  const [busy, setBusy] = useState(false);
  if (!a) return <p class="muted pad">No command yet.</p>;
  const go = async () => { setBusy(true); setRes(await run(a.id, { title: "Email signature" })); setBusy(false); };
  return (
    <div class="stage pad">
      <div class="palette" role="group" aria-label="Command palette">
        <div class="pal-in"><Icon name="search" size={14} /><span class="muted">Type a command</span></div>
        <button type="button" class="pal-row" onClick={go} disabled={busy || !view} aria-label={`Run ${a.title}`}>
          <Icon name="zap" size={14} /><span class="ell">{a.title}</span><span class="muted mono ell">{a.id}</span><kbd class="kbd">↵</kbd>
        </button>
      </div>
      {!view && <p class="muted">The command runs in the main view, which is off.</p>}
      {res && (res.ok ? <p class="ok" role="status"><Icon name="check" size={13} /> {JSON.stringify(res.output)}</p> : <p class="danger" role="alert">{res.error?.message}</p>)}
      <p class="muted small">Actions with a title appear in the palette. This one runs inside the open view, where the clipboard is.</p>
    </div>
  );
}

function AlertStage({ manifest, run, up, setUp, draft }: { manifest: Manifest; run: Run; up: boolean; setUp: (v: boolean) => void; draft: Draft }) {
  const act = manifest.topbar?.activities?.[0];
  const [res, setRes] = useState<RunResult | null>(null);
  const bg = (draftToManifest(draft) as any).background?.triggers?.find((t: any) => t.on === "schedule" || t.on === "startup");
  if (!act) return <p class="muted pad">No alert yet. Turn on the background check.</p>;
  const failed = res && !res.ok;
  const go = async () => setRes(await run(bg?.action ?? manifest.actions?.[0]?.id ?? ""));
  return (
    <div class="stage pad">
      <div class="topband" role="group" aria-label="Top bar">
        <span class="muted small">Top bar</span>
        {failed ? (
          <span class={`alert ${act.compact?.tint ?? "warn"}`} role="status"><Icon name={act.compact?.icon ?? "warn"} size={13} />{act.compact?.text ?? act.title}</span>
        ) : <span class="muted small">Nothing to report</span>}
      </div>
      <div class="row-gap">
        <button type="button" class="btn sm" onClick={go}>Run {bg?.action ?? "the check"}</button>
        <button type="button" class="btn sm ghost" onClick={() => setUp(!up)}>{up ? "Make endpoints fail" : "Make endpoints work"}</button>
      </div>
      {res && <p class={failed ? "danger" : "ok"} role="status">{failed ? res.error?.message : "The check passed, so there is no alert."}</p>}
      {failed && act.expanded?.body && <p class="muted">{act.expanded.body}</p>}
      <p class="muted small">The alert starts when the app's own schedule ends in an error, at most once a minute.</p>
    </div>
  );
}

function SkillStage({ md }: { md: string }) {
  const name = skillName(md);
  return (
    <div class="stage pad">
      <div class="skill">
        <div class="sk-h"><Icon name="wand" size={14} /><b>/{name || "skill"}</b></div>
        <pre class="mono small">{md}</pre>
      </div>
      <p class="muted small">The agent sees the name and first line, and reads the rest when it uses the skill. A skill is guidance only: the agent still asks before every action.</p>
    </div>
  );
}

