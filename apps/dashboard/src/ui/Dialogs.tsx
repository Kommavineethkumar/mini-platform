import { useEffect, useMemo, useState } from "preact/hooks";
import { Button, Dialog, Field, Icon, IconButton, Select, TextArea } from "@mini/kit";
import { builtinSpec, type QuickLink } from "../core/builtins";
import { exportDoc, parseImport, type Imported } from "../core/doc";
import { isPin } from "../core/pins";
import { PRESETS } from "../core/presets";
import { buildInput, fieldsOf, initialValues, type Raw } from "../core/schemaForm";
import type { Instance } from "../core/types";
import { modal, useStore } from "./ctx";
import { SchemaForm } from "./SchemaForm";

const CORE_PAGES = [["library", "Library"], ["requests", "Requests"], ["activity", "Activity"], ["map", "Map"], ["settings", "Settings"], ["vault", "Vault"]] as const;
const LINK_ICONS = ["agent", "grid", "bell", "history", "map", "gear", "note", "globe", "folder", "star", "book", "term", "code", "kanban", "mail", "cal"];
/** The words a person sees for each link icon; the stored value stays the icon's name. */
const LINK_ICON_LABEL: Record<string, string> = {
  agent: "Agent", grid: "Apps", bell: "Bell", history: "History", map: "Map", gear: "Gear", note: "Note", globe: "Web",
  folder: "Folder", star: "Star", book: "Book", term: "Terminal", code: "Code", kanban: "Board", mail: "Mail", cal: "Calendar",
};

function LinksEditor({ links, onChange }: { links: QuickLink[]; onChange: (l: QuickLink[]) => void }) {
  const store = useStore();
  const [apps, setApps] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => { store.host.summary().then((s) => setApps(s.apps)).catch(() => {}); }, []);
  const update = (i: number, patch: Partial<QuickLink>) => onChange(links.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const targets = [...CORE_PAGES.map(([v, n]) => ({ value: `core|${v}`, label: `${n} (Mini page)` })), ...apps.filter((a) => !a.id.startsWith("core")).map((a) => ({ value: `${a.id}|main`, label: a.name })), { value: "url|", label: "A website…" }];
  return (
    <div class="lk-ed">
      {links.map((l, i) => {
        const cur = l.url !== undefined ? "url|" : `${l.app}|${l.view ?? "main"}`;
        // A target missing from the list (another view, or an app that is not listed yet): its app's name when known, the id last.
        const known = apps.find((a) => a.id === l.app)?.name ?? CORE_PAGES.find(([v]) => l.app === "core" && v === l.view)?.[1];
        const opts = targets.some((t) => t.value === cur) ? targets : [{ value: cur, label: known ?? `${l.app} · ${l.view ?? "main"}` }, ...targets];
        return (
          <div class="lk-row" key={l.id}>
            <Select value={l.icon ?? "box"} width={92} options={LINK_ICONS.map((n) => ({ value: n, label: LINK_ICON_LABEL[n] ?? n }))} onChange={(v) => update(i, { icon: v })} />
            <Field value={l.title} placeholder="Title" onInput={(v) => update(i, { title: v })} />
            <Select value={cur} options={opts} onChange={(v) => { const [a, view] = v.split("|"); update(i, a === "url" ? { url: l.url ?? "https://", app: undefined, view: undefined } : { app: a, view, url: undefined }); }} />
            {l.url !== undefined && <Field value={l.url} placeholder="https://" onInput={(v) => update(i, { url: v })} />}
            <IconButton icon="trash" label={`Remove ${l.title || "link"}`} onClick={() => onChange(links.filter((_, j) => j !== i))} />
          </div>
        );
      })}
      <div><Button size="sm" icon="plus" onClick={() => onChange([...links, { id: `l${Date.now().toString(36)}`, title: "", icon: "star", app: "core", view: "library" }])}>Add link</Button></div>
    </div>
  );
}

