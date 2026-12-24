import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { AppIcon, Button, EmptyPanel, Field, Icon, Segmented } from "@mini/kit";
import { NotYet } from "../core/firstAnswer";
import { builtinSpec, builtinsFor } from "../core/builtins";
import { cellsFor } from "../core/grid";
import { buildInput, fieldsOf, initialValues, type Raw } from "../core/schemaForm";
import { normalizeWidgetData } from "../core/data";
import type { Instance, JsonSchema, Size, WidgetDecl, WidgetRef } from "../core/types";
import { asDashError } from "../client";
import type { Store, WState } from "../store";
import { tileIcon, tileView } from "./Grid";
import { WidgetCard } from "@mini/kit";
import { widgetPreset } from "@mini/types";
import { DASH_SLOTS } from "./render";
import { Modal } from "./Modal";
import { SchemaForm } from "./SchemaForm";
import { modal, useStore } from "./ctx";
import { ROW_H, GAP } from "./gridctl";
import type { Actions } from "./render";

export const DASH_APP = "dev.mini.dashboard";

interface Entry { key: string; ref: WidgetRef; title: string; description: string; appId: string; appName: string; iconUrl?: string; builtinIcon?: string; sizes: Size[]; defaultSize: Size; schema?: JsonSchema; decl?: WidgetDecl; /** A pinned action: its side effect. */ pinned?: string }

const onDashboard = (w: WidgetDecl) => !w.placements || w.placements.includes("dashboard");

function stillOffered(store: Store, { ref }: Entry): boolean {
  if (ref.t === "app") return store.decls.value.some((w) => w.appId === ref.app && w.id === ref.widget && onDashboard(w));
  if (ref.t === "action") return store.pinnable.value.some((a) => a.appId === ref.app && a.id === ref.action);
  return ref.t !== "builtin" || !builtinSpec(ref.id)?.team || store.orgWorkspace();
}

export function entriesOf(store: Store): Entry[] {
  const builtins: Entry[] = builtinsFor(store.orgWorkspace()).map((b) => ({ key: `b:${b.id}`, ref: { t: "builtin", id: b.id }, title: b.title, description: b.description, appId: DASH_APP, appName: "Dashboard", builtinIcon: b.icon, sizes: b.sizes, defaultSize: b.defaultSize, schema: b.schema }));
  const apps: Entry[] = store.decls.value.filter(onDashboard).map((w) => ({ key: `a:${w.appId}:${w.id}`, ref: { t: "app", app: w.appId, widget: w.id }, title: w.title, description: w.description ?? "", appId: w.appId, appName: w.appName, iconUrl: store.host.appIconUrl(w.appId), sizes: w.sizes, defaultSize: w.defaultSize, schema: w.input, decl: w }));
  // Pinned actions (AK8): any action that does something, as a tile with one button.
  const pins: Entry[] = store.pinnable.value.map((a) => ({
    key: `p:${a.appId}:${a.id}`, ref: { t: "action", app: a.appId, action: a.id, label: a.title.slice(0, 60) }, title: a.title, description: a.description ?? "",
    appId: a.appId, appName: store.decls.value.find((d) => d.appId === a.appId)?.appName ?? a.appId.split(".").pop() ?? a.appId, iconUrl: store.host.appIconUrl(a.appId),
    sizes: ["s", "m"], defaultSize: "s", schema: a.input, pinned: a.sideEffect,
  }));
  return [...builtins, ...apps, ...pins];
}

/** Load a widget once for a preview: the real data, the same way the Dashboard would. */
export function usePreview(store: Store, entry: Entry | undefined, input: Record<string, unknown> | undefined, nonce: number): WState {
  const [st, setSt] = useState<WState>({ status: "loading" });
  const seq = useRef(0);
  const sig = JSON.stringify([entry?.key, input, nonce]);
  useEffect(() => {
    if (!entry) return;
    const my = ++seq.current;
    setSt({ status: "loading" });
    (async () => {
      try {
        // A pinned action has no data and is never run for a preview.
        const data = entry.ref.t === "builtin" ? await store.loadBuiltin(entry.ref.id) : entry.ref.t === "action" ? null : await store.readApp(entry.decl!, input);
        if (my === seq.current) setSt({ status: "ok", data, at: Date.now() });
      } catch (e) { if (my === seq.current) setSt(e instanceof NotYet ? { status: "loading", late: e.message } : { status: "error", error: asDashError(e).message }); }
    })();
    return () => { seq.current++; };
  }, [sig]);
  return st;
}

