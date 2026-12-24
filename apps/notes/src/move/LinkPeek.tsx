// A short look at the note a [[link]] leads to, in the preview (labs, with "Move words to another note"): its title, how it goes on, how
// old it is and what is still to do in it. It opens when the pointer rests on the link or the keyboard stops there; pressing the
// link opens the note, as ever, so the card needs no keys of its own. Never on touch, where nothing rests on anything.
import type { ComponentChildren } from "preact";
import { Button, HoverCard, ago, dismissHoverCard, useFieldId, useHoverCard } from "@mini/kit";
import { LISTED, extractActionItemLines, findNoteByTitle, previewOf, type NoteView } from "../core";

export interface Peek { title: string; opening?: string; edited?: number; todo?: number; /** There is no such note, in words. */ none?: string }

const LINK = /\[\[([^[\]|\n]+?)(?:\|([^[\]\n]+?))?\]\]/g;

/** What the link `[[title]]` leads to. `device`: this device's own notes, of which only the newest are here. */
export function peekOf(notes: readonly NoteView[], title: string, device: boolean): Peek {
  const n = findNoteByTitle(notes as NoteView[], title);
  if (!n) return { title, none: device && notes.length >= LISTED ? "Not among the notes edited last. Press the link to look for it." : "No note has this title yet." };
  const opening = previewOf(n.text.slice(0, 2_000).replace(LINK, (_m, t: string, words?: string) => words ?? t), 180);
  return { title: n.title, opening, edited: n.updatedAt, todo: extractActionItemLines(n.text).length };
}

export function PeekLink({ title, missing, peek, onOpen, children }: { title: string; missing: boolean; peek: (title: string) => Peek; onOpen: () => void; children: ComponentChildren }) {
  const card = useHoverCard({ id: useFieldId("note-link"), disabled: false });
  const look = card.open ? peek(title) : null;
  const go = () => { dismissHoverCard(); onOpen(); };
  return (
    <>
      <button type="button" class={`md-wiki${missing ? " missing" : ""}`} aria-describedby={card.describedBy} onClick={go} {...card.props}>{children}</button>
      {look && card.anchor && card.describedBy && (
        <HoverCard anchor={card.anchor} id={card.describedBy} live wide>
          <div class="move-peek">
            <b>{look.title}</b>
            {look.none ? <p>{look.none}</p> : (
              <>
                {look.opening && <p>{look.opening}</p>}
                <div><span>Edited {ago(look.edited ?? 0).replace(/^(Just now|Yesterday)$/, (w) => w.toLowerCase())}{look.todo ? ` · ${look.todo} to do` : ""}</span><Button size="sm" onClick={go}>Open</Button></div>
              </>
            )}
          </div>
        </HoverCard>
      )}
    </>
  );
}
