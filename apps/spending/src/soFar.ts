// "The month so far": a rough sum for each category, so that a month begun without Spending still adds up. Pure.
import type { Category } from "./book";
import { readMoney } from "./entryText";
import { type Cash, toDecimal } from "./money";

/** The categories asked about: most of what people spend goes to these. The rest are a line at the top away. */
const ASKED = ["food", "transport", "home", "bills", "health", "fun", "shopping", "other"];
/** Said with each entry: a rough sum must not pass for one thing that was bought. */
export const SO_FAR_NOTE = "Roughly, up to this day";

export const askedCategories = <T extends Pick<Category, "id"> & { hidden?: boolean }>(categories: readonly T[]): T[] => {
  const shown = categories.filter((c) => !c.hidden), usual = ASKED.flatMap((id) => shown.find((c) => c.id === id) ?? []);
  return usual.length ? usual : shown.slice(0, ASKED.length);
};

export interface SoFar { category: string; amount: number }
/** What was typed beside each category. The first amount that cannot be read stops it; empty ones and a plain 0 are left out. */
export function readSoFar(typed: Readonly<Record<string, string>>, names: readonly string[], cash: Cash): { entries: SoFar[]; minor: number } | { category: string; help: string } {
  const entries: SoFar[] = [];
  let minor = 0;
  for (const category of names) {
    const text = (typed[category] ?? "").trim();
    if (!text || /^0+$/.test(text)) continue;
    const r = readMoney(text, cash);
    if ("help" in r) return { category, help: r.help };
    entries.push({ category, amount: toDecimal(r.minor, cash) });
    minor += r.minor;
  }
  return { entries, minor };
}
