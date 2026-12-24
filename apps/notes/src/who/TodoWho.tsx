// "Give a to-do to a teammate" (labs), what is drawn and listened to: a small face by the name in Preview, the line over the
// note that says which to-dos are the reader's own, and the ear on the text box that hears a to-do being given.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Avatar, Button, Icon } from "@mini/kit";
import type { Ref } from "../ui/types";
import type { GivenTodos } from "./given";
import { yoursWords, type Line, type Mate, type Named } from "./model";
import "./who.css";

/** The words of a to-do with each teammate's face before their name. The "@" stays, so what is copied is what was written. */
export function facesIn(text: string, named: (text: string) => Named[]): ComponentChildren {
  const all = named(text);
  if (!all.length) return text;
  const out: ComponentChildren[] = [];
  let at = 0;
  for (const n of all) {
    out.push(text.slice(at, n.at), <span class={`who-chip${n.who.me ? " me" : ""}`} title={n.who.me ? "Yours" : n.who.name}><span class="who-face"><Avatar name={n.who.name} size={14} /></span>{text.slice(n.at, n.end)}</span>);
    at = n.end;
  }
  out.push(text.slice(at));
  return out;
}

/** A press that takes the keyboard out of the note lands before anything above the text moves. */
const AWAY_MS = 600;

/**
 * "2 to-dos here are yours", and a way to each of them in turn. It stands over the text, so it does not come while the note is
 * being written: the line under the caret would jump down. It comes once the keyboard has left the text.
 */
export function YourTodos({ mine, show, taRef }: { mine: readonly Line[]; show: (line: Line) => void; taRef: Ref<HTMLTextAreaElement | null> }) {
  const next = useRef(0), typed = useRef(false), some = mine.length > 0;
  const [up, setUp] = useState(some);
  useLayoutEffect(() => { if (up !== some && !(some && typed.current && taRef.current?.isConnected)) setUp(some); });
  useEffect(() => {
    const onInput = (e: Event) => { if (e.target === taRef.current) typed.current = true; };
    document.addEventListener("input", onInput);
    return () => document.removeEventListener("input", onInput);
  }, []);
  useEffect(() => {
    if (!some || up) return;
    let wait: ReturnType<typeof setTimeout> | undefined;
    const soon = () => { clearTimeout(wait); wait = setTimeout(() => { if (document.activeElement !== taRef.current) setUp(true); }, AWAY_MS); };
    soon();
    document.addEventListener("focusout", soon);
    return () => { clearTimeout(wait); document.removeEventListener("focusout", soon); };
  }, [some, up]);
  if (!some || !up) return null;
  const go = () => { const line = mine[next.current % mine.length]; next.current = (next.current % mine.length) + 1; if (line) show(line); };
  return (
    <section class="who-line" aria-label="Your to-dos in this note">
      <Icon name="check" size={13} />
      <span class="who-words">{yoursWords(mine.length)}</span>
      <Button size="sm" kind="ghost" onClick={go} title={mine.length > 1 ? "Press again for the next one" : undefined}>{mine.length > 1 ? "Show each" : "Show"}</Button>
    </section>
  );
}

/** Words that arrive this way were not written here as a to-do for somebody. */
const MOVED = /^(?:insertFrom(?:Paste|Drop|Yank)|history|deleteBy)/;
/** The caret may stay on the line that was written last: it is as meant after this long. */
const REST_MS = 10_000;

export function GivingEar({ taRef, given, noteId, mates, draft }: { taRef: Ref<HTMLTextAreaElement | null>; given: GivenTodos; noteId: string | null; mates: readonly Mate[]; draft: string }) {
  const live = useRef({ noteId, mates });
  live.current = { noteId, mates };
  const was = useRef(""), composing = useRef(false), note = useRef(noteId);
  /** The line the caret is on, or null when the keyboard is elsewhere. */
  const here = (): string | null => {
    const ta = taRef.current;
    if (!ta || document.activeElement !== ta) return null;
    const from = ta.value.lastIndexOf("\n", ta.selectionStart - 1) + 1, to = ta.value.indexOf("\n", ta.selectionStart);
    return ta.value.slice(from, to < 0 ? undefined : to);
  };
  useLayoutEffect(() => { if (!composing.current) was.current = taRef.current?.value ?? ""; }, [draft, noteId]);
  useEffect(() => {
    if (note.current === noteId) return;
    // A new note gets its name on its first save.
    if (note.current === null && noteId) given.named(noteId, draft);
    note.current = noteId;
    given.settle(noteId, here());
  }, [noteId, given]);
  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    let rest: ReturnType<typeof setTimeout> | undefined;
    const settle = () => given.settle(live.current.noteId, here());
    const all = () => given.settle(live.current.noteId, null);
    const heard = (gives: boolean) => {
      const before = was.current;
      was.current = ta.value;
      if (ta.readOnly || before === ta.value) return;
      given.typed(live.current.noteId, before, ta.value, live.current.mates, gives);
      settle();
      clearTimeout(rest);
      rest = setTimeout(all, REST_MS);
    };
    const onBefore = () => { if (!composing.current) was.current = ta.value; };
    const onInput = (e: Event) => { if (!composing.current && !(e as InputEvent).isComposing) heard(!MOVED.test((e as InputEvent).inputType ?? "")); };
    const onStart = () => { composing.current = true; };
    const onEnd = () => { composing.current = false; heard(true); };
    ta.addEventListener("beforeinput", onBefore);
    ta.addEventListener("input", onInput);
    ta.addEventListener("compositionstart", onStart);
    ta.addEventListener("compositionend", onEnd);
    ta.addEventListener("blur", all);
    document.addEventListener("selectionchange", settle);
    return () => {
      clearTimeout(rest);
      ta.removeEventListener("beforeinput", onBefore);
      ta.removeEventListener("input", onInput);
      ta.removeEventListener("compositionstart", onStart);
      ta.removeEventListener("compositionend", onEnd);
      ta.removeEventListener("blur", all);
      document.removeEventListener("selectionchange", settle);
      all();
    };
  }, [taRef, given]);
  return null;
}
