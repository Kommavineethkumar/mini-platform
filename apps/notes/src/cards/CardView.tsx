// One note as a card: its first picture, its title, its first lines drawn quietly, and a foot with its day, its tags and its
// kind. The whole card is one button; a to-do's box is ticked by a press on the box, or with Space (CardGrid.tsx).
import { Component, type ComponentChildren, type JSX } from "preact";
import { useRef } from "preact/hooks";
import { Icon, PeerSelection, ago, type CollabPeerLike } from "@mini/kit";
import { searchTerms, termsPattern } from "../accents";
import { agentsOnlyRead, type NoteView } from "../core";
import { KIND_ICON, KIND_LABEL } from "../kinds";
import { pictureName } from "../pictures/model";
import { Cover } from "../look/Cover";
import { useThumb } from "../look/thumbs";
import { useNear } from "../pictures/shown";
import { BY_SIZE, CLAMP, CODE_LINES, TABLE_ROWS, apart, cardOf, nextTask, topOf, type Block, type CardSize, type Piece } from "./model";

export type NoteRowPeer = CollabPeerLike;
export type TickTask = (note: NoteView, task: Extract<Block, { k: "task" }>, done: boolean) => void;

const marker = (query: string): RegExp | null => termsPattern(searchTerms(query));
const Marked = ({ text, re }: { text: string; re: RegExp | null }) => <>{re ? text.split(re).map((p, i) => (i % 2 ? <mark>{p}</mark> : p)) : text}</>;

const TAG_OF = { strong: "strong", em: "em", code: "code", del: "del" } as const;
function Words({ text, re }: { text: readonly Piece[]; re: RegExp | null }) {
  return <>{text.map((p) => {
    const kids = <Marked text={p.text} re={re} />;
    if (!p.look) return kids;
    const Tag = p.look === "link" || p.look === "tag" ? "span" : TAG_OF[p.look];
    return <Tag class={p.look === "link" ? "cw-link" : p.look === "tag" ? "cw-tag" : undefined}>{kids}</Tag>;
  })}</>;
}

/** Where the row leaves a card more room than it asked for, its words go on instead of ending in an empty space. */
const clamp = (k: Block["k"], more: number): JSX.CSSProperties => ({ "-webkit-line-clamp": String(CLAMP[k] * (k === "h" ? 1 : more)) }) as JSX.CSSProperties;
const inset = (depth: number): JSX.CSSProperties | undefined => (depth ? { paddingInlineStart: `${depth * 1.2}em` } : undefined);

function Body({ blocks, re, next, ticks, roomy, more }: { roomy: boolean; /** How many times its usual lines a block may take. */ more: number; blocks: readonly Block[]; re: RegExp | null; next: Block | undefined; ticks: boolean }) {
  return <>{blocks.map((b, i) => {
    const gap = apart(blocks[i - 1], b) ? " cb-gap" : "";
    switch (b.k) {
      case "item": return <span key={i} class={`cb cb-item${gap}`} dir="auto" style={inset(b.depth)}><i class="cb-mark" dir="ltr" aria-hidden="true">{b.mark}</i><span class="cb-words" style={clamp(b.k, more)}><Words text={b.text} re={re} /></span></span>;
      case "task": return (
        <span key={i} class={`cb cb-item cb-task${gap}`} dir="auto" style={inset(b.depth)} data-done={b.done ? "" : undefined}>
          <i class="cb-box" data-tick={ticks && b.raw ? i : undefined} data-next={ticks && b === next ? "" : undefined} aria-hidden="true">{b.done && <Icon name="check" size={10} />}</i>
          <span class="sr-only" dir="ltr">{b.done ? "Done: " : "To do: "}</span><span class="cb-words" style={clamp(b.k, more)}>{b.text.length ? <Words text={b.text} re={re} /> : "Empty to-do"}</span>
        </span>
      );
      case "code": return <span key={i} class={`cb cb-code${gap}`} dir="ltr">{(roomy ? b.lines : b.lines.slice(0, CODE_LINES)).map((l, k) => <span key={k}>{l || " "}</span>)}</span>;
      case "table": return (
        <span key={i} class={`cb cb-table${gap}`} data-wide={b.wide ? "" : undefined} style={{ gridTemplateColumns: `repeat(${b.rows[0]?.length ?? 1}, minmax(0, auto))` }}>
          {(roomy ? b.rows : b.rows.slice(0, TABLE_ROWS)).map((r, y) => (b.rows[0] ?? []).map((_, x) => <span key={`${y}:${x}`} class={y ? "cb-cell" : "cb-cell cb-th"} dir="auto"><Words text={r[x] ?? []} re={re} /></span>))}
        </span>
      );
      default: return <span key={i} class={`cb cb-${b.k}${gap}`} dir="auto" style={clamp(b.k, more)}><Words text={b.text} re={re} /></span>;
    }
  })}</>;
}

/** The first picture of the note, in a frame that keeps its place until it is read. */
function CardPicture({ path, height }: { path: string; height: number }) {
  const box = useRef<HTMLSpanElement>(null);
  const shown = useThumb(path, useNear(box));
  return (
    <span ref={box} class={`card-pic ${shown.kind}`} style={{ height }} aria-hidden="true">
      {shown.kind === "ready" ? <img src={shown.url} alt="" draggable={false} decoding="async" /> : <><Icon name="image" size={16} />{shown.kind === "gone" && <span class="card-pic-name">{pictureName(path)}</span>}</>}
    </span>
  );
}

