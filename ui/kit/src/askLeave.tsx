// The question a dialog asks in its own footer before it closes over something unsaved ("Discard your changes?"). The keyboard
// comes to it, on the answer that loses nothing, and goes back to the field it was in when the person stays. Escape stays too,
// as in the question the kit's `Dialog` asks by itself: pressing it twice never throws anything away.
import { useLayoutEffect, useRef } from "preact/hooks";
import { Button } from "./components";
import { focusFirst, focusFree } from "./focusPlace";

export type AskLeaveProps = {
  /** "Discard your changes?" */
  question: string;
  /** "Keep editing" */
  stay: string;
  /** "Discard" */
  leave: string;
  onStay: () => void;
  onLeave: () => void;
  /** Of the words, for a footer that lays them out its own way. */
  class?: string;
};

export function AskLeave({ question, stay, leave, onStay, onLeave, class: cls = "grow muted" }: AskLeaveProps) {
  const words = useRef<HTMLSpanElement>(null);
  const staying = useRef(onStay);
  staying.current = onStay;
  const stayed = useRef(false);
  const keep = () => { stayed.current = true; staying.current(); };
  const keepNow = useRef(keep);
  keepNow.current = keep;
  useLayoutEffect(() => {
    const el = words.current;
    if (!el) return;
    const doc = el.ownerDocument;
    const from = doc.activeElement instanceof HTMLElement && doc.activeElement !== doc.body ? doc.activeElement : null;
    const layer = el.closest<HTMLElement>('[role="dialog"],[role="alertdialog"]');
    const answer = el.nextElementSibling;
    if (answer instanceof HTMLElement) focusFirst([answer]);
    // On the window, so it comes before the dialog's own Escape, which would only ask the same question again.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      if (!focusFree() && !layer?.contains(doc.activeElement)) return; // something over the dialog has the keyboard
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) keepNow.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      if (!stayed.current || !from) return;
      // A field the question had switched off can take the keyboard only once the form is drawn again.
      const back = () => from.isConnected && focusFirst([from]);
      if (!back()) queueMicrotask(back);
    };
  }, []);
  return <>
    <span ref={words} class={cls} role="alert">{question}</span>
    <Button onClick={keep}>{stay}</Button>
    <Button kind="danger" onClick={onLeave}>{leave}</Button>
  </>;
}
