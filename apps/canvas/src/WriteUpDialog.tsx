// "Write up as a note" (writeUp.ts): the dialog that shows what a board, a frame or a selection becomes, and the hook App.tsx opens it with.
// The person can name the note, leave parts out and put them in another order; the preview follows. Then it is a new note, which opens
// beside the board, or it goes to Notes' own sheet, where they pick the note to add it to. The board is only read, so it is there on a
// view-only board too.
//
// A new note is made on the press here, with the action Notes gives other apps: the person has seen it already, and asking again on
// Notes' sheet would be a second look at the same words. In a team's workspace the sheet asks something this cannot know, whether
// the note is theirs or the team's, so there it goes on in the sheet. Either way Notes keeps the way back to the board beside the note.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { mini, sourceLabel } from "@mini/sdk";
import { Button, Checkbox, Dialog, ErrorNote, Field, Icon, IconButton } from "@mini/kit";
import { appProblem, APP_ID, APP_NAME, line, openApp, type SendHost } from "./handoff";
import { chosen, LOOSE_TITLE, partHeading, writeUpText, type WriteBlock, type WritePart, type WriteRow, type WriteUp } from "./writeUp";
import "./writeUp.css";

export const WRITE_UP_LABEL = "Write up as a note…";
const NOTES = { id: APP_ID.notes, name: APP_NAME.notes }, CANVAS = APP_ID.canvas;
/** A create that waits for the person to allow it is given up after this. */
const CREATE_MS = 120_000;
/** A preview is for a look: past this many blocks it says that the note goes on. */
const PREVIEW_MOST = 120;
const TITLE_MAX = 120;

/** View params that open what was written up again (links.ts). */
export type WriteBack = { go?: string; board?: string };
export interface WriteSource {
  draft: WriteUp;
  /** What the board is called: the note says it came from there. */
  board: string;
  back: WriteBack;
}

/** What Notes' action takes for a new note: its title, the text, and the way back. */
export const createParams = (s: WriteSource, title: string, parts: readonly WritePart[], workspace?: string) => ({
  text: `${title}\n\n${writeUpText(title, parts, s.draft.origins).text}`.trim(), app: APP_NAME.canvas, sourceTitle: s.board,
  back: { view: "main", params: s.back }, ...(workspace ? { expectedWorkspace: workspace } : {}),
});
/**
 * What Notes' sheet is opened with, as a hand-off that names what it was made of (CONTRACT § 3.8). Added to a note that is there, the text
 * has its own heading and everything under it is one level smaller.
 */
export function sheetParams(s: WriteSource, title: string, parts: readonly WritePart[], existing: boolean) {
  const { text } = writeUpText(title, parts, s.draft.origins, undefined, existing ? 3 : 2);
  return {
    intent: "share.text", from: CANVAS,
    data: { title, text: existing ? `## ${title}\n\n${text}` : text, back: { view: "main", params: s.back }, ...(existing ? { into: "existing" } : {}) },
  };
}

export interface WriteUpProps {
  source: WriteSource;
  /** Notes shows a team's notes here, so its sheet asks whose the note is. */
  team: boolean;
  /** Answers with what went wrong, or null when it is done and this can close. */
  create(title: string, parts: readonly WritePart[]): Promise<string | null>;
  sheet(title: string, parts: readonly WritePart[], existing: boolean): Promise<string | null>;
  onClose(): void;
}

