// Labs Stain outside the approval card: the short hint a waiting request carries on a surface that lists or announces it
// ("Carries a value from shop.example", `stainHint` in state/trustModel.ts), with the card's hatch as a small mark. The words
// are the accessible text; the mark is decoration. Display only: it is never a control.

export function StainHint({ text, class: cls }: { text: string; class?: string }) {
  return (
    <span class={`stain-hint${cls ? ` ${cls}` : ""}`} data-stain-hint="" title={text}>
      <span class="stain-hint-mark" aria-hidden="true" />
      <span class="stain-hint-text">{text}</span>
    </span>
  );
}
