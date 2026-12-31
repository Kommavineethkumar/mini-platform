/**
 * The words a person typed in this view that are still in their boxes, for `command typed.words` (@mini/types/typedWords says when
 * the shell asks). A box that was sent or cleared is empty and says nothing. A password, a search and an editable page are left out.
 */
import { isTextBox } from "@mini/types/textInsert";
import { TYPED_WORDS_MAX } from "@mini/types/typedWords";

export { TYPED_WORDS } from "@mini/types/typedWords";

const typedIn = new WeakMap<Document, Set<HTMLInputElement | HTMLTextAreaElement>>();

/** Note the boxes a person types in. */
export function noteTyped(doc: Document | undefined | null): () => void {
  if (!doc || typeof doc.addEventListener !== "function") return () => {};
  const boxes = new Set<HTMLInputElement | HTMLTextAreaElement>();
  typedIn.set(doc, boxes);
  const onInput = (e: Event) => {
    const el = (e.composedPath?.()[0] ?? e.target) as Element | null;
    if (!isTextBox(el) || el.type === "search" || boxes.has(el)) return;
    for (const b of boxes) if (!b.isConnected) boxes.delete(b);
    boxes.add(el);
  };
  doc.addEventListener("input", onInput, true);
  return () => { typedIn.delete(doc); doc.removeEventListener("input", onInput, true); };
}

/** The SDK's own answer: those words, box by box. */
export function typedWords(doc: Document | undefined): { text: string } {
  const texts = [...(doc && typedIn.get(doc)) || []].filter((b) => b.isConnected && isTextBox(b)).map((b) => b.value.trim()).filter(Boolean);
  return { text: [...new Set(texts)].join("\n\n").slice(0, TYPED_WORDS_MAX) };
}