export function WriteUpDialog({ source, team, create, sheet, onClose }: WriteUpProps) {
  const { draft } = source;
  const [title, setTitle] = useState(draft.title);
  const [order, setOrder] = useState(() => draft.parts.map((p) => p.id));
  const [without, setWithout] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null), [said, setSaid] = useState("");
  const alive = useRef(true), working = useRef(false), list = useRef<HTMLUListElement>(null), moved = useRef<{ id: string; by: number } | null>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const parts = useMemo(() => chosen(draft, order.filter((id) => !without.has(id))), [draft, order, without]);
  const left = useMemo(() => writeUpText(draft.title, parts, draft.origins).left, [parts, draft]);
  const nameOf = (p: WritePart) => p.title ?? LOOSE_TITLE;
  const byId = useMemo(() => new Map(draft.parts.map((p) => [p.id, p])), [draft]);

  const move = (id: string, by: number) => {
    const from = order.indexOf(id), to = from + by, next = [...order];
    if (from < 0 || to < 0 || to >= next.length) return;
    next.splice(to, 0, ...next.splice(from, 1));
    moved.current = { id, by };
    setOrder(next);
    const p = byId.get(id);
    setSaid(`${p ? nameOf(p) : "It"} is now ${to + 1} of ${next.length}.`);
  };
  // The keyboard stays on the button that was pressed, on the row it moved; at an end, on the one that goes back.
  useLayoutEffect(() => {
    const m = moved.current;
    moved.current = null;
    if (!m) return;
    const row = [...(list.current?.children ?? [])].find((el) => (el as HTMLElement).dataset.part === m.id), buttons = [...(row?.querySelectorAll("button") ?? [])];
    const [up, down] = buttons, same = m.by < 0 ? up : down;
    (same?.disabled ? (m.by < 0 ? down : up) : same)?.focus({ preventScroll: true });
    row?.scrollIntoView?.({ block: "nearest" });
  }, [order]);

  const run = async (go: (title: string) => Promise<string | null>) => {
    if (working.current) return;
    working.current = true;
    setBusy(true); setProblem(null);
    const why = await go(line(title).slice(0, TITLE_MAX) || draft.title);
    working.current = false;
    if (!alive.current) return;
    setBusy(false);
    if (why === null) onClose(); else setProblem(why);
  };
  const nothing = parts.length === 0 && draft.parts.length > 0;
  const primary = () => void run((t) => (team ? sheet(t, parts, false) : create(t, parts)));
  return (
    <Dialog title="Write up as a note" width={600} class="write-up-dialog" onClose={onClose} footer={
      <>
        <Button onClick={onClose}>Cancel</Button>
        <Button disabled={busy || nothing} onClick={() => void run((t) => sheet(t, parts, true))}>Add to a note…</Button>
        <Button kind="primary" busy={busy} disabled={busy || nothing} onClick={primary}>{busy ? "Working…" : team ? "Continue in Notes" : "Make the note"}</Button>
      </>
    }>
      <div class="write-up">
        <Field label="Title" value={title} onInput={(v) => setTitle(v.slice(0, TITLE_MAX))} disabled={busy} onEnter={() => { if (!nothing) primary(); }} />
        {draft.parts.length > 1 && (
          <fieldset disabled={busy}>
            <legend class="lbl">What goes in it</legend>
            <ul class="write-up-parts" ref={list}>
              {order.map((id, i) => {
                const p = byId.get(id);
                if (!p) return null;
                const name = nameOf(p);
                return (
                  <li key={id} class="write-up-part" data-part={id}>
                    <Checkbox checked={!without.has(id)} disabled={busy} label={<span class="write-up-name">{name}</span>}
                      onChange={(on) => setWithout((was) => { const next = new Set(was); if (on) next.delete(id); else next.add(id); return next; })} />
                    <span class="write-up-count num">{p.count > 0 ? `${p.count} ${p.count === 1 ? "item" : "items"}` : ""}</span>
                    <IconButton icon="up" size={14} label={`Move ${name} up`} title="Move up" disabled={busy || i === 0} onClick={() => move(id, -1)} />
                    <IconButton icon="down" size={14} label={`Move ${name} down`} title="Move down" disabled={busy || i === order.length - 1} onClick={() => move(id, 1)} />
                  </li>
                );
              })}
            </ul>
          </fieldset>
        )}
        <Left wordless={draft.wordless} over={left} />
        <div>
          <span class="lbl" id="write-up-preview">Preview</span>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a long preview is scrolled from the keyboard */}
          <section class="write-up-preview" aria-labelledby="write-up-preview" tabIndex={0}>
            {nothing ? <p class="muted">Nothing is ticked. Tick a part to put it in the note.</p> : <Preview title={line(title) || draft.title} parts={parts} />}
          </section>
        </div>
        <span class="sr-only" role="status">{said}</span>
        <ErrorNote error={problem} />
      </div>
    </Dialog>
  );
}

