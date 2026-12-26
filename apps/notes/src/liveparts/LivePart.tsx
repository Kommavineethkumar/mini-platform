// "Part of a note, shown in another" (labs): the card a line `![[Title#Heading]]` is drawn as in Preview, with the words of that
// note as they are now. Its to-dos are ticked in the note they are from. What it draws from comes through a context, so a change in
// another note draws the cards again and not the whole note, and the line itself never changes under the person's hands.
import { createContext, type ComponentChildren } from "preact";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton, MenuItem, MenuSep, Popover, agoInline } from "@mini/kit";
import type { NoteView } from "../core";
import { Markdown, type MarkdownProps } from "../markdown";
import { DEEPEST, embedOf, keyOfPart, nameOf, partOf, partsToPick, wholeKey, withFootnotes, type Embed } from "./model";
import "./liveparts.css";

export interface PartActs {
  open: (note: NoteView, line?: number) => void;
  /** Offer to make the note a line names. Absent where notes cannot be added. */
  make?: (title: string) => void;
  tick?: (note: NoteView, line: number, done: boolean) => void;
  /** What the menu does to the line itself. Absent where this note cannot be changed. */
  line?: {
    other: (n: number, raw: string, title: string, heading?: string) => void;
    putHere: (n: number, raw: string) => void;
    takeAway: (n: number, raw: string) => void;
  };
  /** Look past the listed notes for this link, where there may be more of them. */
  find?: (link: string) => Promise<void>;
}
export interface PartsView {
  notes: readonly NoteView[] | null;
  /** The note that is open: it is not shown inside itself. */
  openId: string | null;
  acts: PartActs;
  /** How the words of a note are drawn where it is open: its links, tags and pictures. */
  words: Pick<MarkdownProps, "onWikiLink" | "onTag" | "hasNote" | "onLink" | "onSource" | "onApp" | "onFile" | "pictures">;
  trail: readonly string[];
}
export const LiveParts = createContext<PartsView | null>(null);

/** For Markdown's `part`: a line that shows a part of a note becomes its card; any other stays as it is. */
export const drawPart = (line: string, n: number): ComponentChildren | null => {
  const e = embedOf(line);
  return e ? <LivePart embed={e} raw={line} n={n} /> : null;
};

/** Taller than this and a card is folded to it, with a button for the rest. */
const TALLEST = 420, SLACK = 90;

function LivePart({ embed, raw, n }: { embed: Embed; raw: string; n: number }) {
  const view = useContext(LiveParts);
  const notes = view?.notes ?? null;
  const part = useMemo(() => (notes ? partOf(notes, embed.link) : null), [notes, embed.link]);
  const [asked, setAsked] = useState<"no" | "looking" | "none">("no");
  const find = view?.acts.find;
  useEffect(() => {
    if (part || !notes || !find) return;
    let live = true;
    setAsked("looking");
    find(embed.link).then(() => { if (live) setAsked("none"); }, () => { if (live) setAsked("none"); });
    return () => { live = false; };
  }, [!!part, !!notes, !!find, embed.link]);
  if (!view) return null;
  const { acts, trail } = view, name = embed.label ?? nameOf(part, embed.link), top = trail.length === 1;
  const link = part && (() => acts.open(part.note, part.heading === undefined ? undefined : headLine(part.note.text, part.from)));
  if (part && part.lost === undefined && (trail.includes(keyOfPart(part)) || trail.length > DEEPEST)) {
    return (
      <p class="part-line" data-not-note>
        <Icon name="sync" size={13} />
        <span>{trail.includes(keyOfPart(part)) ? <>You are already in <button type="button" class="md-wiki" onClick={() => link?.()}>{name}</button>, so it is not shown again here.</> : <button type="button" class="md-wiki" onClick={() => link?.()}>{name}</button>}</span>
      </p>
    );
  }
  const menu = top && acts.line ? <PartMenu embed={embed} raw={raw} n={n} part={part} acts={acts} line={acts.line} notes={notes} /> : null;
  if (!part || part.lost !== undefined) {
    const looking = !notes || (!!find && !part && asked !== "none"), title = embed.link.split("#")[0]?.trim() || embed.link;
    return (
      <section class="live-part missing" aria-label={name} data-not-note>
        <Icon name="note" size={14} />
        <p>{looking ? <span class="part-quiet">Looking for “{name}”…</span>
          : part ? <>“{part.title}” has no part called “{part.lost}” any more.</> : <>No note is called “{title}” yet.</>}</p>
        {!looking && (part ? <Button size="sm" onClick={() => acts.open(part.note)}>Open the note</Button>
          : acts.make && <Button size="sm" onClick={() => acts.make?.(title)}>Create it</Button>)}
        {menu}
      </section>
    );
  }
  return <Shown view={view} name={name} embed={embed} part={part} onOpen={() => link?.()} menu={menu} />;
}

