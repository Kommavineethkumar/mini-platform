// Admin > App settings: the settings an app declares in its manifest (`orgSettings`), set for the whole organisation and
// overridden per workspace or project. Every value shows where it comes from; "Reset to inherited" removes an override.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Empty, ErrorNote, Icon, NumberField, Pill, Segmented, Select, TextArea, Toggle } from "@mini/kit";
import { newerValues } from "@mini/types/newerValues";
import { SAVED_FIRST } from "../newer";
import * as api from "../portal";
import { Async, Note, Page, SaidWith, confirmDialog, run, toast, useBusy, useResource, PageHead } from "../kitx";
import { Fold } from "../fold";
import { useSession } from "../session";
import { bare } from "../util";
import { toPortalError } from "../host";
import "./admin.css";
import { LEVEL_LABEL, changedEdits, checkInput, columnsInUse, isSetHere, isTeamBoard, settingsAt, templateName, shownValue, sourceWords, summarize } from "../appsettings";
import type { AppConfig, AppWithSettings, BoardTemplate, ConfigLevel, OrgSetting } from "../types";
import { Panel } from "../moves";

export function AppSettings() {
  const s = useSession();
  const org = bare(s.org.id);
  const res = useResource(() => api.orgApps(org), [org]);
  const [appId, setAppId] = useState<string | null>(s.nav.params.app ?? null);

  return (
    <Page>
      <PageHead title="App settings" sub="Settings that apps ask your organisation to decide. Set a default for everyone, then override it for a workspace or a single project." />
      <Async res={res} rows={4}
        isEmpty={(apps) => apps.length === 0}
        empty={<Empty icon="puzzle" title="No app has settings yet" sub="Some apps have settings an organisation can choose. Install one from the catalog and it shows up here." />}>
        {(apps) => {
          const current = apps.find((a) => a.appId === appId) ?? apps[0];
          return (
            <div class="adm-list-detail">
              <nav aria-label="Apps with settings" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)" }}>
                {apps.map((a) => <AppRow key={a.appId} app={a} selected={a.appId === current.appId} onPick={() => setAppId(a.appId)} />)}
              </nav>
              <Panel shows={current.appId}><AppEditor key={current.appId} app={current} onChanged={() => res.reload()} /></Panel>
            </div>
          );
        }}
      </Async>
    </Page>
  );
}

function AppRow({ app, selected, onPick }: { app: AppWithSettings; selected: boolean; onPick: () => void }) {
  const n = app.configured.org + app.configured.workspaces + app.configured.projects;
  return (
    <button type="button" class="adm-pick" onClick={onPick} aria-current={selected ? "true" : undefined}>
      <span style={{ fontWeight: "var(--fw-semibold)", fontSize: "var(--fs-body)" }}>{app.name}</span>
      <span class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>{app.schema.length} {app.schema.length === 1 ? "setting" : "settings"}{n > 0 ? ` · ${n} ${n === 1 ? "level" : "levels"} customised` : " · defaults only"}</span>
    </button>
  );
}

// ---------------------------------------------------------------- one app

