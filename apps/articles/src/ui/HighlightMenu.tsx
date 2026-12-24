// What can be done with one highlight, the same rows wherever it is pressed: in the article and in the list.
import { Button, Dialog, MenuItem, MenuSep, TextArea } from "@mini/kit";
import { useState } from "preact/hooks";
import { COLORS, HIGHLIGHTS, wordsOf, type Highlight, type HighlightColor } from "../core/highlights";
import { changeHighlight, copyWords, removeHighlight } from "./highlightActs";
import type { Store } from "./store";

/** The Browser's four colours, by the same names. */
export const COLOR_NAMES: Record<HighlightColor, string> = { yellow: "Yellow", blue: "Blue", pink: "Pink", green: "Green" };

export function HighlightItems({ store, article, h, close, onNote }: { store: Store; article: string; h: Highlight; close: () => void; onNote: () => void }) {
  return (
    <>
      {/* biome-ignore lint/a11y/useSemanticElements: a row of choices inside a menu, not a set of fields */}
      <div class="mark-colors" role="group" aria-label="Colour">
        {COLORS.map((c) => (
          <button key={c} type="button" role="menuitemradio" class="mark-color" data-color={c} aria-checked={h.color === c} aria-label={COLOR_NAMES[c]} title={COLOR_NAMES[c]}
            onClick={() => { close(); if (c !== h.color) void changeHighlight(store, article, h.id, { color: c }); }}><i class="mark-ink" /></button>
        ))}
      </div>
      <MenuSep />
      <MenuItem icon="copy" onClick={() => { close(); void copyWords(store, wordsOf([h]).text, "Highlight"); }}>Copy</MenuItem>
      <MenuItem icon="edit" onClick={() => { close(); onNote(); }}>{h.note ? "Change the note" : "Add a note"}</MenuItem>
      <MenuItem icon="trash" onClick={() => { close(); void removeHighlight(store, article, h); }}>Remove highlight</MenuItem>
    </>
  );
}

export function NoteDialog({ store, article, h, onClose }: { store: Store; article: string; h: Highlight; onClose: () => void }) {
  const [note, setNote] = useState(h.note ?? "");
  const [saving, setSaving] = useState(false);
  const save = async () => { setSaving(true); if (note.trim() === (h.note ?? "") || await changeHighlight(store, article, h.id, { note })) onClose(); else setSaving(false); };
  return (
    <Dialog title={h.note ? "Change the note" : "Add a note"} width={420} typed={[note]} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={saving} onClick={() => void save()}>Save note</Button></>}>
      <div class="mark-note-edit">
        <p class="mark-quote" data-color={h.color} dir="auto">{h.text}</p>
        <TextArea ariaLabel="Your note" placeholder="What you want to remember about it" rows={4} maxLength={Math.max(HIGHLIGHTS.note, h.note?.length ?? 0)} value={note} onInput={setNote} />
      </div>
    </Dialog>
  );
}
