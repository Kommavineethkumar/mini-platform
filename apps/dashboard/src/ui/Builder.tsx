import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { AppIcon, Button, Dialog, Disclosure, EmptyPanel, Field, Icon, LinkButton, Segmented, Select, TextArea } from "@mini/kit";
import { KIND_DEFAULT_SIZE } from "../core/builtins";
import { buildWidgetRequest } from "../core/prompt";
import { applyMap, arrayPaths, getPath, listPaths, suggestMap, type PathInfo } from "../core/mapping";
import { buildInput, fieldsOf, initialValues, type Raw } from "../core/schemaForm";
import type { ActionDef, CustomWidget, Instance, Kind, MapSpec, Size, WidgetData } from "../core/types";
import { asDashError } from "../client";
import { Modal } from "./Modal";
import { SchemaForm } from "./SchemaForm";
import { modal, useStore } from "./ctx";
import { PreviewCard, noActions } from "./Gallery";

const TEMPLATES: { value: Kind; label: string }[] = [
  { value: "list", label: "List" }, { value: "metric", label: "Number" }, { value: "chart", label: "Chart" }, { value: "table", label: "Table" },
  { value: "progress", label: "Progress" }, { value: "timeline", label: "Timeline" }, { value: "markdown", label: "Text" },
];
const REFRESH = [{ value: "30", label: "Every 30 seconds" }, { value: "60", label: "Every minute" }, { value: "300", label: "Every 5 minutes" }, { value: "900", label: "Every 15 minutes" }, { value: "3600", label: "Every hour" }, { value: "0", label: "Only when I refresh" }];

/** One map field: a path typed by hand or picked from what the action returned. */
function PathField({ label, value, onChange, paths, hint, placeholder }: { label: string; value?: string; onChange: (v: string) => void; paths: PathInfo[]; hint?: string; placeholder?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div class="pf">
      <Field label={label} value={value ?? ""} mono onInput={onChange} placeholder={placeholder ?? "Pick a field"} hint={hint}
        trailing={paths.length ? <button type="button" class="btn sm ghost" aria-expanded={open} onClick={() => setOpen(!open)}>Pick<Icon name={open ? "up" : "down"} size={11} /></button> : undefined} />
      {open && (
        <ul class="pp" role="listbox" aria-label={`Paths for ${label}`}>
          {paths.map((p) => <li><button type="button" role="option" aria-selected={p.path === value} onClick={() => { onChange(p.path); setOpen(false); }}><code class="mono">{p.path}</code><span class="pp-t">{p.type}</span><span class="pp-v">{p.preview}</span></button></li>)}
        </ul>
      )}
    </div>
  );
}

const OBJ_PATHS = (sample: unknown) => listPaths(sample, { max: 60 });

