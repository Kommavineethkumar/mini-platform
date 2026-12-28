// "Linked items": the sheet at the window's right edge with what an item belongs with in other apps (docs/design/item-links.md).
// Loaded when first opened. Like the team shelf it is no modal: the app beside it stays in view and in use, and Escape closes it.
import { useId, useRef, useState } from "preact/hooks";
import { agoInline, Button, Empty, ErrorNote, IconButton, ListRow, StatePanel, useExit, useFocusScope, useKeepFocus, useListMotion, useOverlayHold, useScrollEdges } from "@mini/kit";
import type { LinkedRow } from "@mini/types/linkedItem";
import { closeLinkedSheet, findToLink, linkTo, linkedAdding, linkedNotes, linkedOf, linkedSheet, loadLinked, openLinked, openNote, unlink, wordToTry, type Linkable } from "../state/linkedItems";
import { NOTES_APP } from "@mini/types/recordMentions";
import { loadRecordNotes, type RecordNote, writeNoteAbout } from "../state/recordNotes";
import { toast } from "../state/store";
import { focusFrontView } from "./focusReturn";
import { ItemPicker } from "./ItemPicker";
import { ItemFacts, StatePill, aboutItem, itemIcon } from "./ItemPreview";
import { LINKED_ITEMS } from "./LinkedButton";
import "./teamSheet.css";
import "./linkedItems.css";

export function LinkedItems() {
  const v = linkedSheet.value;
  return v ? <Sheet key={`${v.appId} ${v.key}`} item={v} /> : null;
}

/** One item: a press opens it in its own app. "Details" folds out what its app says of it. One that can't be shown can only be taken away. */
function Row({ item, row: r, onOpen }: { item: Linkable; row: LinkedRow; onOpen: (r: LinkedRow) => void }) {
  const [more, setMore] = useState(false);
  if (!r.there) {
    return (
      <li data-flip-key={r.id}>
        <ListRow size="lg" lead={itemIcon(r.app)} title={r.appName} sub={<span class="linked-gone">{r.why}</span>}
          trail={<IconButton icon="x" label={`Remove this link to ${r.appName}`} onClick={() => void unlink(item, r)} />} />
      </li>
    );
  }
  return (
    <li data-flip-key={r.id}>
      <ListRow size="lg" lead={itemIcon(r.app)} title={r.title} sub={aboutItem(r)} trail={r.state && <StatePill state={r.state} />} onClick={() => onOpen(r)}
        actions={<>
          {!!r.facts?.length && <IconButton icon={more ? "up" : "down"} label={`Details of ${r.title}`} expanded={more} onClick={() => setMore(!more)} />}
          <IconButton icon="x" label={`Remove the link to ${r.title}`} onClick={() => void unlink(item, r)} />
        </>} />
      {more && <div class="linked-more"><ItemFacts item={r} /></div>}
    </li>
  );
}

/** The notes that mention a record of an app the team made. Each is one this person may open; the record's app is told of none. */
function Notes({ id, notes, state, item, onOpen }: { id: string; notes: RecordNote[]; state: { behind?: true; failed?: string }; item: Linkable; onOpen: (n: Pick<RecordNote, "key" | "context">) => void }) {
  return (
    <section aria-labelledby={`${id}-notes`}>
      <h3 class="linked-from" id={`${id}-notes`}>Notes that mention it</h3>
      {notes.length > 0 && <ul class="team-list" aria-labelledby={`${id}-notes`}>
        {notes.map((n) => <li key={`${n.key} ${n.context.project ?? ""}`}><ListRow size="lg" lead={itemIcon(NOTES_APP)} title={n.title} sub={`${n.whose}${n.updatedAt ? ` · changed ${agoInline(n.updatedAt)}` : ""}`} onClick={() => onOpen(n)} /></li>)}
      </ul>}
      {state.failed ? <ErrorNote error={state.failed} /> : state.behind && <p class="linked-behind">Your team’s notes can’t be read now, so some may be missing.</p>}
      {(state.failed || state.behind) && <div class="linked-add"><Button size="sm" onClick={() => void loadRecordNotes(item)}>Look again</Button></div>}
    </section>
  );
}

