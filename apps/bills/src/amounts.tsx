// Amounts on screen: decimals from the worker, written the way the person's own computer does.
import { RollingTally } from "@mini/kit";
import { createContext } from "preact";
import { useContext } from "preact/hooks";
import { columnDecimals, type Money, moneyIn } from "@mini/sdk/view-money";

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
  const m = useMoney(), decimals = columnDecimals(of.map((a) => minorOf(a, m)), m.cash);
  // Another number of decimals is the same amount written another way: that does not roll.
  return <span class="bi-amount num">{estimated && <span class="bi-about">about </span>}<RollingTally key={decimals} value={m.column(minorOf(value, m), decimals)} />{unit && <span class="bi-about"> {unit}</span>}</span>;
}
