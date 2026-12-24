// One change a teammate should look at (Labs, `labsComments`), over the text: its lines in the Diff view's look, side by side when
// there is room, with comments on them, who said what, and where a person says how it looks. Nothing here touches a file, and every
// word and line from a teammate is only ever drawn as text.
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { ago, Button, Dialog, ErrorNote, Field, formatShortcut, Icon, IconButton, LinkButton, TextArea } from "@mini/kit";
import { mini } from "@mini/sdk";
import { copyText } from "@mini/kit/src/copyText";
import { count, nameOf } from "../comments/model";
import { changedParts, type DiffRow, diffStats, type LineRow } from "../diff";
import { fileIcon } from "../fileIcon";
import { dirname } from "../paths";
import "../gitchanges/review.css";
import "./looks.css";
import type { Draft, Failed, Looks, Snap } from "./desk";
import { type Answer, BASE_WORDS, type Change, LIMITS, type LineNote, mid, names, placed, rowsOf, SAYS, type Side, visible } from "./model";

/** From this width of the pane on, the old and the new lines stand side by side. */
const WIDE = 820;
type At = { side: Side; line: number };
const keyOf = (at: At): string => `${at.side}${at.line}`;
const placeOf = (r: LineRow): At => (r.kind === "del" ? { side: "a", line: r.a ?? 0 } : { side: "b", line: r.b ?? 0 });
const lineName = (at: At): string => `${at.side === "a" ? "removed line" : "line"} ${at.line}`;

export function useLooksSnap(looks: Looks): Snap {
  const [snap, set] = useState(looks.snap);
  useEffect(() => { set(looks.snap); return looks.subscribe(() => set(looks.snap)); }, [looks]);
  return snap;
}

/** `onNext`: go to the file here to share its next version. */
export function ChangePane({ looks, onNext, onClosed }: { looks: Looks; onNext(c: Change): void; /** It was put away from here: the keyboard goes back to where it came from. */ onClosed(): void }) {
  const snap = useLooksSnap(looks), c = snap.open;
  return c ? <Pane key={c.id} looks={looks} snap={snap} change={c} onNext={onNext} onClosed={onClosed} /> : snap.lost ? <Gone key={snap.lost.id} looks={looks} change={snap.lost} onClosed={onClosed} /> : null;
}

/** A change that was deleted while this person was writing about it: only their own words are left of it here. */
function Gone({ looks, change: c, onClosed }: { looks: Looks; change: Change; onClosed(): void }) {
  const title = useRef<HTMLHeadingElement>(null), left = looks.leftOf(c), back = () => { looks.close(); onClosed(); };
  useEffect(() => { title.current?.focus({ preventScroll: true }); }, []);
  return (
    <section class="rv ed-lk" aria-label={`Change to ${c.name}`} onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); back(); } }} data-mini-region="change-to-look-at" data-mini-region-label="Change to look at">
      <div class="rv-bar">
        <IconButton icon="left" label="Back" shortcut="Escape" onClick={back} />
        <h2 ref={title} class="ed-lk-title" tabIndex={-1}><Icon name={fileIcon(c.name)} size={14} /><span class="n">{c.name}</span></h2>
      </div>
      <div class="rv-body ed-lk-body">
        <p class="ed-lk-note" role="status">This change was deleted.</p>
        <Left drafts={left} onAway={(d) => { looks.letDraftGo(d.key); if (left.length > 1) title.current?.focus({ preventScroll: true }); else back(); }} />
      </div>
    </section>
  );
}

