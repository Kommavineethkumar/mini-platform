// One person: who they are, how to reach them, the days that matter, and the person's own words about them.
// A press on a detail copies it. Edit puts the fields in the same place; there is no second screen for it.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Chip, ChipGroup, ErrorNote, formatShortcut, Icon, IconButton, LinkButton, MenuItem, MenuSep, Pill, Popover, useSettle, SETTLE_SM } from "@mini/kit";
import { cleanDraft } from "../core/clean";
import { coming, dayWords } from "../core/days";
import { explain, isConflict } from "../client";
import { type Contact, type Detail, type Draft, LIMITS } from "../types";
import { IsThisYou } from "./CardCode";
import { type At, Connected, type ConnectedProps } from "./Connected";
import { copyText } from "@mini/kit/src/copyText";
import { dialled, mailLink, safeLink } from "./device";
import { howSoon } from "./days";
import { dayProblem, type Form, formOf, formOfCard, PersonFields, tidyForm, WRONG_ID } from "./PersonFields";
import { hasNamesake } from "../core/beside";
import { KeepInTouchSection, type KeepInTouchProps } from "./KeepInTouchSection";
import { Face, PagePhoto, type PagePhotoProps, PhotoRows } from "./Photo";
import { StarMark } from "./PeopleList";
import { TheirTime } from "./TheirTime";
import { TogetherSection } from "./TogetherSection";
import { type AtCompany, WorkLine } from "./WorkLine";
import { cardText, firstWord, knownTags, shownName } from "./words";

export interface PersonPageProps {
  contact: Contact;
  today: string;
  tags: string[];
  /** What is being changed and not saved yet; the app holds it, so looking at someone else loses nothing. */
  form: Form | null;
  onForm: (f: Form | null) => void;
  /** Saves the card that was made of `from`. `anyway`: when that is not the newest any more, what was changed goes on the newer one. Throws the reason when it is refused. `said` is the toast. */
  onSave: (next: Draft & { id: string }, said: string, from: Contact, anyway?: boolean) => Promise<void>;
  /** Reads the cards again: this one changed somewhere else. */
  onReload: () => Promise<void>;
  onRemove: () => void;
  onSaveFile: () => void;
  photo: PagePhotoProps;
  /** A message with what can be done about it, for what is done in another app. */
  onSay: KeepInTouchProps["onSay"];
  /** This is the person's own card. `onMine` puts the mark on or takes it off. */
  mine: boolean;
  onMine: () => void;
  onShowCode: () => void;
  /** The person was asked which card is theirs: the page asks if it is this one. */
  onYes?: () => void;
  /** What was written about them could not be kept, and its box is gone. */
  onLost: (name: string, text: string) => void;
  /** Who they are connected to, and what can be done about it. */
  connected: Omit<ConnectedProps, "contact" | "mine">;
  /** Everyone from their company, when there is more than one. */
  company?: AtCompany;
  back?: ComponentChildren;
}

const without = ({ createdAt: _c, updatedAt: _u, ...rest }: Contact): Draft & { id: string } => rest;