/** What does not go in the note, in a line, when there is something to say. */
function Left({ wordless, over }: { wordless: number; over: number }) {
  const lines = [
    ...(wordless ? [`${wordless} ${wordless === 1 ? "shape has" : "shapes have"} no words, so ${wordless === 1 ? "it is" : "they are"} left out.`] : []),
    ...(over ? [`This is too long for one note: the last ${over} ${over === 1 ? "item does" : "items do"} not fit. Leave out a part to make room.`] : []),
  ];
  return lines.length ? <p class="muted write-up-left">{lines.join(" ")}</p> : null;
}

/** The outline as the note will read: headings, lists, quotes with where they are from. */
function Preview({ title, parts }: { title: string; parts: readonly WritePart[] }) {
  const out: ComponentChildren[] = [];
  let shown = 0, more = false;
  for (const [i, p] of parts.entries()) {
    if (shown >= PREVIEW_MOST) { more = true; break; }
    const head = partHeading(p, i, title), blocks = p.blocks.slice(0, PREVIEW_MOST - shown);
    more ||= blocks.length < p.blocks.length;
    shown += blocks.length + 1;
    out.push(<div key={p.id}>{head && <h4>{head}</h4>}{blocks.map((b, k) => <Block key={k} b={b} />)}</div>);
  }
  return <><h3>{title}</h3>{out}{more && <p class="muted">The note goes on.</p>}</>;
}
function Block({ b }: { b: WriteBlock }) {
  if (b.kind === "heading") return <h5>{b.text}</h5>;
  return (
    <>
      {b.kind === "text" ? b.text && <p>{b.text}</p> : b.kind === "quote" ? b.texts.map((t, i) => <blockquote key={i}>{t}</blockquote>) : (
        <ul>{b.rows.slice(0, PREVIEW_MOST).map((r, i) => <li key={i} style={{ marginInlineStart: `calc(${Math.min(6, r.depth)} * var(--sp-4))` }} data-tick={r.tick === undefined ? undefined : ""}><RowText r={r} /></li>)}</ul>
      )}
      {(b.from ?? []).map((s) => <p key={sourceLabel(s)} class="write-up-from">From {sourceLabel(s)}</p>)}
    </>
  );
}
function RowText({ r }: { r: WriteRow }) {
  const [first = "", ...rest] = r.text.split("\n");
  return <>{r.tick !== undefined && <span class="write-up-tick" data-done={r.tick ? "" : undefined}>{r.tick && <Icon name="check" size={9} />}<span class="sr-only">{r.tick ? "Done: " : "Not done: "}</span></span>}{r.url ? <span class="write-up-link">{first}</span> : first}{rest.length > 0 && `\n${rest.join("\n")}`}</>;
}

// ------------------------------------------------------------------ on the board

export interface WriteUpHost extends SendHost {
  /** Notes shows a team's notes here. */
  team(): boolean;
  workspace(): string | undefined;
  explain(e: unknown): string;
}

/** The dialog and how to open it. `source` answers with what to write up, read once, as the board was at the press. */
export function useWriteUp(host: WriteUpHost): { open(source: WriteSource): void; node: ComponentChildren } {
  const [source, setSource] = useState<{ of: WriteSource; team: boolean } | null>(null);
  if (!source) return { open: (of) => setSource({ of, team: host.team() }), node: null };
  const create: WriteUpProps["create"] = async (title, parts) => {
    const why = await appProblem(NOTES, host);
    if (why) return why;
    try {
      const made = await mini.call<{ id?: unknown }>("notes.create.v1", createParams(source.of, title, parts, host.workspace()), { timeoutMs: CREATE_MS });
      if (typeof made?.id !== "string") return "Notes did not say that it made the note. Look there before you try again.";
      host.openView({ app: NOTES.id, view: "main", slot: "pane", params: { noteId: made.id } });
      return null;
    } catch (e) { return `The note was not made: ${host.explain(e)}`; }
  };
  const sheet: WriteUpProps["sheet"] = async (title, parts, existing) => {
    const sent = await openApp(NOTES, sheetParams(source.of, title, parts, existing), host, { view: "capture", slot: "pane" });
    return sent.ok ? null : sent.message;
  };
  return { open: (of) => setSource({ of, team: host.team() }), node: <WriteUpDialog source={source.of} team={source.team} create={create} sheet={sheet} onClose={() => setSource(null)} /> };
}