function Pane({ looks, snap, change: c, onNext, onClosed }: { looks: Looks; snap: Snap; change: Change; onNext(c: Change): void; onClosed(): void }) {
  const root = useRef<HTMLElement>(null), title = useRef<HTMLHeadingElement>(null), body = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false), [spot, setSpot] = useState<{ of: string; at: At } | null>(null), [error, setError] = useState<Failed>(null), [ask, setAsk] = useState<"close" | "delete" | null>(null);
  const rows = useMemo(() => rowsOf(c.parts).map((r) => (r.kind === "gap" ? r : { ...r, text: visible(r.text) })), [c.of]);
  const quoted = c.notes.some((n) => n.quote), stats = diffStats(rows), dir = dirname(c.path), mine = c.answers.find((x) => x.mine);
  const here = new Map<string, LineNote[]>(), before: LineNote[] = [];
  for (const n of c.notes) if (placed(n, rows)) here.set(keyOf(n), [...(here.get(keyOf(n)) ?? []), n]); else before.push(n);
  const may = snap.canWrite && !c.closed, left = looks.leftOf(c);
  /** The line a comment is being written on: one of the lines on show, never of those that a newer version replaced. */
  const at = spot && spot.of === c.of ? spot.at : null, setAt = (to: At | null) => setSpot(to && { of: c.of, at: to });

  useEffect(() => { title.current?.focus({ preventScroll: true }); }, []);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || typeof ResizeObserver !== "function") return;
    const measure = () => setWide(el.clientWidth >= WIDE);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // The lines went, for a newer version or because it was closed, and the box that had the keyboard with them. What was written in it
  // stands first now (`Left`).
  useEffect(() => {
    setError(null);
    if (spot && !at) { setSpot(null); if (body.current) body.current.scrollTop = 0; }
    if (keysLost()) title.current?.focus({ preventScroll: true });
  }, [c.of]);

  const back = () => { looks.close(); onClosed(); };
  const run = async (what: Promise<Failed>): Promise<boolean> => { setError(null); const failed = await what; if (failed) setError(failed); return !failed; };
  const onLine = (to: At | null) => {
    const from = at;
    setAt(to);
    if (!to && from) requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-line="${keyOf(from)}"]`)?.focus({ preventScroll: true }));
  };
  /** What had the keyboard is gone: back to its line, or to the top where that line is not on show. Not when they are somewhere else by now. */
  const after = (line: At | null) => requestAnimationFrame(() => { if (keysLost()) ((line && root.current?.querySelector<HTMLElement>(`[data-line="${keyOf(line)}"]`)) || title.current)?.focus({ preventScroll: true }); });
  const keys = (e: JSX.TargetedKeyboardEvent<HTMLElement>) => {
    if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing) { e.preventDefault(); e.stopPropagation(); if (at) onLine(null); else back(); }
  };
  const talk = { looks, snap, may, change: c, run, onLine, after };
  return (
    <section ref={root} class="rv ed-lk" aria-label={`Change to ${c.name}`} onKeyDown={keys} data-mini-region="change-to-look-at" data-mini-region-label="Change to look at">
      <div class="rv-bar">
        <IconButton icon="left" label="Back" shortcut="Escape" onClick={back} />
        <h2 ref={title} class="ed-lk-title" tabIndex={-1} title={c.path === c.name ? undefined : c.path}><Icon name={fileIcon(c.name)} size={14} /><span class="n">{c.name}</span><span class="d">{visible(dir)}</span></h2>
        {c.n > 1 && <span class="rv-of">Version {c.n}</span>}
        {c.mine && snap.canWrite && <span class="rv-acts">
          {c.closed ? <Button size="sm" disabled={snap.busy} onClick={() => setAsk("delete")}>Delete</Button> : <>
            <IconButton icon="trash" size={14} label="Delete this change" disabled={snap.busy} onClick={() => setAsk("delete")} />
            <Button size="sm" disabled={snap.busy} onClick={() => setAsk("close")}>Close…</Button>
            <Button size="sm" kind="primary" disabled={snap.busy} onClick={() => onNext(c)}>Share version {c.n + 1}…</Button>
          </>}
        </span>}
      </div>
      <div class="rv-what">
        <span>{c.mine ? "You asked" : `${nameOf(c.by)} asks you to look`}, {mid(ago(c.shared))}{c.pending ? ". Not sent yet" : ""}</span>
        {rows.length > 0 && <span class="num"><span class="add">+{stats.added.toLocaleString("en-US")}</span> <span class="del">−{stats.removed.toLocaleString("en-US")}</span></span>}
        {c.from && !c.closed && <span>Compared with {BASE_WORDS[c.from]}</span>}
        {c.left > 0 && !c.closed && <span>{count(c.left, "other changed part")} not shared</span>}
      </div>
      <div class="rv-body ed-lk-body" ref={body}>
        {snap.state === "away" && <p class="ed-lk-note" role="status">You are offline. This is what your Mini saw last. New answers show when you are back online.</p>}
        {left.length > 0 && <Left drafts={left} onAway={(d) => { looks.letDraftGo(d.key); title.current?.focus({ preventScroll: true }); }} />}
        {c.words && <p class="ed-lk-words">{c.words}</p>}
        <Said change={c} me={snap.me} />
        {c.closed ? <p class="ed-lk-note">{c.mine ? "You" : nameOf(c.by)} closed this, {mid(ago(c.closed))}. {quoted ? `Its lines are no longer shared, but those that were commented on stay quoted.${c.mine ? " Delete it to take those out too." : ""}` : "Its lines are no longer shared."}</p>
          : <>{may && <p class="ed-lk-note ed-lk-hint">Press a line number to comment on that line.</p>}<Lines {...talk} rows={rows} wide={wide} at={at} notes={here} /></>}
        {before.length > 0 && <Before notes={before} {...talk} />}
      </div>
      {error && <div class="ed-lk-foot"><ErrorNote error={error} /></div>}
      {!c.closed && !c.mine && (snap.onlyLooks ? <p class="ed-lk-foot ed-lk-note">You can see the answers here, but not give one.</p> : snap.canWrite && <Answering {...talk} mine={mine} />)}
      <span class="sr-only" role="status">{snap.said}</span>
      {ask && <Dialog title={ask === "close" ? "Close this change?" : "Delete this change?"} width={400} onClose={() => setAsk(null)}
        sub={ask === "close" ? `Teammates no longer see its lines. The answers and comments stay for 30 days. This can't be undone.${quoted ? " Lines that were commented on stay quoted. Delete it to take those out too." : ""}` : "It goes for everyone, with its answers and comments. This can't be undone."}
        footer={<><Button onClick={() => setAsk(null)}>Cancel</Button><Button kind={ask === "close" ? "primary" : "danger"} onClick={() => { const what = ask; setAsk(null); void run(what === "close" ? looks.finish(c) : looks.remove(c)).then((ok) => { if (ok && what === "delete") onClosed(); else title.current?.focus({ preventScroll: true }); }); }}>{ask === "close" ? "Close it" : "Delete"}</Button></>} />}
    </section>
  );
}

