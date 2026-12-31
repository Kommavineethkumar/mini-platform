import { mineId, mineKey } from "@mini/sdk/linked";
import { mini } from "@mini/sdk";
import { Button, BusyButton, Dialog, ErrorNote, Field, SearchField, IconButton, KindTile, ListRow, type StackToast, ToastStack, useKeepFocus, useListMotion } from "@mini/kit";
import { copyText } from "@mini/kit/src/copyText";
import { banknoteGlyph, wifiGlyph } from "@mini/kit/src/parts/homeGlyphs";
import { useEffect, useRef, useState } from "preact/hooks";
import { codes, explain } from "./api";
import { type CodeRow, countText, fieldsFor, givenText, isBlank, KIND_ICONS, KIND_TONES, NAME_MAX, nameFor, partToCopy, scanLine, search } from "./core";
import { styledQr } from "./design";
import { type Draft, make, Maker } from "./Maker";
import { Picture, PictureButtons, type Shown } from "./Picture";
import { ReadDialog } from "./later";
import { pictureIn } from "./ReadDialog";
import { useCodes } from "./useCodes";
import type { Undo } from "./worker";

const TITLE = "QR codes";
const TOAST_MS = 8000;
/** Below this the whole list is in sight, and a search box is one more thing to read. */
const SEARCH_FROM = 8;

/** `saved` is there for a saved code: what was filled in, so that it can be changed. */
interface Large { name: string; detail: string; code: Shown; /** What was filled in. */ of?: Draft; saved?: Editing & { draft: Draft } }
interface Editing { id: string; name: string }
interface Params { code?: unknown; new?: unknown }

