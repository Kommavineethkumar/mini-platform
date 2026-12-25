// One line being written where it stands: a point's words, what it came to. Enter and leaving the field save, Escape does not.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Field } from "@mini/kit";

/** Escape in a field with this leaves the field, not the dialog. */
export const OWN_ESCAPE = "data-own-escape";

export function EditLine({ text, label, group, max, noun = "it", placeholder, again = false, onType, onSave, onCancel }: {
  /** Empty for a line that is not there yet. */
  text: string; label: string; group: string; max: number; /** What must be kept short: "a point". */ noun?: string; placeholder?: string | undefined;
  /** These words were refused once and are offered again: only Enter saves them, and focus is not taken from elsewhere. */
  again?: boolean; /** What is typed so far, for whoever draws this: a teammate can take away what it is about. */ onType?: ((text: string) => void) | undefined; onSave: (text: string, left: boolean) => void; onCancel: () => void;
}) {
  const [draft, setDraft] = useState(text);
  const box = useRef<HTMLFieldSetElement>(null);
  const over = useRef(false);
  useLayoutEffect(() => {
    const field = box.current?.querySelector("input"), on = document.activeElement;
    if (again && on && on !== document.body && !box.current?.closest("section")?.contains(on)) return;
    field?.focus();
    field?.select();
  }, []);
  const long = draft.trim().length > max, empty = !draft.trim();
  const end = (left: boolean) => {
    // Too long a line stays open with what is wrong with it, so nothing typed is lost.
    if (over.current || long || (empty && !!text && !left) || (again && left)) return;
    over.current = true;
    if (empty || (draft.trim() === text && !again)) onCancel(); else onSave(draft, left);
  };
  return (
    <fieldset ref={box} class="talk-edit" aria-label={group} {...{ [OWN_ESCAPE]: "" }} onFocusOut={() => end(true)}
      onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); over.current = true; onCancel(); } }}>
      <Field ariaLabel={label} value={draft} onInput={(t) => { setDraft(t); onType?.(t); }} onEnter={() => end(false)} placeholder={placeholder}
        error={long ? `Keep ${noun} under ${max} characters.` : empty && text ? "Write a few words, or press Escape to leave it as it was." : undefined} />
    </fieldset>
  );
}
