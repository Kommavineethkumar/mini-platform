// One person: who they are, how to reach them, the days that matter, when to talk again, and the person's own words about
// them. A press on a detail copies it. Edit puts the fields in the same place; there is no second screen for it.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Avatar, Button, Chip, ChipGroup, ErrorNote, formatShortcut, Icon, IconButton, LinkButton, MenuItem, MenuSep, Pill, Popover, useSettle, SETTLE_SM } from "@mini/kit";
import { cleanDraft } from "../core/clean";
import { coming, dayWords } from "../core/days";
import { explain, isConflict } from "../client";
import { LIMITS, type Contact, type Draft, type KeepUp } from "../types";
import { IsThisYou } from "./CardCode";
import { copyText, mailLink, safeLink } from "./device";
import { daysBetween, dayOf, everyWords, howSoon, keepUpFrom, TALK_CHOICES } from "./days";
import { dayProblem, type Form, formOf, PersonFields, tidyForm } from "./PersonFields";
import { StarMark } from "./PeopleList";
import { TogetherSection } from "./TogetherSection";
import { firstWord, shownName } from "./words";

export interface PersonPageProps {
  contact: Contact;
  today: string;
  tags: string[];
  /** What is being changed and not saved yet; the app holds it, so looking at someone else loses nothing. */
  form: Form | null;
  onForm: (f: Form | null) => void;
  /** Saves the card over the one last seen. `anyway` saves over a newer one. Throws the reason when it is refused. `said` is the toast. */
  onSave: (next: Draft & { id: string }, said: string, anyway?: boolean) => Promise<void>;
  /** Reads the cards again: this one changed somewhere else. */
  onReload: () => Promise<void>;
  onRemove: () => void;
  onTalked: () => Promise<void>;
  onSaveFile: () => void;
  /** This is the person's own card. `onMine` puts the mark on or takes it off. */
  mine: boolean;
  onMine: () => void;
  onShowCode: () => void;
  /** The person was asked which card is theirs: the page asks if it is this one. */
  onYes?: () => void;
  /** What was written about them could not be kept, and its box is gone. */
  onLost: (name: string, text: string) => void;
  back?: ComponentChildren;
}

const without = ({ createdAt: _c, updatedAt: _u, ...rest }: Contact): Draft & { id: string } => rest;

