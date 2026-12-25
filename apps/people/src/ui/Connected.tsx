// Who belongs together with the person on the page: a chip each, with what they are to them. Pressing one opens that person;
// someone who is only a name has a small menu instead, with the way to make a card of them. The person chooses everyone here.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Chip, ChipGroup, ErrorNote, Field, Icon, LinkButton, MenuItem, MenuSep, Popover } from "@mini/kit";
import { explain } from "../client";
import { findPeople } from "../core/find";
import { nameKey } from "../core/keys";
import { type Connection, whoIsNamed, WORDS } from "../core/links";
import { type Contact, LIMITS } from "../types";
import { Face } from "./Photo";
import { peopleSaid, shownName, underName } from "./words";
import "./connected.css";

export interface At { x: number; y: number }
export interface ConnectedProps {
  contact: Contact;
  /** This is the person's own card, so "them" is "you". */
  mine: boolean;
  people: Contact[];
  /** Null until they are read, and when they could not be: then nothing is said about them. */
  list: Connection[] | null;
  onOpen: (id: string) => void;
  /** Throws the reason when it is refused. */
  onConnect: (who: { to?: string; name?: string }, word: string) => Promise<void>;
  onDisconnect: (c: Connection) => void;
  /** Puts the card of `id` in the place of a name. */
  onJoin: (c: Connection, id: string) => void;
  /** Makes a card of someone who is only a name. */
  onCard: (c: Connection) => void;
}

/** Chips before "Show all". */
const SIGHT = 10;
/** Rows of the picker: typing narrows them. */
const ROWS = 6;

/** "reports to them" is "reports to you" on the person's own page. */
const sayWord = (word: string, mine: boolean): string => (mine ? word.replace(/ them$/, " you") : word);

/** `picking`: where the picker is open. The page holds it, because its More menu opens it while there is no row yet. */
export function Connected({ picking, onPick, ...p }: ConnectedProps & { picking: At | null; onPick: (at: At | null) => void }) {
  const [all, setAll] = useState(false);
  const [menu, setMenu] = useState<(At & { c: Connection }) | null>(null);
  const kept = useRef<Kept | null>(null);
  const list = p.list ?? [];
  const shown = all ? list : list.slice(0, SIGHT);
  const under = (e: MouseEvent): At => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); return { x: r.left, y: r.bottom + 4 }; };
  const said = (c: Connection) => <span class="pp-linked-said"><bdi>{c.name}</bdi>{c.word && <span>, <bdi>{sayWord(c.word, p.mine)}</bdi></span>}</span>;
  // Someone with exactly this name has a card by now. The person says whether it is them.
  const there = useMemo(() => {
    const id = menu && whoIsNamed(p.people)(menu.c.name, p.contact.id);
    return id ? p.people.find((c) => c.id === id) : undefined;
  }, [menu, p.people]);
  const photos = useMemo(() => new Map(p.people.map((c) => [c.id, c.photo])), [p.people]);
  return (
    <>
      {list.length > 0 && (
        <section class="pp-linked" aria-labelledby="pp-linked-heading">
          <h2 class="pp-label" id="pp-linked-heading">Connected</h2>
          <ChipGroup labelledBy="pp-linked-heading">
            {shown.map((c) => { const { id } = c; return id
              ? <Chip key={c.link.id} size="sm" lead={<Face name={c.name} size={16} photo={photos.get(id)} />} title={`Open ${c.name}`} onClick={() => p.onOpen(id)} removeLabel={`Take off ${c.name}`} onRemove={() => p.onDisconnect(c)}>{said(c)}</Chip>
              : <Chip key={c.link.id} size="sm" haspopup="menu" expanded={menu?.c.link.id === c.link.id} onClick={(e) => setMenu({ ...under(e), c })}>{said(c)}</Chip>; })}
            {list.length > SIGHT && <Chip size="sm" expanded={all} onClick={() => setAll(!all)}>{all ? "Fewer" : `Show all ${list.length}`}</Chip>}
            <Button size="sm" kind="ghost" icon="plus" haspopup="dialog" label="Connect someone else" expanded={!!picking} onClick={(e) => onPick(under(e))}>Add</Button>
          </ChipGroup>
        </section>
      )}
      {menu && (
        <Popover x={menu.x} y={menu.y} width={250} label={menu.c.name} onClose={() => setMenu(null)}>
          {there && <MenuItem icon="user" sub={underName(there) || undefined} onClick={() => { setMenu(null); p.onJoin(menu.c, there.id); }}>Connect with the card of {shownName(there)}</MenuItem>}
          <MenuItem icon="plus" onClick={() => { setMenu(null); p.onCard(menu.c); }}>Add {menu.c.name} as a person</MenuItem>
          <MenuSep />
          <MenuItem icon="x" onClick={() => { setMenu(null); p.onDisconnect(menu.c); }}>Take off</MenuItem>
        </Popover>
      )}
      {picking && (
        <Popover x={picking.x} y={picking.y} width={300} role="dialog" modal label={`Connect someone with ${shownName(p.contact)}`} onClose={() => onPick(null)}>
          <ConnectForm {...p} list={list} kept={kept} onDone={() => onPick(null)} />
        </Popover>
      )}
    </>
  );
}

type Who = { to: string; name: string } | { to?: undefined; name: string };
/** Own words that were typed for someone and not saved when the picker closed, which Escape or a press beside it does at once. They are there again when it opens. */
interface Kept { on: string; who: Who; text: string }