export function PersonPage(p: PersonPageProps) {
  const { contact: c, today, form, onForm, onSave, back } = p;
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [picking, setPicking] = useState<At | null>(null);
  const page = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLInputElement>(null);
  const editing = form !== null;
  useSettle(page, `${c.id}${editing}`, SETTLE_SM);
  // Edit hands focus to the first field, and Save or Cancel back to the button it came from.
  const was = useRef(editing);
  useEffect(() => {
    if (was.current === editing) return;
    was.current = editing;
    page.current?.querySelector<HTMLElement>(editing ? ".pp-fields input" : "[data-edit] button, button[data-edit]")?.focus();
  }, [editing]);

  /** One small change of the card as it is now. */
  const change = async (part: Partial<Draft>, said: string) => {
    setError(null);
    const next = { ...without(c), ...part };
    for (const k of Object.keys(part) as (keyof Draft)[]) if (next[k] === undefined) delete next[k];
    try { await onSave(next, said, c); } catch (e) { setError(isConflict(e) ? "This card changed somewhere else, so that was not saved. Here is how it is now; try again." : explain(e)); if (isConflict(e)) await p.onReload(); }
  };
  const name = shownName(c);
  /** In one press what is otherwise a press for each line, to pass on to somebody. */
  const copyAll = async () => {
    if (await copyText(cardText(c))) p.onSay(`Copied the details of ${name}`, { sub: "Your tags, and what you wrote about them, are left out." });
    else p.onSay("Mini could not copy that from here.", { kind: "danger" });
  };

  if (form) return <div class="pp-page" ref={page}><EditPerson {...p} form={form} /></div>;
  return (
    <div class="pp-page" ref={page}>
      <header class="pp-page-head">
        {back}
        <span class="pp-grow" />
        <button type="button" class="ib mini-ib" aria-pressed={!!c.starred} aria-label={c.starred ? "Starred. Take the star off" : "Star, to keep at the top"} title={c.starred ? "Take the star off" : "Keep at the top of the list"}
          onClick={() => void change({ starred: c.starred ? undefined : true }, c.starred ? "Star taken off" : "Kept at the top")}><StarMark on={!!c.starred} /></button>
        <span data-edit=""><Button icon="edit" onClick={() => onForm(formOfCard(c))}>Edit</Button></span>
        <IconButton icon="more" label="More" haspopup="menu" expanded={!!menu} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.right - 220, y: r.bottom + 4 }); }} />
      </header>
      <div class="pp-who">
        <PagePhoto key={c.id} {...p.photo} contact={c} name={name} file={picture} />
        <div class="pp-who-text">
          <h1><bdi>{name}</bdi>{c.nickname && c.nickname !== name && <> <bdi class="pp-who-nick">{c.nickname}</bdi></>}{p.mine && <> <span class="pp-you"><Pill>You</Pill></span></>}</h1>
          <WorkLine contact={c} company={p.company} />
          {c.zone && !p.mine && <TheirTime zone={c.zone} />}
        </div>
      </div>
      {error && <ErrorNote error={error} />}
      {p.onYes && <IsThisYou onYes={p.onYes} />}
      <TagRow tags={c.tags} all={p.tags} onTags={(tags, said) => change({ tags }, said)} />
      <Details contact={c} today={today} onAdd={() => onForm(formOfCard(c))} />
      <Connected {...p.connected} contact={c} mine={p.mine} picking={picking} onPick={setPicking} />
      <About key={c.id} contact={c} onSave={onSave} onError={setError} onReload={p.onReload} onLost={p.onLost} />
      {!p.mine && <KeepInTouchSection contact={c} namesake={hasNamesake(c, p.connected.people)} today={today} onSay={p.onSay} />}
      <TogetherSection contact={c} />
      {menu && (
        <Popover x={menu.x} y={menu.y} width={220} label={`More for ${name}`} onClose={() => setMenu(null)}>
          {p.connected.list?.length === 0 && <MenuItem icon="users" onClick={() => { setMenu(null); setPicking(menu); }}>Connect someone…</MenuItem>}
          <PhotoRows has={!!c.photo} choose={() => { setMenu(null); picture.current?.click(); }} onRemove={() => { setMenu(null); p.photo.onRemove(); }} />
          <MenuItem icon="copy" onClick={() => { setMenu(null); void copyAll(); }}>Copy all details</MenuItem>
          <MenuItem icon="qr" onClick={() => { setMenu(null); p.onShowCode(); }}>Show as a QR code…</MenuItem>
          <MenuItem icon="download" onClick={() => { setMenu(null); p.onSaveFile(); }}>Save as a file…</MenuItem>
          <MenuItem icon="user" check={p.mine} onClick={() => { setMenu(null); p.onMine(); }}>This is me</MenuItem>
          <MenuSep />
          <MenuItem icon="trash" danger onClick={() => { setMenu(null); p.onRemove(); }}>Remove from People</MenuItem>
        </Popover>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- details
function Details({ contact: c, today, onAdd }: { contact: Contact; today: string; onAdd: () => void }) {
  /** Asked one day at a time: two days can have one name. */
  const how = (one: Partial<Contact>) => { const [x] = coming([{ ...c, birthday: undefined, dates: [], ...one }], today, 366); return x ? (x.kind === "birthday" && x.label !== "Birthday" ? `${x.label} ${howSoon(x.inDays)}` : howSoon(x.inDays)) : ""; };
  const rows = c.phones.length + c.emails.length + c.addresses.length + c.links.length;
  const days = (c.birthday ? 1 : 0) + c.dates.length;
  if (!rows && !days) return <p class="pp-quiet pp-none">No phone, email or birthday yet. <LinkButton size="inline" onClick={onAdd}>Add one</LinkButton></p>;
  return (
    <>
      {rows > 0 && (
        <section class="pp-card" aria-label="How to reach them">
          <ul class="pp-facts">
            {c.phones.map((d, i) => <CopyRow key={`p${i}`} label="Phone" sub={d.label} value={d.value} num links={phoneLinks(d)} />)}
            {c.emails.map((d, i) => <CopyRow key={`e${i}`} label="Email" sub={d.label} value={d.value} links={[{ icon: "mail", does: "Write to", href: mailLink(d.value) }]} />)}
            {c.addresses.map((d, i) => <CopyRow key={`a${i}`} label="Address" sub={d.label} value={d.value} />)}
            {c.links.map((d, i) => <CopyRow key={`l${i}`} label="Link" sub={d.label} value={d.value} links={[{ icon: "popout", does: "Open", href: safeLink(d.value) }]} />)}
          </ul>
        </section>
      )}
      {days > 0 && (
        <section class="pp-card" aria-label="Days to remember">
          <dl class="pp-days">
            {c.birthday && <div><dt class="pp-label">Birthday</dt><dd><span>{dayWords(c.birthday)}</span><span class="pp-soon">{how({ birthday: c.birthday })}</span></dd></div>}
            {c.dates.map((d, i) => <div key={i}><dt class="pp-label"><bdi>{d.label}</bdi></dt><dd><span>{dayWords(d)}</span><span class="pp-soon">{how({ dates: [d] })}</span></dd></div>)}
          </dl>
        </section>
      )}
    </>
  );
}

interface RowLink { icon: "mail" | "phone" | "chat" | "popout"; /** "Call", before the value. */ does: string; href: string | null }

/** Call and text, handed to the device's own phone and messages apps, which ask before they do anything. A fax takes neither. */
function phoneLinks(d: Detail): RowLink[] {
  const to = /\bfax\b/i.test(d.label ?? "") ? null : dialled(d.value);
  return to ? [{ icon: "chat", does: "Text", href: `sms:${to}` }, { icon: "phone", does: "Call", href: `tel:${to}` }] : [];
}

/** One way to reach them. The whole row copies it and says so in its own place; the links beside it open it. */
function CopyRow({ label, sub, value, links = [], num }: { label: string; sub?: string; value: string; links?: RowLink[]; num?: boolean }) {
  const [said, setSaid] = useState<"" | "Copied" | "Not copied">("");
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    const ok = await copyText(value);
    setSaid(ok ? "Copied" : "Not copied");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setSaid(""), 1600);
  };
  return (
    <li>
      <button type="button" class="pp-fact" onClick={() => void copy()} aria-label={`Copy ${label.toLowerCase()}${sub ? `, ${sub}` : ""}: ${value}`}>
        <span class="pp-label">{label}{sub && <> <span class="pp-label-sub"><bdi>{sub}</bdi></span></>}</span>
        <bdi class={`pp-value${num ? " num" : ""}`}>{value}</bdi>
        <span class="pp-copy" data-said={said ? "" : undefined} aria-hidden="true">{said ? <>{said === "Copied" && <Icon name="check" size={14} />}{said}</> : <Icon name="copy" size={14} />}</span>
      </button>
      {links.map((l) => l.href && <a key={l.does} class="ib mini-ib" href={l.href} target="_blank" rel="noopener noreferrer" aria-label={`${l.does} ${value}`} title={`${l.does} ${value}`}><Icon name={l.icon} size={16} /></a>)}
      <span class="sr-only" role="status">{said}</span>
    </li>
  );
}