function AppEditor({ app, onChanged }: { app: AppWithSettings; onChanged: () => void }) {
  const s = useSession();
  const org = bare(s.org.id);
  const [level, setLevel] = useState<ConfigLevel>("org");
  const [wsId, setWsId] = useState<string>(bare(s.org.workspaces[0]?.id ?? ""));
  const [projectId, setProjectId] = useState<string>("");
  const ws = s.org.workspaces.find((w) => bare(w.id) === wsId);
  const projects = ws?.projects ?? [];
  useEffect(() => { if (level === "project" && !projects.some((p) => bare(p.id) === projectId)) setProjectId(bare(projects[0]?.id ?? "")); }, [level, wsId]);

  const project = projects.find(p => bare(p.id) === projectId);
  const ready = level === "org" || !!(ws && (level === "workspace" || project));
  const scopeName = level === "org" ? s.org.name : level === "workspace" ? ws?.name : project?.name;
  const targetId = level === "org" ? org : level === "workspace" ? wsId : projectId;
  const scopeKey = JSON.stringify([s.account, org, app.appId, level, targetId, level === "project" ? wsId : null]);
  const draftGuard = useRef<() => boolean>();
  const [warning, setWarning] = useState<{ scope: string }>();
  const selectScope = (next: () => void) => {
    if (draftGuard.current?.()) {
      setWarning({ scope: scopeKey });
      return;
    }
    setWarning(undefined);
    next();
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18, minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-3)", flexWrap: "wrap" }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: "var(--pt-fs-title)", fontWeight: "var(--fw-semibold)", letterSpacing: "var(--track-title)" }}>{app.name}</div>
          <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Version {app.version}</div>
        </div>
        <span style={{ flex: 1 }} />
        <Segmented<ConfigLevel> kind="choice" label="Level to edit" value={level} onChange={v => { if (v !== level) selectScope(() => setLevel(v)); }}
          items={(["org", "workspace", "project"] as const).map((l) => ({ value: l, label: LEVEL_LABEL[l] }))} />
      </div>
      {app.appId === "dev.mini.builder" && <Note icon="sliders">These are easier to set in Builder: open it in the workspace or project they are for, press the style under the box, then Styles and checks.</Note>}
      {level !== "org" && (
        <div style={{ display: "flex", gap: "var(--sp-3)", flexWrap: "wrap" }}>
          <Select<string> label="Workspace" value={ws ? wsId : ""} onChange={v => { if (v !== wsId) selectScope(() => { setWsId(v); setProjectId(""); }); }} width={240}
            options={[...(!ws ? [{ value: "", label: "Choose a workspace…" }] : []), ...s.org.workspaces.map(w => ({ value: bare(w.id), label: w.name }))]} />
          {level === "project" && (
            projects.length ? <Select<string> label="Project" value={project ? projectId : ""} onChange={v => { if (v !== projectId) selectScope(() => setProjectId(v)); }} width={240}
              options={[...(!project ? [{ value: "", label: "Choose a project…" }] : []), ...projects.map(p => ({ value: bare(p.id), label: p.name }))]} />
              : <div class="muted" style={{ alignSelf: "end", fontSize: "var(--pt-fs-sm)", paddingBottom: "var(--sp-2)" }}>This workspace has no projects yet.</div>
          )}
        </div>
      )}
      {ready && warning?.scope === scopeKey && <p role="status">Save or discard your changes before switching settings scopes.</p>}
      {!ready ? <Note>{!ws ? "Choose a workspace to see its settings."
        : projectId ? "That project is no longer available. Choose a project to see its settings." : "Choose a project to see its settings."}</Note> : (
        // keyed by scope, so a scope never shows another scope's values while it loads
        <ScopedConfig key={scopeKey} app={app} level={level} wsId={wsId} projectId={projectId} scopeName={scopeName} targetId={targetId}
          draftGuard={draftGuard} clearWarning={() => setWarning(undefined)} onChanged={onChanged} />
      )}
    </div>
  );
}

