// A phone number as it was written down, made into a link that calls it. Pure.

/** Digits with the marks people put between them, and nothing else: words like "ext. 12" or two numbers are left to be read. */
const NUMBER = /^\+?[\d\s().\-/\u00a0\u2010-\u2013]+$/;
const LEAST = 3, MOST = 15;

/** "tel:+390551234567" for "+39 055 123 4567". Undefined for what is not clearly one number. */
export function telOf(phone: string): string | undefined {
  const typed = phone.trim();
  if (!NUMBER.test(typed)) return undefined;
  // "+44 (0)20 …": the zero is dialled only from inside the country.
  const abroad = typed.startsWith("+"), digits = (abroad ? typed.replace(/\(0\)/, "") : typed).replace(/\D/g, "");
  return digits.length >= LEAST && digits.length <= MOST ? `tel:${abroad ? "+" : ""}${digits}` : undefined;
}