export function Builder({ edit, seedAction }: { edit?: { custom: CustomWidget; instanceId: string }; seedAction?: string }) {
  const store = useStore();
  /** An action's app by name; the action id stays in the row's tooltip. */
  const appNameOf = (appId: string) => store.decls.value.find((d) => d.appId === appId)?.appName ?? appId.split(".").pop() ?? appId;
  const [actions, setActions] = useState<ActionDef[] | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<ActionDef | undefined>(undefined);
  const [raw, setRaw] = useState<Raw>({});
  const [sample, setSample] = useState<unknown>(undefined);
  const [run, setRun] = useState<"idle" | "running" | "ok" | "error">("idle");
  const [runErr, setRunErr] = useState<string | null>(null);
  const [template, setTemplate] = useState<Kind>(edit?.custom.template ?? "list");
  const [map, setMap] = useState<MapSpec>(edit?.custom.map ?? {});
  const [title, setTitle] = useState(edit?.custom.title ?? "");
  const [refresh, setRefresh] = useState(String(edit?.custom.refreshSec ?? 300));
  const [size, setSize] = useState<Size>(KIND_DEFAULT_SIZE[edit?.custom.template ?? "list"] ?? "m");
  const [ask, setAsk] = useState(false);
  const [desc, setDesc] = useState("");
  const [asked, setAsked] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const askingNow = useRef(false);
  /** Something was chosen or typed that would be lost: Escape and a press beside the window ask first. */
  const work = useRef(false), [leaving, setLeaving] = useState(false);
  const close = () => (modal.value = null), words = useRef(false);
  words.current = !!desc.trim() && asked === null;
  // The window keeps the first way out it is given, so this looks at how things are when it is called.
  const leave = () => { if (work.current || words.current) setLeaving(true); else close(); };

  useEffect(() => { store.host.actions().then((a) => { setActions(a); const want = edit?.custom.source.action ?? seedAction; if (want) { const f = a.find((x) => x.id === want); if (f) pick(f, edit?.custom.source.input); } }).catch((e) => setLoadErr(asDashError(e).message)); }, []);

  const readable = useMemo(() => (actions ?? []).filter((a) => a.sideEffect === "none" && a.appId !== "dev.mini.dashboard"), [actions]);
  const shown = readable.filter((a) => !q.trim() || `${a.title} ${a.id} ${a.description ?? ""} ${a.appId} ${appNameOf(a.appId)}`.toLowerCase().includes(q.trim().toLowerCase()));
  const fields = useMemo(() => fieldsOf(sel?.input), [sel?.id]);
  const built = useMemo(() => buildInput(fields, raw), [fields, raw]);

  const readVersion = useRef(0);
  useEffect(() => () => { readVersion.current++; }, []);
  const resetPreview = () => {
    readVersion.current++;
    setSample(undefined); setRun("idle"); setRunErr(null);
  };
  function pick(a: ActionDef, input?: Record<string, unknown>) {
    resetPreview();
    setSel(a);
    setRaw(initialValues(fieldsOf(a.input), input));
    if (!edit) setTitle((t) => t || a.title);
  }
  const runIt = async () => {
    if (!sel || Object.keys(built.errors).length) return;
    const version = ++readVersion.current;
    setRun("running"); setRunErr(null);
    try {
      const out = await store.host.invokeRead(sel.id, built.value);
      if (readVersion.current !== version) return;
      setSample(out); setRun("ok");
      if (!edit) setMap(current => Object.keys(current).length ? current : suggestMap(template, out));
    } catch (e) {
      if (readVersion.current === version) { setRun("error"); setRunErr(asDashError(e).message); }
    }
  };
  useEffect(() => { if (edit && sel && run === "idle") void runIt(); }, [sel?.id]);

  const changeTemplate = (t: Kind) => { work.current = true; setTemplate(t); setSize(KIND_DEFAULT_SIZE[t] ?? "m"); if (sample !== undefined) setMap(suggestMap(t, sample)); else setMap({}); };
  const remap: typeof setMap = (to) => { work.current = true; setMap(to); };
  const set = <K extends keyof MapSpec>(k: K, v: MapSpec[K] | string) => remap((m) => ({ ...m, [k]: v === "" ? undefined : v }));
  const setItem = (k: string, v: string) => remap((m) => ({ ...m, item: { ...(m.item ?? {}), [k]: v || undefined } }));
  const setSeries = (k: string, v: string) => remap((m) => ({ ...m, series: { path: "", x: "", y: "", ...(m.series ?? {}), [k]: v } }));

  const root = useMemo(() => OBJ_PATHS(sample), [sample]);
  const arrays = useMemo(() => arrayPaths(sample), [sample]);
  const first = (p?: string) => (p ? getPath(sample, p.endsWith("]") ? p : `${p}[0]`) : undefined);
  const arrFirst = useMemo(() => OBJ_PATHS(first(template === "table" ? map.rows : template === "chart" ? map.series?.path : map.items) ?? sample), [sample, template, map.items, map.rows, map.series?.path]);

  const data: WidgetData | null = useMemo(() => { if (sample === undefined) return null; try { return applyMap(template, map, sample); } catch { return null; } }, [sample, template, map]);
  const refreshSec = Number(refresh);
  const ready = !!sel && !!title.trim() && run === "ok" && data !== null && data.kind !== "empty";
  const save = () => {
    if (!sel || !ready) return;
    const base = { title: title.trim(), source: { action: sel.id, ...(Object.keys(built.value).length ? { input: built.value } : {}) }, template, map, refreshSec, appId: sel.appId };
    if (edit) { store.saveCustom({ ...edit.custom, ...base }); store.did(`${base.title} updated.`); }
    else { const c = store.newCustomWidget(base); store.add({ ref: { t: "custom", id: c.id }, size }, c); store.did(`${base.title} added to your dashboard.`); }
    modal.value = null;
  };
  const sendAsk = async () => {
    if (askingNow.current) return;
    askingNow.current = true;
    setAsking(true);
    setAsked("Asking the Agent…");
    const { prompt, actionsText } = buildWidgetRequest(desc, actions ?? []);
    try {
      const how = await store.host.askAgent(prompt, [{ kind: "text", title: "Actions a widget can read", label: "Actions a widget can read", text: actionsText }]);
      if (how !== "cancelled") store.noteSetup("asked");
      setAsked(how === "cancelled" ? null : how === "pending" ? "Waiting for your approval in Requests." : how === "intent" ? "Sent to the Agent. When it finishes, the widget appears on your dashboard." : "Opened the Agent with your request. When it finishes, the widget appears on your dashboard.");
    } catch (e) { setAsked(asDashError(e).message); }
    finally { askingNow.current = false; setAsking(false); }
  };

  const prevInst: Instance = { id: "preview", ref: { t: "custom", id: "preview" }, size };
  const prevState = { status: (run === "ok" && data ? "ok" : run === "error" ? "error" : run === "running" ? "loading" : "loading") as "ok" | "error" | "loading", data: data ?? undefined, error: runErr ?? undefined };

  return (
    <Modal title={edit ? `Edit “${edit.custom.title}”` : "Build a widget"} sub="Pick what to read, see what it returns, then choose how to show it." width={1040} onClose={leave}
      footer={<>
        <span class="muted bd-hint">{!sel ? "Start by picking an action." : run !== "ok" ? "Run the action to see its output." : data?.kind === "empty" ? "The template shows nothing yet: map a field." : ""}</span>
        <span style={{ flex: 1 }} />
        <Button onClick={close}>Cancel</Button>
        <Button kind="primary" disabled={!ready} onClick={save}>{edit ? "Save changes" : "Add to dashboard"}</Button>
      </>}>
      <div class="bd">
        <div class="bd-steps" data-mini-region="builder/steps" data-mini-region-label="Builder steps">
          {!edit && (
            <section class="bd-ask">
              <LinkButton tone="inherit" size="md" icon="agent" trailingIcon={ask ? "up" : "down"} expanded={ask} onClick={() => setAsk(!ask)}>Ask the agent to build this widget</LinkButton>
              {ask && (
                <div class="bd-ask-b">
                  <TextArea label="What should it show?" rows={3} value={desc} onInput={setDesc} placeholder="e.g. my pinned notes, newest first, with when they changed" />
                  <p class="muted">The Agent gets the list of read-only actions below and finishes by adding the widget to this dashboard (it asks you first, as it does for any change). Prefer to do it yourself? Use the steps here.</p>
                  <div class="row-r"><Button icon="send" disabled={asking} onClick={sendAsk}>Ask the agent</Button></div>
                  {asked && <p role="status" class="bd-asked">{asked}</p>}
                </div>
              )}
            </section>
          )}

          <section>
            <h4><span class="n">1</span>Pick what to read</h4>
            {loadErr && <p class="bad-t" role="alert">{loadErr}</p>}
            <Field value={q} onInput={setQ} placeholder="Search actions" icon="search" />
            <ul class="acts" role="listbox" aria-label="Read-only actions">
              {actions === null && !loadErr && <li class="muted pad">Loading actions…</li>}
              {actions && shown.length === 0 && <li class="muted pad">No read-only action matches. Only actions that change nothing can feed a widget.</li>}
              {shown.map((a) => (
                <li><button type="button" role="option" aria-selected={sel?.id === a.id} title={a.id} onClick={() => pick(a)}>
                  <AppIcon src={store.host.appIconUrl(a.appId)} size={14} />
                  <span class="a-tx"><span class="a-t">{a.title}</span><span class="a-d">{appNameOf(a.appId)}</span></span>
                </button></li>
              ))}
            </ul>
          </section>

          {sel && (
            <section>
              <h4><span class="n">2</span>Fill in its input</h4>
              {sel.description && <p class="muted">{sel.description}</p>}
              <SchemaForm fields={fields} raw={raw} errors={built.errors} onChange={next => { work.current = true; resetPreview(); setRaw(next); }} />
              <div class="row-r"><Button icon="play" disabled={run === "running" || Object.keys(built.errors).length > 0} onClick={runIt}>{run === "running" ? "Running…" : sample === undefined ? "Run and see the output" : "Run again"}</Button></div>
              {runErr && <p class="bad-t" role="alert">{runErr}</p>}
              {sample !== undefined && (
                <details class="raw"><summary>Raw output</summary><pre class="mono" tabIndex={0}>{JSON.stringify(sample, null, 2).slice(0, 8000)}</pre></details>
              )}
            </section>
          )}

          {sel && sample !== undefined && (
            <section>
              <h4><span class="n">3</span>Choose how to show it</h4>
              <Segmented<Kind> label="Template" items={TEMPLATES} value={template} onChange={changeTemplate} />
              <div class="map">
                {template === "metric" && <>
                  <PathField label="Number" value={map.value} onChange={(v) => set("value", v)} paths={root} hint="A number, or a list (its length is shown)" />
                  <PathField label="Unit" value={map.unit} onChange={(v) => set("unit", v)} paths={root} placeholder="notes" />
                  <Disclosure title="More fields" defaultOpen={!!(map.caption || map.delta)}>
                    <PathField label="Caption" value={map.caption} onChange={(v) => set("caption", v)} paths={root} placeholder="pinned, or {{$.done}} done" />
                    <PathField label="Change (optional)" value={map.delta} onChange={(v) => set("delta", v)} paths={root} />
                  </Disclosure>
                </>}
                {template === "progress" && <>
                  <PathField label="Done" value={map.value} onChange={(v) => set("value", v)} paths={root} />
                  <PathField label="Out of" value={map.max} onChange={(v) => set("max", v)} paths={root} />
                  <PathField label="Label" value={map.label} onChange={(v) => set("label", v)} paths={root} placeholder="{{$.done}} of {{$.total}}" />
                </>}
                {(template === "list" || template === "timeline") && <>
                  <PathField label="Items (a list)" value={map.items} onChange={(v) => set("items", v)} paths={arrays} hint="Which list in the output to show" />
                  <PathField label="Title" value={map.item?.title} onChange={(v) => setItem("title", v)} paths={arrFirst} hint="Relative to one item" />
                  {template === "timeline" && <PathField label="Time" value={map.item?.time} onChange={(v) => setItem("time", v)} paths={arrFirst} hint="A date or a Unix time" />}
                  <Disclosure title="More fields" defaultOpen={!!(map.item?.subtitle || map.item?.badge || map.item?.openApp || map.item?.openView || (template === "list" && map.item?.time))}>
                    <PathField label="Subtitle" value={map.item?.subtitle} onChange={(v) => setItem("subtitle", v)} paths={arrFirst} />
                    {template === "list" && <PathField label="Time" value={map.item?.time} onChange={(v) => setItem("time", v)} paths={arrFirst} hint="A date or a Unix time" />}
                    <PathField label="Badge" value={map.item?.badge} onChange={(v) => setItem("badge", v)} paths={arrFirst} />
                    <PathField label="Opens app (optional)" value={map.item?.openApp} onChange={(v) => setItem("openApp", v)} paths={[]} placeholder={sel.appId} hint="Leave empty to stay on the dashboard" />
                    <PathField label="…and its view" value={map.item?.openView} onChange={(v) => setItem("openView", v)} paths={[]} placeholder="main" />
                  </Disclosure>
                </>}
                {template === "table" && <>
                  <PathField label="Rows (a list)" value={map.rows} onChange={(v) => set("rows", v)} paths={arrays} />
                  <div class="cols">
                    <div class="lbl">Columns</div>
                    {(map.columns ?? []).map((c, i) => (
                      <div class="col-r">
                        <Field label={undefined} value={c.title} placeholder="Title" onInput={(v) => remap((m) => ({ ...m, columns: (m.columns ?? []).map((x, j) => (j === i ? { ...x, title: v } : x)) }))} />
                        <PathField label="" value={c.path} onChange={(v) => remap((m) => ({ ...m, columns: (m.columns ?? []).map((x, j) => (j === i ? { ...x, path: v } : x)) }))} paths={arrFirst} />
                        <button type="button" class="ib" aria-label={`Remove column ${c.title || i + 1}`} title={`Remove column ${c.title || i + 1}`} onClick={() => remap((m) => ({ ...m, columns: (m.columns ?? []).filter((_, j) => j !== i) }))}><Icon name="x" size={13} /></button>
                      </div>
                    ))}
                    <Button size="sm" icon="plus" onClick={() => remap((m) => ({ ...m, columns: [...(m.columns ?? []), { title: "", path: "" }] }))}>Add column</Button>
                  </div>
                </>}
                {template === "chart" && <>
                  <div><div class="lbl">Style</div><Segmented<"line" | "bar" | "area"> label="Chart style" items={[{ value: "line", label: "Line" }, { value: "bar", label: "Bars" }, { value: "area", label: "Area" }]} value={map.chart ?? "line"} onChange={(v) => set("chart", v)} /></div>
                  <PathField label="Points (a list)" value={map.series?.path} onChange={(v) => setSeries("path", v)} paths={arrays} />
                  <PathField label="Horizontal (x)" value={map.series?.x} onChange={(v) => setSeries("x", v)} paths={arrFirst} hint="A label or a time" />
                  <PathField label="Vertical (y)" value={map.series?.y} onChange={(v) => setSeries("y", v)} paths={arrFirst} hint="A number" />
                  <Disclosure title="More fields" defaultOpen={!!map.series?.name}>
                    <PathField label="Series name" value={map.series?.name} onChange={(v) => setSeries("name", v)} paths={root} placeholder="Notes" />
                  </Disclosure>
                </>}
                {template === "markdown" && <PathField label="Text" value={map.markdown} onChange={(v) => set("markdown", v)} paths={root} hint="Markdown is shown safely: no HTML" />}
              </div>
            </section>
          )}

          {sel && (
            <section>
              <h4><span class="n">4</span>Name it</h4>
              <Field label="Title" value={title} onInput={(v) => { work.current = true; setTitle(v); }} placeholder="My widget" />
              <Select label="Refresh" value={refresh} options={REFRESH} onChange={(v) => { work.current = true; setRefresh(v); }} />
            </section>
          )}
        </div>

        <aside class="bd-pv" aria-label="Live preview" data-mini-region="builder/preview" data-mini-region-label="Builder preview">
          <div class="pv-head"><b>Preview</b><span class="muted">{sample === undefined ? "Appears after you run the action" : "Updates as you type"}</span></div>
          <div class="pv-stage">
            {sample === undefined
              ? <EmptyPanel size="compact" fill icon="eye" title={run === "running" ? "Running…" : "Run the action to see your widget here."} />
              : <PreviewCard inst={prevInst} st={prevState} title={title || "Untitled"} width={380} act={noActions} />}
          </div>
          {sample !== undefined && <div class="row-c"><Segmented<Size> label="Preview size" items={(["s", "m", "l", "xl"] as Size[]).map((s) => ({ value: s, label: s.toUpperCase() }))} value={size} onChange={setSize} /></div>}
        </aside>
      </div>
      {leaving && <Dialog title="Leave without saving?" sub="What you typed here will be lost." width={380} onClose={() => setLeaving(false)}
        footer={<><Button onClick={() => setLeaving(false)}>Keep editing</Button><Button kind="danger" onClick={() => { setLeaving(false); requestAnimationFrame(close); }}>Discard</Button></>} />}
    </Modal>
  );
}