// ---------------------------------------------------------------- about and tags
const ABOUT_CHANGED = "This card changed somewhere else, so what you wrote is not saved yet. It is still in the box: go in and out of it to save.";
/** The person's own words, written where they are read. Kept when they leave the box, with Undo in the toast. */
function About({ contact: c, onSave, onError, onReload, onLost }: { contact: Contact; onSave: PersonPageProps["onSave"]; onError: (e: string | null) => void; onReload: () => Promise<void>; onLost: PersonPageProps["onLost"] }) {
  const [text, setText] = useState(c.about ?? "");
  const now = useRef({ text, c, onSave });
  const kept = useRef(c.about ?? "");
  /** What stood there when they began to write. */
  const over = useRef(c.about ?? "");
  // Undo, or a change from elsewhere, shows here unless something is being written.
  if ((c.about ?? "") !== kept.current) { if (text === kept.current) setText(c.about ?? ""); kept.current = c.about ?? ""; }
  if (text === (c.about ?? "")) over.current = text;
  now.current = { text, c, onSave };
  /** What is on its way to be kept: leaving the box and leaving the person come one after the other and save once. */
  const sent = useRef<string | null>(null);
  const keep = async (gone?: true) => {
    const { text, c, onSave } = now.current, next = text.trim();
    if (next === (c.about ?? "").trim() || next === sent.current) return;
    // Written about somewhere else meanwhile: said once, and leaving the box again saves it.
    if ((c.about ?? "") !== over.current) { over.current = c.about ?? ""; if (gone) onLost(shownName(c), next); else onError(ABOUT_CHANGED); return; }
    sent.current = next;
    const { about: _a, ...rest } = without(c);
    try { onError(null); await onSave({ ...rest, ...(next ? { about: next } : {}) }, next ? "Saved what you wrote" : "Cleared what you wrote", c); over.current = next; }
    catch (e) {
      if (gone) { onLost(shownName(c), next); return; }
      onError(isConflict(e) ? ABOUT_CHANGED : explain(e));
      if (isConflict(e)) await onReload();
    }
    finally { sent.current = null; }
  };
  const flush = useRef(keep);
  flush.current = keep;
  // Someone else was opened, or the pane was closed, while the caret was still in the box.
  useEffect(() => () => { void flush.current(true); }, []);
  // An empty box is as tall as its hint, which wraps when the name is long.
  const hint = `What you want to remember about ${firstWord(shownName(c))}`;
  return (
    <section class="pp-about">
      <h2 class="pp-h2">About</h2>
      <div class="pp-grow-text" data-text={text || hint}>
        <textarea dir="auto" aria-label={`About ${shownName(c)}`} value={text} maxLength={LIMITS.about} placeholder={hint} rows={1}
          onInput={(e) => setText(e.currentTarget.value)} onBlur={() => void keep()} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); e.currentTarget.blur(); } }} />
      </div>
    </section>
  );
}

