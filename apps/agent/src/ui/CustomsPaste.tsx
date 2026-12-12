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
  /** The person took it out: where it stood, and the box's text right after, so the line goes once they edit on. */
  taken?: { at: number; after: string };
}

export interface PasteCheck {
  /** Ask about the words just pasted. Does nothing with the lab off. */
  check: (words: string) => void;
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
  const check = (words: string) => {
    if (!on || !words.trim()) return;
    const n = ++seq.current;
    ask(words).then((crossing) => {
      if (n === seq.current) setSt(crossing ? { words, crossing } : undefined);
    }).catch(() => undefined);
  };
  let line: JSX.Element | null = null;
  if (on && st?.taken && text === st.taken.after) {
    const { at } = st.taken;
    line = (
      <CustomsPasteLine text={box === "aside" ? "Taken out of your question." : "Taken out of your message."} actions={[{ label: "Put it back", onClick: () => { apply(withPasteBack(text, st.words, at)); setSt({ words: st.words, crossing: st.crossing }); } }]} />
    );
  } else if (on && st && !st.taken && text.includes(st.words)) {
    line = (
      <CustomsPasteLine text={pasteLine(st.crossing, box)} actions={[
        { label: "Take it out", onClick: () => { const r = withoutPaste(text, st.words); if (!r) return; apply(r.text); setSt({ ...st, taken: { at: r.at, after: r.text } }); } },
        { label: "Keep it", onClick: () => setSt(undefined) },
      ]} />
    );
  }
  const clear = () => {
    seq.current++;
    setSt(undefined);
  };
  return { check, line, clear };
}

export function CustomsPasteLine({ text, actions }: { text: string; actions: { label: string; onClick: () => void }[] }) {
  return (
    <div class="customs-paste-line" role="status" data-customs-paste="" style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "var(--sp-2)", padding: "var(--sp-1) var(--sp-3)", fontSize: "var(--fs-meta)", lineHeight: 1.45 }}>
      <span class="customs-paste-eyebrow" style={{ fontWeight: "var(--fw-semibold)" }}>Customs</span>
      <span class="customs-paste-text muted">{text}</span>
      {actions.map((a) => <LinkButton key={a.label} tone="muted" onClick={a.onClick}>{a.label}</LinkButton>)}
    </div>
  );
}