function ScopedConfig({ app, level, wsId, projectId, scopeName, targetId, draftGuard, clearWarning, onChanged }: {
  app: AppWithSettings; level: ConfigLevel; wsId: string; projectId: string; scopeName?: string; targetId: string;
  draftGuard: { current: (() => boolean) | undefined }; clearWarning: () => void; onChanged: () => void;
}) {
  const s = useSession();
  const org = bare(s.org.id);
  const scope = level === "org" ? {} : level === "workspace" ? { workspace: wsId } : { workspace: wsId, project: projectId };
  const res = useResource(async () => {
    const config = await api.appConfig(org, app.appId, scope);
    if (config?.appId !== app.appId || bare(config.orgId) !== org || config.level !== level ||
      bare(config.workspaceId) !== (scope.workspace ?? "") || bare(config.projectId) !== (scope.project ?? "")) {
      throw new Error("Portal did not return settings for this app and scope.");
    }
    return config;
  }, [org, app.appId, level, wsId, projectId]);
  const [edits, paintEdits] = useState<Record<string, unknown>>({});
  const currentEdits = useRef(edits);
  const setEdits = (next: Record<string, unknown>) => {
    currentEdits.current = next;
    paintEdits(next);
    clearWarning();
  };
  const writing = useRef(false);
  useLayoutEffect(() => {
    const cfg = res.data;
    const blocksSwitch = () => {
      if (!cfg?.can[level] || writing.current) return false;
      const pending = changedEdits(cfg, currentEdits.current);
      return settingsAt(cfg.schema, level).some(def => Object.hasOwn(pending, def.key));
    };
    draftGuard.current = blocksSwitch;
    return () => { if (draftGuard.current === blocksSwitch) draftGuard.current = undefined; };
  }, [draftGuard, level, res.data]);
  const recovering = useRef(false);
  const error = res.error;
  const retryable = error && (["network_error", "upstream_error", "timeout"].includes(error.code) ||
    [502, 503, 504].includes(error.status));
  useLayoutEffect(() => {
    if (!res.loading) recovering.current = !!error;
    if (error ? !retryable : !res.loading && res.data && !res.data.can[level]) {
      if (Object.keys(currentEdits.current).length) setEdits({});
    }
  }, [error, retryable, res.loading, res.data, level]);
  const active = useRef(false);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const refresh = async () => {
    if (!active.current) return;
    await res.reload();
    if (active.current) onChanged();
  };
  return <Async res={error || (res.loading && recovering.current) ? { ...res, data: undefined, loadedAt: undefined } : res} rows={5}>
    {(cfg) => <ConfigForm app={app} cfg={cfg} scopeName={scopeName} targetId={targetId} onSaved={refresh}
      edits={edits} latestEdits={() => currentEdits.current} setEdits={setEdits} writing={writing} />}
  </Async>;
}

// ---------------------------------------------------------------- the form

