// "A page for someone": the way in from a note's More menu, and its sheet. It puts the note and the notes it links to on one
// page, without tags and finished to-dos, to copy into a mail, save as a web page or go on writing as a note. Nothing is kept
// and nothing is sent; the notes are only read. What goes on the page is model.ts.
import type { ComponentChildren } from "preact";
import { useMemo, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Checkbox, Portal, Sheet } from "@mini/kit";
import type { Note } from "../core";
import { labSwitchOn } from "../labSwitch";
import { Markdown, type PictureDraw } from "../markdown";
import { saveTextFile } from "../noteFiles";
import { picturesForPage } from "../pictures/host";
import { exportNote } from "../portable";
import { paperOf } from "../print/paper";
import { printPaper } from "../print/print";
import { copyFormatted } from "../ui/copyFormatted";
import { focusMore } from "../ui/EditorMenus";
import type { Sel } from "../ui/types";
import { firstChoice, offerFor, pageFor, partsOf, type Choice, type Offer, type Piece, type Why } from "./model";
import "./forsomeone.css";

const WHY: Record<Exclude<Why, "tag">, string> = { open: "This note", linked: "Linked in it", back: "Links to it" };

export function useForSomeone({ sel, draft, notes, readOnly, startFrom, pictures }: {
  sel: Sel; draft: string; notes: readonly Note[] | null; readOnly: boolean;
  startFrom: (text: string) => Promise<boolean>;
  pictures?: PictureDraw;
}): { start?: () => void; sheet: ComponentChildren } {
  const id = sel.kind === "note" ? sel.id : null;
  const [open, setOpen] = useState<{ id: string; offer: Offer } | null>(null);
  return {
    start: id ? () => setOpen({ id, offer: offerFor({ id, text: draft }, notes ?? []) }) : undefined,
    sheet: open && open.id === id && (
      <Portal><PageSheet key={open.id} offer={open.offer} pictures={pictures} onClose={() => { setOpen(null); setTimeout(focusMore, 0); }}
        save={readOnly ? undefined : async (text) => { const made = await startFrom(text); if (made) setOpen(null); return made; }} /></Portal>
    ),
  };
}

function PageSheet({ offer, pictures, onClose, save }: {
  offer: Offer; pictures?: PictureDraw; onClose: () => void;
  /** Make a new note of the page and open it; absent where the notes are view only. */
  save?: (text: string) => Promise<boolean>;
}) {
  const [choice, setChoice] = useState<Choice>(() => firstChoice(offer));
  const [parted, setParted] = useState<ReadonlySet<string>>(new Set());
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const page = useMemo(() => pageFor(offer, choice), [offer, choice]);
  const words = offer.pieces.filter((p) => choice.notes.has(p.id)).map((p) => p.text).join("\n");
  const has = { ticked: /\[[xX]\]\s/.test(words), open: /\[ \]\s/.test(words) };
  const change = (next: Partial<Choice>) => { setChoice({ ...choice, ...next }); setSaid(null); };
  const flip = (set: ReadonlySet<string>, key: string, on: boolean) => { const next = new Set(set); if (on) next.add(key); else next.delete(key); return next; };

  const copy = async () => setSaid(await copyFormatted(page) ? "Copied, ready to paste." : "Could not copy. Save it as a web page instead.");
  const shown = async () => (labSwitchOn("labsPictures") && page.includes("![") ? picturesForPage(page) : undefined);
  const saveWeb = async () => {
    const now = Date.now(), file = exportNote({ text: page, createdAt: now, updatedAt: now }, "html", await shown());
    setSaid(saveTextFile(file) ? `Saving as ${file.fileName}` : "Could not save a file here. Copy the page instead.");
  };
  const print = async () => { if (await printPaper(paperOf(page, await shown())) !== "printed") await saveWeb(); };
  const keep = async () => {
    if (!save || busy) return;
    setBusy(true);
    // A name of its own: links to the note it was made from go on leading there.
    if (await save(page.replace(/^(# .*)$/m, "$1 (page)"))) { void mini.ui.toast("Made a new note of the page"); return; }
    setBusy(false);
    setSaid("The new note was not made, because the note you have open could not be saved first.");
  };

  const row = (p: Piece) => {
    const on = choice.notes.has(p.id), parts = on ? partsOf(p).filter((x) => x.title) : [], open = parted.has(p.id);
    const off = parts.filter((x) => choice.partsOff.has(x.key)).length;
    return (
      <li key={p.id}>
        <div class="fs-note">
          <Checkbox checked={on} label={p.title} onChange={(v) => change({ notes: flip(choice.notes, p.id, v) })} />
          {parts.length > 1
            ? <Button size="sm" kind="ghost" expanded={open} label={`Choose parts of ${p.title}`} onClick={() => setParted(flip(parted, p.id, !open))}>{off ? `${parts.length - off} of ${parts.length} parts` : "Choose parts"}</Button>
            : <span class="fs-why">{p.why === "tag" ? `#${offer.tag}` : WHY[p.why]}</span>}
        </div>
        {open && parts.length > 1 && <fieldset class="fs-parts" aria-label={`Parts of ${p.title}`}>
          {parts.map((x) => <Checkbox key={x.key} checked={!choice.partsOff.has(x.key)} label={x.title} onChange={(v) => change({ partsOff: flip(choice.partsOff, x.key, !v) })} />)}
        </fieldset>}
      </li>
    );
  };

  return (
    <Sheet title="A page for someone" sub="Your notes stay as they are" width={560} scrim onClose={onClose} footer={
      <>
        <span class="fs-said" role="status">{said ?? "Nothing is sent from here."}</span>
        <Button disabled={!page} onClick={() => void saveWeb()}>Save as web page</Button>
        <Button kind="primary" icon="copy" disabled={!page} onClick={() => void copy()}>Copy</Button>
      </>}>
      <section aria-labelledby="fs-on">
        <h3 class="fs-cap" id="fs-on">On the page</h3>
        <ul class="fs-notes">{offer.pieces.map(row)}</ul>
        {offer.missing.length > 0 && <p class="fs-hint">{offer.missing.length === 1 ? `There is no note named “${offer.missing[0]}” in your list, so it is not here.` : `${offer.missing.length} linked notes are not in your list, so they are not here.`}</p>}
      </section>
      {(has.ticked || has.open) && <fieldset class="fs-also">
        <legend class="fs-cap">Include</legend>
        {has.open && <Checkbox checked={choice.open} label="Open to-dos" onChange={(v) => change({ open: v })} />}
        {has.ticked && <Checkbox checked={choice.ticked} label="Finished to-dos" onChange={(v) => change({ ticked: v })} />}
      </fieldset>}
      <section aria-labelledby="fs-page">
        <div class="fs-head">
          <h3 class="fs-cap" id="fs-page">What they will read</h3>
          {labSwitchOn("labsPrint") && <Button size="sm" kind="ghost" icon="print" disabled={!page} onClick={() => void print()}>Print</Button>}
          {save && <Button size="sm" kind="ghost" icon="note" disabled={!page || busy} busy={busy} onClick={() => void keep()}>Edit as a new note</Button>}
        </div>
        {page ? <div class="notes fs-paper"><Markdown note text={page} readOnly pictures={pictures} /></div>
          : <p class="fs-hint">Nothing is left for the page. Tick a note or a part above.</p>}
      </section>
    </Sheet>
  );
}