/** Per-instance settings: the widget's own input schema, or the built-in editors. */
export function SettingsDialog({ instance }: { instance: Instance }) {
  const store = useStore();
  const spec = instance.ref.t === "builtin" ? builtinSpec(instance.ref.id) : undefined;
  const decl = store.decl(instance);
  const schema = spec?.schema ?? decl?.input;
  const fields = useMemo(() => fieldsOf(schema), [instance.id]);
  const [raw, setRaw] = useState<Raw>(() => initialValues(fields, instance.input));
  const [title, setTitle] = useState(instance.title ?? "");
  const [links, setLinks] = useState<QuickLink[]>(() => (Array.isArray(instance.input?.links) ? (instance.input!.links as QuickLink[]) : []));
  const built = useMemo(() => buildInput(fields, raw), [fields, raw]);
  const name = store.titleOf({ ...instance, title: undefined });
  const save = () => {
    if (Object.keys(built.errors).length) return;
    const input = spec?.settings === "links" ? { ...instance.input, links: links.filter((l) => l.title.trim() && (l.url ? /^https?:\/\//i.test(l.url) : l.app)) } : fields.length ? built.value : instance.input;
    store.setSettings(instance.id, input && Object.keys(input).length ? input : undefined);
    if (title.trim() !== (instance.title ?? "")) store.rename(instance.id, title.trim());
    store.say(`${name} settings saved.`);
    modal.value = null;
  };
  return (
    <Dialog title={`${name} settings`} width={spec?.settings === "links" ? 640 : 460} onClose={() => (modal.value = null)}
      footer={<><Button onClick={() => (modal.value = null)}>Cancel</Button><Button kind="primary" disabled={Object.keys(built.errors).length > 0} onClick={save}>Save</Button></>}>
      <Field label="Title on the dashboard" value={title} placeholder={name} onInput={setTitle} />
      {spec?.settings === "links" ? <LinksEditor links={links} onChange={setLinks} /> : <SchemaForm fields={fields} raw={raw} errors={built.errors} onChange={setRaw} />}
    </Dialog>
  );
}

/** Asks before putting the default dashboard back (a native confirm() is blocked inside an app frame). */
export function ResetDialog() {
  const store = useStore();
  return (
    <Dialog title="Start over with the default dashboard?" sub="Your arrangement goes back to how it was at first. Widgets you built and things you pinned are removed from the dashboard." width={460} onClose={() => (modal.value = null)}
      footer={<><Button onClick={() => (modal.value = null)}>Keep my dashboard</Button><Button kind="danger" onClick={() => { store.resetToDefault(); modal.value = null; }}>Use the default</Button></>}>
      <p class="muted">Export it first if you may want it back.</p>
    </Dialog>
  );
}

/** Layout presets: switch the whole dashboard, or keep it and add the Today briefing and the Bot fleet. */
export function PresetsDialog() {
  const store = useStore();
  const close = () => (modal.value = null);
  return (
    <Dialog title="Choose a layout" sub="Switching replaces your arrangement, and widgets you built and things you pinned are removed from the dashboard. Export it first if you may want it back." width={520} onClose={close}
      footer={<Button onClick={close}>Close</Button>}>
      <ul class="list presets" role="list">
        {PRESETS.map((p) => (
          <li class="li preset" key={p.id}>
            <span class="li-ic"><Icon name={p.icon as never} size={16} /></span>
            <span class="li-tx"><span class="li-t">{p.title}</span><span class="li-s">{p.description}</span></span>
            <Button size="sm" label={`Use the ${p.title} layout`} onClick={() => { store.applyPreset(p.id); close(); }}>Use</Button>
          </li>
        ))}
      </ul>
      <div class="preset-add">
        <p class="muted">Or keep your dashboard as it is and add the briefing cards to it.</p>
        <Button icon="plus" onClick={() => { store.addCommandCenter(); close(); }}>Add Today and Bot fleet</Button>
      </div>
    </Dialog>
  );
}

/** Export a dashboard as JSON, or import one. Importing replaces the dashboard of this workspace, after a preview. */
export function IODialog() {
  const store = useStore();
  const [text, setText] = useState("");
  const [tab, setTab] = useState<"export" | "import">("export");
  const json = useMemo(() => (store.doc.value ? exportDoc(store.doc.value) : ""), []);
  const pinned = store.doc.value?.items.filter((i) => isPin(i.ref)).length ?? 0;
  const parsed: Imported | null = useMemo(() => (tab === "import" && text.trim() ? parseImport(text) : null), [text, tab]);
  const download = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    a.download = "mini-dashboard.json"; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  const copy = async () => { try { await navigator.clipboard.writeText(json); store.say("Dashboard copied."); } catch { store.say("Copy was blocked. Select the text and copy it yourself."); } };
  const pickFile = (e: Event) => { const f = (e.target as HTMLInputElement).files?.[0]; if (!f) return; if (f.size > 2_000_000) { store.say("That file is too big to be a dashboard."); return; } f.text().then(setText); };
  return (
    <Dialog title="Export or import" sub="Save your dashboard as a file, with its widgets, sizes and the widgets you built, or load one." width={560} onClose={() => (modal.value = null)}
      footer={tab === "export"
        ? <><Button icon="copy" onClick={copy}>Copy</Button><Button kind="primary" icon="download" onClick={download}>Download file</Button></>
        : <><Button onClick={() => (modal.value = null)}>Cancel</Button><Button kind="primary" disabled={!parsed?.ok} onClick={() => { if (parsed?.ok) { store.replaceDoc(parsed.doc); store.say(`Imported ${parsed.widgets} widgets.`); modal.value = null; } }}>Replace my dashboard</Button></>}>
      <div role="tablist" class="io-tabs">
        {(["export", "import"] as const).map((t) => <button type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t === "export" ? "Export" : "Import"}</button>)}
      </div>
      {tab === "export"
        ? <>{pinned > 0 && <p class="muted">{`${pinned === 1 ? "One thing you pinned is" : `${pinned} things you pinned are`} in it, with ${pinned === 1 ? "its" : "their"} words. Look before you give this to someone else.`}</p>}
          <textarea class="inp io-ta mono" readOnly value={json} aria-label="Dashboard JSON" onFocus={(e) => (e.target as HTMLTextAreaElement).select()} /></>
        : <>
            <label class="btn io-file"><Icon name="upload" size={14} />Choose a file…<input type="file" accept="application/json,.json" onChange={pickFile} /></label>
            <TextArea label="Or paste it here" rows={8} mono value={text} onInput={setText} placeholder='{ "format": "mini.dashboard/v1", … }' />
            {parsed && (parsed.ok
              ? <p class="ok-t" role="status">Ready: {parsed.widgets} widget{parsed.widgets === 1 ? "" : "s"}{parsed.custom ? `, ${parsed.custom} you built` : ""}. This replaces the dashboard of this workspace.</p>
              : <p class="bad-t" role="alert">{parsed.error}</p>)}
          </>}
    </Dialog>
  );
}