function ConfigForm({ app, cfg, scopeName, targetId, onSaved, edits: draftEdits, latestEdits, setEdits, writing }: {
  app: AppWithSettings; cfg: AppConfig; scopeName?: string; targetId: string; onSaved: () => Promise<void>;
  edits: Record<string, unknown>; latestEdits: () => Record<string, unknown>; setEdits: (next: Record<string, unknown>) => void;
  writing: { current: boolean };
}) {
  const s = useSession();
  const level = cfg.level;
  const writable = !!(level === "org" ? cfg.can.org : level === "workspace" ? cfg.can.workspace : cfg.can.project);
  const defs = settingsAt(cfg.schema, level);
  const visibleEdits = (values: Record<string, unknown>) => Object.fromEntries(
    defs.filter(def => Object.hasOwn(values, def.key)).map(def => [def.key, values[def.key]]));
  const edits = writable ? visibleEdits(draftEdits) : {};
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [busy, wrap] = useBusy();
  const active = useRef(false);
  const canWrite = useRef(writable);
  canWrite.current = writable;
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  // What each setting showed when its edit began, or a teammate's newer value once the person was told it.
  const shown = useRef<Record<string, unknown>>({});
  const behind = useRef(false);
  const commit = async (values: Record<string, unknown>, done: string, clearEdit: () => void) => {
    if (!active.current || !canWrite.current || writing.current) return;
    writing.current = true;
    try {
      await wrap(async () => {
        const base = Object.fromEntries(Object.keys(values).map(key => [key, (Object.hasOwn(shown.current, key) ? shown.current[key] : cfg.values[key]) ?? null]));
        try { await api.putAppConfig(level, targetId, app.appId, values, base); }
        catch (e) {
          if (!active.current) return;
          const now = newerValues(e);
          if (now) {
            behind.current = true;
            shown.current = { ...shown.current, ...now };
            setProblems(Object.fromEntries(Object.entries(now).map(([key, v]) => [key, `A teammate changed this first. Now: ${valueWords(v)}. Save again to use yours instead.`])));
          }
          toast(now ? SAVED_FIRST : toPortalError(e).message, "error");
          return;
        }
        shown.current = {};
        behind.current = false;
        if (!active.current) return;
        toast(done);
        clearEdit();
        await onSaved();
      });
    } finally { writing.current = false; }
  };
  const pending = changedEdits(cfg, edits);
  const dirty = Object.keys(pending).length > 0;

  const setEdit = (key: string, v: unknown) => { if (!writable || writing.current) return; if (!Object.hasOwn(latestEdits(), key)) shown.current = { ...shown.current, [key]: cfg.values[key] }; setEdits({ ...latestEdits(), [key]: v }); setProblems((p) => { const { [key]: _, ...rest } = p; return rest; }); };
  const dropEdit = (key: string) => { const { [key]: _, ...rest } = latestEdits(); setEdits(rest); };

  const save = async () => {
    if (!writable || writing.current) return;
    const latest = Object.entries(changedEdits(cfg, visibleEdits(latestEdits())));
    if (!latest.length) return;
    const out: Record<string, unknown> = {};
    const bad: Record<string, string> = {};
    for (const [k, raw] of latest) {
      const def = defs.find((d) => d.key === k)!;
      const r = checkInput(def, raw);
      if (r.ok) out[k] = r.value; else bad[k] = r.problem;
    }
    setProblems(bad);
    if (Object.keys(bad).length) { toast("Fix the highlighted settings first.", "error", undefined, Object.values(bad).join(" ")); return; }
    await commit(out, `Saved for ${scopeName ?? "this place"}`, () => setEdits({}));
  };
  const reset = async (def: OrgSetting) => {
    if (!writable || writing.current) return;
    const ok = await confirmDialog({ title: `Reset "${def.title}" to inherited?`, body: `${scopeName ?? "This scope"} will use the value it inherits again. The value set here is removed.`, confirmLabel: "Reset", danger: false });
    if (!ok) return;
    if (!active.current || !canWrite.current) {
      toast("The settings view or your access changed. Nothing was reset.", "error");
      return;
    }
    await commit({ [def.key]: null }, "Reset to inherited", () => dropEdit(def.key));
  };

  const teamBoard = isTeamBoard(app.appId);
  const onboarded = cfg.values.onboarded !== false;
  const inheritedFrom = (key: string) => cfg.sources[key];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-4)" }}>
      {!writable && (
        <Note icon="lock">
          {level === "org" ? "Only organisation owners and admins can change these." : level === "workspace" ? "Only admins of this workspace (and organisation admins) can change these." : "Only managers of this project (and workspace or organisation admins) can change these."} You are seeing the settings that apply.
        </Note>
      )}

      {teamBoard && (
        <TemplatesCard cfg={cfg} writable={writable} scopeName={scopeName} targetId={targetId} openByDefault={!onboarded} onApplied={onSaved} />
      )}

      <div style={{ display: "flex", flexDirection: "column" }}>
        {defs.length === 0 && <div class="muted" style={{ padding: "var(--sp-3)" }}>This app has no settings for this level.</div>}
        {(() => {
          const renderRow = (def: OrgSetting, i: number) => {
          const src = sourceWords(inheritedFrom(def.key), level, level === "project" ? (s.org.workspaces.find((w) => w.projects.some((p) => bare(p.id) === targetId))?.name) : undefined);
          const setHere = isSetHere(cfg, def.key);
          const edited = Object.hasOwn(edits, def.key);
          return (
            <div key={def.key} class="adm-setting" style={{ borderTop: i ? "1px solid var(--hair)" : undefined }}>
              <div style={{ minWidth: 0 }}>
                <label id={`as-${def.key}-l`} for={`as-${def.key}`} style={{ fontWeight: "var(--fw-semibold)", fontSize: "var(--fs-body)" }}>{def.title}</label>
                {def.description && <div class="muted" style={{ fontSize: "var(--fs-sm)", marginTop: "var(--sp-05)" }}>{def.description}</div>}
                <div style={{ display: "flex", gap: "var(--sp-15)", alignItems: "center", marginTop: "var(--sp-2)", flexWrap: "wrap" }}>
                  <Pill kind={edited ? "warn" : src.own ? "progress" : "neutral"} dot>{edited ? "Unsaved change" : src.text}</Pill>
                  {setHere && writable && <Button size="sm" kind="ghost" icon="refresh" disabled={busy} onClick={() => void reset(def)}>Reset to inherited</Button>}
                </div>
              </div>
              <div style={{ minWidth: 0 }}>
                <SettingControl def={def} value={shownValue(cfg, edits, def.key)} disabled={!writable || busy} problem={problems[def.key]} onChange={(v) => setEdit(def.key, v)} />
                {problems[def.key] && <div id={`as-${def.key}-e`} class="hint" style={{ color: "var(--danger-ink)" }}>{problems[def.key]}</div>}
              </div>
            </div>
          );
          };
          const shown = defs.slice(0, ROWS_VISIBLE);
          const more = defs.slice(ROWS_VISIBLE);
          return (
            <>
              {shown.map(renderRow)}
              {more.length > 0 && (
                <Fold id={`app-settings-more-${cfg.appId}-${level}`} title="More settings" sub={`${more.length} more`}
                  autoOpen={more.some(d => Object.hasOwn(edits, d.key) || problems[d.key])}>
                  {more.map(renderRow)}
                </Fold>
              )}
            </>
          );
        })()}
      </div>

      {writable && (
        <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center", flexWrap: "wrap", position: "sticky", bottom: 0, padding: "var(--sp-25) 0", background: "var(--ground)" }}>
          <Button kind="primary" disabled={!dirty || busy} onClick={() => void save()}>{busy ? "Saving…" : `Save for ${scopeName ?? "this place"}`}</Button>
          <Button disabled={!dirty || busy} onClick={() => { shown.current = {}; setEdits({}); setProblems({}); if (behind.current) { behind.current = false; void onSaved(); } }}>Discard changes</Button>
          {dirty && <span class="muted" style={{ fontSize: "var(--fs-sm)" }}>{Object.keys(pending).length} {Object.keys(pending).length === 1 ? "change" : "changes"} not saved</span>}
        </div>
      )}
    </div>
  );
}