/** A card drawn at its real cell size with the kit's widget card (as on the grid), scaled down to fit the preview pane. */
export function PreviewCard({ inst, st, title, width = 340, act }: { inst: Instance; st: WState; title: string; width?: number; act: Actions }) {
  const store = useStore();
  const bare = inst.ref.t === "builtin" && inst.ref.id === "greeting";
  const { w: cw, h: ch } = cellsFor(inst.size, 4, bare);
  const cell = 170; // a cell in the real grid is about this wide
  const W = cw * cell + (cw - 1) * GAP, H = ch * ROW_H + (ch - 1) * GAP;
  const k = Math.min(1, width / W);
  const v = tileView(store, inst, st, act, () => void 0);
  return (
    <div class="pv-wrap" style={{ width: W * k, height: H * k }}>
      <section class={`w pv${bare ? " bare" : ""}`} data-size={inst.size} style={{ width: W, height: H, transform: `scale(${k})`, transformOrigin: "0 0" }}>
        <WidgetCard size={inst.size} title={title} icon={tileIcon(store, inst)} bare={bare} style={inst.style} preset={widgetPreset(inst.style?.preset)}
          data={v.data} body={v.body} act={v.act} slots={DASH_SLOTS} footer={v.footer} />
      </section>
    </div>
  );
}

export const noActions: Actions = { open: () => {}, run: async () => false };

function ChosenPreview({ entry, size, input, liveInput, nonce }: {
  entry: Entry; size: Size; input?: Record<string, unknown>; liveInput?: Record<string, unknown>; nonce: number;
}) {
  const st = usePreview(useStore(), entry, liveInput, nonce);
  const inst: Instance = { id: "preview", ref: entry.ref, size, input };
  return <PreviewCard inst={inst} st={st} title={entry.title} act={noActions} />;
}

/** Past this many apps, the gallery's app list shows the busiest ones and folds the rest under "More apps". */
const GALLERY_APPS = 10;

/** How long the typing rests before the first widget found is previewed. */
const REST_MS = 250;
const matches = (e: Entry, q: string, app: string): boolean => (app === "*" || e.appId === app) && (!q.trim() || `${e.title} ${e.description} ${e.appName}`.toLowerCase().includes(q.trim().toLowerCase()));