/** Two steps in one place: who it is, then what they are to the person on the page, which can be left out. */
function ConnectForm({ contact, mine, people, list, kept, onConnect, onDone }: ConnectedProps & { list: Connection[]; kept: { current: Kept | null }; onDone: () => void }) {
  const [left] = useState(kept.current?.on === contact.id ? kept.current : null);
  const [query, setQuery] = useState("");
  const [who, setWho] = useState<Who | null>(left?.who ?? null);
  /** `own`: typed, and not one of the words that are offered. */
  const [word, setWord] = useState({ text: left?.text ?? "", own: !!left });
  const keep = (text: string) => { kept.current = who && text.trim() ? { on: contact.id, who, text } : null; };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const others = useMemo(() => people.filter((c) => c.id !== contact.id), [people, contact.id]);
  const typed = query.trim().replace(/\s+/g, " ").slice(0, LIMITS.name);
  const found = useMemo(() => findPeople(others, typed).slice(0, ROWS), [others, typed]);
  const now = useMemo(() => new Map(list.flatMap((c) => (c.id ? [[c.id, c] as const] : []))), [list]);

  // The step that was pressed is gone, so focus goes to the first thing of the next one.
  const step = useRef(false);
  useEffect(() => { if (step.current) root.current?.querySelector<HTMLElement>(who ? "[data-words] button, .btn.primary" : "input")?.focus(); step.current = true; }, [who]);
  const choose = (next: Who) => {
    kept.current = null;
    const had = next.to ? now.get(next.to) : list.find((c) => !c.id && nameKey(c.name) === nameKey(next.name));
    setError(null); setWord({ text: had?.word ?? "", own: !!had?.word && !WORDS.includes(had.word) }); setWho(next);
  };
  const first = () => { const [c] = found; if (c) choose({ to: c.id, name: shownName(c) }); else if (typed) choose({ name: typed }); };
  const save = async () => {
    if (busy || !who) return;
    setBusy(true); setError(null);
    try { await onConnect(who.to ? { to: who.to } : { name: who.name }, word.text.trim()); kept.current = null; onDone(); } catch (e) { setError(explain(e)); setBusy(false); }
  };
  /** Arrows go from the box through the rows and back. */
  const arrows = (e: KeyboardEvent) => {
    if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.isComposing) return;
    const stops = [...(root.current?.querySelectorAll<HTMLElement>("input, .pp-linked-rows button") ?? [])];
    const next = stops[stops.indexOf(document.activeElement as HTMLElement) + (e.key === "ArrowDown" ? 1 : -1)];
    if (next) { e.preventDefault(); next.focus(); }
  };

  if (!who) return (
    // biome-ignore lint/a11y/noStaticElementInteractions: arrows between the box and the rows under it
    <div class="pp-linked-form" ref={root} onKeyDown={arrows}>
      <Field type="search" icon="search" ariaLabel="Search people, or type a name" placeholder="Search people, or type a name" value={query} onInput={setQuery} onEnter={first} autoFocus />
      {/* Enter takes the first one found, and nothing said that there was one. */}
      <span class="sr-only" role="status">{!typed ? "" : found.length ? `${peopleSaid(found.length)} here. Enter chooses ${shownName(found[0] as Contact)}.` : "No one of that name here. You can connect only the name."}</span>
      {(found.length > 0 || typed) && (
        <ul class="pp-linked-rows">
          {found.map((c) => (
            <li key={c.id}><button type="button" onClick={() => choose({ to: c.id, name: shownName(c) })}>
              <Face name={shownName(c)} size={24} photo={c.photo} />
              <span class="pp-row-text"><span class="pp-row-name"><bdi>{shownName(c)}</bdi></span><span class="pp-row-under"><bdi>{now.has(c.id) ? `Connected${now.get(c.id)?.word ? `, ${sayWord(now.get(c.id)?.word ?? "", mine)}` : ""}` : underName(c)}</bdi></span></span>
            </button></li>
          ))}
          {typed && <li><button type="button" onClick={() => choose({ name: typed })}><span class="pp-linked-new" aria-hidden="true"><Icon name="edit" size={14} /></span><span class="pp-row-text"><span class="pp-row-name">Only the name “<bdi>{typed}</bdi>”</span><span class="pp-row-under">Without a card</span></span></button></li>}
        </ul>
      )}
      {!found.length && !typed && <p class="pp-quiet">Type the name of someone to connect.</p>}
    </div>
  );
  const had = who.to ? now.has(who.to) : list.some((c) => !c.id && nameKey(c.name) === nameKey(who.name));
  return (
    <div class="pp-linked-form" ref={root}>
      <p class="pp-linked-ask" id="pp-linked-ask">What is <b><bdi>{who.name}</bdi></b> to {mine ? "you" : <b><bdi>{shownName(contact)}</bdi></b>}?</p>
      <div data-words=""><ChipGroup labelledBy="pp-linked-ask">{WORDS.map((w) => { const on = !word.own && word.text === w; return <Chip key={w} size="sm" pressed={on} onClick={() => { keep(""); setWord({ text: on ? "" : w, own: false }); }}>{w}</Chip>; })}</ChipGroup></div>
      <Field label="Or in your own words" value={word.own ? word.text : ""} onInput={(v) => { keep(v.slice(0, LIMITS.tag)); setWord({ text: v.slice(0, LIMITS.tag), own: true }); }} placeholder="Godparent" onEnter={() => void save()} />
      {error && <ErrorNote error={error} />}
      <div class="pp-linked-acts">
        <LinkButton onClick={() => { keep(""); setWho(null); }}>Choose someone else</LinkButton>
        <Button kind="primary" size="sm" disabled={busy} onClick={() => void save()}>{had ? "Save" : "Connect"}</Button>
      </div>
      <p class="pp-quiet">You can leave this out.</p>
    </div>
  );
}
