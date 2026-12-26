// Review round's Inspect panel (Labs, off by default): edit the selected shape right on the canvas, and read or add the
// comments pinned to it. Every edit is an ordinary canvas change (undoable, live for everyone on the board); a comment
// is an ordinary thread in the board's comments room, pinned to the shape and shown on its frame for everyone else.
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { isCollabPermissionError, mini } from "@mini/sdk";
import { Avatar, Button, ErrorNote, frameHidden, IconButton, Pill, Segmented, Spinner, LinkButton } from "@mini/kit";
import { sharedStack } from "./autoStack";
import { clipChoice, clipOps } from "./clip";
import { StackFields, StackIcon } from "./StackFields";
import type { Stacks } from "./useStacks";
import type { EditConfirmation } from "./edits";
import { MAX_COMMENT, newThread, noteId, textProblem, type Author, type Note, type Thread, type ThreadId, type ThreadView } from "./feedback";
import { kindName } from "./kinds";
import { FILLS, isBox, isConnector, isKnown, type Connector, type Doc, type DocOp, type Fill, type Head, type Route, type Shape, type ShapeId } from "./model";
import type { FeedbackRoom } from "./panelHooks";
import type { Change, Compare, Piece } from "./nextVersion";
import { FILL_TOKENS } from "./render";
import { useSettlePicked } from "./settlePicked";
import type { Draft } from "./useVersions";
import { QuestionFrom } from "./AskedMark";
import { usePanelLeaves } from "./panelLeaves";
import {
  FILL_LABEL, LINE_CHOICES, NUMBER_FIELDS, fieldValue, isFill, lineChoice, linePatch, numberPatch, patchOps, shapeName, shared, textPatch,
  type NumberField, type ShapePatch,
} from "./review";

const explain = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export interface ReviewPanelProps {
  /** The mounted board keeps its private drafts while the Inspector is hidden. */
  shown?: boolean;
  draftScope?: object;
  doc: Doc;
  selection: readonly ShapeId[];
  readOnly: boolean;
  /** Writes the change as one undoable step; false when nothing was written. */
  onWrite(ops: DocOp[]): boolean;
  onWriteConfirmed?(ops: DocOp[]): Promise<EditConfirmation>;
  /** The frame a comment on the one selected shape belongs to (the shape itself when it is a frame). */
  frame: ShapeId | null;
  pinnedCommentCurrent?(shape: ShapeId, frame: ShapeId): boolean;
  frameName(id: ShapeId): string;
  /** The threads whose marker is on the one selected shape. */
  threads: readonly ThreadView[];
  comments: { room: FeedbackRoom | null; readOnly: boolean; full: boolean; status?: FeedbackRoom["status"]; error?: string | null; onRetryOpen?: (() => void) | undefined };
  me: Author;
  onOpenComments(frame: ShapeId | null, source: EventTarget | null): void;
  /** The board may focus the selected shape's Comments heading after a deliberate keyboard pin press. */
  commentsTitleRef?: RefObject<HTMLHeadingElement>;
  onClose(trigger: HTMLButtonElement): void;
  /** Stacks (useStacks.ts): what the selected ones keep, and making a frame one. */
  stacks?: Stacks | undefined;
  /** More of the review round for the selection (the next version, for a frame). */
  children?: ComponentChildren;
}

/** What a frame shows of what it holds (clip.ts): `on` is `BoxShape.clip`. */
const CLIP_CHOICES: { value: "off" | "on"; label: string }[] = [{ value: "off", label: "Show all" }, { value: "on", label: "Clip to frame" }];

type PinnedSend = { id: ThreadId; note: Thread };
type CommentDraft = { text: string; pending?: PinnedSend; problem?: string };
const emptyComment: CommentDraft = { text: "" };
const matchesPinned = (value: Note | undefined, note: Thread) => value?.kind === "thread" &&
  value.frame === note.frame && value.shape === note.shape && value.author?.id === note.author?.id &&
  value.text === note.text && value.created === note.created;
const confirmsPinned = (entry: ReturnType<FeedbackRoom["get"]>, sent: PinnedSend) =>
  entry?.id === sent.id && !entry.pending && Number.isSafeInteger(entry.seq) && entry.seq > 0 &&
  entry.by === sent.note.author?.id && matchesPinned(entry.value, sent.note);

