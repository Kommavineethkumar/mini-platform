// Add someone: one box for a typed line or a pasted signature, and beside it the card it makes, piece by piece. Every piece
// can be corrected by pressing it. A form does the same for people who like fields.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, formatShortcut, MenuItem, MenuSep, Popover } from "@mini/kit";
import { cleanDraft, emptyDraft } from "../core/clean";
import { dayWords } from "../core/days";
import { planImport, samePairs } from "../core/same";
import { LIST_TEXT, type ListRead, TOO_LONG } from "../core/list";
import { readTyped } from "../core/typed";
import { type Contact, type Draft, LIMITS, type TypedKind } from "../types";
import { choose, fixedDraft, type Fixes, kindsFor, type Piece, piecesOf } from "./typedFix";
import { dayProblem, formOf, type Form, PersonFields, tidyForm, WRONG_ID } from "./PersonFields";
import { FIRST_LINE, FirstWords } from "./First";
import { ListOffer, useList } from "./ListOffer";
import { Face, NewPhoto, type PagePhotoProps } from "./Photo";
import { TypedText } from "./TypedText";
import { explain } from "../client";
import { KIND_WORD, listSaid, shownName } from "./words";

/** What was typed and not kept yet. The app holds it, so looking at someone else on the way loses nothing. */
export interface Adding { text: string; fixes: Fixes; form: Form | null; /** Small already, and kept with the card. */ photo?: string }
export const NOTHING_TYPED: Adding = { text: "", fixes: {}, form: null };
export const hasTyped = (a: Adding): boolean => a.text.trim() !== "" || a.form !== null || !!a.photo;

/** For a text that is no list. */
const ONE_CARD = `This is too long for one person. Only the first ${LIMITS.about.toLocaleString("en-US")} characters go on the card.`;

