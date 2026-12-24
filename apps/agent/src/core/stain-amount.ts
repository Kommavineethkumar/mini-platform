export {
  AMOUNT_FIELD,
  amountFields,
  amountKey,
  amountOf,
  amountWashKey,
  canonNumber,
  lookupKeys,
  recordKeys,
  type Amount,
  type AmountField,
} from "@mini/sdk/stain-amount";
import {
  amountsIn as sdkAmountsIn,
  sameAmount as sdkSameAmount,
  sameCurrency as sdkSameCurrency,
  type Amount,
} from "@mini/sdk/stain-amount";

export const amountsIn = (text: string, whole = false): Amount[] => sdkAmountsIn(text, whole, 400);
export const sameCurrency = (a: string, b: string): boolean => sdkSameCurrency(a, b, true);
export const sameAmount = (a: Pick<Amount, "num" | "cur">, b: Pick<Amount, "num" | "cur">): boolean =>
  sdkSameAmount(a, b, true);
