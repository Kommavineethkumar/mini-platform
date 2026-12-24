// Several people at once: how many, who, and what can be done with all of them. Beside the list it takes the page's place; in
// one column it is a bar under the list. Adding a tag is the one main button. Everything here can be undone in one step.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, BusyButton, Chip, ChipGroup, IconButton, MenuItem, MenuSep, Popover } from "@mini/kit";
import { fold } from "../core/keys";
import { LIMITS } from "../types";
import { Face } from "./Photo";
import { TheirTimes } from "./TheirTime";
import type { Picks } from "./usePicks";
import { type CopyKind, namesInSight, oneEach } from "./several";
import { knownTags, peopleSaid, shownName, tagsOf } from "./words";
import "./several.css";

const FACES = 7;
const NAMES = 6;
/** Known tags offered at once; typing narrows them. */
const OFFERS = 8;
/** Rows a menu shows before "More tags". */
const ROWS = 9;

export interface SeveralPeopleProps {
  picks: Picks;
  /** How many the list shows now. */
  shown: number;
  /** What keeps some of the selected people out of the list: "your search". */
  hiddenBy: string;
  /** Tags in use, the most used first. */
  tags: string[];
  /** One column: a bar under the list. */
  bar: boolean;
  onTag: (tag: string, adding: boolean) => Promise<void>;
  onCopy: (kind: CopyKind) => Promise<void>;
  onSaveFile: () => void;
  onRemove: () => Promise<void>;
  /** Ends the selection, and gives focus back to the list. */
  onClose: () => void;
}

type Open = { what: "tag" | "more" | "off"; x: number; y: number };

export function SeveralPeople({ picks, shown, hiddenBy, tags, bar, onTag, onCopy, onSaveFile, onRemove, onClose }: SeveralPeopleProps) {
  const { picked, hidden } = picks, n = picked.length;
  const [open, setOpen] = useState<Open | null>(null);
  const [busy, setBusy] = useState<"tag" | "remove" | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const names = useMemo(() => picked.map(shownName), [picked]);
  const emails = useMemo(() => oneEach(picked, "email").values.length, [picked]);
  const phones = useMemo(() => oneEach(picked, "phone").values.length, [picked]);
  const theirs = useMemo(() => tagsOf(picked), [picked]);
  // How many of them have a tag, in whatever case: one that all of them have is not offered.
  const have = useMemo(() => { const by = new Map<string, number>(); for (const t of theirs) by.set(fold(t.tag), (by.get(fold(t.tag)) ?? 0) + t.count); return by; }, [theirs]);
  // The last one selected was removed in another view: there is nothing left to do it to.
  useEffect(() => { if (!n) setOpen(null); }, [n]);

  const run = async (what: "tag" | "remove", work: () => Promise<void>) => {
    if (busy) return;
    setOpen(null); setBusy(what);
    try { await work(); } finally { setBusy(null); }
    // A long change takes the button away for a while, and focus with it.
    requestAnimationFrame(() => { if (document.activeElement === document.body) root.current?.querySelector<HTMLElement>("[data-tag] button")?.focus(); });
  };
  const openAt = (what: Open["what"], width: number) => (e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setOpen({ what, x: what === "more" ? r.right - width : r.left, y: bar ? r.top - 4 : r.bottom + 4 });
  };

  const title = n ? `${peopleSaid(n)} selected` : "Select people";
  const sight = namesInSight(names, NAMES);
  const who = n > 0 && <p class="pp-several-names">{sight.names.map((name, i) => <span key={picked[i]?.id}>{i > 0 && (i === sight.names.length - 1 && !sight.more ? " and " : ", ")}<bdi>{name}</bdi></span>)}{sight.more > 0 && <span class="num">{`, and ${sight.more} more`}</span>}</p>;
  const note = hidden > 0 && <p class="pp-quiet">{hidden === n ? (n === 1 ? "They are" : "All of them are") : hidden === 1 ? "1 of them is" : `${hidden} of them are`} left out of the list by {hiddenBy}.</p>;
  const rest = shown - (n - hidden);
  const allLabel = `Select all ${shown} in the list`;
  const remove = () => void run("remove", onRemove);
  const more = n > 0 && (bar || phones > 0 || theirs.length > 0 || rest > 0)
    && <IconButton icon="more" label="More for the selected people" haspopup="menu" expanded={open?.what === "more" || open?.what === "off"} onClick={openAt("more", 230)} />;
  const acts = n > 0 ? (
    <div class="pp-several-acts">
      <span data-tag=""><BusyButton kind="primary" icon="tag" haspopup="dialog" expanded={open?.what === "tag"} busy={busy === "tag"} busyLabel="Changing tags…" onClick={openAt("tag", 260)}>Add a tag</BusyButton></span>
      {emails > 0 && <Button icon="copy" onClick={() => void onCopy("email")}>Copy email addresses</Button>}
      {!bar && <Button icon="download" onClick={onSaveFile}>Save as a contacts file…</Button>}
      {!bar && <BusyButton kind="ghost" icon="trash" busy={busy === "remove"} busyLabel="Removing…" onClick={remove}>Remove</BusyButton>}
      {!bar && more}
    </div>
  ) : (
    <>
      <p class="pp-quiet">Press the people you want. Hold Shift to take everyone in between.</p>
      <div class="pp-several-acts">{shown > 0 && <Button onClick={picks.all}>{allLabel}</Button>}</div>
    </>
  );

  return (
    <>
      {bar ? (
        <section class="pp-several-bar" ref={root} aria-label="Selected people">
          <div class="pp-several-head"><h2 class="num">{title}</h2>{more}<IconButton icon="x" label="Stop selecting" onClick={onClose} /></div>
          {who}{note}<TheirTimes people={picked} brief />{acts}
        </section>
      ) : (
        <div class="pp-page pp-several" ref={root}>
          <header class="pp-page-head"><span class="pp-back"><IconButton icon="x" label="Stop selecting" onClick={onClose} /></span><h1 class="num">{title}</h1></header>
          {n > 0 && (
            <div class="pp-faces" aria-hidden="true">
              {names.slice(0, FACES).map((name, i) => <span key={picked[i]?.id}><Face name={name} size={40} photo={picked[i]?.photo} /></span>)}
              {n > FACES && <span class="pp-faces-more num">+{n - FACES}</span>}
            </div>
          )}
          {who}{note}{acts}
          <TheirTimes people={picked} brief={false} />
        </div>
      )}
      {open?.what === "tag" && (
        <Popover x={open.x} y={open.y} up={bar} width={260} role="dialog" modal label="Add a tag" onClose={() => setOpen(null)}>
          <TagForm count={n} offers={tags.filter((t) => (have.get(fold(t)) ?? 0) < n)}
            onAdd={(tag) => void run("tag", () => onTag(knownTags([tag], tags)[0] ?? tag, true))} />
        </Popover>
      )}
      {(open?.what === "more" || open?.what === "off") && (
        <Popover x={open.x} y={open.y} up={bar} width={230} label={open.what === "off" ? "Take off a tag" : "More for the selected people"} onClose={() => setOpen(null)}>
          {open.what === "off" ? <TagRows tags={theirs} onPick={(tag) => void run("tag", () => onTag(tag, false))} /> : <>
            {bar && <MenuItem icon="download" onClick={() => { setOpen(null); onSaveFile(); }}>Save as a contacts file…</MenuItem>}
            {phones > 0 && <MenuItem icon="phone" onClick={() => { setOpen(null); void onCopy("phone"); }}>Copy phone numbers</MenuItem>}
            {theirs.length > 0 && <MenuItem icon="tag" onClick={() => setOpen({ ...open, what: "off" })}>Take off a tag…</MenuItem>}
            {rest > 0 && <MenuItem icon="list" onClick={() => { setOpen(null); picks.all(); }}>{allLabel}</MenuItem>}
            {bar && <><MenuSep /><MenuItem icon="trash" danger onClick={remove}>Remove from People</MenuItem></>}
          </>}
        </Popover>
      )}
    </>
  );
}