type Talk = { looks: Looks; snap: Snap; may: boolean; change: Change; run(what: Promise<Failed>): Promise<boolean>; onLine(at: At | null): void; /** Something that had the keyboard went. */ after(line: At | null): void };

/** Nothing has the keyboard: what had it was taken away, or it was switched off while something was sent. */
const keysLost = (): boolean => { const el = document.activeElement; return !el || el === document.body || !!(el as HTMLButtonElement).disabled; };

/** What this person wrote about lines that went before it was sent: to copy, or to put away. */
function Left({ drafts, onAway }: { drafts: Draft[]; onAway(d: Draft): void }) {
  const copy = (text: string) => void copyText(text).then((ok) => { if (ok) mini.ui.toast("Copied what you wrote"); else mini.ui.toastError("Could not copy it. Select the words and copy them."); });
  return (
    <section class="ed-lk-left" aria-label="What you wrote and did not send">
      <h3 class="ed-lk-h">Not sent</h3>
      <ul class="ed-lk-comments">{drafts.map((d) => <li key={d.key}>
        <p class="ed-lk-note">{d.at ? `Your comment on ${lineName(d.at)}.` : "What you wrote under Needs changes."} This was about version {d.n}.</p>
        <p class="ed-lk-text">{d.text}</p>
        <div class="ed-lk-acts"><Button size="sm" kind="ghost" onClick={() => onAway(d)}>Put away</Button><Button size="sm" icon="copy" onClick={() => copy(d.text)}>Copy</Button></div>
      </li>)}</ul>
    </section>
  );
}

