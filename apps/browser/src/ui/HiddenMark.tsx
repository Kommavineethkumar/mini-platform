// Hide parts of a site (Labs, docs/design/hide-parts.md): the quiet mark in the address field that says parts of this page are
// hidden, or that they show for now. It opens the list. In words, because an eye struck through also stands for a private tab.
import { Icon } from "@mini/kit";
import { hiddenHere, hiddenTitle, hiddenWords } from "../hidePartsLab";

export function HiddenMark({ tabId, onOpen }: { tabId: string; onOpen(el: HTMLElement): void }) {
  const h = hiddenHere(tabId);
  if (!h) return null;
  const label = hiddenTitle(h);
  return (
    <button type="button" class="ask-mark hidden-mark" aria-label={label} title={label} onMouseDown={(e) => e.preventDefault()} onClick={(e) => onOpen(e.currentTarget as HTMLElement)}>
      <span class="ask-mark-p"><Icon name="eyeoff" size={12} /></span><span class="ask-mark-note">{hiddenWords(h)}</span>
    </button>
  );
}