export function AddSomeone({ adding, onAdding, people, today, tags, onSave, onOpen, onFill, onList, picture, back, note, first }: {
  adding: Adding; onAdding: (a: Adding) => void; people: Contact[]; today: string; tags: string[];
  /** Keeps the card; `from` is where its preview was, so it can travel to its row. Throws the reason when it is refused. */
  onSave: (draft: Draft, from: HTMLElement | null) => Promise<void>;
  onOpen: (id: string) => void;
  onFill: (next: Contact) => Promise<void>;
  /** The text is several people, and the person wants to look them over. */
  onList: (list: ListRead) => void;
  /** `busy`: a picture is being made into a photo. */
  picture: PagePhotoProps & { busy: boolean };
  back?: ComponentChildren;
  /** Something to answer first, above the box. */
  note?: ComponentChildren;
  /** Nobody is here yet: the page says what it is for, and `ways` are the other ways to begin. */
  first?: { ways: ComponentChildren };
}) {
  const { text, fixes, form, photo } = adding;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lit, setLit] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ piece: Piece; x: number; y: number } | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);

  const read = useMemo(() => readTyped(text, today), [text, today]);
  const pieces = useMemo(() => piecesOf(read, fixes), [read, fixes]);
  const draft = useMemo(() => (form ? tidyForm(form) : fixedDraft(read, fixes)), [form, read, fixes]);
  const something = form !== null || pieces.some((p) => p.kind !== "out");
  const list = useList(form ? "" : text, today);
  // One line at a time: what a list says about someone here is told in its own look.
  const here = useHere(something && !list ? draft : null, people, !!photo);

  // Focus goes to what is filled in first, and moves with the switch between the box and the form.
  const byForm = form !== null;
  /** Said at once, before the page is drawn again: a second press then adds nobody twice. */
  const sending = useRef(false);
  useEffect(() => { if (byForm) top.current?.querySelector<HTMLElement>('input:not([type="file"])')?.focus(); else area.current?.focus(); }, [byForm]);

  const save = async () => {
    if (sending.current || busy || picture.busy) return;
    if (!something) { area.current?.focus(); return; }
    setError(null);
    const wrong = form && dayProblem(form);
    if (wrong) { setError(wrong); return; }
    let clean: Draft;
    try { clean = cleanDraft({ ...draft, from: { kind: "typed" } }); } catch (e) { setError(explain(e)); return; }
    sending.current = true;
    setBusy(true);
    try { await onSave(clean, paper.current); } catch (e) { setError(explain(e)); setBusy(false); } finally { sending.current = false; }
  };
  const fill = async () => {
    if (busy || picture.busy || !here?.next) return;
    setError(null);
    setBusy(true);
    try { await onFill(here.next); } catch (e) { setError(explain(e)); setBusy(false); }
  };

  const long = !form && text.length > LIMITS.about ? text.length >= LIST_TEXT ? TOO_LONG : ONE_CARD : "";
  const foot = (
    <div class="pp-add-foot">
        {/* These lines come with their words while the person types, so none of them was read out. */}
        <span class="sr-only" role="status">{[list && listSaid(list), long, here && `${here.name} is here already.${here.next ? " This has something new." : ""}`].filter(Boolean).join(" ")}</span>
        {list && <ListOffer found={list} text={text} today={today} onLook={onList} />}
        {long && <p class="pp-quiet">{long}</p>}
        {here && (
          <div class="pp-here">
            <Face name={here.name} size={24} photo={people.find((c) => c.id === here.id)?.photo} />
            <span class="pp-here-said">{here.next ? <><bdi>{here.name}</bdi> is here already. This has something new.</> : <><bdi>{here.name}</bdi> is here already.</>}</span>
            <Button size="sm" onClick={() => onOpen(here.id)}>Open</Button>
            {here.next && <Button size="sm" kind="primary" onClick={() => void fill()} disabled={busy}>Add to their card</Button>}
          </div>
        )}
        {error && <ErrorNote id={WRONG_ID} error={error} />}
        <div class="pp-add-acts">
          <Button kind={here?.next ? undefined : "primary"} onClick={() => void save()} disabled={!something || busy || picture.busy} title={`Save (${formatShortcut("Mod+Enter")})`}>{busy ? "Saving…" : here ? "Save as someone else" : "Save"}</Button>
          {form
            ? <Button kind="ghost" onClick={() => onAdding({ ...adding, form: null })}>Type a line instead</Button>
            : <Button kind="ghost" onClick={() => onAdding({ ...adding, form: formOf(something ? draft : emptyDraft()) })}>Fill in a form instead</Button>}
          {first && !something && first.ways}
        </div>
      </div>
  );

  const name = something ? shownName(draft) : "";
  const face = <NewPhoto name={name === shownName(emptyDraft()) ? "" : name} photo={photo} over={picture.over} onFiles={picture.onFiles} onRemove={picture.onRemove} />;

  return (
    <div class="pp-page pp-add" ref={top}>
      {first ? <FirstWords /> : <header class="pp-page-head">{back}<h1>Add someone</h1></header>}
      {note}
      {form
        ? <><div class="pp-add-face">{face}{!photo && <span class="pp-quiet">Press the circle to add a photo.</span>}</div><PersonFields form={form} onForm={(f) => onAdding({ ...adding, form: f })} tags={tags} onSave={() => void save()} withAbout refused={!!error} /></>
        : (
          <div class="pp-add-both">
            <TypedText boxRef={area} value={text} pieces={pieces} lit={lit} maxLength={LIST_TEXT} onSave={() => void save()}
              onInput={(v) => { setError(null); onAdding({ ...adding, text: v, fixes: v.trim() ? fixes : {} }); }}
              label="Type what you know, or paste an email signature" placeholder={first ? FIRST_LINE : `Asha Rao, asha@example.com, ${dayWords({ month: 5, day: 4 })}`} hint="Put a comma or a new line between things. It becomes a card when you save." />
            <div class="pp-add-card">
              <div class="pp-paper" ref={paper} data-empty={something ? undefined : ""}>
                {something
                  ? <CardPieces draft={draft} pieces={pieces} face={face} onLit={setLit} onMenu={(piece, el) => { const r = el.getBoundingClientRect(); setMenu({ piece, x: r.left, y: r.bottom + 4 }); }} open={menu?.piece.key ?? null} />
                  : <BlankCard face={face} />}
              </div>
              {(something || !photo) && <p class="pp-quiet">{!something ? "Press the circle to add a photo." : photo ? "Press a line that was read wrong." : "Press a line that was read wrong, or the circle to add a photo."}</p>}
            </div>
            {foot}
          </div>
        )}
      {form && foot}
      {menu && (
        <Popover x={menu.x} y={menu.y} width={200} label={`What “${menu.piece.text}” is`} onClose={() => { setMenu(null); setLit(null); }}>
          {kindsFor(menu.piece).map((k) => (
            <MenuItem key={k} check={menu.piece.kind === k} onClick={() => { onAdding({ ...adding, fixes: choose(pieces, menu.piece, k, fixes) }); setMenu(null); }}>{k === "about" ? "Something about them" : KIND_WORD[k]}</MenuItem>
          ))}
          <MenuSep />
          <MenuItem check={menu.piece.kind === "out"} onClick={() => { onAdding({ ...adding, fixes: choose(pieces, menu.piece, "out", fixes) }); setMenu(null); }}>Leave out</MenuItem>
        </Popover>
      )}
    </div>
  );
}

