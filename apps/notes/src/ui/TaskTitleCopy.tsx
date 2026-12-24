import { Button } from "@mini/kit";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { NotesRoom } from "../collab";
import { extractActionItemLines } from "../core";

export type TaskTitleSource = {
  room: NotesRoom; id: string; seq: number; text: string; actor: string; scope: string;
  generation: number; navigation: number;
};
type Item = ReturnType<typeof extractActionItemLines>[number];
type Review = { source: TaskTitleSource; items: Item[] };

const same = (a: TaskTitleSource | undefined, b: TaskTitleSource) =>
  a?.room === b.room && a.id === b.id && a.seq === b.seq && a.text === b.text &&
    a.actor === b.actor && a.scope === b.scope && a.generation === b.generation && a.navigation === b.navigation;
const MAX_TITLE = 200; // Team Board's ordinary task title limit.
const MAX_CHOICES = 50;

/** A private review of one title only. It never opens Board, saves Notes, or creates a task. */
export function TaskTitleCopy({ source, readSource }: { source?: TaskTitleSource; readSource(): TaskTitleSource | undefined }) {
  const items = useMemo(() => extractActionItemLines(source?.text ?? "").filter(item => item.text.length <= MAX_TITLE), [source?.text]);
  const [review, show] = useState<Review>();
  const [line, setLine] = useState<number>();
  const [working, setWorking] = useState<"keyboard" | "pointer" | null>(null);
  const [status, setStatus] = useState<{ source: TaskTitleSource; text: string }>();
  const active = useRef<Review>();
  const chosen = useRef<number>();
  const busy = useRef(false);
  const mounted = useRef(false);
  const section = useRef<HTMLElement>(null);
  const chooser = useRef<HTMLSelectElement>(null);
  const focus = useRef<{ review: Review; from: EventTarget; to: "open" | "chooser" | "copied" }>();
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const room = source?.room;

  const retire = () => { active.current = undefined; chosen.current = undefined; show(undefined); setLine(undefined); };
  useLayoutEffect(() => {
    if (!room) return;
    const invalidate = () => { retire(); setStatus(undefined); };
    const off = [room.subscribe("replaced", invalidate), room.subscribe("access", invalidate),
      room.subscribe("status", ({ status }) => { if (status !== "live") invalidate(); })];
    return () => { active.current = undefined; for (const remove of off) remove(); };
  }, [room]);

  const current = (v: Review) => active.current === v && same(readSource(), v.source);
  async function copy(v: Review, displayed: number | undefined, from?: HTMLButtonElement) {
    if (busy.current || chosen.current !== displayed || !current(v)) return;
    const item = v.items.find(item => item.line === displayed);
    if (!item) return;
    busy.current = true; setWorking(from ? "keyboard" : "pointer"); setStatus(undefined);
    try {
      // No whole-note or delayed fallback: the reviewed title is the only value sent to the clipboard.
      await navigator.clipboard.writeText(item.text);
      if (current(v)) {
        if (from?.isConnected && from.ownerDocument.hasFocus() && from.ownerDocument.activeElement === from) {
          focus.current = { review: v, from, to: "copied" };
        }
        retire();
        setStatus({ source: v.source, text: "Task title copied. No task was created. Paste it into a new Team Board task." });
      }
    } catch {
      if (current(v)) setStatus({ source: v.source, text: "Could not copy the title. You can select the title shown here and copy it yourself." });
    } finally {
      busy.current = false;
      if (mounted.current) setWorking(null);
    }
  }

  const visible = source && review && active.current === review && same(source, review.source) ? review : undefined;
  useLayoutEffect(() => {
    const request = focus.current;
    focus.current = undefined;
    if (!request || !same(readSource(), request.review.source)) return;
    const doc = section.current?.ownerDocument;
    if (!doc || (doc.activeElement !== doc.body && doc.activeElement !== request.from)) return;
    if (request.to === "chooser" && visible === request.review) chooser.current?.focus();
    if (request.to === "copied" && (!doc.hasFocus() ||
        (doc.activeElement === doc.body && request.from instanceof HTMLButtonElement && request.from.isConnected))) return;
    if (request.to !== "chooser" && !visible && !active.current) section.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  });
  if (!source || !items.length) return null;
  const selected = visible?.items.find(item => item.line === line);
  return <section ref={section} class="collaboration" aria-label="Team Board task title">
    {!visible ? (
      <Button size="sm" disabled={!!working} onClick={event => {
        if (busy.current || !same(readSource(), source)) return;
        const next = { source, items: items.slice(0, MAX_CHOICES) };
        if (event.currentTarget && section.current?.ownerDocument.activeElement === event.currentTarget) {
          focus.current = { review: next, from: event.currentTarget, to: "chooser" };
        }
        active.current = next; chosen.current = undefined; setLine(undefined); setStatus(undefined); show(next);
      }}>Review task title</Button>
    ) : <>
      <p>From the saved note revision you’re viewing. Copy one title to paste into Team Board.</p>
      {items.length > MAX_CHOICES && <p>Showing the first {MAX_CHOICES} titles that fit on Team Board.</p>}
      <select ref={chooser} class="inp" aria-label="Unchecked item" style={{ maxWidth: "100%" }} value={line ?? ""} disabled={!!working} onChange={event => {
        if (busy.current || !current(visible)) return;
        const value = Number(event.currentTarget.value);
        chosen.current = visible.items.some(item => item.line === value) ? value : undefined;
        setLine(chosen.current);
      }}>
        <option value="">Choose an item</option>
        {visible.items.map(item => <option key={item.line} value={item.line}>Line {item.line}: {item.text}</option>)}
      </select>
      {selected && <p class="task-title">{selected.text}</p>}
      <button type="button" class="btn sm" disabled={!selected || working === "pointer"} aria-disabled={working === "keyboard" ? "true" : undefined}
        aria-busy={working ? "true" : undefined} style={working === "keyboard" ? { opacity: "var(--op-disabled)", cursor: "progress" } : undefined}
        onClick={event => {
          // Keep a focused keyboard Copy alive while it is busy; the existing guard rejects a second activation.
          const from = event.currentTarget;
          const ownsFocus = event.detail === 0 && from.ownerDocument.hasFocus() && from.ownerDocument.activeElement === from;
          void copy(visible, line, ownsFocus ? from : undefined);
        }}>Copy task title</button>
      <Button size="sm" kind="ghost" onClick={event => {
        if (active.current !== visible) return;
        if (event.currentTarget && section.current?.ownerDocument.activeElement === event.currentTarget) {
          focus.current = { review: visible, from: event.currentTarget, to: "open" };
        }
        retire();
      }}>Close task title review</Button>
    </>}
    {status && same(source, status.source) && <p role="status">{status.text}</p>}
  </section>;
}