export function Gallery() {
  const store = useStore();
  useEffect(() => { void store.loadPinnable(); }, []);
  const team = store.orgWorkspace();
  const all = useMemo(() => entriesOf(store), [store.decls.value, store.pinnable.value, team]);
  const [q, setQ] = useState("");
  const [app, setApp] = useState<string>("*");
  const [picked, setPicked] = useState<Entry>();
  const sel = picked && stillOffered(store, picked) ? picked : undefined;
  useLayoutEffect(() => {
    if (picked && !sel) setPicked(undefined);
  }, [picked, sel]);
  // What a search or another app leaves out of the list is not the one to add: the first that is left takes its place, once the typing rests.
  const narrowed = useRef(false);
  const narrow = (words: string, from: string) => { narrowed.current = true; setQ(words); setApp(from); if (sel && !matches(sel, words, from)) setPicked(undefined); };
  const [size, setSize] = useState<Size>("m");
  const [raw, setRaw] = useState<Raw>({});
  const [nonce, setNonce] = useState(0);
  const apps = useMemo(() => { const m = new Map<string, { name: string; n: number }>(); for (const e of all) { const x = m.get(e.appId) ?? { name: e.appName, n: 0 }; x.n++; m.set(e.appId, x); } return [...m]; }, [all]);
  // A long app list keeps the apps with the most widgets in view and folds the rest under "More apps".
  const [allApps, setAllApps] = useState(false);
  const ranked = useMemo(() => apps.length > GALLERY_APPS ? [...apps].sort((a, b) => b[1].n - a[1].n || a[1].name.localeCompare(b[1].name)) : apps, [apps]);
  const folded = ranked.length > GALLERY_APPS ? ranked.slice(GALLERY_APPS - 1) : [];
  const listed = !folded.length || allApps || folded.some(([id]) => id === app) ? ranked : ranked.slice(0, GALLERY_APPS - 1);
  const shown = all.filter((e) => matches(e, q, app));
  const fields = useMemo(() => fieldsOf(sel?.schema), [sel?.key]);
  const built = useMemo(() => buildInput(fields, raw), [fields, raw]);
  const input = fields.length && !Object.keys(built.errors).length ? built.value : undefined;
  // The preview waits a moment after the person stops typing in the settings form.
  const [liveInput, setLiveInput] = useState<Record<string, unknown> | undefined>(undefined);
  useEffect(() => { const t = setTimeout(() => setLiveInput(input), 350); return () => clearTimeout(t); }, [JSON.stringify(input)]);
  const choose = (e: Entry) => { setPicked(e); setSize(e.defaultSize); setRaw(initialValues(fieldsOf(e.schema))); setLiveInput(undefined); };
  const add = () => {
    if (!sel || !stillOffered(store, sel)) return;
    if (Object.keys(built.errors).length) return;
    // A pinned action keeps its input on the tile; a widget keeps its settings on the instance.
    if (sel.ref.t === "action") store.add({ ref: input && Object.keys(input).length ? { ...sel.ref, input } : sel.ref, size });
    else store.add({ ref: sel.ref, size, ...(input && Object.keys(input).length ? { input } : {}) });
    store.did(`${sel.title} added to your dashboard.`);
    modal.value = null;
  };
  useEffect(() => { if (!sel && shown.length) choose(shown[0]); }, []);
  useEffect(() => {
    if (sel || !shown[0] || !narrowed.current) return;
    const t = setTimeout(() => choose(shown[0]), REST_MS);
    return () => clearTimeout(t);
  }, [q, app]);

  // In a filled search box, Escape empties it first, as in the catalog.
  const onEscape = () => { if (q && document.activeElement?.matches(".gal-apps input")) narrow("", app); else modal.value = null; };

  return (
    <Modal title="Add a widget" sub="Widgets show what your apps know. Pick one to preview it with your own data." width={980} onClose={() => (modal.value = null)} onEscape={onEscape}
      footer={<>
        <Button kind="ghost" icon="wand" onClick={() => (modal.value = { t: "builder" })}>Build your own…</Button>
        <span class="m-gap" />
        {sel && <Segmented<Size> label="Size" items={sel.sizes.map((s) => ({ value: s, label: s.toUpperCase() }))} value={size} onChange={setSize} />}
        <Button onClick={() => (modal.value = null)}>Cancel</Button>
        <Button kind="primary" icon="plus" disabled={!sel || Object.keys(built.errors).length > 0} onClick={add}>Add to dashboard</Button>
      </>}>
      <div class="gal">
        <nav class="gal-apps" aria-label="Apps" data-mini-region="gallery/apps" data-mini-region-label="Gallery apps">
          <Field value={q} onInput={(v) => narrow(v, app)} placeholder="Search widgets" icon="search" ariaLabel="Search widgets" />
          <ul>
            <li><button type="button" class="ga" aria-current={app === "*"} onClick={() => narrow(q, "*")}><span>All widgets</span><span class="num">{all.length}</span></button></li>
            {listed.map(([id, a]) => (
              <li><button type="button" class="ga" aria-current={app === id} onClick={() => narrow(q, id)}>
                {id === DASH_APP ? <Icon name="grid" size={14} /> : <AppIcon src={store.host.appIconUrl(id)} size={14} />}<span class="ga-n">{a.name}</span><span class="num">{a.n}</span>
              </button></li>
            ))}
            {listed.length < ranked.length && (
              <li><button type="button" class="ga" aria-expanded="false" onClick={() => setAllApps(true)}>
                <span class="ga-n">More apps</span><span class="num">{folded.length}</span>
              </button></li>
            )}
          </ul>
          {store.declsNote.value && <p class="muted gal-note">{store.declsNote.value}</p>}
        </nav>
        <div class="gal-list" role="listbox" aria-label="Widgets" data-mini-region="gallery/list" data-mini-region-label="Gallery widgets">
          {shown.length === 0 && <EmptyPanel size="compact" fill icon="search" title={<>No widgets match “{q}”.</>} action={{ label: "Clear search", onClick: () => narrow("", "*") }} />}
          {shown.map((e) => (
            <button type="button" role="option" aria-selected={sel?.key === e.key} class="gc" onClick={() => choose(e)} onDblClick={() => { choose(e); }}>
              <span class="gc-ic">{e.builtinIcon ? <Icon name={e.builtinIcon} size={16} /> : <AppIcon src={e.iconUrl!} size={16} />}</span>
              <span class="gc-tx"><span class="gc-t">{e.title}</span><span class="gc-d" title={e.description || e.appName}>{e.description || e.appName}</span></span>
              <span class="gc-s">{e.pinned ? "Action" : e.sizes.map((s) => s.toUpperCase()).join(" ")}</span>
            </button>
          ))}
        </div>
        <aside class="gal-pv" aria-label="Preview" data-mini-region="gallery/preview" data-mini-region-label="Gallery preview">
          {sel ? (
            <>
              <div class="pv-head"><b>{sel.title}</b><span class="muted">{sel.appName}</span><span style={{ flex: 1 }} /><button type="button" class="ib" aria-label="Reload preview" title="Reload preview" onClick={() => setNonce((n) => n + 1)}><Icon name="refresh" size={13} /></button></div>
              <div class="pv-stage"><ChosenPreview key={sel.key} entry={sel} size={size} input={input} liveInput={liveInput} nonce={nonce} /></div>
              {fields.length > 0 && <div class="pv-set"><div class="cap">Settings</div><SchemaForm fields={fields} raw={raw} errors={built.errors} onChange={setRaw} /></div>}
            </>
          ) : <EmptyPanel size="compact" fill icon={null} title="Choose a widget to preview it." />}
        </aside>
      </div>
    </Modal>
  );
}