export function PersonPage(p: PersonPageProps) {
  const { contact: c, today, form, onForm, onSave, back } = p;
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const page = useRef<HTMLDivElement>(null);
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
    try { await onSave(next, said); } catch (e) { setError(isConflict(e) ? "This card changed somewhere else, so that was not saved. Here is how it is now; try again." : explain(e)); if (isConflict(e)) await p.onReload(); }
  };
  const name = shownName(c);
  const work = [c.role, c.company].filter((s) => s && s !== name).join(", ");

  if (form) return <div class="pp-page" ref={page}><EditPerson {...p} form={form} /></div>;
  return (
    <div class="pp-page" ref={page}>
      <header class="pp-page-head">
        {back}
        <span class="pp-grow" />
        <button type="button" class="ib mini-ib" aria-pressed={!!c.starred} aria-label={c.starred ? "Starred. Take the star off" : "Star, to keep at the top"} title={c.starred ? "Take the star off" : "Keep at the top of the list"}
          onClick={() => void change({ starred: c.starred ? undefined : true }, c.starred ? "Star taken off" : "Kept at the top")}><StarMark on={!!c.starred} /></button>
        <span data-edit=""><Button icon="edit" onClick={() => onForm(formOf(c))}>Edit</Button></span>
        <IconButton icon="more" label="More" haspopup="menu" expanded={!!menu} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.right - 220, y: r.bottom + 4 }); }} />
      </header>
      <div class="pp-who">
        <Avatar name={name} size={72} />
        <div class="pp-who-text">
          <h1><bdi>{name}</bdi>{c.nickname && c.nickname !== name && <> <bdi class="pp-who-nick">{c.nickname}</bdi></>}{p.mine && <> <span class="pp-you"><Pill>You</Pill></span></>}</h1>
          {work && <p><bdi>{work}</bdi></p>}
        </div>
      </div>
      {error && <ErrorNote error={error} />}
      {p.onYes && <IsThisYou onYes={p.onYes} />}
      <TagRow tags={c.tags} all={p.tags} onTags={(tags, said) => change({ tags }, said)} />
      {!p.mine && <TalkAgain contact={c} today={today} onChange={(keepUp, said) => void change({ keepUp }, said)} onTalked={p.onTalked} />}
      <Details contact={c} today={today} onAdd={() => onForm(formOf(c))} />
      <About key={c.id} contact={c} onSave={onSave} onError={setError} onReload={p.onReload} onLost={p.onLost} />
      <TogetherSection contact={c} />
      {menu && (
        <Popover x={menu.x} y={menu.y} width={220} label={`More for ${name}`} onClose={() => setMenu(null)}>
          <MenuItem icon="qr" onClick={() => { setMenu(null); p.onShowCode(); }}>Show as a code…</MenuItem>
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
  const soon = coming([c], today, 366);
  const how = (kind: "birthday" | "date", label?: string) => { const x = soon.find((s) => s.kind === kind && (kind === "birthday" || s.label === label)); return x ? (kind === "birthday" && x.label !== "Birthday" ? `${x.label} ${howSoon(x.inDays)}` : howSoon(x.inDays)) : ""; };
  const rows = c.phones.length + c.emails.length + c.addresses.length + c.links.length;
  const days = (c.birthday ? 1 : 0) + c.dates.length;
  if (!rows && !days) return <p class="pp-quiet pp-none">No phone, email or birthday yet. <LinkButton size="inline" onClick={onAdd}>Add one</LinkButton></p>;
  return (
    <>
      {rows > 0 && (
        <section class="pp-card" aria-label="How to reach them">
          <ul class="pp-facts">
            {c.phones.map((d, i) => <CopyRow key={`p${i}`} label="Phone" sub={d.label} value={d.value} num />)}
            {c.emails.map((d, i) => <CopyRow key={`e${i}`} label="Email" sub={d.label} value={d.value} href={mailLink(d.value)} open="Write to" />)}
            {c.addresses.map((d, i) => <CopyRow key={`a${i}`} label="Address" sub={d.label} value={d.value} />)}
            {c.links.map((d, i) => <CopyRow key={`l${i}`} label="Link" sub={d.label} value={d.value} href={safeLink(d.value)} open="Open" />)}
          </ul>
        </section>
      )}
      {days > 0 && (
        <section class="pp-card" aria-label="Days to remember">
          <dl class="pp-days">
            {c.birthday && <div><dt class="pp-label">Birthday</dt><dd><span>{dayWords(c.birthday)}</span><span class="pp-soon">{how("birthday")}</span></dd></div>}
            {c.dates.map((d, i) => <div key={i}><dt class="pp-label"><bdi>{d.label}</bdi></dt><dd><span>{dayWords(d)}</span><span class="pp-soon">{how("date", d.label)}</span></dd></div>)}
          </dl>
        </section>
      )}
    </>
  );
}

/** One way to reach them. The whole row copies it and says so in its own place; a link beside it opens it. */
function CopyRow({ label, sub, value, href, open, num }: { label: string; sub?: string; value: string; href?: string | null; open?: string; num?: boolean }) {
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
        <span class="pp-copy" data-said={said ? "" : undefined} aria-hidden="true">{said ? <>{said === "Copied" && <Icon name="check" size={13} />}{said}</> : <Icon name="copy" size={13} />}</span>
      </button>
      {href && <a class="ib mini-ib" href={href} target="_blank" rel="noopener noreferrer" aria-label={`${open} ${value}`} title={`${open} ${value}`}><Icon name={open === "Write to" ? "mail" : "popout"} size={15} /></a>}
      <span class="sr-only" role="status">{said}</span>
    </li>
  );
}