function TagRow({ tags, all, onTags }: { tags: string[]; all: string[]; onTags: (tags: string[], said: string) => Promise<void> }) {
  const [adding, setAdding] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const row = useRef<HTMLDivElement>(null);
  // Enter takes the box away, and a box taken away is also left: the tag goes on once.
  const open = useRef(false);
  useEffect(() => { open.current = adding; if (adding) box.current?.focus(); }, [adding]);
  const done = (focus: boolean) => { open.current = false; setAdding(false); if (focus) requestAnimationFrame(() => row.current?.querySelector<HTMLElement>("[data-add] button")?.focus()); };
  const add = (raw: string, focus: boolean) => {
    if (!open.current) return;
    done(focus);
    // Commas between them, as in the form. One that is in use elsewhere is taken as it is written there.
    const typed = raw.split(/[,;\n]/).map((t) => t.trim().replace(/^#+/, "").trim().slice(0, LIMITS.tag)).filter(Boolean);
    const next = knownTags([...tags, ...typed], [...tags, ...all]).filter((t, i, list) => list.findIndex((x) => x.toLocaleLowerCase() === t.toLocaleLowerCase()) === i).slice(0, LIMITS.tags), more = next.slice(tags.length);
    if (more.length) void onTags(next, `Tagged ${more.map((t) => `“${t}”`).join(", ").replace(/, ([^,]*)$/, " and $1")}`);
  };
  const rest = all.filter((t) => !tags.includes(t));
  return (
    <div class="pp-tags" ref={row}>
      <ChipGroup label="Tags">
        {tags.map((t) => <Chip key={t} size="sm" removeLabel={`Take off the tag ${t}`} onRemove={() => void onTags(tags.filter((x) => x !== t), `Took off “${t}”`)}><bdi>{t}</bdi></Chip>)}
        {adding ? <>
          <input ref={box} class="inp pp-tag-in" list="pp-tags-known" aria-label="New tag" placeholder="family, choir" maxLength={LIMITS.tag * 4}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); add(e.currentTarget.value, true); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(true); } }}
            onBlur={(e) => add(e.currentTarget.value, false)} />
          <datalist id="pp-tags-known">{rest.map((t) => <option key={t} value={t} />)}</datalist>
        </> : tags.length < LIMITS.tags && <span data-add=""><Button size="sm" kind="ghost" icon="plus" onClick={() => setAdding(true)}>{tags.length ? "Tag" : "Add a tag"}</Button></span>}
      </ChipGroup>
    </div>
  );
}

