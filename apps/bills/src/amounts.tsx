// Amounts on screen: decimals from the worker, written the way the person's own computer does.
import { createContext } from "preact";
import { useContext } from "preact/hooks";
import { columnDecimals, type Money, moneyIn } from "./viewMoney";

const Ctx = createContext<Money>(moneyIn({ code: "USD", scale: 2 }));
export const AmountsProvider = Ctx.Provider;
export const useMoney = (): Money => useContext(Ctx);

const minorOf = (amount: number, m: Money): number => Math.round(amount * 10 ** m.cash.scale);
/** In a sentence. */
export const sayAmount = (m: Money, amount: number, estimated?: boolean): string => `${estimated ? "about " : ""}${m.say(minorOf(amount, m))}`;
/** An amount as a person would type it, for a field. */
export function typedAmount(m: Money, amount: number): string { return amount.toFixed(columnDecimals([minorOf(amount, m)], m.cash)); }

/** One amount of a column: all of them have as many decimals as the one that needs most. */
export function Amount({ value, of, estimated, unit }: { value: number; of: readonly number[]; estimated?: boolean; unit?: string }) {
  const m = useMoney();
  return <span class="bi-amount num">{estimated && <span class="bi-about">about </span>}{m.column(minorOf(value, m), columnDecimals(of.map((a) => minorOf(a, m)), m.cash))}{unit && <span class="bi-about"> {unit}</span>}</span>;
}
