import { useEffect, useMemo, useState } from "preact/hooks";
import { Button, Dialog, Field, Icon, TextArea } from "@mini/kit";
import { builtinSpec, type QuickLink } from "../core/builtins";
import { isPin } from "../core/pins";
import { exportDoc, parseImport, uid, type Imported } from "../core/doc";
import { finishLinks, mergeLinks, newLink } from "../core/links";
import { PRESETS } from "../core/presets";
import { buildInput, fieldsOf, formInput, initialValues, type Raw } from "../core/schemaForm";
import type { Instance } from "../core/types";
import { modal, useStore } from "./ctx";
import { LinksEditor, focusAddress, targetName } from "./LinksEditor";
import { SchemaForm } from "./SchemaForm";

/** Per-instance settings: the widget's own input schema, or the built-in editors. */
export function SettingsDialog({ instance, add }: { instance: Instance; /** Quick links: start on a new row. */ add?: boolean }) {
  const store = useStore();
  const spec = instance.ref.t === "builtin" ? builtinSpec(instance.ref.id) : undefined;
  const decl = store.decl(instance);
  const schema = spec?.schema ?? decl?.input;
  const fields = useMemo(() => fieldsOf(schema), [instance.id]);
  const [raw, setRaw] = useState<Raw>(() => initialValues(fields, instance.input));
  const [title, setTitle] = useState(instance.title ?? "");
  const [links, setLinks] = useState<QuickLink[]>(() => {
    const have = Array.isArray(instance.input?.links) ? (instance.input.links as QuickLink[]) : [];
    return add || !have.length ? [...have, newLink(uid("l"))] : have;
  });
  const [tried, setTried] = useState(false);
  const done = useMemo(() => finishLinks(links, (l) => targetName(store, l)), [links]);
  // A row opened for a new link is where the typing goes, once the dialog has taken the focus.
  useEffect(() => {
    const last = links.at(-1);
    if (spec?.settings !== "links" || last?.url !== "") return;
    const t = setTimeout(() => focusAddress(last.id), 0);
    return () => clearTimeout(t);
  }, []);
  const built = useMemo(() => buildInput(fields, raw), [fields, raw]);
  const name = store.titleOf({ ...instance, title: undefined });
  const save = () => {
    if (Object.keys(built.errors).length) { setTried(true); return; }
    const wrong = spec?.settings === "links" ? Object.keys(done.errors)[0] : undefined;
    if (wrong) { setTried(true); focusAddress(wrong); return; }
    const now = store.doc.peek()?.items.find((i) => i.id === instance.id)?.input, had = (v: Record<string, unknown> | undefined) => (Array.isArray(v?.links) ? (v.links as QuickLink[]) : []);
    const input = spec?.settings === "links" ? { ...now, links: mergeLinks(had(instance.input), done.links, had(now)) } : formInput(fields, instance.input, built.value, now);
    store.asOne(`${name} has its old settings again.`, instance.id, () => {
      store.setSettings(instance.id, input && Object.keys(input).length ? input : undefined);
      if (title.trim() !== (instance.title ?? "")) store.rename(instance.id, title.trim());
    });
    store.did(`${name} settings saved.`);
    modal.value = null;
  };
  return (
    <Dialog title={`${name} settings`} width={spec?.settings === "links" ? 640 : 460} typed={[title, raw, links.filter((l) => l.title.trim() || l.url !== "")]} onClose={() => (modal.value = null)}
      footer={<><Button onClick={() => (modal.value = null)}>Cancel</Button><Button kind="primary" onClick={save}>Save</Button></>}>
      <Field label="Title on the dashboard" value={title} placeholder={name} onInput={setTitle} />
      {spec?.settings === "links" ? <LinksEditor links={links} errors={tried ? done.errors : {}} onChange={setLinks} onEnter={save} /> : <SchemaForm fields={fields} raw={raw} errors={built.errors} tried={tried} onChange={setRaw} />}
    </Dialog>
  );
}

/** Asks before putting the default dashboard back (a native confirm() is blocked inside an app frame). */
export function ResetDialog() {
  const store = useStore();
  return (
    <Dialog title="Start over with the default dashboard?" sub="Your arrangement goes back to how it was at first. Widgets you built and things you pinned are removed from the dashboard." width={460} onClose={() => (modal.value = null)}
      footer={<><Button onClick={() => (modal.value = null)}>Keep my dashboard</Button><Button kind="danger" onClick={() => { store.resetToDefault(); store.did("Back to the default dashboard."); modal.value = null; }}>Use the default</Button></>}>
      <p class="muted">Undo puts your arrangement back while the Dashboard stays open. To keep it for longer, export it first.</p>
    </Dialog>
  );
}

/** Layout presets: switch the whole dashboard, or keep it and add the Today briefing and Bots. */
export function PresetsDialog() {
  const store = useStore();
  const close = () => (modal.value = null);
  return (
    <Dialog title="Choose a layout" sub="Switching replaces your arrangement, and widgets you built and things you pinned are removed from the dashboard. Undo puts it back while the Dashboard stays open." width={520} onClose={close}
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
        {!store.fixed.value && <><p class="muted">Or keep it, and make a second dashboard beside it.</p>
        <Button icon="plus" onClick={() => { modal.value = { t: "new-dashboard" }; }}>New dashboard…</Button></>}
        <p class="muted">Or keep your dashboard as it is and add the briefing cards to it.</p>
        <Button icon="plus" onClick={() => { store.addCommandCenter(); close(); }}>Add Today and Bots</Button>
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
    <Dialog title="Export or import" sub="Save your dashboard as a file, with its widgets, sizes and the widgets you built, or load one." width={560} typed={[text]} onClose={() => (modal.value = null)}
      footer={tab === "export"
        ? <><Button icon="copy" onClick={copy}>Copy</Button><Button kind="primary" icon="download" onClick={download}>Download file</Button></>
        : <><Button onClick={() => (modal.value = null)}>Cancel</Button><Button kind="primary" disabled={!parsed?.ok} onClick={() => { if (parsed?.ok) { store.replaceDoc(parsed.doc); store.did(`Imported ${parsed.widgets} widgets.`); modal.value = null; } }}>Replace my dashboard</Button></>}>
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
              ? <p class="ok-t" role="status">Ready: {parsed.widgets} widget{parsed.widgets === 1 ? "" : "s"}{parsed.custom ? `, ${parsed.custom} you built` : ""}. This replaces {store.pages.several.value ? store.pages.current.name : "the dashboard of this workspace"}.</p>
              : <p class="bad-t" role="alert">{parsed.error}</p>)}
          </>}
    </Dialog>
  );
}
