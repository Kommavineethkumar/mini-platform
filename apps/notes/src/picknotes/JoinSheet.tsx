// Pick several notes (Labs): many notes into one. The order, the title, what becomes of the notes it is made of, and the new
// note as it will read, all before anything is made. The notes it is made of stay unless the person says otherwise.
import { useMemo, useRef, useState } from "preact/hooks";
import { Button, Field, Icon, IconButton, Radio, Segmented, Sheet, useListMotion } from "@mini/kit";
import { MAX_TEXT, titleOf, wordCount, type NoteView } from "../core";
import { Markdown } from "../markdown";
import { countNotes } from "./job";
import { joinNotes, linkedFrom, moveTo, orderNotes, suggestTitle, type JoinOrder } from "./join";

export interface JoinChoice { notes: NoteView[]; title: string; tidy: boolean }
const ORDERS: { value: JoinOrder; label: string }[] = [{ value: "listed", label: "As listed" }, { value: "oldest", label: "Oldest first" }, { value: "title", label: "A to Z" }];
/** Characters of the new note the preview draws: a very long one is only begun. */
const DRAWN = 12_000;

export default function JoinSheet({ notes, all, onJoin, onClose }: {
  notes: readonly NoteView[]; all: readonly NoteView[] | null; onJoin: (choice: JoinChoice) => void; onClose: () => void;
}) {
  const [way, setWay] = useState<JoinOrder | "own">("listed");
  const [ids, setIds] = useState(() => notes.map((note) => note.id));
  const [title, setTitle] = useState<string>();
  const [tidy, setTidy] = useState(false);
  const [said, say] = useState("");
  const rows = useRef<HTMLOListElement>(null);
  // By their ids, so the words are the ones the notes have now.
  const inOrder = useMemo(() => { const by = new Map(notes.map((note) => [note.id, note])); return ids.flatMap((id) => by.get(id) ?? []); }, [notes, ids]);
  useListMotion(rows, ids);
  const name = title ?? suggestTitle(inOrder);
  const text = useMemo(() => joinNotes(inOrder, name), [inOrder, name]);
  const links = useMemo(() => (tidy && all ? linkedFrom(notes, all) : 0), [tidy, notes, all]);
  const long = text.length > MAX_TEXT, ready = inOrder.length > 1 && !long;
  const cut = text.length > DRAWN ? text.lastIndexOf("\n", DRAWN) : -1;
  const move = (from: number, to: number, button: HTMLElement) => {
    const next = moveTo(ids, from, to);
    setIds(next); setWay("own");
    say(`“${inOrder[from]?.title ?? ""}” is now ${to + 1} of ${ids.length}.`);
    // At the top or the bottom the pressed button goes quiet, so the keyboard moves to the one beside it.
    if (to === 0 || to === ids.length - 1) setTimeout(() => { if ((button as HTMLButtonElement).disabled) button.parentElement?.querySelector<HTMLElement>("button:not(:disabled)")?.focus(); }, 0);
  };
  return <Sheet title={`Join ${countNotes(inOrder.length)}`} sub="Each note keeps its title as a heading, with its words under it." width={520} scrim onClose={onClose}
    footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!ready} onClick={() => onJoin({ notes: inOrder, title: name.trim() || titleOf(text), tidy })}>{`Join ${countNotes(inOrder.length)}`}</Button></>}>
    <div class="join">
      <Field label="Title of the new note" value={name} onInput={setTitle} />
      <section aria-label="Order">
        <div class="join-line"><h3 class="lbl">Order</h3><Segmented kind="choice" label="Order of the notes" items={ORDERS} value={way as JoinOrder} onChange={(next) => { setWay(next); setIds(orderNotes(notes, next).map((note) => note.id)); say(""); }} /></div>
        <span class="sr-only" role="status">{said}</span>
        <ol ref={rows} class="join-rows">{inOrder.map((note, i) => <li key={note.id} data-flip-key={note.id}>
          <span class="join-n" aria-hidden="true">{i + 1}</span>
          <span class="join-name" dir="auto" title={note.title}>{note.title}</span>
          <span class="join-words">{((n) => `${n.toLocaleString()} ${n === 1 ? "word" : "words"}`)(wordCount(note.text))}</span>
          <span class="join-moves">
            <IconButton icon="up" size={14} label={`Move “${note.title}” up`} title="Move up" disabled={i === 0} onClick={(e) => move(i, i - 1, e.currentTarget as HTMLElement)} />
            <IconButton icon="down" size={14} label={`Move “${note.title}” down`} title="Move down" disabled={i === inOrder.length - 1} onClick={(e) => move(i, i + 1, e.currentTarget as HTMLElement)} />
          </span>
        </li>)}</ol>
      </section>
      <fieldset class="join-then">
        <legend class="lbl">{`The ${countNotes(inOrder.length)} it is made of`}</legend>
        <Radio name="join-then" checked={!tidy} onChange={() => setTidy(false)} label="Keep them in Notes" />
        <Radio name="join-then" checked={tidy} onChange={() => setTidy(true)} label="Move them to Trash" sub={links ? `${links === 1 ? "1 other note links" : `${links} other notes link`} to one of these by its title. In Trash, the link opens nothing.` : undefined} />
      </fieldset>
      {long && <p class="join-long" role="alert"><Icon name="warn" size={13} /> {`Together these are ${text.length.toLocaleString()} characters, and one note holds ${MAX_TEXT.toLocaleString()}. Pick fewer notes and join them in parts.`}</p>}
      <section class="join-preview" aria-label="The new note">
        <h3 class="lbl">Preview</h3>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region is reached with the keyboard */}
        <div class="join-page" tabIndex={0} role="region" aria-label="Preview of the new note"><Markdown note readOnly text={cut > 0 ? text.slice(0, cut) : text} />{cut > 0 && <p class="pick-note">The new note goes on after this. Only its start is drawn here.</p>}</div>
      </section>
    </div>
  </Sheet>;
}
