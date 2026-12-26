// The parts an answer in a row is made of: the box under the row, the word that says it is done, and a list whose rows keep
// their place while they are answered.
import type { ComponentChildren, RefObject } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Field, Icon, markActed } from "@mini/kit";
import { useArrive, Reveal } from "../moves";
import { keepPlace, mayWriteTasks, type Kept, type Me } from "../answerHere";
import { boardAt } from "../fromMessage";
import { setAnswer, type Answer } from "@mini/briefs/answer-store";
import type { Session } from "../session";
import { bare } from "../util";
import "./answerHere.css";

/** What an answer adds to its row: a line in the text, the buttons beside Open, and the box under it all. */
export interface Slots { lines?: ComponentChildren; actions?: ComponentChildren; panel?: ComponentChildren; /** The answer is given: its lines are gone for good, and the row closes up. */ over?: boolean }
export type Draw = (slots: Slots) => ComponentChildren;

export const meOf = (s: Session): Me => ({ role: s.role, isOperator: s.isOperator, workspaces: s.org.workspaces });
/** May this person write in a place picked from a list (`workspace:ws1`, `project:p1`)? A viewer or a guest there may only look. */
export function mayWriteTo(s: Session, place: string): boolean {
  const at = boardAt(place, s.org.workspaces);
  return !!at && mayWriteTasks(meOf(s), at.workspace, at.project ?? null);
}
/** One answer of this person in this organisation. */
export const answerKey = (s: Session, about: string) => JSON.stringify([s.account, bare(s.org.id), s.me.user.id, about]);

/** Rows that are being answered stay where they are, whatever the feed says meanwhile. */
export function useKeptRows<T extends { key: string }>(items: readonly T[]): { rows: T[]; keep: (key: string, on: boolean) => void; keeps: (key: string) => boolean } {
  const [kept, setKept] = useState<ReadonlyMap<string, Kept<T>>>(new Map());
  const rows = keepPlace(items, kept), shown = useRef(rows);
  shown.current = rows;
  const keep = useCallback((key: string, on: boolean) => setKept(was => {
    const index = shown.current.findIndex(i => i.key === key), item = shown.current[index];
    if (on === was.has(key) || (on && !item)) return was;
    const next = new Map(was);
    if (on && item) next.set(key, { item, index }); else next.delete(key);
    return next;
  }), []);
  return { rows, keep, keeps: key => kept.has(key) };
}
/** Asks the list to keep this row while `on`. */
export function useKeep(keep: (on: boolean) => void, on: boolean): void {
  const ref = useRef(keep);
  ref.current = keep;
  useLayoutEffect(() => { if (!on) return; ref.current(true); return () => ref.current(false); }, [on]);
}
export const busy = (a: Answer) => a.phase === "sending" || a.phase === "queued" || a.phase === "unclear";
export const holds = (a: Answer) => !!a.open || busy(a) || a.fresh || (!!a.decided && a.phase !== "done");

/**
 * Where the keyboard goes after a press in the row: into the box it opened, back to the button when it closes, to the word that
 * says it is done. `pressed` is set by the press; a row that redraws by itself moves nothing.
 */
export function useFollow(...of: Answer[]): { at: RefObject<HTMLSpanElement>; pressed: () => void } {
  const at = useRef<HTMLSpanElement>(null), follow = useRef(false);
  const sending = of.some(a => a.phase === "sending"), done = of.some(a => a.phase === "done" && a.fresh), open = of.some(a => a.open);
  useLayoutEffect(() => {
    const row = at.current?.closest("li");
    if (!follow.current || !row || sending) return;
    follow.current = false;
    const find = (q: string) => row.querySelector<HTMLElement>(q);
    (done ? find(".pt-answer-done") : open ? find(".pt-answer input:not(:disabled)") ?? find(".pt-answer .btn:not(:disabled)") : at.current?.querySelector<HTMLElement>(".btn"))?.focus();
  }, [sending, done, open]);
  return { at, pressed: () => { follow.current = true; } };
}