export function ReviewPanel(p: ReviewPanelProps) {
  const all = p.selection.map((id) => p.doc.get(id)).filter((s): s is Shape => !!s);
  // A shape of a kind this build does not know is named and can carry comments, and is never edited from here.
  const shapes = all.filter(isKnown);
  const unknown = all.length - shapes.length;
  const editable = p.selection.filter((id) => isKnown(p.doc.get(id)));
  const one = all.length === 1 ? all[0] : undefined;
  const known = one && isKnown(one) ? one : undefined;
  const lines = shapes.filter(isConnector);
  const oneId = one ? p.selection.find((id) => p.doc.has(id)) : undefined;
  const [problem, setProblem] = useState<string | null>(null);
  // The Inspector keeps private drafts only for its current board, comments room and author.
  const drafts = useMemo(() => new Map<string, CommentDraft>(), [p.draftScope, p.comments.room, p.me.id]);
  const shown = p.shown !== false;
  const opened = useMemo(() => ({ current: false }), [drafts]);
  if (shown) opened.current = true;
  const [, redrawDrafts] = useState(0);
  // Once opened, retain the same room listeners while hidden so pending replies can settle without a replay.
  useLayoutEffect(() => {
    const room = p.comments.room;
    if (!room || !opened.current) return;
    const settle = (key: string, draft: CommentDraft, confirmed: boolean) => {
      if (!confirmed) drafts.set(key, { text: draft.text, problem: "The comment was not posted. Your draft was kept." });
      else if (draft.text === draft.pending?.note.text) drafts.delete(key);
      else drafts.set(key, { text: draft.text });
      redrawDrafts(n => n + 1);
    };
    const change = room.subscribe("change", ({ entries }) => {
      for (const [key, draft] of drafts) {
        const sent = draft.pending;
        if (sent && entries.some(e => confirmsPinned(e, sent))) settle(key, draft, true);
      }
    });
    const conflict = room.subscribe("conflict", ({ id, mine, theirs }) => {
      for (const [key, draft] of drafts) {
        const sent = draft.pending;
        if (sent?.id === id && matchesPinned(mine, sent.note)) settle(key, draft, confirmsPinned(theirs, sent));
      }
    });
    return () => { change(); conflict(); };
  }, [p.comments.room, drafts, opened.current]);
  const draftKey = JSON.stringify([p.frame, oneId]);
  const open = useRef(shown), leaves = usePanelLeaves<HTMLElement>();
  useLayoutEffect(() => {
    open.current = shown;
    return () => { open.current = false; };
  }, [shown]);
  const close = (e: MouseEvent) => {
    if (!open.current) return;
    open.current = false;
    p.onClose(e.currentTarget as HTMLButtonElement);
  };
  const canCommit = () => open.current && !p.readOnly;
  useEffect(() => setProblem(null), [p.selection.join(",")]);
  const boxes = shapes.filter(isBox);
  const write = (patch: ShapePatch) => { if (!canCommit()) return; setProblem(null); p.onWrite(patchOps(p.doc, editable, patch)); };
  const clips = clipChoice(p.doc, p.selection);
  // Another shape picked: what the panel holds about it settles. Several shapes are one subject, however many a box select takes in.
  const body = useRef<HTMLDivElement>(null);
  useSettlePicked(body, shown ? oneId ?? (all.length ? "several" : "") : null);
  const title = one ? shapeName(one) : all.length ? `${all.length} shapes` : "Inspect";
  if (!shown) return null;

  const { status, error, room: commentsRoom } = p.comments;
  const removedDrafts = commentsRoom && !error && status !== "loading" && status !== "closed" && status !== "access-removed"
    ? [...drafts.entries()].flatMap(([key, draft]) => {
      if (!draft.text.trim() || draft.pending) return [];
      const [frame, shape] = JSON.parse(key) as [ShapeId | null, ShapeId | null];
      return frame && shape && !p.doc.has(shape) ? [{ key, frame: p.frameName(frame), text: draft.text }] : [];
    }) : [];

  return (
    <aside ref={leaves} class="chat review" aria-label="Inspect" data-mini-region="inspect" data-mini-region-label="Inspect">
      <header class="chat-head">
        <span class="chat-title">{title}</span>
        <IconButton icon="x" label="Close inspect" onClick={close} />
      </header>
      <ErrorNote error={problem} />
      <div ref={body} class="chat-log review-body">
        {!all.length && <p class="chat-note">Select a shape to edit it here and see the comments pinned to it.</p>}
        {removedDrafts.length > 0 && <details class="chat-note">
          <summary>Private comment drafts for removed shapes</summary>
          <p>These drafts were kept on this board and were not posted. Copy the text if you still need it.</p>
          {removedDrafts.map(draft => (
            <label key={draft.key} class="chat-input">
              <span>From {draft.frame}</span>
              <textarea class="inp" rows={2} aria-label={`Private comment draft for a removed shape, from ${draft.frame}`} value={draft.text} readOnly />
            </label>
          ))}
        </details>}
        {p.readOnly && all.length > 0 && <p class="chat-note" role="note">You can look but not edit: your access to this board is view only. <LinkButton onClick={() => mini.collab.who?.({ ask: true })}>Ask for access…</LinkButton></p>}
        {unknown > 0 && (
          <p class="chat-note" role="note" data-note="unknown-kind">
            {one ? "Mini does not recognise this shape, so it cannot be edited here. It stays on the board unchanged."
              : unknown === 1 ? "1 selected shape is not recognised by Mini and is left unchanged."
              : `${unknown} selected shapes are not recognised by Mini and are left unchanged.`}
          </p>
        )}
        {known && known.kind !== "frame" && (
          <Section title={known.kind === "text" ? "Text" : "Label"}>
            <TextEdit key={oneId} value={known.text ?? ""} disabled={p.readOnly} clearable={known.kind !== "text"}
              onCancel={() => setProblem(null)}
              onCommit={(t) => {
                if (!canCommit()) return;
                const r = textPatch(t);
                if ("problem" in r) { setProblem(r.problem); return; }
                const ops = patchOps(p.doc, editable, r.patch);
                setProblem(null);
                if (!ops.length) return true;
                if (p.onWriteConfirmed) return p.onWriteConfirmed(ops).then(result => result === "confirmed", () => false);
                if (p.onWrite(ops)) return true;
                setProblem("Could not save this text. Your edit is still here.");
                return false;
              }} />
          </Section>
        )}
        {lines.length > 0 && <LineEdit lines={lines} disabled={p.readOnly} onWrite={write} />}
        {known && oneId && isBox(known) && (
          <Section title="Position and size">
            <div class="review-grid" title={known.kind !== "frame" ? `X and Y are measured from the top-left corner of ${p.frame ? p.frameName(p.frame) : "the board"}.` : undefined}>
              {NUMBER_FIELDS.map(({ field, label, unit }) => (
                <NumberEdit key={`${oneId}:${field}`} field={field} label={label} unit={unit} value={fieldValue(known, field)} disabled={p.readOnly}
                  onCancel={() => setProblem(null)} onCommit={(raw) => {
                    if (!canCommit()) return "reset";
                    const r = numberPatch(field, raw);
                    if ("problem" in r) { setProblem(`${label}: ${r.problem}`); return "reset"; }
                    const ops = patchOps(p.doc, editable, r.patch);
                    setProblem(null);
                    if (!ops.length) return "reset";
                    if (p.onWriteConfirmed) return p.onWriteConfirmed(ops).then(
                      result => result === "confirmed" ? "applied" : "refused", () => "refused");
                    if (p.onWrite(ops)) return "applied";
                    setProblem(`${label}: Could not save. Your edit is here. Press Enter to try again.`);
                    return "refused";
                  }} />
              ))}
            </div>
            {known.kind !== "frame" && p.frame && <p class="review-hint">X and Y start at {p.frameName(p.frame)}'s top-left corner.</p>}
          </Section>
        )}
        {clips !== undefined && !p.readOnly && (
          <Section title="Frame">
            <div class="review-clip" title="When clipped, what reaches past the frame's edge is not drawn and cannot be clicked on the board. It is still listed in Layers.">
              <Segmented kind="choice" label={clips === "mixed" ? "Contents, mixed" : "Contents"} items={CLIP_CHOICES} value={clips}
                onChange={(choice) => { if (canCommit() && choice !== "mixed") { setProblem(null); p.onWrite(clipOps(p.doc, p.selection, choice === "on")); } }} />
            </div>
          </Section>
        )}
        {p.stacks && !p.readOnly && <StackSection doc={p.doc} selection={p.selection} stacks={p.stacks} />}
        {shapes.length > 0 && (
          <Section title="Colours">
            {boxes.length > 0 && <FillPick label="Fill" value={shared(boxes, "fill")} disabled={p.readOnly} onPick={(fill) => write({ fill })} />}
            <FillPick label="Outline" value={shared(shapes, "stroke")} disabled={p.readOnly} onPick={(stroke) => write({ stroke })} />
          </Section>
        )}
        {one && oneId && <PinnedComments key={draftKey} {...p} shape={oneId} kind={kindName(one.kind)} drafts={drafts} draftKey={draftKey} isOpen={() => open.current} onDraft={() => redrawDrafts(n => n + 1)} />}
        {p.children}
      </div>
    </aside>
  );
}

/** What the selected stacks keep; for what could be one, the three ways to make it. */
function StackSection({ doc, selection, stacks }: { doc: Doc; selection: readonly ShapeId[]; stacks: Stacks }) {
  const same = sharedStack(doc, selection), [id, more] = selection;
  if (same) return (
    <Section title="Stack">
      <StackFields now={same.now} onChange={(change) => stacks.set(same.ids, change)} onLoose={id !== undefined && more === undefined ? () => stacks.loose(id) : undefined} onPlain={() => stacks.plain(same.ids)} />
    </Section>
  );
  if (stacks.can() !== "make") return null;
  return (
    <Section title="Stack">
      <p class="review-hint">Keeps the spacing between items and makes room as they change.</p>
      <div class="stack-make">
        {(["row", "column", "grid"] as const).map((dir) => <Button key={dir} size="sm" label={`Stack in a ${dir}`} onClick={() => stacks.make(dir)}><span class="stack-pick"><StackIcon dir={dir} />{dir === "row" ? "Row" : dir === "column" ? "Column" : "Grid"}</span></Button>)}
      </div>
    </Section>
  );
}

function Section(p: { title: string; titleRef?: RefObject<HTMLHeadingElement> | undefined; children: ComponentChildren }) {
  return (
    <section class="review-section" aria-label={p.title}>
      <h3 class="review-title" ref={p.titleRef} tabIndex={p.titleRef ? -1 : undefined}>{p.title}</h3>
      {p.children}
    </section>
  );
}

/** The button just pressed is about to go: its field takes the keyboard, which would fall to the page. */
function giveTo(field: RefObject<HTMLElement> | undefined, e: MouseEvent): void {
  const button = e.currentTarget;
  if (button instanceof HTMLElement && button.ownerDocument.activeElement === button) field?.current?.focus({ preventScroll: true });
}

type NumberCommit = "applied" | "reset" | "refused";

/** Ordinary edits commit on Enter or blur. A newer board value needs deliberate review first. */
function NumberEdit(p: { field: NumberField; label: string; unit: string; value: number; disabled: boolean; onCancel(): void; onCommit(raw: string): NumberCommit | Promise<NumberCommit> }) {
  type Draft = { text: string; base: number };
  const [draft, paintDraft] = useState<Draft | null>(null);
  const draftNow = useRef<Draft | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const conflictId = useId();
  const live = useRef(true);
  const boardNow = useRef(p.value);
  boardNow.current = p.value;
  useLayoutEffect(() => () => { live.current = false; }, []);
  const last = useRef<{ text: string; against: number; accepted: boolean } | null>(null);
  const composing = useRef(false);
  const pending = useRef<Draft | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const board = String(p.value);
  const conflict = !!draft && draft.base !== p.value && draft.text.trim() !== board;
  const setDraft = (next: Draft | null) => { draftNow.current = next; paintDraft(next); };
  const update = (text: string) => {
    setUnconfirmed(false);
    setDraft({ text, base: draftNow.current?.base ?? p.value });
  };
  const reset = () => {
    last.current = null;
    setUnconfirmed(false);
    setDraft(null);
    if (field.current) field.current.value = board;
  };
  useLayoutEffect(() => {
    if (!pending.current && !unconfirmed && !composing.current && draft?.text.trim() === board) reset();
  }, [draft, board, waiting, unconfirmed]);
  const commit = (el: HTMLInputElement, explicit = false, reviewed?: Draft) => {
    if (!live.current || boardNow.current !== p.value || p.disabled || composing.current || pending.current) return;
    const editing = draftNow.current;
    if (editing && editing.base !== p.value && reviewed !== editing) return;
    if (el.value.trim() === board || (el.value === last.current?.text && last.current.against === p.value &&
        (last.current.accepted || !explicit))) return;
    const result = p.onCommit(el.value);
    if (typeof result === "string") {
      if (result === "reset") reset();
      else last.current = { text: el.value, against: p.value, accepted: result === "applied" };
      return;
    }
    const submitted = editing ?? { text: el.value, base: p.value };
    if (!editing) setDraft(submitted);
    pending.current = submitted;
    setWaiting(true);
    void result.then(outcome => {
      if (!live.current || pending.current !== submitted) return;
      pending.current = null;
      setWaiting(false);
      // A late receipt can retire only the submitted draft, not newer typing.
      if (draftNow.current !== submitted) return;
      if (outcome === "applied" || outcome === "reset") {
        last.current = null;
        setUnconfirmed(false);
        setDraft(null);
      } else {
        last.current = { text: submitted.text, against: p.value, accepted: false };
        setUnconfirmed(true);
      }
    });
  };
  return (
    <div>
      <label class="review-field">
        <span>{p.label}</span>
        <input ref={field} type="text" inputMode="decimal" aria-label={`${p.label} in ${p.unit === "°" ? "degrees" : "pixels"}`}
          aria-describedby={conflict ? conflictId : undefined} value={draft?.text ?? board} disabled={p.disabled} data-field={p.field}
          onInput={(e) => update(e.currentTarget.value)}
          onCompositionStart={(e) => { composing.current = true; update(e.currentTarget.value); }}
          onCompositionEnd={(e) => { composing.current = false; update(e.currentTarget.value); }}
          onBlur={(e) => commit(e.currentTarget)}
          onKeyDown={(e) => {
            if (composing.current || e.isComposing || e.keyCode === 229) return;
            if (e.key === "Enter") {
              e.preventDefault();
              if (!e.repeat) commit(e.currentTarget, true);
            }
            if (e.key === "Escape" && !pending.current) {
              e.preventDefault();
              reset();
              p.onCancel();
            }
          }} />
        <span class="review-unit" aria-hidden="true">{p.unit}</span>
      </label>
      {waiting && <p class="review-hint" role="status">Waiting to confirm {p.label.toLowerCase()}…</p>}
      {!waiting && unconfirmed && !conflict && <p class="review-hint" role="status">Mini could not confirm this edit. Your edit was kept.</p>}
      {!waiting && conflict && <div>
        <p class="review-hint" id={conflictId} role="status">{p.label} changed on the board to {p.value}{p.unit}. Your edit was kept.</p>
        <Button size="sm" kind="ghost" onClick={event => {
          if (!live.current || boardNow.current !== p.value || draft !== draftNow.current) return;
          const source = event.currentTarget;
          reset();
          p.onCancel();
          if (!(source instanceof HTMLButtonElement)) return;
          const doc = source.ownerDocument, target = field.current;
          // Keep typing in the same number field when its deliberate choice removes the focused button.
          if (target?.isConnected && !target.disabled && target.ownerDocument === doc &&
              doc.hasFocus() && !frameHidden(doc) && doc.activeElement === source) target.focus({ preventScroll: true });
        }}>Use board {p.label.toLowerCase()}</Button>
        <Button size="sm" disabled={p.disabled} onClick={(e) => {
          giveTo(field, e);
          if (draft && draft === draftNow.current && field.current) commit(field.current, true, draft);
        }}>Apply my {p.label.toLowerCase()}</Button>
      </div>}
    </div>
  );
}

/** A teammate can revise the same text while this private edit is still in progress. */
function TextEdit(p: { value: string; disabled: boolean; clearable: boolean; onCancel(): void; onCommit(text: string): boolean | Promise<boolean> | undefined }) {
  type Draft = { text: string; base: string };
  const [draft, paintDraft] = useState<Draft>();
  const draftNow = useRef<Draft>();
  const pending = useRef<Draft>();
  const [waiting, setWaiting] = useState(false);
  const [refused, setRefused] = useState<string>();
  const attempted = useRef<{ text: string; against: string; accepted: boolean }>();
  const field = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const statusId = useId();
  const live = useRef(true);
  const boardNow = useRef(p.value);
  boardNow.current = p.value;
  useLayoutEffect(() => () => { live.current = false; }, []);
  const conflict = !!draft && draft.base !== p.value && draft.text !== p.value;
  const clear = () => {
    attempted.current = undefined;
    draftNow.current = undefined;
    setRefused(undefined);
    paintDraft(undefined);
    if (field.current) field.current.value = boardNow.current;
  };
  const reset = () => { clear(); p.onCancel(); };
  useLayoutEffect(() => {
    if (!pending.current && refused === undefined && !composing.current && draft?.text === p.value) clear();
  }, [draft, p.value, waiting, refused]);
  const update = (text: string) => {
    const next = { text, base: draftNow.current?.base ?? p.value };
    draftNow.current = next;
    paintDraft(next);
    if (attempted.current?.text !== text) { attempted.current = undefined; setRefused(undefined); }
  };
  const commit = (now: string, retry = false, reviewed?: Draft) => {
    if (!live.current || boardNow.current !== p.value || p.disabled || composing.current || pending.current) return;
    const editing = draftNow.current;
    if (editing && editing.base !== p.value && reviewed !== editing) return;
    if (!now.trim()) {
      if (!p.clearable) { reset(); return; }
      if (!retry) return; // An empty label only becomes a board edit on an explicit press, never on blur.
      if (now !== "") { now = ""; update(now); }
    }
    const prior = attempted.current;
    if (now === p.value || (prior?.text === now && prior.against === p.value && (!retry || prior.accepted))) return;
    const result = p.onCommit(now);
    if (result === undefined) return;
    if (typeof result === "boolean") {
      attempted.current = { text: now, against: p.value, accepted: result };
      setRefused(result ? undefined : now);
      return;
    }
    const submitted = draftNow.current ?? { text: now, base: p.value };
    draftNow.current = submitted;
    paintDraft(submitted);
    pending.current = submitted;
    setWaiting(true);
    void result.then(confirmed => {
      if (!live.current || pending.current !== submitted) return;
      pending.current = undefined;
      setWaiting(false);
      // An optimistic board value is not a receipt, and a real receipt only settles its own draft.
      if (draftNow.current !== submitted) return;
      if (confirmed) clear();
      else {
        attempted.current = { text: submitted.text, against: boardNow.current, accepted: false };
        setRefused(submitted.text);
      }
    });
  };
  return (<>
    <label class="chat-input">
      <textarea class="inp" rows={3} aria-label="Text" aria-describedby={waiting || conflict || refused !== undefined ? statusId : undefined} ref={field} value={draft?.text ?? p.value} disabled={p.disabled}
        onInput={(e) => update(e.currentTarget.value)}
        onCompositionStart={(e) => { composing.current = true; update(e.currentTarget.value); }}
        onCompositionEnd={(e) => { composing.current = false; update(e.currentTarget.value); }}
        onKeyDown={(e) => {
          if (e.key !== "Escape" || pending.current || p.disabled || composing.current || e.isComposing || e.keyCode === 229) return;
          e.preventDefault();
          reset();
        }}
        onBlur={(e) => commit(e.currentTarget.value)} />
    </label>
    {waiting ? <p class="review-hint" id={statusId} role="status">Waiting to confirm this text edit…</p>
      : conflict ? <div>
      <p class="review-hint" id={statusId} role="status">Board text changed. Your edit was kept.</p>
      <p class="chat-body">{p.value || "The board text is empty."}</p>
      <Button size="sm" kind="ghost" onClick={event => {
        if (!live.current || pending.current || boardNow.current !== p.value || draft !== draftNow.current) return;
        const source = event.currentTarget;
        reset();
        if (!(source instanceof HTMLButtonElement)) return;
        const doc = source.ownerDocument, target = field.current;
        // This explicit choice removes its own button. Keep the same editor usable without taking newer focus.
        if (target?.isConnected && !target.disabled && target.ownerDocument === doc && doc.hasFocus() && doc.activeElement === source)
          target.focus({ preventScroll: true });
      }}>Use board text</Button>
      <Button size="sm" disabled={p.disabled} onClick={(e) => {
        giveTo(field, e);
        if (draft && draft === draftNow.current && field.current) commit(field.current.value, true, draft);
      }}>Apply my text</Button>
    </div> : p.clearable && draft && !draft.text.trim() && p.value && refused === undefined ? <Button size="sm" disabled={p.disabled} onClick={(e) => {
      giveTo(field, e);
      if (draft === draftNow.current && field.current) commit(field.current.value, true, draft);
    }}>Clear label</Button> : refused !== undefined && <div>
      <p class="review-hint" id={statusId} role="status">Could not save this text edit. Your edit was kept.</p>
      <Button size="sm" disabled={p.disabled} onClick={(e) => {
        giveTo(field, e);
        if (attempted.current?.text === refused && field.current?.value === refused) commit(refused, true);
      }}>Retry text edit</Button>
    </div>}
  </>);
}

const ROUTES: { value: Route; label: string }[] = [{ value: "elbow", label: "Elbow" }, { value: "straight", label: "Straight" }];
const HEADS: { value: Head; label: string }[] = [{ value: "none", label: "None" }, { value: "arrow", label: "Arrow" }];

/** The selected connectors' settings: how the line is drawn (for all of them), and for one connector how it runs and what each end is drawn with. */
function LineEdit(p: { lines: Connector[]; disabled: boolean; onWrite(patch: ShapePatch): void }) {
  const set = (patch: ShapePatch) => { if (!p.disabled) p.onWrite(patch); };
  const one = p.lines.length === 1 ? p.lines[0] : undefined;
  const style = lineChoice(p.lines);
  return (
    <Section title="Line">
      {one && <Segmented kind="choice" label="Route" items={ROUTES} value={one.route} onChange={(route) => set({ route })} />}
      {one && <Segmented kind="choice" label="Start" items={HEADS} value={one.fromHead} onChange={(fromHead) => set({ fromHead })} />}
      {one && <Segmented kind="choice" label="End" items={HEADS} value={one.toHead} onChange={(toHead) => set({ toHead })} />}
      <Segmented kind="choice" label={style === "mixed" ? "Line style, mixed" : "Line style"} items={LINE_CHOICES} value={style ?? "plain"} onChange={(choice) => { if (choice !== "mixed") set(linePatch(choice)); }} />
    </Section>
  );
}

function FillPick(p: { label: string; value: Fill | "mixed" | undefined; disabled: boolean; onPick(fill: Fill): void }) {
  return (
    <fieldset class="review-fills" aria-label={p.value === "mixed" ? `${p.label}, mixed` : p.label}>
      <span class="review-fills-label" aria-hidden="true">{p.label}</span>
      {FILLS.map((f) => (
        <button key={f} type="button" class="review-swatch" data-fill={f} aria-pressed={p.value === f} title={FILL_LABEL[f]} aria-label={FILL_LABEL[f]} disabled={p.disabled}
          onClick={() => { if (isFill(f)) p.onPick(f); }} />
      ))}
    </fieldset>
  );
}

/** The threads pinned to the one selected shape, and a composer that pins a new one to it. */
function PinnedComments(p: ReviewPanelProps & {
  shape: ShapeId; kind: string; drafts: Map<string, CommentDraft>; draftKey: string; isOpen(): boolean; onDraft(): void;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  useLayoutEffect(() => { composing.current = false; }, [p.drafts]);
  // The box is off while a comment is sent, and the browser drops the keyboard then: it comes back with the answer.
  const sentFrom = useRef(false);
  const problemId = useId();
  const sending = !!p.drafts.get(p.draftKey)?.pending;
  useLayoutEffect(() => {
    if (sending || !sentFrom.current) return;
    sentFrom.current = false;
    const field = box.current, at = document.activeElement;
    if (field && document.hasFocus() && (!at || at === document.body || at.matches(":disabled"))) field.focus({ preventScroll: true });
  });
  const { room, status, error, onRetryOpen } = p.comments;
  const accessEnded = status === "access-removed" || status === "closed";
  if (error || accessEnded) {
    return <Section title="Comments here" titleRef={p.commentsTitleRef}>
      <ErrorNote error={error ?? "Comments are no longer available here."} />
      {error && !accessEnded && onRetryOpen && <Button type="button" size="sm" kind="ghost" onClick={(e) => {
        if (!p.isOpen()) return;
        giveTo(p.commentsTitleRef, e);
        onRetryOpen();
      }}>Retry opening comments</Button>}
    </Section>;
  }
  if (status === "loading") {
    return <Section title="Comments here" titleRef={p.commentsTitleRef}><p class="chat-note" role="status"><Spinner /> Loading comments…</p></Section>;
  }
  const { frame } = p;
  const canWrite = !!room && !p.comments.readOnly && !p.comments.full && !!frame;
  const read = () => p.drafts.get(p.draftKey) ?? emptyComment;
  const { text, pending: busy, problem } = read();
  const earlier = [...p.drafts.entries()].flatMap(([key, draft]) => {
    if (key === p.draftKey || !draft.text || draft.pending) return [];
    const [from, shape] = JSON.parse(key) as [ShapeId | null, ShapeId | null];
    return shape === p.shape && from ? [{ key, name: p.frameName(from), text: draft.text }] : [];
  });
  const edit = (next: CommentDraft) => {
    if (next.text || next.pending || next.problem) p.drafts.set(p.draftKey, next);
    else p.drafts.delete(p.draftKey);
    p.onDraft();
  };
  // A teammate can move this shape without moving threads already filed under its previous frame.
  const filedFrames = [...new Set(p.threads.map(thread => thread.orphan ? null : thread.value.frame))];
  const open = p.threads.filter((v) => !v.value.resolved && !v.pending).length;
  const unconfirmed = p.threads.filter((v) => v.pending).length;
  const submit = async () => {
    if (!p.isOpen() || !canWrite || !room || !frame || read().pending || composing.current || !box.current) return;
    const draft = box.current.value;
    if (p.pinnedCommentCurrent?.(p.shape, frame) === false) {
      edit({ ...read(), text: draft, problem: "This comment’s target changed. Your draft was kept." });
      return;
    }
    const why = textProblem(draft);
    if (why) { edit({ ...read(), problem: why }); return; }
    const pending = { id: noteId("t"), note: newThread(frame, p.me, draft, Date.now(), p.shape) };
    sentFrom.current = !!box.current.closest(".chat-compose")?.contains(document.activeElement);
    edit({ text: draft, pending });
    try {
      const saved = await room.update(pending.id, pending.note);
      const latest = read();
      if (latest.pending !== pending) return; // An exact receipt already settled this submission.
      // An incomplete reply isn't permission to clear the draft or send it again.
      if (!confirmsPinned(saved, pending) && !confirmsPinned(room.get(pending.id), pending)) return;
      edit({ text: latest.text === draft ? "" : latest.text });
    } catch (e) {
      if (read().pending !== pending) return;
      edit({ text: read().text, problem: isCollabPermissionError(e)
        ? "Your access to this board is view only, so the comment was not added." : explain(e) });
    }
  };
  return (
    <Section title="Comments here" titleRef={p.commentsTitleRef}>
      <ErrorNote id={problemId} error={problem} />
      {busy && <p class="chat-note" role="status">Waiting for confirmation of your comment…</p>}
      {status === "offline" && <p class="chat-note" role="status">You are offline. Comments may be out of date.</p>}
      {p.threads.length > 0
        ? <p class="chat-note" role="status">{unconfirmed ? `${open} open, ${unconfirmed} awaiting confirmation` : open ? plural(open, "open thread") : "Every thread here is resolved"}</p>
        : status !== "offline" && <p class="chat-note">No comments pinned to this {p.kind.toLowerCase()} yet.</p>}
      {p.threads.length > 0 && (
        <ol class="review-threads" aria-label="Threads pinned here">
          {p.threads.map((v) => (
            <li key={v.id} class="chat-msg" data-resolved={v.value.resolved && !v.pending ? "" : undefined}>
              <div class="chat-meta fb-by">{v.value.author ? <><Avatar name={v.value.author.name || "?"} size={22} /><span class="chat-who">{v.value.author.id === p.me.id ? "You" : v.value.author.name || "Someone"}</span></> : <QuestionFrom />}
                {v.pending ? <Pill kind="warn">Awaiting confirmation</Pill> : v.value.resolved ? <Pill kind="ok" icon="check">Resolved</Pill> : v.replies.length > 0 && <span>{v.replies.length === 1 ? "1 reply" : `${v.replies.length} replies`}</span>}</div>
              <p class="chat-body">{v.value.text}</p>
            </li>
          ))}
        </ol>
      )}
      {filedFrames.map(filed => (
        <Button key={filed ?? "overview"} size="sm" kind="ghost" class="flush" onClick={(e) => { if (p.isOpen()) p.onOpenComments(filed, e.currentTarget); }}>
          {filedFrames.length === 1 ? "Reply in Comments"
            : filed ? `Reply in Comments on ${p.frameName(filed)}` : "Reply in All Comments"}
        </Button>
      ))}
      {!p.frame && <p class="chat-note" role="note">Put this shape in a frame to comment on it.</p>}
      {room && p.frame && p.comments.full && <p class="chat-note" role="note">This board holds the most comments it can. Nothing new can be added.</p>}
      {room?.capabilities.canRead && frame && p.comments.full && !p.comments.readOnly &&
        (status === "live" || status === "offline") && !busy && text.trim() &&
        <div class="chat-compose">
          <label class="chat-input">Unsent comment for this shape
            <textarea class="inp" rows={2} aria-label="Unsent comment for this shape" value={text} readOnly />
          </label>
        </div>}
      {earlier.length > 0 && <details class="chat-note">
        <summary>Private comment drafts from another frame</summary>
        <p>These drafts were kept on this board and were not moved or posted.</p>
        {earlier.map(draft => (
          <label key={draft.key} class="chat-input">
            <span>From {draft.name}</span>
            <textarea class="inp" rows={2} aria-label={`Private comment draft from ${draft.name}`} value={draft.text} readOnly />
          </label>
        ))}
      </details>}
      {canWrite && (
        <div class="chat-compose">
          <label class="chat-input">
            <textarea ref={box} class="inp" rows={2} aria-label={`Comment on this ${p.kind.toLowerCase()}`} placeholder={`Comment on this ${p.kind.toLowerCase()}`} value={text} maxLength={MAX_COMMENT} disabled={!!busy} aria-describedby={problem ? problemId : undefined}
              onInput={(e) => edit({ ...read(), text: (e.currentTarget as HTMLTextAreaElement).value })}
              onCompositionStart={() => { composing.current = true; }}
              onCompositionEnd={() => { composing.current = false; }}
              onKeyDown={(e) => {
                if (e.defaultPrevented || e.key !== "Enter" || e.shiftKey || composing.current || e.isComposing || e.keyCode === 229) return;
                e.preventDefault();
                if (!e.repeat) void submit();
              }} />
          </label>
          <Button size="sm" kind={text.trim() ? "primary" : undefined} disabled={!!busy || !text.trim()} onClick={() => void submit()}>Comment</Button>
        </div>
      )}
    </Section>
  );
}

// ------------------------------------------------------------------ next version (Review round, part 2)

export interface RoundAnswer { comment: string; done: boolean; note: string }

export interface NextVersionProps {
  frame: ShapeId;
  /** What the frame is called on the board, with its round. */
  label: string;
  /** How many open comments this round would answer. */
  open: number;
  /** The frame's lineage, first round first. */
  chain: readonly { id: ShapeId; label: string; exists: boolean }[];
  /** This device's draft, when it is for this frame. */
  draft: Draft | null;
  /** Another frame's draft is in progress or waiting to be placed. */
  busyElsewhere: boolean;
  onDiscardRemovedDraft?: (() => void) | undefined;
  /** Why a round cannot start now, or null when it can. */
  blocked: string | null;
  historyError?: string | null;
  onRetryHistory?: (() => void) | undefined;
  /** The ready draft, or this round beside the one before, for the picture. */
  compare: Compare | null;
  /** The ready draft's answers, with the comment each one answers. */
  answers: readonly RoundAnswer[];
  placing: boolean;
  onDraft(): boolean;
  onPlace(): void;
  onDiscard(): void;
  onShow(id: ShapeId): void;
}

export function NextVersion(p: NextVersionProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const draftFrom = (event: MouseEvent) => {
    const button = event.currentTarget;
    const title = heading.current;
    const doc = title?.ownerDocument;
    const owns = () => button instanceof HTMLButtonElement && !!doc && doc.hasFocus() && !frameHidden(doc) && doc.activeElement === button;
    const focused = owns();
    const started = p.onDraft();
    // The draft action is about to leave. Never move focus on an Agent reply or to a placement control.
    if (started && focused && title?.isConnected && title === heading.current && owns()) title.focus({ preventScroll: true });
  };
  const ready = p.draft?.status === "ready" ? p.draft : null;
  const idx = p.chain.findIndex((c) => c.id === p.frame);
  const before = idx > 0 ? p.chain[idx - 1] : undefined;
  return (
    <>
      <Section title="Next version" titleRef={heading}>
        {p.historyError && <ErrorNote error={p.historyError} />}
        {p.onRetryHistory && <Button size="sm" kind="ghost" onClick={(e) => { giveTo(heading, e); p.onRetryHistory?.(); }}>Retry opening version history</Button>}
        {p.draft?.status === "drafting" && (
          <p class="chat-note review-drafting" role="status"><Spinner /> Mini is drawing the next version from {plural(p.open, "comment")}…</p>
        )}
        {p.draft?.status === "problem" && <ErrorNote error={p.draft.problem} />}
        {ready ? (
          <>
            {ready.proposal.summary && <p class="review-summary">{ready.proposal.summary}</p>}
            {p.compare && <Onion compare={p.compare} then="Now" next="Draft" />}
            {p.answers.length > 0 && (
              <ul class="review-answers" aria-label="What happens to each comment">
                {p.answers.map((a, i) => (
                  <li key={i} data-done={a.done ? "" : undefined}>
                    <Pill kind={a.done ? "ok" : "neutral"}>{a.done ? "Done" : "Left as is"}</Pill>
                    <span class="review-answer-text"><q>{a.comment}</q>{a.note && <> {a.note}</>}</span>
                  </li>
                ))}
              </ul>
            )}
            <p class="review-hint">Only you can see this draft. Placing it adds it beside {p.label} for everyone on the board, as one change you can undo, and answers each comment in its thread.</p>
            <div class="review-actions">
              <Button size="sm" kind="ghost" onClick={p.onDiscard} disabled={p.placing}>Discard</Button>
              <Button size="sm" kind="primary" onClick={p.onPlace} disabled={p.placing || !!p.blocked}>{p.placing ? "Placing…" : `Place beside ${p.label}`}</Button>
            </div>
          </>
        ) : p.draft?.status !== "drafting" && (
          <>
            <p class="review-hint">{p.open ? `Mini can turn the ${plural(p.open, "open comment")} on ${p.label} into its next version, drawn beside it.` : `When ${p.label} has open comments, Mini can turn them into its next version.`}</p>
            {p.blocked && p.open > 0 && <p class="review-hint" role="note">{p.blocked}</p>}
            {p.onDiscardRemovedDraft ? <>
              <p class="review-hint" role="note">The frame for your other draft was removed. Discarding that local draft will not change the board.</p>
              <Button size="sm" kind="ghost" onClick={p.onDiscardRemovedDraft}>Discard local draft for removed frame</Button>
            </> : p.busyElsewhere && <p class="review-hint" role="note">Mini is already drafting another frame's next version.</p>}
            <div class="review-actions">
              <Button size="sm" icon="agent" disabled={!p.open || !!p.blocked || p.busyElsewhere} onClick={draftFrom}>
                {p.draft?.status === "problem" ? "Try again" : "Draft next version"}
              </Button>
            </div>
          </>
        )}
      </Section>
      {p.chain.length > 1 && (
        <Section title="Versions">
          <ol class="review-chain" aria-label={`Versions of ${p.label}`}>
            {p.chain.map((c, i) => (
              <li key={c.id}>
                <button type="button" class="review-round" aria-current={c.id === p.frame ? "true" : undefined} disabled={!c.exists}
                  aria-label={`v${i + 1}: ${c.label}${c.exists ? "" : " (removed)"}`}
                  title={c.exists ? c.label : `${c.label} (removed)`} onClick={() => p.onShow(c.id)}>v{i + 1}</button>
              </li>
            ))}
          </ol>
          {!ready && before && p.compare && <Onion compare={p.compare} then={`v${idx}`} next={`v${idx + 1}`} placed />}
        </Section>
      )}
    </>
  );
}

const MARK: Record<Change, string | undefined> = { new: "var(--ok)", changed: "var(--progress)", same: undefined };

/**
 * Then and Next in one picture: drag between them like tracing paper. On the newer side, added shapes are outlined green
 * and changed ones blue; on the older side, shapes the newer one dropped are outlined red. Colours are the theme's tokens.
 */
export function Onion(p: { compare: Compare; then: string; next: string; placed?: boolean }) {
  const [t, setT] = useState(100);
  const captionId = useId();
  const { before: then, after: next, counts } = p.compare;
  const w = Math.max(then.w, next.w, 1), h = Math.max(then.h, next.h, 1), pad = Math.max(w, h) * 0.02;
  const parts = [
    counts.added && `${counts.added} added`, counts.changed && `${counts.changed} changed`, counts.removed && `${counts.removed} removed`,
  ].filter(Boolean).join(", ") || "No shapes changed";
  return (
    <figure class="review-onion">
      <svg viewBox={`${-pad} ${-pad} ${w + pad * 2} ${h + pad * 2}`} role="img" aria-label={`${p.then} and ${p.next}: ${parts}`}>
        <g opacity={1 - t / 100} data-layer="then">
          <rect x={0} y={0} width={then.w} height={then.h} class="review-onion-frame" />
          {then.pieces.map((s) => <PieceMark key={s.id} s={s} mark={then.removed.has(s.id) ? "var(--danger)" : undefined} dashed />)}
        </g>
        <g opacity={t / 100} data-layer="next">
          <rect x={0} y={0} width={next.w} height={next.h} class="review-onion-frame" />
          {next.pieces.map((s, i) => <PieceMark key={i} s={s} mark={MARK[s.change]} />)}
        </g>
      </svg>
      <label class="review-onion-slide">
        <span>{p.then}</span>
        <input type="range" min={0} max={100} value={t} aria-label={`From ${p.then} to ${p.next}`}
          aria-describedby={p.placed ? captionId : undefined}
          aria-valuetext={t === 0 ? `${p.then} only` : t === 100 ? `${p.next} only` : `${p.then}: ${100 - t}%, ${p.next}: ${t}%`}
          onInput={(e) => setT(Number((e.currentTarget as HTMLInputElement).value))} />
        <span>{p.next}</span>
      </label>
      <figcaption class="review-hint" id={p.placed ? captionId : undefined}>
        {parts}{p.placed && " · Shows the frames on this board, not saved snapshots."}
      </figcaption>
    </figure>
  );
}

function PieceMark(p: { s: Piece; mark?: string; dashed?: boolean }) {
  const { s } = p;
  const [fill, stroke] = FILL_TOKENS[s.fill][0] ? [`var(${FILL_TOKENS[s.fill][0]})`, ""] : ["none", ""];
  const line = s.stroke !== "none" ? `var(${FILL_TOKENS[s.stroke][1]})` : stroke || "none";
  const turn = s.rot ? `rotate(${s.rot} ${s.x + s.w / 2} ${s.y + s.h / 2})` : undefined;
  const shape = s.kind === "ellipse"
    ? <ellipse cx={s.x + s.w / 2} cy={s.y + s.h / 2} rx={s.w / 2} ry={s.h / 2} fill={fill} stroke={line} vector-effect="non-scaling-stroke" />
    : <rect x={s.x} y={s.y} width={s.w} height={s.h} fill={s.kind === "frame" ? "none" : fill} stroke={s.kind === "frame" ? "var(--hair3)" : line} vector-effect="non-scaling-stroke" />;
  const words = s.kind === "text" && s.text?.trim() ? s.text.trim().split("\n")[0].slice(0, 60) : "";
  return (
    <g transform={turn}>
      {shape}
      {words && <text x={s.x} y={s.y + Math.min(s.h, 16)} font-size={Math.min(16, Math.max(6, s.h * 0.8))} class="review-onion-text">{words}</text>}
      {p.mark && <rect x={s.x - 3} y={s.y - 3} width={s.w + 6} height={s.h + 6} fill="none" stroke={p.mark} stroke-width={2} stroke-dasharray={p.dashed ? "4 3" : undefined} vector-effect="non-scaling-stroke" data-mark="" />}
    </g>
  );
}
