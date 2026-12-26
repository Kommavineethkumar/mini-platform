// An amount of a rule in words.
const SIGN: Record<string, string> = { $: "$", EUR: "€", GBP: "£", INR: "₹", "¥": "¥" };
/** "$50", "50 CHF", "50 in any currency". */
export const moneyWords = (over: number, cur?: string): string => {
  const n = over.toLocaleString("en-US");
  return !cur ? `${n} in any currency` : SIGN[cur] ? `${SIGN[cur]}${n}` : `${n} ${cur}`;
};