/** An answered row is read: once, also when the answer came through while the row was not on screen. */
export function useMarkRead({ it, mark }: { it: { notice: { id: string; readAt: number | null }; also: readonly string[] }; mark: (id: string, failure: string, also?: readonly string[]) => boolean }, a: Answer, failure: string) {
  const marked = useRef("");
  const { id, readAt } = it.notice;
  useEffect(() => {
    if (a.phase === "done" && !readAt && marked.current !== id && mark(id, failure, it.also)) marked.current = id;
  }, [a.phase, id, readAt]);
}

/** The buttons of an answer, beside the row's own Open. It draws no box, so the row lays them out itself. */
export const Actions = ({ at, wide, children }: { at: RefObject<HTMLSpanElement>; /** Two answers with long names: they go under the words sooner. */ wide?: boolean; children?: ComponentChildren }) => <span ref={at} class={`pt-answer-actions${wide ? " wide" : ""}`}>{children}</span>;
export function Done({ children }: { children: ComponentChildren }) {
  const ref = useRef<HTMLSpanElement>(null);
  useArrive(ref);
  return <span ref={ref} class="pt-answer-done" role="status" tabIndex={-1}><Icon name="check" size={14} />{children}</span>;
}

/** Where a row draws the box of its answer. The rows under it slide the distance the box pushes them, and back when it closes. */
export const Below = ({ panel }: Pick<Slots, "panel">) => <Reveal shows={panel ? "open" : ""}>{panel}</Reveal>;
/**
 * Where a row draws the lines an answer adds to its words. Lines that a read brings are simply there; when the person has answered
 * they go, and the row closes up behind them.
 */
export const Told = ({ lines, over }: Pick<Slots, "lines" | "over">) => <Reveal shows={over ? "" : "lines"}>{lines}</Reveal>;

/** A box under the row; Escape closes it, a press like Close though a field has the keyboard, and what was typed stays. */
export function Under({ label, onClose, children }: { label: string; onClose?: (() => void) | undefined; children: ComponentChildren }) {
  return <section class="pt-answer" aria-label={label}
    onKeyDown={e => { if (e.key === "Escape" && !e.isComposing && onClose) { e.stopPropagation(); markActed(); onClose(); } }}>{children}</section>;
}

/** One line to somebody, with who reads it said before it goes. Close keeps what was typed. */
export function SayBox({ id, a, title, label, send, tells, wait, above, problem, onSend, onCheck, onClose }: {
  /** The answer's key. */ id: string; a: Answer; title: string; label: string; send: string;
  /** Who is told and who can read it. */ tells: ComponentChildren;
  /** Still reading what is answered: typing is fine, sending waits. */ wait?: boolean;
  above?: ComponentChildren; problem?: string | undefined; onSend: () => void; onCheck: () => void; onClose: () => void;
}) {
  const locked = busy(a), ready = !locked && !wait && !!a.text.trim() && !problem;
  return (
    <Under label={title} onClose={onClose}>
      {above}
      <Field label={label} value={a.text} disabled={locked} error={problem} onInput={text => setAnswer(id, { text, ...(a.attempt ? {} : { notice: "" }) })} onEnter={() => { if (ready) onSend(); }} />
      {a.notice && <p class="pt-answer-notice" role="alert">{a.notice}</p>}
      <div class="pt-answer-foot">
        <span class="muted">{a.phase === "queued" ? <span role="status">Waiting for the connection. Mini sends it as soon as it can.</span> : tells}</span>
        <Button size="sm" kind="ghost" onClick={onClose}>Close</Button>
        {a.phase === "unclear" ? <Button size="sm" onClick={onCheck}>Check again</Button>
          : a.phase !== "queued" && <Button size="sm" kind="primary" disabled={!ready} busy={a.phase === "sending"} onClick={onSend}>{a.phase === "sending" ? "Sending…" : send}</Button>}
      </div>
    </Under>
  );
}