export interface CardViewProps {
  note: NoteView; query: string; id: string; keyName: string;
  /** Its place in the group, and how many the group has. */
  at: number; of: number;
  x: number; y: number; w: number; h: number;
  /** Its row is taller than it asked for. */
  roomy: boolean;
  stop: boolean; pictures: boolean; covers: boolean; size: CardSize; made: boolean; picked: boolean | undefined; changed: boolean; peer: NoteRowPeer | undefined;
  box: ((note: NoteView) => ComponentChildren) | undefined;
  tick: TickTask | undefined; open: (note: NoteView) => void;
  /** On the board (tagboard/): it can be dragged to another group, and what else stands in its corner. The same function each time. */
  drag?: boolean; tools?: ((note: NoteView) => ComponentChildren) | undefined;
}

/** It draws again only when something of its own changed, so a scroll draws only the cards that come in. */
export class CardView extends Component<CardViewProps> {
  shouldComponentUpdate(next: CardViewProps) {
    const p = this.props;
    // `box` is made anew with every render of the list; what it draws follows `picked`.
    return (Object.keys(next) as (keyof CardViewProps)[]).some((k) => (k === "box" ? !next.box !== !p.box : next[k] !== p[k]));
  }
  press = (e: MouseEvent) => {
    const { note, query, tick, open } = this.props;
    const box = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-tick]") : null;
    const block = box ? cardOf(note, query).blocks[Number(box.dataset.tick)] : undefined;
    if (tick && block?.k === "task") { tick(note, block, !block.done); return; }
    open(note);
  };
  render({ note: n, query, id, keyName, at, of, x, y, w, h, roomy, stop, pictures, covers, size, made, picked, changed, peer, box, tick, drag, tools }: CardViewProps) {
    const card = cardOf(n, query), re = marker(query), kind = card.kind, next = tick ? nextTask(card) : undefined;
    const top = topOf(card, { pictures, covers, size }), { icon } = card.look, day = ago(made ? n.createdAt : n.updatedAt);
    // The tag that was looked for is the one that is named.
    const looked = query ? searchTerms(query) : [], first = card.tags.find((t) => looked.some((w) => `#${t}`.includes(w))) ?? card.tags[0], others = card.tags.length - 1;
    const said = [picked && "Picked", card.title, changed && "changed since you read it", n.pinned && "pinned", kind !== "note" && KIND_LABEL[kind].toLowerCase(), agentsOnlyRead(n) && "agents can only read",
      card.open > 0 && `${card.open} open ${card.open === 1 ? "to-do" : "to-dos"}`, day].filter(Boolean).join(", ");
    const item = (
      <button type="button" class="item note-card" data-row={n.id} draggable={drag} data-perch={top && icon ? "" : undefined} data-short={card.short ? "" : undefined} tabIndex={stop ? 0 : -1} aria-label={said} aria-describedby={`${id}-body`} aria-keyshortcuts={next ? "Space" : undefined} onClick={this.press}>
        {top && (top.own ? <span class="card-cover" style={{ height: top.height }}><Cover cover={top.cover} at={top.at} /></span> : <CardPicture path={top.cover} height={top.height} />)}
        {top && icon && <span class="look-icon card-perch" aria-hidden="true">{icon}</span>}
        <span class="card-in">
          <span class="card-top">
            {changed && <span class="since-dot" title="Changed since you read it" />}
            {!top && icon && <span class="look-icon" aria-hidden="true">{icon}</span>}
            <span class="title" dir="auto"><Marked text={card.title} re={re} /></span>
            {n.pinned && <span class="pin" title="Pinned"><Icon name="pin" size={12} /></span>}
          </span>
          <span class="card-body" id={`${id}-body`}><Body roomy={roomy} more={BY_SIZE[size].clamp * (roomy ? 3 : 1)} blocks={card.blocks} re={re} next={next} ticks={!!tick} /></span>
          <span class="card-foot">
            {kind !== "note" && <span class="kind" title={KIND_LABEL[kind]}><Icon name={KIND_ICON[kind]} size={12} /></span>}
            {agentsOnlyRead(n) && <span class="kind" title="Agents can only read"><Icon name="lock" size={11} /></span>}
            <span class="when" title={`${made ? "Made" : "Changed"} ${new Date(made ? n.createdAt : n.updatedAt).toLocaleString()}`}>{day}</span>
            {first && <span class="card-tags" title={card.tags.map((t) => `#${t}`).join(" ")}><span class="card-tag"><Marked text={`#${first}`} re={re} /></span>{others > 0 && <span class="card-more">+{others}</span>}</span>}
          </span>
        </span>
      </button>
    );
    return (
      <li class={`card-cell${box ? " pickable" : ""}`} data-card={keyName} data-picked={picked ? "" : undefined} aria-posinset={at} aria-setsize={of} style={{ transform: `translate(${x}px, ${y}px)`, width: w, height: h }}>
        {peer ? <PeerSelection peer={peer} editing={peer.editing === n.id} block>{item}</PeerSelection> : item}
        {box?.(n)}
        {tools?.(n)}
      </li>
    );
  }
}
