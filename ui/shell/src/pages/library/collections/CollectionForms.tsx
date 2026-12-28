// The forms of the person's own collections: make one, change its name and look, choose its apps, and paste one that was copied as text.
import { useMemo, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Field, HOME_TONES, Icon, KindTile, RadioGroup, TextArea, toneOf, type HomeTone } from "@mini/kit";
import * as MINI from "@mini/types/appIds";
import { changeCollections, myCollections } from "../../../state/collections";
import { COLLECTION_APPS_MAX, COLLECTION_NAME_MAX, PASTE_MAX, cleanName, looking, readCollectionText, sameName, type CollectionIcon, type MyCollection } from "../../../state/collectionsModel";
import { READY_COLLECTIONS } from "../../../state/collectionsReady";
import { toast } from "../../../state/store";
import { AppIcon } from "../../common/ui";
import { findIn } from "../findApps";
import { isEnginePack, isThemePack } from "../logic";
import { collectionForm, make, unusedName } from "./acts";
import { CoverArt } from "./CollectionCover";
import { ICON_CHOICES, TONE_CHOICES, pictureOfIcon } from "./looks";
import { appsWord } from "./members";
import type { CollectionsHere } from "./useHere";

export function CollectionForms({ around, onOpen }: { around: CollectionsHere; onOpen: (id: string) => void }) {
  const form = collectionForm.value, close = () => { collectionForm.value = null; };
  if (!form) return null;
  if (form.kind === "paste") return <PasteForm around={around} onClose={close} onOpen={onOpen} />;
  const c = form.kind === "new" ? undefined : myCollections.value.find((x) => x.id === form.id);
  // It was deleted in another window while its form was open.
  if (form.kind !== "new" && !c) return null;
  if (form.kind === "apps" && c) return <AppsForm key={c.id} c={c} around={around} onClose={close} />;
  return <LookForm key={c?.id ?? "new"} c={c} apps={form.kind === "new" ? form.apps : c?.apps ?? []} around={around} onClose={close} onOpen={form.kind === "new" && form.open ? onOpen : undefined} />;
}

function LookForm({ c, apps, around, onClose, onOpen }: { c?: MyCollection; apps: readonly string[]; around: CollectionsHere; onClose: () => void; onOpen?: (id: string) => void }) {
  const [name, setName] = useState(c?.name ?? ""), [icon, setIcon] = useState<CollectionIcon>(c?.icon ?? "star");
  const [tone, setTone] = useState<HomeTone>(c?.tone ?? HOME_TONES[myCollections.peek().length % HOME_TONES.length] ?? "blue");
  const [asked, setAsked] = useState(false), [busy, setBusy] = useState(false);
  const clean = cleanName(name), twin = myCollections.value.some((x) => x.id !== c?.id && sameName(x.name, clean));
  const wrong = twin ? `You have a collection called “${clean}”. Give this one another name.` : asked && !clean ? "Give it a name first." : undefined;
  const save = async () => {
    if (busy) return;
    setAsked(true);
    if (!clean || twin) return;
    setBusy(true);
    if (c) { await changeCollections(looking(c.id, { name: clean, icon, tone })); onClose(); return; }
    const id = await make({ name: clean, icon, tone, apps: [...apps] });
    setBusy(false);
    if (!id) return;
    onClose();
    if (onOpen) onOpen(id); else toast(apps.length ? `Made “${clean}” with ${apps.length === 1 ? around.names.get(apps[0] as string) ?? "1 app" : appsWord(apps.length)}` : `Made “${clean}”`, { icon: "check" });
  };
  return (
    <Dialog title={c ? "Name and look" : "New collection"} sub={c ? undefined : "Keep apps you use together in one place."} width={460} onClose={onClose} typed={[name, icon, tone]}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={busy} onClick={() => void save()}>{c ? "Save" : "Make collection"}</Button></>}>
      <div class="col-preview mini-tone" data-tone={tone}><CoverArt c={{ icon, tone, apps }} around={around} /><span class="col-tile-t"><b class="col-b">{clean || "Your collection"}</b></span></div>
      <Field label="Name" value={name} onInput={(v) => setName([...v].slice(0, COLLECTION_NAME_MAX).join(""))} placeholder="Sunday planning" error={wrong} onEnter={() => void save()} autoFocus required />
      <div><span class="lbl" id="col-icon-l">Picture</span>
        <RadioGroup labelledBy="col-icon-l" class="col-choices">
          {ICON_CHOICES.map((o) => (
            // biome-ignore lint/a11y/useSemanticElements: a picture to press; RadioGroup gives it the keys of a radio
            <button key={o.value} type="button" role="radio" class="col-choice" aria-checked={icon === o.value} aria-label={o.label} title={o.label} onClick={() => setIcon(o.value)}><KindTile {...pictureOfIcon(o.value)} tone={tone} /></button>
          ))}
        </RadioGroup></div>
      <div><span class="lbl" id="col-tone-l">Colour</span>
        <RadioGroup labelledBy="col-tone-l" class="col-choices">
          {TONE_CHOICES.map((o) => (
            // biome-ignore lint/a11y/useSemanticElements: a colour to press; RadioGroup gives it the keys of a radio
            <button key={o.value} type="button" role="radio" class="col-choice col-swatch mini-tone" data-tone={o.value} aria-checked={tone === o.value} aria-label={o.label} title={o.label} onClick={() => setTone(o.value)}><span>{tone === o.value && <Icon name="check" size={14} />}</span></button>
          ))}
        </RadioGroup></div>
    </Dialog>
  );
}