/** Who was asked and what each person said. */
function Said({ change: c, me }: { change: Change; me: string }) {
  const by = new Map(c.answers.map((x) => [x.by.id, x])), asked = c.to.map((p) => ({ id: p.id, name: nameOf(p), says: by.get(p.id) })), others = c.answers.filter((x) => !names(c, x.by.id)).map((x) => ({ id: x.by.id, name: nameOf(x.by), says: x as Answer | undefined }));
  const row = (x: { id: string; name: string; says: Answer | undefined }) => {
    const is = x.says, now = is?.now;
    return (
      <li key={x.id} class="ed-lk-person">
        <span class="ed-lk-name">{x.id === me ? `${x.name} (you)` : x.name}</span>
        <span class="ed-lk-says" data-says={now ? is.says : "none"}><Icon name={is ? (is.says === "good" ? "check" : "edit") : "clock"} size={12} />{is ? SAYS[is.says] : "Not yet"}{is && !now ? `, for version ${is.n < c.n ? is.n : "an earlier one"}` : ""}{is?.pending ? " (not sent yet)" : ""}</span>
        {is?.line && <span class="ed-lk-line">{is.line}</span>}
      </li>
    );
  };
  return (
    <section class="ed-lk-said" aria-label="Who has looked">
      <h3 class="ed-lk-h">Who has looked</h3>
      {asked.length + others.length > 0 ? <ul class="ed-lk-people">{[...asked, ...others].map(row)}</ul> : <p class="ed-lk-note">{c.closed ? "Nobody said how it looks." : "Nobody has looked yet. Everyone here is asked."}</p>}
    </section>
  );
}

// ---------------------------------------------------------------- the lines

type Item = { gap: number } | { left?: number; right?: number };
/** The rows as they stand: one below the other, or a run of removed lines beside the added ones after it. */
export function itemsOf(rows: readonly DiffRow[], wide: boolean): Item[] {
  const out: Item[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r) break;
    if (r.kind === "gap") { out.push({ gap: r.count }); continue; }
    if (!wide) { out.push({ right: i }); continue; }
    if (r.kind === "ctx") { out.push({ left: i, right: i }); continue; }
    let mid = i;
    while (rows[mid]?.kind === "del") mid++;
    let end = mid;
    while (rows[end]?.kind === "add") end++;
    for (let k = 0; k < Math.max(mid - i, end - mid); k++) out.push({ ...(i + k < mid ? { left: i + k } : {}), ...(mid + k < end ? { right: mid + k } : {}) });
    i = end - 1;
  }
  return out;
}