/** Type a tag, or press one that is in use. */
function TagForm({ count, offers, onAdd }: { count: number; offers: string[]; onAdd: (tag: string) => void }) {
  const [text, setText] = useState("");
  const tag = text.trim().replace(/^#+/, "").trim();
  const fits = offers.filter((t) => fold(t).includes(fold(tag))).slice(0, OFFERS);
  return (
    <form class="pp-tag-form" noValidate onSubmit={(e) => { e.preventDefault(); if (tag) onAdd(tag); }}>
      <label>Tag for {peopleSaid(count)}
        <input class="inp" value={text} maxLength={LIMITS.tag} placeholder="family" autocomplete="off" onInput={(e) => setText(e.currentTarget.value)} />
      </label>
      {fits.length > 0 && <ChipGroup label="Tags in use">{fits.map((t) => <Chip key={t} size="sm" onClick={() => onAdd(t)}><bdi>{t}</bdi></Chip>)}</ChipGroup>}
      <Button kind="primary" size="sm" type="submit" disabled={!tag}>Add tag</Button>
    </form>
  );
}

/** The tags of the selected people, in the menu's own place. Focus follows, since the row that was pressed is gone. */
function TagRows({ tags, onPick }: { tags: { tag: string; count: number }[]; onPick: (tag: string) => void }) {
  const [all, setAll] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const shown = all || tags.length <= ROWS + 1 ? tags : tags.slice(0, ROWS);
  useEffect(() => { box.current?.querySelectorAll<HTMLElement>('[role="menuitem"]')[all ? ROWS : 0]?.focus(); }, [all]);
  return (
    <div ref={box}>
      {shown.map((t) => <MenuItem key={t.tag} sub={peopleSaid(t.count)} onClick={() => onPick(t.tag)}><bdi>{t.tag}</bdi></MenuItem>)}
      {shown.length < tags.length && <MenuItem icon="more" onClick={() => setAll(true)}>More tags…</MenuItem>}
    </div>
  );
}