/** The line of the heading that stands over a part's words. */
function headLine(text: string, from: number): number {
  const lines = text.split(/\r?\n/);
  let i = Math.min(from, lines.length) - 1;
  while (i > 0 && !/^\s{0,3}#{1,6}\s/.test(lines[i] ?? "")) i--;
  return Math.max(0, i);
}

function Shown({ view, name, embed, part, onOpen, menu }: { view: PartsView; name: string; embed: Embed; part: NonNullable<ReturnType<typeof partOf<NoteView>>>; onOpen: () => void; menu: ComponentChildren }) {
  const { note, text, from } = part, { acts, words } = view;
  const box = useRef<HTMLElement>(null), body = useRef<HTMLDivElement>(null);
  const [tall, setTall] = useState(false), [all, setAll] = useState(false);
  const inner = useMemo((): PartsView => ({ ...view, trail: [...view.trail, keyOfPart(part)] }), [view, keyOfPart(part)]);
  const said = useMemo(() => withFootnotes(text, note.text), [text, note.text]);
  const act = useRef({ acts, note, from }); act.current = { acts, note, from };
  const tick = useRef((line: number, done: boolean) => { const a = act.current; a.acts.tick?.(a.note, a.from + line, done); }).current;
  // The lines in here are another note's: nothing that looks for a line of the open note is to find one of them.
  useLayoutEffect(() => { for (const el of body.current?.querySelectorAll("[data-block-line], [data-line]") ?? []) { el.removeAttribute("data-block-line"); el.removeAttribute("data-line"); } });
  useLayoutEffect(() => {
    const el = body.current?.firstElementChild;
    if (!el) return;
    const look = () => setTall(el.scrollHeight > TALLEST + SLACK);
    look();
    if (typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(look);
    seen.observe(el);
    return () => seen.disconnect();
  }, [said]);
  const folded = tall && !all;
  return (
    <section ref={box} class={`live-part${folded ? " folded" : ""}`} aria-label={`From another note: ${name}`} data-not-note data-part={embed.link}>
      <header>
        <button type="button" class="part-name" title={`Open “${name}”`} onClick={onOpen}>
          <Icon name="note" size={14} />
          {embed.label ? <span class="part-title">{embed.label}</span> : <><span class={part.heading ? "part-note" : "part-title"}>{part.title}</span>{part.heading && <><span class="part-sep" aria-hidden="true">›</span><span class="part-title">{part.heading}</span></>}</>}
        </button>
        <span class="part-when">Edited {agoInline(note.updatedAt)}</span>
        {menu}
      </header>
      <div ref={body} class="part-words" style={folded ? { maxHeight: `${TALLEST}px` } : undefined} onFocusCapture={(e) => { if (folded && e.target instanceof HTMLElement && body.current && e.target.getBoundingClientRect().bottom > body.current.getBoundingClientRect().bottom - 48) setAll(true); }}>
        {part.empty ? <p class="part-quiet">Nothing is written there yet.</p> : (
          <LiveParts.Provider value={inner}>
            <Markdown text={said} {...words} part={drawPart} onToggleTask={acts.tick ? tick : undefined} readOnly={!acts.tick} />
          </LiveParts.Provider>
        )}
      </div>
      {tall && <button type="button" class="part-more" aria-expanded={all} onClick={() => { setAll(!all); if (all) box.current?.scrollIntoView?.({ block: "nearest" }); }}><Icon name={all ? "up" : "down"} size={13} />{all ? "Show less" : "Show all of it"}</button>}
    </section>
  );
}

function PartMenu({ embed, raw, n, part, acts, line, notes }: { embed: Embed; raw: string; n: number; part: ReturnType<typeof partOf<NoteView>>; acts: PartActs; line: NonNullable<PartActs["line"]>; notes: readonly NoteView[] | null }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null), [picking, setPicking] = useState(false);
  const picks = useMemo(() => (at && part ? partsToPick(part.note.text) : []), [!!at, part?.note.text]);
  const close = () => { setAt(null); setPicking(false); };
  const toggle = (e: MouseEvent) => {
    if (at) { close(); return; }
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setAt({ x: Math.max(8, r.right - 260), y: r.bottom + 4 });
  };
  const pick = (heading?: string) => { close(); if (part) line.other(n, raw, part.title, heading); };
  const now = part?.heading?.toLowerCase();
  return (
    <>
      <IconButton icon="more" size={14} label={`More for “${embed.label ?? nameOf(part, embed.link)}”`} haspopup="menu" expanded={!!at} onClick={toggle} />
      {at && (
        <Popover x={at.x} y={at.y} width={260} label={picking ? "Which part to show" : "More"} onClose={close}>
          {picking ? <>
            <MenuItem icon="note" check={!!part && !part.heading && part.lost === undefined} onClick={() => pick()}>The whole note</MenuItem>
            <MenuSep />
            {picks.map((p) => <MenuItem key={p.heading} check={p.heading.toLowerCase() === now} indent={p.depth * 12} onClick={() => pick(p.heading)}>{p.heading}</MenuItem>)}
          </> : <>
            {part && part.lost === undefined && <MenuItem icon="popout" onClick={() => { close(); acts.open(part.note, part.heading === undefined ? undefined : headLine(part.note.text, part.from)); }}>Open the note</MenuItem>}
            {part && picks.length > 0 && <MenuItem icon="list" onClick={() => setPicking(true)}>Show another part…</MenuItem>}
            {part && !part.empty && part.lost === undefined && notes && <MenuItem icon="copy" sub="They stop changing with the other note" onClick={() => { close(); line.putHere(n, raw); }}>Keep the words here instead</MenuItem>}
            <MenuItem icon="x" onClick={() => { close(); line.takeAway(n, raw); }}>Stop showing it here</MenuItem>
          </>}
        </Popover>
      )}
    </>
  );
}

export const startTrail = (openId: string | null): string[] => [openId ? wholeKey(openId) : ""];