function Lines({ rows, wide, at, notes, ...talk }: Talk & { rows: DiffRow[]; wide: boolean; at: At | null; notes: Map<string, LineNote[]> }) {
  const { change: c, may } = talk, items = useMemo(() => itemsOf(rows, wide), [rows, wide]), parts = useMemo(() => changedParts(rows), [rows]);
  const first = useMemo(() => { const r = rows.find((x) => x.kind === "add" || x.kind === "del") as LineRow | undefined; return r ? keyOf(placeOf(r)) : ""; }, [rows]);
  /** The one number the Tab key stops at; the arrow keys move it. */
  const [stop, setStop] = useState(first);
  useEffect(() => setStop(first), [first]);
  const digits = String(rows.reduce((most, r) => (r.kind === "gap" ? most : Math.max(most, r.a ?? 0, r.b ?? 0)), 0)).length;
  const keys = (e: JSX.TargetedKeyboardEvent<HTMLElement>) => {
    const el = (e.target as Element).closest<HTMLElement>("[data-line]"), dir = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!el || !dir || e.altKey || e.ctrlKey || e.metaKey) return;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-line]")], to = all[all.indexOf(el) + dir];
    e.preventDefault();
    if (to) { setStop(to.dataset.line ?? ""); to.focus(); to.scrollIntoView?.({ block: "nearest" }); }
  };
  const cell = (i: number | undefined, side: "old" | "new" | "one") => {
    const r = i === undefined ? undefined : rows[i];
    if (!r || r.kind === "gap") return <div class="dr ed-lk-none" aria-hidden="true" />;
    const place = placeOf(r), k = keyOf(place), part = parts.get(i ?? -1), talks = may && (side !== "old" || r.kind === "del");
    const numbers = side === "one" ? [r.a, r.b] : [side === "old" ? r.a : r.b];
    const no = numbers.map((n, j) => <span key={j} class="ln" aria-hidden="true">{n ?? ""}</span>);
    return (
      <div class={`dr ${r.kind}`}>
        <span class="gut">
          {talks ? <button type="button" class="ed-lk-no" data-line={k} tabIndex={k === stop ? 0 : -1} title="Comment on this line" aria-label={`Comment on ${lineName(place)}${r.kind === "add" ? ", added" : ""}: ${r.text.trim().slice(0, 200) || "empty"}`} onFocus={() => setStop(k)} onClick={() => talk.onLine(place)}>{no}</button> : no}
          {r.kind === "ctx" ? <span class="sg" aria-hidden="true"> </span> : <span class="sg" role="img" aria-label={r.kind === "add" ? "Added" : "Removed"}>{r.kind === "add" ? "+" : "−"}</span>}
        </span>
        <span class="tx">{part ? <>{r.text.slice(0, part[0])}<span class="ch">{r.text.slice(...part)}</span>{r.text.slice(part[1])}</> : r.text}</span>
      </div>
    );
  };
  /** The comments under a line, and the box when one is being written there. In two columns both of its sides may have some. */
  const under = (list: (number | undefined)[]): ComponentChildren => [...new Set(list)].flatMap((i) => {
    const r = i === undefined ? undefined : rows[i];
    if (!r || r.kind === "gap") return [];
    const place = placeOf(r), k = keyOf(place), said = notes.get(k) ?? [], writing = at && keyOf(at) === k;
    return said.length || writing ? [<Notes key={`${c.of}${k}`} {...talk} place={place} quote={rowText(c, place)} notes={said} writing={!!writing} />] : [];
  });
  return (
    <section class={`diff ed-lk-diff${wide ? " two" : ""}`} aria-label={`Changes to ${c.name}`} style={{ "--digits": Math.max(2, digits) } as JSX.CSSProperties} onKeyDown={keys}>
      {items.map((it, n) => ("gap" in it ? <div key={n} class="dr gap"><span>{it.gap.toLocaleString("en-US")} {c.left ? (it.gap === 1 ? "line" : "lines") : it.gap === 1 ? "unchanged line" : "unchanged lines"}{c.left ? " not shown" : ""}</span></div>
        : <div key={n} class="ed-lk-row">{wide ? <>{cell(it.left, "old")}{cell(it.right, "new")}</> : cell(it.right, "one")}{under([it.left, it.right])}</div>))}
    </section>
  );
}
/** The line as it was shared, for the comment to quote. */
function rowText(c: Change, at: At): string {
  for (const r of rowsOf(c.parts)) if (r.kind !== "gap") { const p = placeOf(r); if (p.side === at.side && p.line === at.line) return r.text; }
  return "";
}

function Note({ note: n, shown, looks, may, run, snap, after }: Talk & { note: LineNote; /** Its line is on show. */ shown?: boolean }) {
  return (
    <li class="ed-lk-comment">
      <div class="ed-lk-by"><b class="ed-lk-name">{n.mine ? "You" : nameOf(n.by)}</b><time dateTime={new Date(n.at).toISOString()}>{ago(n.at)}</time>{n.pending && <span>Not sent yet</span>}
        {n.mine && may && <IconButton icon="trash" size={14} label="Delete" disabled={snap.busy} onClick={() => void run(looks.removeComment(n)).then((ok) => { if (ok) after(shown ? n : null); })} />}</div>
      <p class="ed-lk-text">{n.text}</p>
    </li>
  );
}