/** A setting's value in a line. */
const valueWords = (v: unknown): string => {
  const text = v === true ? "on" : v === false ? "off" : typeof v === "string" ? v : v === null || v === undefined ? "" : JSON.stringify(v);
  return text.length > 200 ? `${text.slice(0, 200)}…` : text || "empty";
};

/** Settings rows shown before the rest fold into "More settings". */
const ROWS_VISIBLE = 7;

// ---------------------------------------------------------------- controls by type

function SettingControl({ def, value, disabled, problem, onChange }: { def: OrgSetting; value: unknown; disabled: boolean; problem?: string; onChange: (v: unknown) => void }) {
  const id = `as-${def.key}`, errId = `${id}-e`;
  switch (def.type) {
    case "boolean":
      return <Toggle on={value === true} disabled={disabled} label={def.title} onChange={onChange} />;
    case "enum":
      return <SaidWith ids={problem ? errId : ""}><Select<string> ariaLabel={def.title} value={String(value ?? "")} disabled={disabled} invalid={!!problem} width="100%" options={(def.options ?? []).map((o) => ({ value: o, label: o }))} onChange={onChange} /></SaidWith>;
    case "number":
    case "integer":
      return <NumberField ariaLabel={def.title} step={def.type === "integer" ? 1 : 0.01} min={def.min} max={def.max} disabled={disabled} invalid={!!problem} describedBy={errId}
        value={value === undefined || value === null || value === "" || Number.isNaN(Number(value)) ? null : Number(value)} onInput={(v) => onChange(v === null ? "" : String(v))} />;
    case "text":
      return <TextArea ariaLabel={def.title} value={String(value ?? "")} rows={3} disabled={disabled} invalid={!!problem} describedBy={errId} onInput={onChange} />;
    case "json":
      return <JsonControl def={def} value={value} disabled={disabled} onChange={onChange} />;
    default:
      return <input id={id} class="inp" value={String(value ?? "")} maxLength={def.maxLength} disabled={disabled} aria-invalid={!!problem} aria-describedby={problem ? errId : undefined} onInput={(e) => onChange((e.target as HTMLInputElement).value)} />;
  }
}