export function App() {
  const { rows, error, reload } = useCodes();
  const [draft, setDraft] = useState<Draft>({ kind: "text", fields: {} });
  // While a saved code is in the form, what stood there before waits in `aside`.
  const [editing, setEditing] = useState<(Editing & { aside: Draft }) | null>(null);
  const [saving, setSaving] = useState(false), [large, setLarge] = useState<Large | null>(null);
  const [query, setQuery] = useState(""), [toasts, setToasts] = useState<StackToast[]>([]);
  /** Reading a code from a picture: one that was pasted or dropped on the page, or none yet. */
  const [reading, setReading] = useState<{ start?: File } | null>(null);
  const list = useRef<HTMLElement>(null), page = useRef<HTMLElement>(null), next = useRef(0);
  useKeepFocus(list);

  const say = (text: string, undo?: Undo | (() => void), kind: StackToast["kind"] = "ok") => {
    const id = ++next.current;
    setToasts((t) => [...t, { id, text, kind, duration: TOAST_MS, ...(undo ? { actions: [{ label: "Undo", run: () => { drop(id); if (typeof undo === "function") undo(); else void takeBack(undo); } }] } : {}) }]);
  };
  const drop = (id: StackToast["id"]) => setToasts((t) => t.filter((x) => x.id !== id));
  const fail = (words: string) => say(words, undefined, "danger");
  async function takeBack(undo: Undo): Promise<void> {
    try { await mini.call(undo.action, undo.input); await reload(); } catch (e) { fail(explain(e)); }
  }
  const focusForm = () => page.current?.querySelector<HTMLElement>(".qr-form textarea, .qr-form input")?.focus();

  async function open(id: string): Promise<void> {
    try {
      const { text, name = "", kind, fields, design } = await codes.call("qrcodes.make.v1", { id });
      setLarge({ name, detail: rows?.find((r) => r.id === id)?.detail ?? "", code: { ...styledQr(text, design), design }, ...(kind && fields ? { of: { kind, fields }, saved: { id, name, draft: { kind, fields, design } } } : {}) });
    } catch (e) { fail(explain(e)); void reload(); }
  }
  function change({ id, name, draft: held }: NonNullable<Large["saved"]>): void {
    setLarge(null); setEditing({ id, name, aside: editing?.aside ?? draft }); setDraft(held);
    requestAnimationFrame(() => { page.current?.scrollTo({ top: 0 }); focusForm(); }); // after the dialog has given the keyboard back
  }
  function stopEditing(): void {
    if (!editing) return;
    setDraft(editing.aside); setEditing(null);
  }
  async function save(name: string): Promise<void> {
    // A change sends the empty fields too: an amount someone cleared is to go. Times typed before “All day” was chosen are none of it.
    const { code, undo } = editing
      ? await codes.call("qrcodes.change.v1", { ...draft.fields, ...(draft.fields.allDay ? { starts: "", ends: "" } : {}), id: editing.id, kind: draft.kind, name, design: draft.design ?? {} })
      : await codes.call("qrcodes.save.v1", { ...fieldsFor(draft.kind, draft.fields), kind: draft.kind, name, ...(draft.design ? { design: draft.design } : {}) });
    setSaving(false);
    if (editing) stopEditing(); else setDraft({ kind: draft.kind, fields: {}, design: draft.design }); // the next one of a set looks the same
    await reload();
    say(`Saved: ${code.name}`, undo ?? undefined);
    requestAnimationFrame(focusForm); // after the dialog has given the keyboard back
  }
  async function remove(row: CodeRow): Promise<void> {
    try { const { name, undo } = await codes.call("qrcodes.delete.v1", { id: row.id }); if (editing?.id === row.id) stopEditing(); await reload(); say(`Deleted: ${name}`, undo); } catch (e) { fail(explain(e)); void reload(); }
  }

  // Opened by the launcher, a widget or the Agent: with a saved code to show, or some text to begin with.
  const onParams = (params: unknown) => {
    const p = (params ?? {}) as Params, text = givenText(params);
    if (typeof p.code === "string" && p.code) void open(p.code);
    else if (text) {
      // What stood half written in the form, or was being changed, gives way to what came, and one press brings it back.
      const was = { draft, editing }, busy = editing !== null || (!isBlank(draft.kind, draft.fields) && draft.fields.text !== text);
      setLarge(null); setSaving(false); setEditing(null); setDraft({ kind: "text", fields: { text }, design: draft.design });
      if (busy) say("What was sent is in the form now.", () => { setDraft(was.draft); setEditing(was.editing); });
      focusForm();
    }
    else if (p.new) focusForm();
  };
  const latest = useRef(onParams);
  latest.current = onParams;
  useEffect(() => { latest.current(mini.view?.params); focusForm(); return mini.on("params", (p) => latest.current(p)); }, []);

  // The saved code on show can be linked to items of other apps; a link from there opens it here.
  const linked = large?.saved ?? editing;
  useEffect(() => { mini.shared.linkable(linked ? { key: mineKey(linked.id), title: linked.name } : null); }, [linked?.id, linked?.name]);
  const openLatest = useRef(open);
  openLatest.current = open;
  useEffect(() => mini.shared.onOpen((key) => { const id = mineId(key); if (id) void openLatest.current(id); }), []);
  // A picture that is pasted or dropped anywhere is there to be read: nothing else here takes one.
  useEffect(() => {
    const take = (e: Event, from: DataTransfer | null | undefined) => { const start = pictureIn(from); if (start && !document.querySelector("[role=dialog]")) { e.preventDefault(); setReading({ start }); } };
    const paste = (e: ClipboardEvent) => take(e, e.clipboardData), drop = (e: DragEvent) => { if (!e.defaultPrevented) take(e, e.dataTransfer); }, over = (e: DragEvent) => { if (e.dataTransfer?.types.includes("Files")) e.preventDefault(); };
    document.addEventListener("paste", paste); document.addEventListener("drop", drop); document.addEventListener("dragover", over);
    return () => { document.removeEventListener("paste", paste); document.removeEventListener("drop", drop); document.removeEventListener("dragover", over); };
  }, []);
  /** What a picture held goes into the form, to be changed or saved. */
  const makeAgain = (kind: Draft["kind"], fields: Draft["fields"]) => {
    const was = draft;
    setReading(null); setDraft({ kind, fields, design: draft.design });
    say("The code is in the form now.", isBlank(was.kind, was.fields) ? undefined : () => setDraft(was));
    requestAnimationFrame(() => { page.current?.scrollTo({ top: 0 }); focusForm(); });
  };

  const count = rows?.length ?? 0, shown = search(rows ?? [], query);
  useListMotion(list, shown.map((r) => r.id), { view: query, ready: !!rows });
  useEffect(() => { mini.ui.setTitle(TITLE, count ? countText(count) : ""); }, [count]);
  // The last code takes the whole list with it: the keyboard goes back to what is being made.
  const had = useRef(0);
  useEffect(() => {
    if (had.current && !count && document.hasFocus() && (!document.activeElement || document.activeElement === document.body)) focusForm();
    had.current = count;
  }, [count]);
  const { code: made } = make(draft);
  /** Down from the search goes into the list, Up from its first row comes back. */
  const byArrows = (e: KeyboardEvent) => {
    if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.altKey || e.ctrlKey || e.metaKey) return;
    const box = list.current?.querySelector<HTMLElement>(".qr-search input"), rowsNow = [...(list.current?.querySelectorAll<HTMLElement>("li[data-id]") ?? [])], at = rowsNow.findIndex((li) => li.contains(e.target as Node));
    if (at < 0 && e.target !== box) return;
    const to = e.key === "ArrowDown" ? rowsNow[at + 1]?.querySelector("button") : at === 0 ? box : rowsNow[at - 1]?.querySelector("button");
    if (to) { e.preventDefault(); to.focus(); }
  };
  const part = large?.of ? partToCopy(large.of.kind, large.of.fields) : null;
  const copyPart = async (what: string) => { if (await copyText(what)) say("Copied."); else fail("This window could not copy."); };

  return (
    <main ref={page} class="mini-root qrcodes" data-page-scroll>
      <div class="qr-main">
        <header class="qr-head">
          <h1 class="qr-title mini-home-figure">{editing ? `Change “${editing.name}”` : "Make a QR code"}</h1>
          {editing && <Button onClick={() => { stopEditing(); requestAnimationFrame(focusForm); }}>Cancel</Button>}
          {!editing && <Button icon="image" haspopup="dialog" onClick={() => setReading({})}>Read a code…</Button>}
        </header>
        <Maker draft={draft} of={editing?.id ?? ""} onChange={setDraft} onLinked={focusForm} onKind={() => requestAnimationFrame(focusForm)} onSave={() => setSaving(true)} onLarge={() => { if (made) setLarge({ name: nameFor(draft.kind, fieldsFor(draft.kind, draft.fields)), detail: "", code: made, of: { kind: draft.kind, fields: fieldsFor(draft.kind, draft.fields) } }); }} onSay={say} onFail={fail} />
        <ErrorNote error={error} />
        {/* The arrow keys only move between the buttons inside */}
        <section ref={list} onKeyDown={byArrows} aria-labelledby="qr-saved" hidden={!count}>
          <h2 id="qr-saved" class="qr-group mini-home-label">Saved</h2>
          {(count >= SEARCH_FROM || query) && <div class="qr-search"><SearchField label="Search your codes" placeholder="Search" value={query} onInput={setQuery} onEnter={() => { const first = shown[0]; if (query.trim() && first) void open(first.id); }} /></div>}
          <p class="sr-only" role="status">{!query ? "" : shown.length ? countText(shown.length) : "Nothing fits."}</p>
          {shown.length === 0 && <p class="qr-note">Nothing fits. <Button size="sm" kind="ghost" onClick={() => setQuery("")}>Show all codes</Button></p>}
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul role="list" class="qr-card mini-home-list">{shown.map((r) => (
            <li key={r.id} data-id={r.id} data-flip-key={r.id}>
              <ListRow size="lg" wrap lead={<KindTile icon={KIND_ICONS[r.kind]} glyph={r.kind === "wifi" ? wifiGlyph : r.kind === "upi" ? banknoteGlyph : undefined} tone={KIND_TONES[r.kind]} />} title={r.name} sub={r.detail} onClick={() => void open(r.id)} actions={<IconButton icon="trash" label={`Delete ${r.name}`} onClick={() => void remove(r)} />} />
            </li>
          ))}</ul>
        </section>
      </div>
      {saving && <SaveDialog title={editing ? "Save your changes" : "Save this code"} start={editing?.name ?? nameFor(draft.kind, fieldsFor(draft.kind, draft.fields))} secret={draft.kind === "wifi" && draft.fields.security !== "none"} onSave={save} onClose={() => setSaving(false)} />}
      {large && <Dialog title={large.name || "Your QR code"} width={520} onClose={() => setLarge(null)} footer={<div class="qr-acts">{large.saved && <Button icon="edit" onClick={() => { if (large.saved) change(large.saved); }}>Change</Button>}<PictureButtons code={large.code} name={large.name} onSay={say} onFail={fail} /></div>}>
        <div class="qr-large"><Picture code={large.code} label={`QR code: ${large.name}`} /><p>{large.detail ? `${large.detail}. ` : ""}{large.of ? scanLine(large.of.kind, large.of.fields) : "Point a phone's camera at it."}</p>{part && <Button size="sm" kind="ghost" icon="copy" onClick={() => void copyPart(part.text)}>{part.label}</Button>}</div>
      </Dialog>}
      {reading && <ReadDialog start={reading.start} onMake={makeAgain} onSay={say} onFail={fail} onClose={() => setReading(null)} />}
      <ToastStack items={toasts} label="Messages" center pauseOnHover pauseWhenHidden onDismiss={drop} />
    </main>
  );
}

function SaveDialog({ title, start, secret, onSave, onClose }: { title: string; start: string; secret: boolean; onSave: (name: string) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(start), [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function send(): Promise<void> {
    if (busy) return;
    if ([...name.trim()].length > NAME_MAX) { setError(`Use a name of at most ${NAME_MAX} characters.`); return; }
    setBusy(true); setError("");
    try { await onSave(name); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  return (
    <Dialog title={title} width={420} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void send()}>Save</BusyButton></>}>
      <div class="qr-form">
        <Field label="Name" value={name} onInput={setName} onEnter={() => void send()} autoFocus error={error} />
        {secret && <p class="qr-note">The Wi-Fi password is kept on this computer with the code, so that you can show it again.</p>}
      </div>
    </Dialog>
  );
}