function Notes({ place, quote, notes, writing, ...talk }: Talk & { place: At; quote: string; notes: LineNote[]; writing: boolean }) {
  const { looks, snap, change: c, run, onLine, may } = talk, box = useRef<HTMLDivElement>(null);
  const [text, setText] = useState(() => looks.draft(c, place));
  useEffect(() => { if (writing) { const el = box.current?.querySelector("textarea"); el?.focus({ preventScroll: true }); el?.closest(".ed-lk-notes")?.scrollIntoView?.({ block: "nearest" }); } }, [writing]);
  const type = (t: string) => { setText(t); looks.keepDraft(c, place, t); }, ready = !!text.trim() && !snap.busy && may;
  const post = () => { if (ready) void run(looks.comment(c, place.side, place.line, quote, text)).then((ok) => { if (ok) { type(""); onLine(null); } }); };
  return (
    <div ref={box} class="ed-lk-notes">
      {notes.length > 0 && <ul class="ed-lk-comments" aria-label={`Comments on ${lineName(place)}`}>{notes.map((n) => <Note key={n.key} {...talk} note={n} shown />)}</ul>}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the keys are heard from the box inside */}
      {writing ? <div onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing) { e.preventDefault(); if (!e.repeat) post(); } }}>
        <TextArea ariaLabel={`Comment on ${lineName(place)}`} value={text} rows={2} maxLength={LIMITS.comment} placeholder="Write a comment" onInput={type} />
        <div class="ed-lk-acts"><Button size="sm" kind="ghost" onClick={() => onLine(null)}>Cancel</Button><Button size="sm" kind="primary" disabled={!ready} title={formatShortcut("Mod+Enter")} onClick={post}>Post comment</Button></div>
      </div> : may && <Button size="sm" kind="ghost" onClick={() => onLine(place)}>Reply</Button>}
    </div>
  );
}

/** Comments on lines that are no longer on show: each with the line it quotes. */
function Before({ notes, ...talk }: Talk & { notes: LineNote[] }) {
  const { change: c } = talk;
  return (
    <section class="ed-lk-before" aria-label="Comments on lines that are not shown now">
      <h3 class="ed-lk-h">{c.closed ? "Comments" : "On earlier versions"}</h3>
      <ul class="ed-lk-comments">{notes.map((n) => <li key={n.key} class="ed-lk-old">
        <p class="ed-lk-note">Version {n.n}, {lineName(n)}</p>
        {n.quote && <code class="ed-lk-quote">{visible(n.quote)}</code>}
        <ul class="ed-lk-comments"><Note {...talk} note={n} /></ul>
      </li>)}</ul>
    </section>
  );
}

// ---------------------------------------------------------------- how it looks

function Answering({ looks, snap, change: c, run, mine }: Talk & { mine: Answer | undefined }) {
  const [line, setLine] = useState<string | null>(null), box = useRef<HTMLDivElement>(null), now = mine?.now ? mine : undefined;
  const focus = (what: string) => requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(what)?.focus({ preventScroll: true }));
  const say = (says: "good" | "changes" | null, words = "") => void run(looks.answer(c, says, words)).then((ok) => { if (ok) { looks.keepDraft(c, null, ""); setLine(null); focus("button"); } });
  const stop = () => { setLine(null); focus("button"); };
  return (
    <div ref={box} class="ed-lk-foot ed-lk-answer">
      {line !== null ? (
        <form class="ed-lk-form" onSubmit={(e) => { e.preventDefault(); say("changes", line); }} onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); stop(); } }}>
          <Field label="What needs changing (optional)" value={line} autoFocus placeholder="See my comment on line 12" onInput={(v) => { const t = v.slice(0, LIMITS.line); setLine(t); looks.keepDraft(c, null, t); }} />
          <div class="ed-lk-acts"><Button size="sm" kind="ghost" onClick={stop}>Cancel</Button><Button size="sm" kind="primary" type="submit" disabled={snap.busy}>Say it needs changes</Button></div>
        </form>
      ) : <>
        <p class="ed-lk-note">{now ? `Your answer: ${SAYS[now.says].toLowerCase()}.` : mine ? `You answered for an earlier version. How does version ${c.n} look?` : `Everyone in ${snap.team} sees your answer.`}</p>
        <div class="ed-lk-acts">
          {now && <LinkButton size="inline" disabled={snap.busy} onClick={() => say(null)}>Take back</LinkButton>}
          <Button size="sm" icon="edit" disabled={snap.busy} onClick={() => { setLine(looks.draft(c, null) || (now?.line ?? "")); focus("input"); }}>{now?.says === "changes" ? "Edit your line…" : "Needs changes…"}</Button>
          {now?.says !== "good" && <Button size="sm" kind="primary" icon="check" disabled={snap.busy} onClick={() => say("good")}>Looks good</Button>}
        </div>
      </>}
    </div>
  );
}
