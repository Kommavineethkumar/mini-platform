// Customs (labs, moonshots.html#customs), round seventy-one: the message box says when a paste carries words the wall
// keeps in another Room (core/customs-paste.ts), the hub's "you copy between panes yourself". One line under the box names
// the Room and offers Take it out (with Put it back) or Keep it. It never stops a send and never sends: the person decides.
// Only with the lab on; with it off the box behaves exactly as before. Round seventy-six: the side chat's question box
// uses the same check (`box: "aside"`), since a side question goes to the model with whatever was pasted into it.
import { LinkButton } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { JSX } from "preact";
import { pasteLine, withPasteBack, withoutPaste, type PasteBox, type PasteCrossing } from "../core/customs-paste";

/** What the box knows about the latest paste that carries another Room's words. */
interface PasteState {
  words: string;
  crossing: PasteCrossing;
  seq: number;
  field: HTMLTextAreaElement;
  at: number;
  pasted: string;
  /** The box's text right after removal, so the put-back line goes once they edit on. */
  taken?: string;
}

export interface PasteCheck {
  /** Ask about the words just pasted. Does nothing with the lab off. */
  check: (words: string, field: HTMLTextAreaElement) => void;
  /** The line to show under the box, or null. */
  line: JSX.Element | null;
  /** Forget the latest paste (the box was sent or emptied by its owner). */
  clear: () => void;
}

/**
 * The message box's paste check. `ask` is the controller's `customsPaste`; `apply` puts new text in the box (and keeps the
 * draft). A new chat, or an answer that comes after a newer paste, drops what an older paste found.
 */
export function useCustomsPaste(on: boolean, chat: string | undefined, text: string, ask: (words: string) => Promise<PasteCrossing | undefined>, apply: (next: string) => void, box: PasteBox = "message"): PasteCheck {
  const [st, setSt] = useState<PasteState | undefined>(undefined);
  const seq = useRef(0);
  useEffect(() => {
    seq.current++;
    setSt(undefined);
  }, [chat, on]);
  const clear = () => {
    seq.current++;
    setSt(undefined);
  };
  const check = (raw: string, field: HTMLTextAreaElement) => {
    const words = raw.replace(/\r\n?/g, "\n");
    if (!on || !words.trim()) return;
    const n = ++seq.current;
    // Paste fires before the textarea changes. Keep the exact selection it will replace, not the last matching words.
    const at = field.selectionStart;
    const pasted = withPasteBack(field.value.slice(0, at) + field.value.slice(field.selectionEnd), words, at);
    ask(words).then((crossing) => {
      if (n === seq.current) setSt(crossing ? { words, crossing, seq: n, field, at, pasted } : undefined);
    }).catch(() => undefined);
  };
  let line: JSX.Element | null = null;
  if (on && st && st.seq === seq.current) {
    const { taken, ...paste } = st;
    const current = (reviewed: string) => seq.current === st.seq && st.field.isConnected && st.field.value === reviewed;
    if (taken !== undefined && text === taken) {
      const putBack = () => {
        if (!current(taken)) return;
        apply(st.pasted);
        setSt(paste);
      };
      line = <CustomsPasteLine text={box === "aside" ? "Taken out of your question." : "Taken out of your message."} actions={[{ label: "Put it back", onClick: putBack }]} />;
    } else if (taken === undefined && text.includes(st.words)) {
      const message = pasteLine(st.crossing, box);
      const exact = text === st.pasted;
      const takeOut = () => {
        if (!current(st.pasted)) return;
        const removed = withoutPaste(st.pasted, st.words, st.at);
        if (!removed) return;
        apply(removed.text);
        setSt({ ...paste, taken: removed.text });
      };
      line = <CustomsPasteLine text={exact ? message : `${message} The draft changed. Remove the pasted words manually.`} actions={[
        ...(exact ? [{ label: "Take it out", onClick: takeOut }] : []),
        { label: "Keep it", onClick: clear },
      ]} />;
    }
  }
  return { check, line, clear };
}

export function CustomsPasteLine({ text, actions }: { text: string; actions: { label: string; onClick: () => void }[] }) {
  return (
    <div class="customs-paste-line" role="status" data-customs-paste="" style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "var(--sp-2)", padding: "var(--sp-1) var(--sp-3)", fontSize: "var(--fs-meta)", lineHeight: "var(--lh)" }}>
      <span class="customs-paste-eyebrow" style={{ fontWeight: "var(--fw-semibold)" }}>From another room</span>
      <span class="customs-paste-text muted">{text}</span>
      {actions.map((a) => <LinkButton key={a.label} tone="muted" onClick={a.onClick}>{a.label}</LinkButton>)}
    </div>
  );
}
