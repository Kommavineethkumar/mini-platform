// Review round's Inspect panel (Labs, off by default): edit the selected shape right on the canvas, and read or add the
// comments pinned to it. Every edit is an ordinary canvas change (undoable, live for everyone on the board); a comment
// is an ordinary thread in the board's comments room, pinned to the shape and shown on its frame for everyone else.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { isCollabPermissionError } from "@mini/sdk";
import { Button, ErrorNote, IconButton, Pill } from "@mini/kit";
import { MAX_COMMENT, newThread, noteId, textProblem, type Author, type ThreadView } from "./feedback";
import { FILLS, type Doc, type DocOp, type Fill, type Shape, type ShapeId } from "./model";
import type { FeedbackRoom } from "./panelHooks";
import {
  FILL_LABEL, KIND_LABEL, NUMBER_FIELDS, fieldValue, isFill, numberPatch, patchOps, shapeName, shared, textPatch,
  type NumberField,
} from "./review";

const explain = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export interface ReviewPanelProps {
  doc: Doc;
  selection: readonly ShapeId[];
  readOnly: boolean;
  /** Writes the change as one undoable step; false when nothing was written. */
  onWrite(ops: DocOp[]): boolean;
  /** The frame a comment on the one selected shape belongs to (the shape itself when it is a frame). */
  frame: ShapeId | null;
  frameName(id: ShapeId): string;
  /** The threads whose marker is on the one selected shape. */
  threads: readonly ThreadView[];
  comments: { room: FeedbackRoom | null; readOnly: boolean; full: boolean };
  me: Author;
  onOpenComments(frame: ShapeId): void;
  onClose(): void;
  /** More of the review round for the selection (the next version, for a frame). */
  children?: ComponentChildren;
}

export function ReviewPanel(p: ReviewPanelProps) {
  const shapes = p.selection.map((id) => p.doc.get(id)).filter((s): s is Shape => !!s);
  const one = shapes.length === 1 ? shapes[0] : undefined;
  const oneId = one ? p.selection.find((id) => p.doc.has(id)) : undefined;
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => setProblem(null), [p.selection.join(",")]);
  const write = (patch: Partial<Shape>) => { setProblem(null); p.onWrite(patchOps(p.doc, p.selection, patch)); };
  const title = one ? shapeName(one) : shapes.length ? `${shapes.length} shapes` : "Inspect";

  return (
    <aside class="chat review" aria-label="Inspect" data-mini-region="inspect" data-mini-region-label="Inspect">
      <header class="chat-head">
        <span class="chat-title">{title}</span>
        <IconButton icon="x" label="Close Inspect" onClick={p.onClose} />
      </header>
      <ErrorNote error={problem} />
      <div class="chat-log review-body">
        {!shapes.length && <p class="chat-note">Select a shape to edit it here and see the comments pinned to it.</p>}
        {p.readOnly && shapes.length > 0 && <p class="chat-note" role="note">You can look but not edit: your access to this canvas is view only.</p>}
        {one && one.kind === "text" && (
          <Section title="Text">
            <TextEdit key={`${oneId}:${one.text ?? ""}`} value={one.text ?? ""} disabled={p.readOnly}
              onCommit={(t) => { const r = textPatch(t); if ("problem" in r) setProblem(r.problem); else write(r.patch); }} />
          </Section>
        )}
        {one && oneId && (
          <Section title="Position and size">
            <div class="review-grid">
              {NUMBER_FIELDS.map(({ field, label, unit }) => (
                <NumberEdit key={`${oneId}:${field}:${fieldValue(one, field)}`} field={field} label={label} unit={unit} value={fieldValue(one, field)} disabled={p.readOnly}
                  onCommit={(raw) => { const r = numberPatch(field, raw); if ("problem" in r) { setProblem(`${label}: ${r.problem}`); return false; } write(r.patch); return true; }} />
              ))}
            </div>
            {one.kind !== "frame" && <p class="review-hint">X and Y are measured from the top-left corner of {p.frame ? p.frameName(p.frame) : "the canvas"}.</p>}
          </Section>
        )}
        {shapes.length > 0 && (
          <Section title="Colours">
            <FillPick label="Fill" value={shared(shapes, "fill")} disabled={p.readOnly} onPick={(fill) => write({ fill })} />
            <FillPick label="Outline" value={shared(shapes, "stroke")} disabled={p.readOnly} onPick={(stroke) => write({ stroke })} />
          </Section>
        )}
        {one && oneId && <PinnedComments {...p} shape={oneId} kind={KIND_LABEL[one.kind]} onProblem={setProblem} />}
        {p.children}
      </div>
    </aside>
  );
}

function Section(p: { title: string; children: ComponentChildren }) {
  return (
    <section class="review-section" aria-label={p.title}>
      <h3 class="review-title">{p.title}</h3>
      {p.children}
    </section>
  );
}

