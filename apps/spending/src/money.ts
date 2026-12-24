// Re-export shared money formatting/parsing from @mini/sdk/money, plus Spending's starter suggestions.
export * from "@mini/sdk/money";

/** How many times more than in dollars or euros a small everyday thing costs, about: 4 dollars and 200 rupees are both a coffee. */
const TIMES: Record<string, number> = { INR: 50, PKR: 100, BDT: 50, LKR: 100, NPR: 50, JPY: 100, PHP: 40, RUB: 50, KES: 50, NGN: 500, HUF: 300, KRW: 1000, IDR: 10_000, VND: 20_000 };
/** Whether hardly anything is paid with so few units that a count could be taken for a price: "2 coffees 340". */
export const isSmallUnit = (code: string): boolean => Object.hasOwn(TIMES, code);
const TENFOLD = "SEK NOK DKK CZK MXN ZAR CNY HKD TWD THB TRY EGP UAH".split(" ");

/** What a person might type first, in amounts that fit the currency. */
export function starters(code: string): string[] {
  const times = TIMES[code] ?? (TENFOLD.includes(code) ? 10 : 1);
  return [`${4 * times} coffee`, `${30 * times} groceries yesterday`, `${2 * times} bus`];
}
