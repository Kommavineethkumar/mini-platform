// What can be done with one highlight, the same rows wherever it is pressed: in its answer and on the Highlights page. And the note.
import { Button, Dialog, Field, MenuItem, MenuSep, TextArea } from "@mini/kit";
import { useState } from "preact/hooks";
import { type Mark, MARK_COLORS, MARK_NAMES, type MarkColor, MARKS, type MarkedChat, tagsFrom } from "../../core/marks";
import type { Controller } from "../controller";
import { askAbout, copyMarks, marksToCards, marksToNotes, tried } from "./acts";

/** The four colours in a row. Arrow keys go along them in a menu, as on any of its rows. */
export function Colors({ value, onPick }: { value?: MarkColor; onPick: (c: MarkColor) => void }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a row of choices inside a menu, not a set of fields
    <div class="mk-colors" role="group" aria-label="Colour">
      {MARK_COLORS.map((c) => <button key={c} type="button" role="menuitemradio" class="mk-color" data-color={c} aria-checked={value === c} aria-label={MARK_NAMES[c]} title={MARK_NAMES[c]} onClick={() => onPick(c)}><i class="mk-ink" /></button>)}
    </div>
  );
}

export function MarkItems({ c, of, m, close, onNote, onAsk, more }: { c: Controller; of: { chat: string; title: string }; m: Mark; close: () => void; onNote: () => void; /** After the words are in the message box. */ onAsk?: () => void; /** The way to all of them, from an answer. */ more?: () => void }) {
  const one: MarkedChat[] = [{ ...of, marks: [m], at: m.at }], then = (f: () => unknown) => () => { close(); void f(); };
  return (
    <>
      <Colors value={m.color} onPick={(color) => { close(); if (color !== m.color) void tried(c, c.marks.color(of.chat, m.id, color)); }} />
      <MenuSep />
      <MenuItem icon="edit" onClick={then(onNote)}>{m.note || m.tags?.length ? "Change note and tags" : "Add a note or tags"}</MenuItem>
      <MenuItem icon="chat" sub="Quotes it in the message box" onClick={then(() => { askAbout(c, m.text); onAsk?.(); })}>Ask about this</MenuItem>
      <MenuItem icon="copy" onClick={then(() => copyMarks(c, one))}>Copy</MenuItem>
      <MenuItem icon="note" onClick={then(() => marksToNotes(c, one))}>Save to Notes</MenuItem>
      <MenuItem icon="layers" onClick={then(() => marksToCards(c, one))}>Make a flashcard</MenuItem>
      {more && <MenuItem icon="bookmark" onClick={then(more)}>See all highlights</MenuItem>}
      <MenuSep />
      <MenuItem icon="trash" onClick={then(() => tried(c, c.marks.remove(of.chat, m.id)))}>Remove highlight</MenuItem>
    </>
  );
}

/** The person's own words about a passage. */
export function NoteDialog({ c, chat, m, tagsInUse, onClose }: { c: Controller; chat: string; m: Mark; tagsInUse: readonly string[]; onClose: () => void }) {
  const [note, setNote] = useState(m.note ?? ""), [tags, setTags] = useState((m.tags ?? []).join(", ")), [saving, setSaving] = useState(false);
  const chosen = tagsFrom(tags), offer = tagsInUse.filter((t) => !chosen.some((x) => x.toLowerCase() === t.toLowerCase())).slice(0, 6);
  const save = async () => { if (saving) return; setSaving(true); if (await tried(c, c.marks.words(chat, m.id, note, chosen))) onClose(); else setSaving(false); };
  return (
    <Dialog title={m.note || m.tags?.length ? "Change note and tags" : "Add a note or tags"} width={440} typed={[note, tags]} onClose={onClose} first="textarea" footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={saving} onClick={() => void save()}>Save</Button></>}>
      <div class="mk-edit">
        <p class="mk-quote" data-color={m.color} dir="auto">{m.text}</p>
        <TextArea label="Note" placeholder="What you want to remember about it" rows={4} maxLength={Math.max(MARKS.note, m.note?.length ?? 0)} value={note} onInput={setNote} />
        <Field label="Tags" value={tags} onInput={setTags} placeholder="travel, to check" hint={offer.length ? undefined : "With commas between them."} onEnter={() => void save()} />
        {offer.length > 0 && (
          // biome-ignore lint/a11y/useSemanticElements: buttons that fill the field above, not a set of fields
          <div class="mk-offer" role="group" aria-label="Tags you use">{offer.map((t) => <button key={t} type="button" class="mk-tag" onClick={() => setTags([...chosen, t].join(", "))}>{t}</button>)}</div>
        )}
      </div>
    </Dialog>
  );
}