/** Structured settings: a summary line, with the raw JSON one click away for admins who want it. */
function JsonControl({ def, value, disabled, onChange }: { def: OrgSetting; value: unknown; disabled: boolean; onChange: (v: unknown) => void }) {
  const [text, setText] = useState<string | null>(null);
  const draft = useRef<string | null>(null);
  const composing = useRef(false);
  const [problem, setProblem] = useState<string | null>(null);
  const updateDraft = (next: string | null) => { draft.current = next; setText(next); setProblem(null); };
  const show = () => {
    if (disabled || draft.current !== null) return;
    composing.current = false;
    updateDraft(JSON.stringify(value ?? null, null, 2));
  };
  const update = (next: string) => { if (!disabled && draft.current !== null) updateDraft(next); };
  const close = () => { composing.current = false; updateDraft(null); };
  const apply = () => {
    if (disabled || composing.current || draft.current === null) return;
    const r = checkInput(def, draft.current);
    if (!r.ok) { setProblem(r.problem); return; }
    close();
    onChange(r.value);
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
      <div style={{ fontSize: "var(--pt-fs-sm)" }}>{summarize(def, value)}</div>
      {text === null && <div><Button size="sm" kind="ghost" icon="code" disabled={disabled} onClick={show} title="Edit this setting as JSON">Advanced: edit as code</Button></div>}
      {text !== null && (
        <>
          <div onCompositionStart={() => { if (!disabled && draft.current !== null) composing.current = true; }}
            onCompositionEnd={event => {
              composing.current = false;
              if (event.target instanceof HTMLTextAreaElement) update(event.target.value);
            }}>
            <TextArea ariaLabel={`${def.title} JSON`} mono rows={10} value={text} disabled={disabled} onInput={update} invalid={!!problem} describedBy={`as-${def.key}-json-e`} />
          </div>
          {problem && <div id={`as-${def.key}-json-e`} class="hint" role="alert" style={{ color: "var(--danger-ink)" }}>{problem}</div>}
          <div style={{ display: "flex", gap: "var(--sp-15)" }}><Button size="sm" kind="primary" disabled={disabled} onClick={apply} title="Use this JSON">Use this code</Button><Button size="sm" disabled={disabled} onClick={close}>Cancel</Button></div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Team board templates

/** "Choose a template for your boards": until one is chosen it is open; afterwards it is a quiet row that opens on request. */
function TemplatesCard({ cfg, writable, scopeName, targetId, openByDefault, onApplied }: { cfg: AppConfig; writable: boolean; scopeName?: string; targetId: string; openByDefault: boolean; onApplied: () => Promise<void> }) {
  const s = useSession();
  const org = bare(s.org.id);
  const level = cfg.level;
  const [open, setOpen] = useState(openByDefault);
  const [resetBelow, setResetBelow] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [ask, setAsk] = useState<{ tpl: BoardTemplate; lines: string[]; first: string } | null>(null);
  const res = useResource(() => api.boardTemplates(org), [org], !open);
  const current = typeof cfg.values.template === "string" ? cfg.values.template : "simple";
  const where = level === "org" ? "the whole organisation (the default for every board)" : level === "workspace" ? `the ${scopeName ?? "chosen"} workspace` : `the ${scopeName ?? "chosen"} project board`;

  const body = (moveTasks: boolean) => ({
    level, moveTasks, resetBelow: level !== "project" && resetBelow ? true : undefined,
    ...(level === "workspace" ? { workspaceId: targetId } : level === "project" ? { projectId: targetId } : {}),
  });
  const apply = async (tpl: BoardTemplate, moveTasks = false) => {
    setBusy(tpl.id); setProblem(null);
    try {
      await api.applyBoardTemplate(org, tpl.id, body(moveTasks));
      setAsk(null);
      toast(`${tpl.name} applied to ${scopeName ?? "the organisation"}`);
      await onApplied();
    } catch (e) {
      const d = columnsInUse(e);
      if (d && !moveTasks) setAsk({ tpl, first: d.boards?.[0]?.firstColumn ?? "the first column", lines: (d.boards ?? []).map((b) => `${b.tasks} ${b.tasks === 1 ? "task" : "tasks"} in "${b.column}" on ${b.board}`) });
      else setProblem(toPortalError(e).message);
    } finally { setBusy(null); }
  };
  const keep = () => run({ done: "Kept the simple default" }, () => api.putAppConfig(level, targetId, "dev.mini.teamboard", { onboarded: true }), onApplied);

  return (
    <section aria-label="Choose a template for your boards" style={{ borderRadius: "var(--r-xl)", padding: "var(--sp-35) var(--sp-4)", background: "var(--raised)", boxShadow: "0 0 0 1px var(--hair2), 0 1px 2px rgba(0,0,0,.04)", display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>
      <div class="adm-tpl-head">
        <div>
          <div style={{ fontWeight: "var(--fw-semibold)", fontSize: "var(--fs-title)" }}>{cfg.values.onboarded === false ? "Choose a template for your boards" : "Board templates"}</div>
          <div class="muted" style={{ fontSize: "var(--pt-fs-sm)", marginTop: "var(--sp-05)" }}>
            {cfg.values.onboarded === false
              ? "Pick the columns and fields your teams work with. Everything stays editable in the Board's settings."
              : <>Boards here use <b>{templateName(current)}</b>. Applying a template replaces the columns and fields set for {where}. Tasks and their values are kept.</>}
          </div>
        </div>
        {writable && cfg.values.onboarded === false && <Button kind="ghost" size="sm" onClick={() => void keep()}>Keep the simple default</Button>}
        <Button size="sm" icon={open ? "up" : "down"} onClick={() => setOpen(!open)}>{open ? "Hide templates" : "Browse templates"}</Button>
      </div>
      {open && (
        <>
          {writable && <div style={{ fontSize: "var(--pt-fs-sm)" }} class="muted">Applies to {where}. Change the level above to apply to a workspace or a single project instead.</div>}
          {writable && level !== "project" && <Checkbox checked={resetBelow} onChange={setResetBelow} label="Also replace setups that individual boards changed" sub="Otherwise boards with their own setup keep it." />}
          <Async res={res} rows={2}>
            {(list) => (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 220px), 1fr))", gap: "var(--sp-25)" }}>
                {list.map((t) => (
                  <div key={t.id} style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)", padding: "var(--sp-3)", borderRadius: "var(--r-lg)", background: "var(--wash)", boxShadow: current === t.id ? "inset 0 0 0 2px var(--ink)" : "inset 0 0 0 1px var(--hair)", minWidth: 0 }}>
                    <div style={{ display: "flex", gap: "var(--sp-15)", alignItems: "center" }}><b style={{ fontSize: "var(--fs-body)" }}>{t.name}</b>{!t.builtin && <Pill kind="agent">Yours</Pill>}{current === t.id && <Pill kind="ok">In use</Pill>}</div>
                    {t.description && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{t.description}</div>}
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 3, alignItems: "center", fontSize: "var(--pt-fs-sm)" }} aria-label="Columns">
                      {t.columns.map((c, i) => <span key={c.id} style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>{i > 0 && <Icon name="right" size={12} color="var(--faint)" />}{c.name}</span>)}
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-1)", flex: 1, alignContent: "flex-start" }} aria-label="Fields">
                      {t.fields.length ? t.fields.map((f) => <Pill key={f.id}>{f.name}</Pill>) : <span class="muted" style={{ fontSize: "var(--fs-sm)" }}>No custom fields</span>}
                    </div>
                    <Button size="sm" disabled={!writable || busy !== null} onClick={() => void apply(t)}>{busy === t.id ? "Applying…" : current === t.id ? "Apply again" : "Use this template"}</Button>
                  </div>
                ))}
              </div>
            )}
          </Async>
          {problem && <ErrorNote error={problem} />}
        </>
      )}
      {ask && (
        <Dialog title="Move tasks to a column that exists?" width={440} onClose={() => setAsk(null)}
          footer={<><Button onClick={() => setAsk(null)}>Cancel</Button><Button kind="primary" disabled={busy !== null} onClick={() => void apply(ask.tpl, true)}>Move tasks and apply</Button></>}>
          <div style={{ fontSize: "var(--fs-body)" }}>{ask.tpl.name} does not have the columns these tasks are in:</div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: "var(--fs-body)" }}>{ask.lines.map((l) => <li key={l}>{l}</li>)}</ul>
          <div class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>They move to {ask.first}, keeping their order. Nothing is deleted and field values are kept.</div>
        </Dialog>
      )}
    </section>
  );
}
