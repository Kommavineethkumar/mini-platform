import { Component } from "preact";
import { Icon, PeerSelection, ago, type CollabPeerLike } from "@mini/kit";
import { agentsOnlyRead, kindOf, previewOf, words, type NoteView } from "./core";
import { Cover } from "./look/Cover";
import { lookOf } from "./look/model";
import { KIND_ICON, KIND_LABEL } from "./kinds";
import { openTaskCount } from "./quickFilters";

/** `text` with the words of `query` marked. */
export function Highlight({ text, query }: { text: string; query: string }) {
  const ws = words(query);
  if (!ws.length) return <>{text}</>;
  const re = new RegExp(`(${ws.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return <>{text.split(re).map((p, i) => (i % 2 ? <mark>{p}</mark> : p))}</>;
}

type NoteRowProps = {
  note: NoteView & { snippet?: string };
  query: string;
  selected: boolean;
  inTrash: boolean;
  peer: CollabPeerLike | undefined;
  /** A shared note a teammate changed since this person last read it. */
  changed?: boolean;
  /** A teammate asked this person to read the note, and waits: who, and by when. */
  asked?: string;
  /** In a list with one Tab stop: whether this row holds it (the arrows go to the others). Left out, every row is a stop. */
  tabStop?: boolean;
  /** The day it comes back on (bringback/), in a few letters. */
  back?: string;
  /** Picked with others (picknotes/): said with the title, as the box beside the row is not where the keyboard is. */
  picked?: boolean;
  /** The time the whole list goes by, moved on once a minute. Without it, rows drawn at different moments would say "2 min ago" above "Just now". */
  now?: number;
  /** Stable for the life of the list, or every row re-renders with it. */
  onPick: (note: NoteView, inTrash: boolean) => void;
};

/** How long ago the note was changed, or put in Trash. */
const whenOf = (n: NoteView, inTrash: boolean, now?: number): string =>
  inTrash ? `deleted ${ago(n.trashedAt ?? n.updatedAt, now).replace(/^(Just now|Yesterday)$/, (w) => w.toLowerCase())}` : ago(n.updatedAt, now);

/** One entry of the notes list. It re-renders only when one of its props changes, so typing in the open note does not re-preview every row. */
export class NoteRow extends Component<NoteRowProps> {
  /** Every prop must be compared here: a prop left out would leave its row stale. */
  shouldComponentUpdate(next: NoteRowProps) {
    const p = this.props;
    return next.note !== p.note || next.query !== p.query || next.selected !== p.selected || next.inTrash !== p.inTrash || next.peer !== p.peer || next.changed !== p.changed || next.asked !== p.asked || next.tabStop !== p.tabStop || next.picked !== p.picked || next.back !== p.back || next.onPick !== p.onPick || next.now !== p.now;
  }
  render({ note: n, query, selected, inTrash, peer, changed, asked, tabStop, picked, back, now, onPick }: NoteRowProps) {
    const kind = kindOf(n);
    const { icon, cover, at } = lookOf(n);
    const tasks = inTrash ? 0 : openTaskCount(n.text);
    const item = (
      <button type="button" class="item" data-row={n.id} data-flip-key={n.id} data-cover={cover ? "" : undefined} tabIndex={tabStop === undefined ? undefined : tabStop ? 0 : -1} aria-current={selected} onClick={() => onPick(n, inTrash)}>
        <div class="top">
          {changed && <span class="since-dot" role="img" aria-label="Changed since you read it" title="Changed since you read it" />}
          {picked && <span class="sr-only">Picked, </span>}
          {icon && <span class="look-icon" aria-hidden="true">{icon}</span>}
          <span class="title" dir="auto" title={n.title}><Highlight text={n.title} query={query} /></span>
          {asked && <span class="asked" role="img" aria-label={asked} title={asked}><Icon name="eye" size={12} /></span>}
          {kind !== "note" && <span class="kind" role="img" aria-label={KIND_LABEL[kind]} title={KIND_LABEL[kind]}><Icon name={KIND_ICON[kind]} size={11} /></span>}
          {agentsOnlyRead(n) && <span class="kind" role="img" aria-label="Agents can only read" title="Agents can only read"><Icon name="lock" size={11} /></span>}
          {n.pinned && <span class="pin" role="img" aria-label="Pinned" title="Pinned"><Icon name="pin" size={11} /></span>}
          <span class="when" title={new Date(inTrash ? (n.trashedAt ?? n.updatedAt) : n.updatedAt).toLocaleString()}>{whenOf(n, inTrash, now)}</span>
        </div>
        <div class="second">
          <div class="sub" dir="auto"><Highlight text={n.snippet || previewOf(n.text) || "No additional text"} query={query} /></div>
          {tasks > 0 && <span class="tasks" title="To-dos still open in this note">{tasks === 1 ? "1 to-do" : `${tasks} to-dos`}</span>}
          {back && <span class="back-mark" title={`Comes back ${back}`}><Icon name="clock" size={11} /><span class="sr-only">Comes back </span>{back}</span>}
        </div>
        {cover && <Cover cover={cover} at={at} class="row-cover" />}
      </button>
    );
    return peer ? <PeerSelection peer={peer} editing={peer.editing === n.id} block>{item}</PeerSelection> : item;
  }
}
