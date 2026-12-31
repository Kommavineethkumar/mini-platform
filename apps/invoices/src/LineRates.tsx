// Lines with another rate than the rest, in the form of an invoice, a quote and a repeating invoice: what is typed beside a line, and what it
// comes to. Nothing of it is there until the person says that some lines have another rate.
import { Field } from "@mini/kit";
import type { RateOut } from "./answers";
import { TAXES_MAX } from "./invoice";
import { readRate, type Said } from "./money";
import type { Tax } from "./sums";
import { taxesWords } from "./words";

/** One tax as it is typed. */
export interface Rate { name: string; rate: string }
/** What a line has of its own. `rates`: typed, one for each tax, empty for the usual one. `own`: as it came, where the boxes cannot say it (other names than those here); typing in a box takes its place. */
export interface OwnRates { rates: string[]; own?: RateOut[] }

const partsIn = (r: Said): number => ("value" in r ? r.value : 0);
export const rateText = (t: RateOut): Rate => ({ name: t.name, rate: String(t.rate) });

interface Taxed { taxes: readonly RateOut[]; usualTaxes?: readonly RateOut[]; lines: readonly { taxes?: RateOut[] }[] }
/** The taxes the form begins with. A name that only lines have gets a box too, with 0 % for the others; `extra` are those names. */
export function taxesIn(of: Taxed): { taxes: RateOut[]; extra: string[] } {
  const usual = [...(of.usualTaxes ?? of.taxes)], names = new Set(usual.map((t) => t.name)), extra = [...new Set(of.lines.flatMap((l) => l.taxes ?? []).map((t) => t.name))].filter((n) => !names.has(n)).slice(0, Math.max(0, TAXES_MAX - usual.length));
  return { taxes: [...usual, ...extra.map((name) => ({ name, rate: 0 }))], extra };
}
/** What stands in the boxes of a line that is opened. */
export function ratesOf(l: { taxes?: RateOut[] }, taxes: readonly RateOut[]): OwnRates {
  if (!l.taxes) return { rates: [] };
  return l.taxes.length === taxes.length && l.taxes.every((t, i) => t.name === taxes[i]?.name) ? { rates: l.taxes.map((t) => String(t.rate)) } : { rates: [], own: l.taxes };
}
/** The taxes of a line in place of the usual ones, or nothing where it has those. `extra`: names that only some lines have. A line where
 *  nothing is typed for one of those does not have it, and says nothing of it. */
export function ownTaxes(l: OwnRates, taxes: readonly Rate[], extra: readonly string[]): RateOut[] | undefined {
  if (!taxes.length) return undefined;
  if (l.own) return l.own;
  if (!taxes.some((_t, i) => l.rates[i]?.trim())) return undefined;
  return taxes.map((t, i) => ({ name: t.name, rate: partsIn(readRate(l.rates[i]?.trim() || t.rate)) / 1000 })).filter((t, i) => t.rate || l.rates[i]?.trim() || !extra.includes(t.name));
}
export const inParts = (taxes: readonly RateOut[]): Tax[] => taxes.map((t) => ({ name: t.name, rate: Math.round(t.rate * 1000) }));
/** The first box of a line that cannot be read. */
export function wrongRate(l: OwnRates & { key: number }, taxes: readonly Rate[]): { at: string; text: string } | null {
  for (const i of taxes.keys()) { const text = l.own ? "" : l.rates[i]?.trim(), read = text ? readRate(text) : null; if (read && "help" in read) return { at: `own ${l.key} ${i}`, text: read.help }; }
  return null;
}
export const MIXED_LABEL = "Some lines have another rate", MIXED_HINT = "Type it under the line. An empty box is the usual rate.";

export function LineRates({ at, line, taxes, error, onChange }: { /** Which line: 1 is the first. */ at: number; line: OwnRates & { key: number }; taxes: readonly Rate[]; error: (at: string) => string | undefined; onChange: (own: OwnRates) => void }) {
  return (
    <div class="line-rates">
      {taxes.map((t, i) => {
        const name = t.name.trim() || (taxes.length > 1 ? `Tax ${i + 1}` : "Tax");
        return (
          <div key={i} class="line-rate">
            <span aria-hidden="true">{name}</span>
            <Field ariaLabel={`Line ${at}, ${name} in percent`} name="rate" value={line.rates[i] ?? ""} placeholder={line.own ? "" : t.rate.trim() || "0"} error={error(`own ${line.key} ${i}`)} trailing={<span class="unit" aria-hidden="true">%</span>}
              onInput={(v) => onChange({ rates: taxes.map((_x, k) => (k === i ? v : line.rates[k] ?? "")) })} />
          </div>
        );
      })}
      {line.own && <span class="line-own">{taxesWords(inParts(line.own))}</span>}
    </div>
  );
}