/** A number typed and written on Enter or when the field loses focus; Escape puts the shape's value back. */
function NumberEdit(p: { field: NumberField; label: string; unit: string; value: number; disabled: boolean; onCommit(raw: string): boolean }) {
  const [text, setText] = useState(String(p.value));
  // Enter writes, and the blur that may follow must not write the same text again.
  const last = useRef<string | null>(null);
  const commit = (el: HTMLInputElement) => {
    if (el.value.trim() === String(p.value) || el.value === last.current) return;
    last.current = el.value;
    if (!p.onCommit(el.value)) { last.current = null; setText(String(p.value)); }
  };
  return (
    <label class="review-field">
      <span>{p.label}</span>
      <input type="text" inputMode="decimal" aria-label={`${p.label} in ${p.unit === "°" ? "degrees" : "pixels"}`} value={text} disabled={p.disabled} data-field={p.field}
        onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)}
        onBlur={(e) => commit(e.currentTarget as HTMLInputElement)}
        onKeyDown={(e) => {
          const el = e.currentTarget as HTMLInputElement;
          if (e.key === "Enter") { e.preventDefault(); commit(el); }
          if (e.key === "Escape") { e.preventDefault(); setText(String(p.value)); }
        }} />
      <span class="review-unit" aria-hidden="true">{p.unit}</span>
    </label>
  );
}

function TextEdit(p: { value: string; disabled: boolean; onCommit(text: string): void }) {
  const [text, setText] = useState(p.value);
  return (
    <label class="chat-input">
      <textarea rows={3} aria-label="Text" value={text} disabled={p.disabled}
        onInput={(e) => setText((e.currentTarget as HTMLTextAreaElement).value)}
        onBlur={(e) => {
          const now = (e.currentTarget as HTMLTextAreaElement).value;
          if (!now.trim()) setText(p.value);
          else if (now !== p.value) p.onCommit(now);
        }} />
    </label>
  );
}

function FillPick(p: { label: string; value: Fill | "mixed" | undefined; disabled: boolean; onPick(fill: Fill): void }) {
  return (
    <fieldset class="review-fills" aria-label={p.value === "mixed" ? `${p.label}, mixed` : p.label}>
      <legend class="review-fills-label">{p.label}</legend>
      {FILLS.map((f) => (
        <button key={f} type="button" class="review-swatch" data-fill={f} aria-pressed={p.value === f} title={FILL_LABEL[f]} aria-label={FILL_LABEL[f]} disabled={p.disabled}
          onClick={() => { if (isFill(f)) p.onPick(f); }} />
      ))}
    </fieldset>
  );
}

/** The threads pinned to the one selected shape, and a composer that pins a new one to it. */
function PinnedComments(p: ReviewPanelProps & { shape: ShapeId; kind: string; onProblem(why: string | null): void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const { room } = p.comments;
  const { frame } = p;
  const canWrite = !!room && !p.comments.readOnly && !p.comments.full && !!p.frame;
  const open = p.threads.filter((v) => !v.value.resolved).length;
  const submit = async () => {
    const why = textProblem(text);
    if (why) { p.onProblem(why); return; }
    if (!room || !p.frame) return;
    setBusy(true);
    p.onProblem(null);
    try {
      await room.update(noteId("t"), newThread(p.frame, p.me, text, Date.now(), p.shape));
      setText("");
    } catch (e) {
      p.onProblem(isCollabPermissionError(e) ? "Your access to this canvas is view only, so the comment was not added." : explain(e));
    } finally { setBusy(false); }
  };
  return (
    <Section title="Comments here">
      {p.threads.length > 0
        ? <p class="chat-note" role="status">{open ? plural(open, "open thread") : "Every thread here is resolved"}</p>
        : <p class="chat-note">No comments pinned to this {p.kind.toLowerCase()} yet.</p>}
      {p.threads.length > 0 && (
        <ol class="review-threads" aria-label="Threads pinned here">
          {p.threads.map((v) => (
            <li key={v.id} class="chat-msg" data-resolved={v.value.resolved ? "" : undefined}>
              <div class="chat-meta"><span class="chat-who">{v.value.author.id === p.me.id ? "You" : v.value.author.name || "Someone"}</span>
                {v.value.resolved ? <Pill kind="ok" icon="check">Resolved</Pill> : v.replies.length > 0 && <span>{plural(v.replies.length, "reply")}</span>}</div>
              <p class="chat-body">{v.value.text}</p>
            </li>
          ))}
        </ol>
      )}
      {frame && p.threads.length > 0 && <Button size="sm" kind="ghost" onClick={() => p.onOpenComments(frame)}>Reply in Comments</Button>}
      {!p.frame && <p class="chat-note" role="note">Put this shape in a frame to comment on it.</p>}
      {room && p.frame && p.comments.full && <p class="chat-note" role="note">This canvas holds the most comments it can. Nothing new can be added.</p>}
      {canWrite && (
        <div class="chat-compose">
          <label class="chat-input">
            <textarea rows={2} aria-label={`Comment on this ${p.kind.toLowerCase()}`} placeholder={`Comment on this ${p.kind.toLowerCase()}`} value={text} maxLength={MAX_COMMENT} disabled={busy}
              onInput={(e) => setText((e.currentTarget as HTMLTextAreaElement).value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); void submit(); } }} />
          </label>
          <Button size="sm" kind="primary" disabled={busy || !text.trim()} onClick={() => void submit()}>Comment</Button>
        </div>
      )}
    </Section>
  );
}
