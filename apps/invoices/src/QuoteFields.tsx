// What stands on a quote and not on an invoice: a line above the work, what the price depends on, and how to pay only when it is wanted.
import { Checkbox, Disclosure, TextArea } from "@mini/kit";
import { useState } from "preact/hooks";
import { joined } from "./words";

export interface QuoteExtra { opening: string; terms: string; showHowToPay: boolean }

export function QuoteFields({ value, put }: { value: QuoteExtra; put: (change: Partial<QuoteExtra>) => void }) {
  const [open, setOpen] = useState(!!(value.opening || value.terms || value.showHowToPay));
  const has = [value.opening.trim() && "an opening line", value.terms.trim() && "terms", value.showHowToPay && "how to pay"].filter((x): x is string => !!x);
  return (
    <Disclosure title="Opening line and terms" sub={has.length ? `With ${joined(has)}` : "None"} open={open} onToggle={setOpen}>
      <div class="fields">
        <TextArea label="Opening line" value={value.opening} onInput={(opening) => put({ opening })} rows={2} placeholder="Thank you for asking. This is what it would cost." />
        <TextArea label="Terms" value={value.terms} onInput={(terms) => put({ terms })} rows={3} placeholder="Half in advance, travel not included" hint="Kept for your next quote." />
        <Checkbox checked={value.showHowToPay} onChange={(showHowToPay) => put({ showHowToPay })} label="Show how to pay on the quote" sub="A quote asks for no money, so it is left out otherwise." />
      </div>
    </Disclosure>
  );
}
