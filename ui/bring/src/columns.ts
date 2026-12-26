// Which column of somebody else's table holds what. A guess from the column names, for the person to check. Pure.
import { columnKey } from "./csv";

/**
 * For each thing that is looked for, its column number or -1. `wanted` gives the names other tools use for it, the best first.
 * A whole name wins over one that only begins with it ("Amount (EUR)") or holds it as a word; a column is used once, and the
 * things asked for first choose first.
 */
export function guessColumns<K extends string>(columns: readonly string[], wanted: Record<K, readonly string[]>): Record<K, number> {
  const keys = columns.map(columnKey), words = columns.map((c) => ` ${c.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `);
  const taken = new Set<number>(), out = {} as Record<K, number>, ids = Object.keys(wanted) as K[];
  const free = (at: number): boolean => at >= 0 && !taken.has(at);
  const take = (id: K, at: number): void => { out[id] = at; taken.add(at); };
  for (const id of ids) {
    out[id] = -1;
    const at = wanted[id].map((n) => keys.findIndex((k, i) => k !== "" && k === columnKey(n) && free(i))).find((i) => i >= 0);
    if (at !== undefined) take(id, at);
  }
  for (const id of ids) {
    if (out[id] >= 0) continue;
    const at = wanted[id].map((n) => words.findIndex((w, i) => free(i) && w.includes(` ${n.toLowerCase()} `))).find((i) => i >= 0);
    if (at !== undefined) take(id, at);
  }
  return out;
}

/** The money a column's name says its amounts are in, as a code or a sign: "Price (USD)", "Cost EUR", "Amount (€)". */
export function moneySaid(column: string, known: (code: string) => boolean): string | undefined {
  const name = column.normalize("NFKC").trim();
  // In a name all in capitals the last word can be any word.
  const code = /[([] ?([A-Z]{3}) ?[)\]]/.exec(name)?.[1] ?? (/\p{Ll}/u.test(name) ? / ([A-Z]{3})$/.exec(name)?.[1] : undefined);
  return code !== undefined && known(code) ? code : /\p{Sc}/u.exec(name)?.[0];
}
/** Whether that is other money than the app's. */
export function otherMoney(column: string, code: string, symbol: string, known: (code: string) => boolean): boolean {
  const said = moneySaid(column, known);
  return said !== undefined && said !== code && !symbol.includes(said);
}

/** The choice a window sent, held to the columns there are. Anything else counts as not chosen. */
export function chosenColumns<K extends string>(guess: Record<K, number>, given: unknown, count: number): Record<K, number> {
  if (typeof given !== "object" || given === null) return guess;
  const out = { ...guess };
  for (const id of Object.keys(guess) as K[]) {
    const at = Object.hasOwn(given, id) ? (given as Record<string, unknown>)[id] : undefined;
    if (typeof at === "number" && Number.isInteger(at) && at >= -1 && at < count) out[id] = at;
  }
  return out;
}