// ---------------------------------------------------------------- talk again
function TalkAgain({ contact: c, today, onChange, onTalked }: { contact: Contact; today: string; onChange: (k: KeepUp | undefined, said: string) => void; onTalked: () => Promise<void> }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const k = c.keepUp;
  const row = useRef<HTMLElement>(null);
  const openMenu = (e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 4 }); };
  const pick = (next: KeepUp) => { setMenu(null); setPicking(false); onChange(next, `Talk again by ${dayOf(next.by, today)}`); };
  const talked = async () => { if (busy) return; setBusy(true); try { await onTalked(); } finally { setBusy(false); } };
  const late = k ? daysBetween(k.by, today) : 0;
  const under = k && [k.everyDays ? everyWords(k.everyDays) : "", k.lastTalked ? `Last talked ${k.lastTalked === today ? "today" : dayOf(k.lastTalked, today)}` : ""].filter(Boolean).join(". ");
  return (
    <section class="pp-talk" ref={row} aria-label="Talk again" data-set={k ? "" : undefined}>
      <span class="pp-talk-mark" aria-hidden="true"><Icon name="chat" size={15} /></span>
      <div class="pp-talk-text">
        {k ? <span class="pp-talk-by">{late > 0 ? `You wanted to talk by ${dayOf(k.by, today)}` : late === 0 ? "Talk again today" : `Talk again by ${dayOf(k.by, today)}`}</span> : <span class="pp-talk-off">No day set to talk again</span>}
        {under && <span class="pp-quiet">{under}</span>}
      </div>
      {picking ? <PickDay today={today} start={k?.by} onPick={(by) => pick({ by, ...(k?.lastTalked ? { lastTalked: k.lastTalked } : {}) })} onClose={() => { setPicking(false); requestAnimationFrame(() => row.current?.querySelector<HTMLElement>("button")?.focus()); }} />
        : k ? <>
            <Button size="sm" onClick={() => void talked()} disabled={busy}>We talked today</Button>
            <IconButton icon="more" label="Change when to talk again" haspopup="menu" expanded={!!menu} onClick={openMenu} />
          </>
          : <Button size="sm" haspopup="menu" expanded={!!menu} onClick={openMenu}>Choose when</Button>}
      {menu && (
        <Popover x={menu.x} y={menu.y} width={200} label="Talk again" onClose={() => setMenu(null)}>
          {TALK_CHOICES.map((x) => <MenuItem key={x.label} check={!!k?.everyDays && x.every && x.days === k.everyDays} onClick={() => pick(keepUpFrom(x, today, k))}>{x.label}</MenuItem>)}
          <MenuItem onClick={() => { setMenu(null); setPicking(true); }}>Pick a day…</MenuItem>
          {k && <><MenuSep /><MenuItem onClick={() => { setMenu(null); onChange(undefined, "No day set to talk again"); }}>Clear</MenuItem></>}
        </Popover>
      )}
    </section>
  );
}

function PickDay({ today, start, onPick, onClose }: { today: string; start?: string; onPick: (iso: string) => void; onClose: () => void }) {
  const [day, setDay] = useState(start && start >= today ? start : "");
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { box.current?.focus(); }, []);
  const ok = /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= today;
  return (
    <form class="pp-pick" onSubmit={(e) => { e.preventDefault(); if (ok) onPick(day); }} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); onClose(); } }}>
      <input ref={box} class="inp mini-datetime" type="date" aria-label="The day to talk again by" min={today} value={day} data-empty={day ? undefined : ""} onInput={(e) => setDay(e.currentTarget.value)} />
      <Button size="sm" type="submit" disabled={!ok}>Set day</Button>
      <Button size="sm" kind="ghost" onClick={onClose}>Cancel</Button>
    </form>
  );
}

