// Re-export shared money formatting/parsing from @mini/sdk/money, plus Spending's starter suggestions.
import { timesUsual } from "@mini/types/currencies";
export * from "@mini/sdk/money";

/** What a person might type first, in amounts that fit the currency. */
export function starters(code: string): string[] {
  const times = timesUsual(code);
  return [`${4 * times} coffee`, `${30 * times} groceries yesterday`, `${2 * times} bus`];
}
