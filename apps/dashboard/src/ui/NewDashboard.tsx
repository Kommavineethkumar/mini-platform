// "New dashboard": empty, a ready-made one from the apps that are here, or a copy of the one in front; and "Name and look" for one that
// is there. One press on Create makes it and goes to it.
import { cut } from "../core/cut";
import { useMemo, useState } from "preact/hooks";
import { Button, Dialog, Field, RadioGroup } from "@mini/kit";
import { NAME_MAX, PAGE_TONES, TONE_WORD, freeName, freeTone, type PageTone } from "../core/pages";
import { copyOf, leftOut, startersFor } from "../core/starters";
import type { Doc } from "../core/types";
import { emptyDoc } from "../pagesState";
import { catalogOpen } from "./App";
import { modal, useStore } from "./ctx";
import { Miniature } from "./Miniature";
import { PAGE_ICONS, PageTile } from "./pageIcons";
import "../pages.css";

interface Choice { id: string; title: string; text: string; name: string; icon: string; tone: PageTone; doc: Doc; without?: string }

export function NewDashboard() {
  const store = useStore(), { pages } = store, list = pages.list.value, now = pages.current;
  const choices = useMemo<Choice[]>(() => {
    const doc = store.doc.peek();
    return [
      { id: "empty", title: "Empty", text: "Add the widgets you want yourself.", name: "New dashboard", icon: "star", tone: freeTone(list), doc: emptyDoc() },
      ...startersFor(store.decls.value, store.orgWorkspace()).map(({ starter: s, doc: d, missing }): Choice => ({ id: s.id, title: s.title, text: s.description, name: s.title, icon: s.picture, tone: s.tone, doc: d, without: leftOut(missing) })),
      ...(doc?.items.length ? [{ id: "copy", title: `Copy of ${now.name}`, text: "The same widgets, to change as you like.", name: now.name, icon: now.icon, tone: freeTone(list), doc: copyOf(doc) }] : []),
    ];
  }, [store.decls.value]);
  const [on, setOn] = useState("empty");
  const [typed, setTyped] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const choice = choices.find((c) => c.id === on) ?? choices[0], name = typed ?? freeName(choice.name, list);
  const close = () => { modal.value = null; };
  const make = async (c = choice, called = name) => {
    if (making || !called.trim()) return;
    setMaking(true);
    const id = await pages.add({ name: called, icon: c.icon, tone: c.tone }, c.doc);
    setMaking(false);
    if (!id) return;
    close();
    if (c.id === "empty") { catalogOpen.value = true; store.editing.value = true; }
    store.say([`${pages.current.name} is ready.`, c.without].filter(Boolean).join(" "));
  };
  return (
    <Dialog title="New dashboard" sub="What you have now stays as it is." width={860} typed={[typed]} first='[role="radio"][aria-checked="true"]' onClose={close} class="nd-dialog"
      footer={<><Button onClick={close}>Cancel</Button><Button kind="primary" disabled={!name.trim() || making || pages.full} onClick={() => void make()}>Create dashboard</Button></>}>
      {pages.full ? <p class="bad-t" role="alert">There is room for {list.length} dashboards. Delete one first.</p>
        : <form class="nd-name" onSubmit={(e) => { e.preventDefault(); void make(); }}><Field label="Name" value={name} onInput={(v) => setTyped(cut(v, NAME_MAX))} /></form>}
      <RadioGroup class="nd-grid" label="Start with">
        {choices.map((c) => (
          // biome-ignore lint/a11y/useSemanticElements: the kit's RadioGroup moves among buttons, and a card holds a picture and words
          <button type="button" role="radio" key={c.id} aria-checked={c.id === choice.id} class="nd-card mini-tone" data-tone={c.tone} aria-label={[`${c.title}.`, c.text, c.without].filter(Boolean).join(" ")} onClick={() => setOn(c.id)} onDblClick={() => void make(c, typed ?? freeName(c.name, list))}>
            <Miniature items={c.doc.items} />
            <span class="nd-tx">
              <span class="nd-h"><PageTile page={c} /><b>{c.title}</b></span>
              <span class="nd-s">{c.text}</span>
              {c.without && <span class="nd-s nd-w">{c.without}</span>}
            </span>
          </button>
        ))}
      </RadioGroup>
    </Dialog>
  );
}

/** Another name, picture or colour for a dashboard. */
export function PageDialog({ id }: { id: string }) {
  const store = useStore(), page = store.pages.list.value.find((p) => p.id === id);
  const [name, setName] = useState(page?.name ?? ""), [icon, setIcon] = useState(page?.icon ?? "grid"), [tone, setTone] = useState<PageTone>(page?.tone ?? "blue");
  const close = () => { modal.value = null; };
  if (!page) return null;
  const save = async () => { if (name.trim() && (await store.pages.look(id, { name, icon, tone }))) close(); };
  return (
    <Dialog title="Name and look" width={440} typed={[name, icon, tone]} first="input" onClose={close}
      footer={<><Button onClick={close}>Cancel</Button><Button kind="primary" disabled={!name.trim()} onClick={() => void save()}>Save</Button></>}>
      <form class="pl" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div class="pl-top"><PageTile page={{ icon, tone }} size="lg" /><Field label="Name" value={name} onInput={(v) => setName(cut(v, NAME_MAX))} /></div>
        <div><span class="pl-l" id="pl-tone">Colour</span>
          <RadioGroup class="pl-tones" labelledBy="pl-tone">
            {/* biome-ignore lint/a11y/useSemanticElements: the kit's RadioGroup moves among buttons, here dots of a colour */}
            {PAGE_TONES.map((t) => <button type="button" role="radio" key={t} class="pl-tone mini-tone" data-tone={t} aria-checked={t === tone} aria-label={TONE_WORD[t]} title={TONE_WORD[t]} onClick={() => setTone(t)} />)}
          </RadioGroup></div>
        <div><span class="pl-l" id="pl-icon">Picture</span>
          <RadioGroup class="pl-icons" labelledBy="pl-icon">
            {/* biome-ignore lint/a11y/useSemanticElements: the kit's RadioGroup moves among buttons, here pictures */}
            {PAGE_ICONS.map((i) => <button type="button" role="radio" key={i.id} class="pl-icon" aria-checked={i.id === icon} aria-label={i.label} title={i.label} onClick={() => setIcon(i.id)}><PageTile page={{ icon: i.id, tone }} /></button>)}
          </RadioGroup></div>
      </form>
    </Dialog>
  );
}