function AppsForm({ c, around, onClose }: { c: MyCollection; around: CollectionsHere; onClose: () => void }) {
  const [on, setOn] = useState<ReadonlySet<string>>(() => new Set(c.apps)), [query, setQuery] = useState("");
  // What a person opens or uses; a theme or an engine is not something to keep at hand together. Installed ones first.
  const rows = useMemo(() => {
    const seen = new Map<string, { id: string; name: string; icon?: string; category?: string; about: string; here: boolean; find: Parameters<typeof findIn>[0] }>();
    for (const e of around.entries) if (!seen.has(e.packageId) && !isThemePack(e) && !isEnginePack(e)) seen.set(e.packageId, { id: e.packageId, name: e.name, icon: e.icon, category: e.category, about: e.summary || e.description || "", here: around.apps.has(e.packageId), find: e });
    for (const a of around.apps.values()) if (!seen.has(a.id)) seen.set(a.id, { id: a.id, name: a.manifest.name, category: a.manifest.category, about: a.manifest.description ?? "", here: true, find: { name: a.manifest.name, description: a.manifest.description, id: a.id, manifest: a.manifest } });
    return [...seen.values()].sort((x, y) => Number(y.here) - Number(x.here) || x.name.localeCompare(y.name));
  }, [around]);
  const shown = query.trim() ? rows.filter((r) => findIn(r.find, query)) : rows, full = on.size >= COLLECTION_APPS_MAX;
  const save = () => {
    // Only what was ticked or unticked here, so an app put in from another window meanwhile stays.
    const more = [...on].filter((id) => !c.apps.includes(id)), less = c.apps.filter((id) => !on.has(id));
    if (more.length || less.length) void changeCollections((list) => list.map((x) => (x.id === c.id ? { ...x, apps: [...x.apps.filter((id) => !less.includes(id)), ...more.filter((id) => !x.apps.includes(id))].slice(0, COLLECTION_APPS_MAX) } : x)));
    onClose();
  };
  return (
    <Dialog title={`Apps in “${c.name}”`} sub={full ? `It is full: a collection holds ${COLLECTION_APPS_MAX} apps.` : "An app can be in several collections. Nothing is installed."} width={520} onClose={onClose} typed={[...on]}
      footer={<><span class="muted col-for num" role="status">{appsWord(on.size)}</span><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={save}>Save</Button></>}>
      <Field icon="search" value={query} onInput={setQuery} ariaLabel="Search apps" placeholder="Search apps" />
      <ul class="col-choose">
        {shown.map((r) => <li key={r.id}><Checkbox checked={on.has(r.id)} disabled={full && !on.has(r.id)} onChange={(v) => setOn((was) => { const next = new Set(was); if (v) next.add(r.id); else next.delete(r.id); return next; })}
          label={<span class="col-pick-t"><AppIcon icon={r.icon} appId={r.here ? r.id : undefined} packId={r.id} name={r.name} category={r.category} size={28} /><span><b class="col-b">{r.name}</b>{r.here && <span class="muted col-sm"> · Installed</span>}<span class="muted col-sm col-line col-cut">{r.about}</span></span></span>} /></li>)}
      </ul>
      {!shown.length && <p class="muted">No apps match. Try a shorter word.</p>}
    </Dialog>
  );
}

function PasteForm({ around, onClose, onOpen }: { around: CollectionsHere; onClose: () => void; onOpen: (id: string) => void }) {
  const [text, setText] = useState(""), [named, setNamed] = useState<string>(), [busy, setBusy] = useState(false);
  const read = useMemo(() => readCollectionText(text, around.names), [text, around.names]);
  const ok = read.kind === "ok" ? read : undefined;
  // A copy of one that comes with Mini looks as it does.
  const ready = ok && READY_COLLECTIONS.find((r) => sameName(r.name, ok.name));
  const name = cleanName(named ?? (ok ? unusedName(ok.name) : ""));
  const look = { icon: ready?.picture ?? "star" as const, tone: ready?.tone ?? toneOf(name || "Collection"), apps: ok?.found ?? [] };
  const save = async () => {
    if (!ok?.found.length || busy) return;
    setBusy(true);
    const id = await make({ name: name || ok.name, icon: look.icon, tone: look.tone, apps: [...look.apps] });
    setBusy(false);
    if (id) { onClose(); onOpen(id); }
  };
  return (
    <Dialog title="Paste a collection" sub="Someone sent you one as text? Paste it here. Nothing is installed." width={520} onClose={onClose} typed={text}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!ok?.found.length || busy} onClick={() => void save()}>Save collection</Button></>}>
      <TextArea label="The text" value={text} onInput={(v) => { setText(v.slice(0, PASTE_MAX + 1)); setNamed(undefined); }} rows={5} error={read.kind === "bad" ? read.why : undefined} placeholder={`Study\n- Notes (${MINI.notes})\n- Flashcards (${MINI.flashcards})`} />
      {ok && <div class="col-stack" data-testid="paste-read">
        {ok.found.length > 0 && <>
          <div class="col-preview mini-tone" data-tone={look.tone}><CoverArt c={look} around={around} /><span class="col-tile-t"><b class="col-b">{name || ok.name}</b></span></div>
          <Field label="Name" value={named ?? name} onInput={(v) => setNamed([...v].slice(0, COLLECTION_NAME_MAX).join(""))} />
          <p class="col-note" role="status">{appsWord(ok.found.length)} found: {ok.found.map((id) => around.names.get(id)).join(", ")}.{ok.over > 0 && ` ${ok.over} more did not fit.`}</p>
        </>}
        {ok.unknown.length > 0 && <div class="col-unknown"><p class="col-note">{ok.found.length ? "Left out, because they are not in your Library:" : "None of these apps are in your Library:"}</p>
          <ul>{ok.unknown.map((u) => <li key={u}>{u}</li>)}</ul></div>}
      </div>}
    </Dialog>
  );
}