function Sheet({ item }: { item: Linkable }) {
  const box = useRef<HTMLElement>(null), body = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null);
  const id = useId();
  const [adding, setAdding] = useState(() => linkedAdding.peek());
  // Escape in the search leaves the search, not the sheet.
  useFocusScope(box, { onEscape: closeLinkedSheet, canEscape: () => !document.activeElement?.closest(".item-picker"), trap: false, first: [".linked-list .mini-lr-main", ".linked-body button.mini-lr", ".mini-empty button", "button"] });
  useOverlayHold("sheet");
  useExit(box);
  useScrollEdges(body);
  const state = linkedOf(item), rows = state?.rows ?? [], to = rows.filter((r) => !r.from), from = rows.filter((r) => r.from);
  useListMotion(list, rows.map((r) => r.id ?? ""));
  useKeepFocus(list); // a row taken off while it has the keyboard hands it to the next one
  const open = (r: LinkedRow) => { if (openLinked(item, r)) { closeLinkedSheet(); focusFrontView(); } };
  const about = linkedNotes(item), notes = about?.notes ?? [], [writing, setWriting] = useState(false);
  const goNote = (n: Pick<RecordNote, "key" | "context">) => { if (openNote(n)) { closeLinkedSheet(); focusFrontView(); } };
  const write = async () => {
    if (writing) return;
    setWriting(true);
    const made = await writeNoteAbout(item);
    setWriting(false);
    if (typeof made === "string") toast(made, { icon: "warn" }); else goNote(made);
  };
  const some = rows.length + notes.length > 0;
  const writeNote = about !== null && <Button size={some ? "sm" : undefined} icon="edit" busy={writing} onClick={() => void write()}>Write a note about it</Button>;
  const start = <Button kind={some ? undefined : "primary"} size={some ? "sm" : undefined} icon="plus" onClick={() => setAdding(true)}>Link an item</Button>;
  const stop = () => { setAdding(false); requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(".linked-add button, .mini-empty button")?.focus()); };
  return (
    <aside ref={box} tabIndex={-1} role="dialog" aria-labelledby={id} class="mini-sheet linked">
      <div class="dh">
        <div class="linked-name">
          <h2 class="tt" id={id}>{LINKED_ITEMS}</h2>
          <div class="st">{`What belongs with ${item.title}. Only you see this.`}</div>
        </div>
        <IconButton icon="x" label="Close" onClick={closeLinkedSheet} />
      </div>
      <div class="db linked-body" ref={body}>
        {rows.length > 0 && (
          <div class="linked-list" ref={list}>
            {to.length > 0 && <ul class="team-list" aria-label={LINKED_ITEMS}>{to.map((r) => <Row key={r.id} item={item} row={r} onOpen={open} />)}</ul>}
            {from.length > 0 && (
              <section aria-labelledby={`${id}-from`}>
                <h3 class="linked-from" id={`${id}-from`}>Linked from</h3>
                <ul class="team-list" aria-labelledby={`${id}-from`}>{from.map((r) => <Row key={r.id} item={item} row={r} onOpen={open} />)}</ul>
              </section>
            )}
          </div>
        )}
        {rows.some((r) => r.late) && !state?.failed && <div class="linked-add"><Button size="sm" onClick={() => void loadLinked(item)}>Try again</Button></div>}
        {state?.failed && <><ErrorNote error={state.failed} /><div class="linked-add"><Button size="sm" onClick={() => void loadLinked(item)}>Try again</Button></div></>}
        {about && (notes.length > 0 || about.behind || about.failed) && <Notes id={id} notes={notes} state={about} item={item} onOpen={goNote} />}
        {!state ? <StatePanel kind="loading" title="Looking for linked items" rows={2} />
          : adding ? <ItemPicker verb="Link" find={(words) => findToLink(item, words)} suggest={wordToTry(item.title)} version={rows.length} onPick={(r) => linkTo(item, r)} onDone={stop} />
            : some ? <div class="linked-add linked-more-ways">{start}{writeNote}</div>
              : !state.failed && (about === null ? <Empty icon="link" title="Nothing linked yet" sub="Link the note, the event or the bill that belongs with it, and go from one to the other." action={start} />
                : <Empty icon="link" title="Nothing linked yet" sub="Write a note about it, or link the event or the bill that belongs with it. Notes that mention it show up here." action={<div class="linked-ways">{start}{writeNote}</div>} />)}
      </div>
    </aside>
  );
}