// ---------------------------------------------------------------- edit
function EditPerson({ contact: c, form, onForm, onSave, onReload, tags, back }: PersonPageProps & { form: Form }) {
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const keep = useRef<HTMLSpanElement>(null);
  const start = form.start ?? c;
  const dirty = JSON.stringify(tidyForm(form)) !== JSON.stringify(tidyForm(formOf(start)));
  /** Said at once, before the button says "Saving…": a second press saves nothing twice. */
  const sending = useRef(false);
  const save = async (anyway?: boolean) => {
    if (sending.current) return;
    setError(null); setAsking(false);
    const wrong = dayProblem(form);
    if (wrong) { setError(wrong); return; }
    let clean: Draft;
    try { clean = cleanDraft(tidyForm(form)); } catch (e) { setError(explain(e)); return; }
    if (!dirty && !anyway) { onForm(null); return; }
    sending.current = true;
    setBusy(true);
    try { await onSave({ ...clean, id: c.id }, `Saved ${shownName(clean)}`, start, anyway); onForm(null); }
    catch (e) { if (isConflict(e)) setConflict(true); else setError(explain(e)); }
    finally { sending.current = false; setBusy(false); }
  };
  // "Save what you changed?" goes with its own Save: when that is refused, the keyboard goes to the Save that stays.
  const foot = useRef<HTMLDivElement>(null);
  useEffect(() => { if (error && !busy && document.activeElement === document.body) foot.current?.querySelector<HTMLElement>("button")?.focus(); }, [error, busy, asking]);
  const leave = () => { if (dirty) { setAsking(true); requestAnimationFrame(() => keep.current?.querySelector("button")?.focus()); } else onForm(null); };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape leaves the fields, from any of them
    <div class="pp-edit" onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); if (asking) onFormFocus(e.currentTarget, () => setAsking(false)); else leave(); } }}>
      <header class="pp-page-head">{back}<Face name={shownName(c)} size={28} photo={c.photo} /><h1 class="pp-edit-title"><bdi>{shownName(c)}</bdi></h1></header>
      <PersonFields form={form} onForm={onForm} tags={tags} onSave={() => void save()} refused={!!error} />
      <div class="pp-edit-foot" ref={foot}>
        {error && <ErrorNote id={WRONG_ID} error={error} />}
        {conflict ? (
          <div class="pp-ask" role="alert">
            <p>This card changed somewhere else after you opened it. What you typed is still here.</p>
            <Button kind="primary" onClick={() => { setConflict(false); void save(true); }}>Save mine</Button>
            <Button onClick={() => { setConflict(false); void onReload().then(() => onForm(null)); }}>See the newer card</Button>
          </div>
        ) : asking ? (
          <div class="pp-ask" role="alert">
            <p>Save what you changed?</p>
            <span ref={keep}><Button kind="primary" onClick={() => void save()}>Save</Button></span>
            <Button onClick={() => onForm(null)}>Leave it out</Button>
            <Button kind="ghost" onClick={() => setAsking(false)}>Go on editing</Button>
          </div>
        ) : (
          <div class="pp-add-acts">
            <Button kind="primary" onClick={() => void save()} disabled={busy} title={`Save (${formatShortcut("Mod+Enter")})`}>{busy ? "Saving…" : "Save"}</Button>
            <Button kind="ghost" onClick={leave}>Cancel</Button>
          </div>
        )}
      </div>
    </div>
  );
}
function onFormFocus(root: HTMLElement, then: () => void) { then(); root.querySelector<HTMLElement>(".pp-fields input")?.focus(); }