// ---------------------------------------------------------------- about and tags
/** The person's own words, written where they are read. Kept when they leave the box, with Undo in the toast. */
function About({ contact: c, onSave, onError, onReload, onLost }: { contact: Contact; onSave: PersonPageProps["onSave"]; onError: (e: string | null) => void; onReload: () => Promise<void>; onLost: PersonPageProps["onLost"] }) {
  const [text, setText] = useState(c.about ?? "");
  const now = useRef({ text, c, onSave });
  const kept = useRef(c.about ?? "");
  // Undo, or a change from elsewhere, shows here unless something is being written.
  if ((c.about ?? "") !== kept.current) { if (text === kept.current) setText(c.about ?? ""); kept.current = c.about ?? ""; }
  now.current = { text, c, onSave };
  /** What is on its way to be kept: leaving the box and leaving the person come one after the other and save once. */
  const sent = useRef<string | null>(null);
  const keep = async (gone?: true) => {
    const { text, c, onSave } = now.current, next = text.trim();
    if (next === (c.about ?? "").trim() || next === sent.current) return;
    sent.current = next;
    const { about: _a, ...rest } = without(c);
    try { onError(null); await onSave({ ...rest, ...(next ? { about: next } : {}) }, next ? "Saved what you wrote" : "Cleared what you wrote"); }
    catch (e) {
      if (gone) { onLost(shownName(c), next); return; }
      onError(isConflict(e) ? "This card changed somewhere else, so what you wrote is not saved yet. It is still in the box: go in and out of it to save." : explain(e));
      if (isConflict(e)) await onReload();
    }
    finally { sent.current = null; }
  };
  const flush = useRef(keep);
  flush.current = keep;
  // Someone else was opened, or the pane was closed, while the caret was still in the box.
  useEffect(() => () => { void flush.current(true); }, []);
  return (
    <section class="pp-about">
      <h2 class="pp-h2">About</h2>
      <div class="pp-grow-text" data-text={text}>
        <textarea dir="auto" aria-label={`About ${shownName(c)}`} value={text} maxLength={LIMITS.about} placeholder={`What you want to remember about ${firstWord(shownName(c))}`} rows={1}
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
    const tag = raw.trim().replace(/^#/, "").slice(0, LIMITS.tag);
    done(focus);
    if (tag && !tags.some((t) => t.toLocaleLowerCase() === tag.toLocaleLowerCase())) void onTags([...tags, tag], `Tagged “${tag}”`);
  };
  const rest = all.filter((t) => !tags.includes(t));
  return (
    <div class="pp-tags" ref={row}>
      <ChipGroup label="Tags">
        {tags.map((t) => <Chip key={t} size="sm" removeLabel={`Take off the tag ${t}`} onRemove={() => void onTags(tags.filter((x) => x !== t), `Took off “${t}”`)}><bdi>{t}</bdi></Chip>)}
        {adding ? <>
          <input ref={box} class="inp pp-tag-in" list="pp-tags-known" aria-label="New tag" placeholder="family" maxLength={LIMITS.tag}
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
  const dirty = JSON.stringify(tidyForm(form)) !== JSON.stringify(tidyForm(formOf(c)));
  const save = async (anyway?: boolean) => {
    if (busy) return;
    setError(null); setAsking(false);
    const wrong = dayProblem(form);
    if (wrong) { setError(wrong); return; }
    let clean: Draft;
    try { clean = cleanDraft(tidyForm(form)); } catch (e) { setError(explain(e)); return; }
    if (!dirty && !anyway) { onForm(null); return; }
    setBusy(true);
    try { await onSave({ ...clean, id: c.id }, `Saved ${shownName(clean)}`, anyway); onForm(null); }
    catch (e) { if (isConflict(e)) setConflict(true); else setError(explain(e)); }
    finally { setBusy(false); }
  };
  const leave = () => { if (dirty) { setAsking(true); requestAnimationFrame(() => keep.current?.querySelector("button")?.focus()); } else onForm(null); };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape leaves the fields, from any of them
    <div class="pp-edit" onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); if (asking) onFormFocus(e.currentTarget, () => setAsking(false)); else leave(); } }}>
      <header class="pp-page-head">{back}<Avatar name={shownName(c)} size={28} /><h1 class="pp-edit-title"><bdi>{shownName(c)}</bdi></h1></header>
      <PersonFields form={form} onForm={onForm} tags={tags} onSave={() => void save()} />
      <div class="pp-edit-foot">
        {error && <ErrorNote error={error} />}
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