const ORDER: TypedKind[] = ["nickname", "role", "company", "phone", "email", "birthday", "address", "link", "tag", "about"];

function CardPieces({ draft, pieces, face, open, onLit, onMenu }: { draft: Draft; pieces: Piece[]; face: ComponentChildren; open: string | null; onLit: (key: string | null) => void; onMenu: (piece: Piece, el: HTMLElement) => void }) {
  const press = (p: Piece, cls: string, inside: ComponentChildren, said: string) => (
    <button type="button" class={cls} aria-haspopup="menu" aria-expanded={open === p.key} aria-label={`${said}. Change what this is`} data-out={p.kind === "out" ? "" : undefined}
      onClick={(e) => onMenu(p, e.currentTarget)} onMouseEnter={() => onLit(p.key)} onMouseLeave={() => { if (!open) onLit(null); }} onFocus={() => onLit(p.key)} onBlur={() => { if (!open) onLit(null); }}>{inside}</button>
  );
  const named = pieces.find((p) => p.kind === "name");
  const rows = pieces.filter((p) => p.kind !== "name" && p.kind !== "out").sort((a, b) => ORDER.indexOf(a.kind as TypedKind) - ORDER.indexOf(b.kind as TypedKind) || a.from - b.from);
  const out = pieces.filter((p) => p.kind === "out");
  return (
    <>
      <div class="pp-paper-top">
        {face}
        {named
          ? press(named, "pp-piece pp-piece-name", <bdi>{draft.name || named.text}</bdi>, `Name: ${named.text}`)
          : <span class="pp-piece-none">No name yet</span>}
      </div>
      <ul class="pp-pieces">
        {rows.map((p) => (
          <li key={`${p.key}-${p.from}`}>{press(p, "pp-piece", <><span class="pp-label">{KIND_WORD[p.kind as TypedKind]}</span><bdi class="pp-value">{p.kind === "birthday" && draft.birthday ? dayWords(draft.birthday) : p.text}</bdi></>, `${KIND_WORD[p.kind as TypedKind]}: ${p.text}`)}</li>
        ))}
        {out.map((p) => <li key={`out-${p.key}-${p.from}`}>{press(p, "pp-piece", <><span class="pp-label">Left out</span><bdi class="pp-value">{p.text}</bdi></>, `Left out: ${p.text}`)}</li>)}
      </ul>
    </>
  );
}

/** The card before anything is typed: its shape, so the page does not jump when the first word turns into a name. */
function BlankCard({ face }: { face: ComponentChildren }) {
  return (
    <div class="pp-blank">
      <div class="pp-paper-top">{face}<span class="pp-blank-line" data-w="name" /></div>
      <span class="pp-blank-line" data-w="a" /><span class="pp-blank-line" data-w="b" />
      <span class="sr-only">The card builds up here as you type.</span>
    </div>
  );
}

/** Someone here already whom this looks like. Asked a moment after the last key, since it looks through everyone. `photo`: there is one to give them. */
function useHere(draft: Draft | null, people: Contact[], photo: boolean): { id: string; name: string; next?: Contact } | null {
  const [found, setFound] = useState<{ id: string; name: string; next?: Contact } | null>(null);
  const key = draft ? JSON.stringify([draft.name, draft.company, draft.role, draft.emails, draft.phones, draft.birthday, draft.about, draft.links, draft.addresses, draft.tags, draft.zone]) : "";
  useEffect(() => {
    if (!draft) { setFound(null); return; }
    const t = window.setTimeout(() => {
      const plan = planImport([draft], people);
      const fill = plan.fill[0];
      if (fill) { setFound({ id: fill.id, name: fill.name || shownName(fill.next), next: fill.next }); return; }
      if (!plan.same) { setFound(null); return; }
      // Nothing new in it: find which card says it all already.
      const probe: Contact = { ...draft, id: "c_typed", createdAt: 0, updatedAt: 0 };
      const pair = samePairs([...people, probe], []).find((p) => p.a === probe.id || p.b === probe.id);
      const who = pair && people.find((c) => c.id === (pair.a === probe.id ? pair.b : pair.a));
      setFound(who ? { id: who.id, name: shownName(who), ...(photo && !who.photo ? { next: who } : {}) } : null);
    }, 180);
    return () => window.clearTimeout(t);
  }, [key, people, photo]);
  return draft ? found : null;
}
