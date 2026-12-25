// Amounts in words. Apart from what reads them off a page, whose lists of money words are long. Pure.

/** An amount in words, as this computer writes money. The page's own code is kept when it is not one the computer knows. */
export function moneyText(n: number, currency: string): string {
  try { return new Intl.NumberFormat(undefined, { style: "currency", currency, minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 }).format(n); } catch { return `${n} ${currency}`.trim(); }
}

/** An amount as people write it: "₹1,00,000", "$24.99", "₹299 a month". A sign that no page explained stays that sign. */
export function priceWords(m: { n: number; u?: string; per?: string }): string {
  const u = m.u ?? "", per = m.per ? ` a ${m.per}` : "";
  if (u === "INR") { try { return `${new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: Number.isInteger(m.n) ? 0 : 2, maximumFractionDigits: 2 }).format(m.n)}${per}`; } catch { /* below */ } }
  if (/^[A-Z]{3}$/.test(u)) return `${moneyText(m.n, u)}${per}`;
  const n = m.n.toLocaleString(undefined, { minimumFractionDigits: Number.isInteger(m.n) ? 0 : 2, maximumFractionDigits: 2 }), sign = u.split(" ")[0] ?? "";
  return `${/^[a-z]/i.test(sign) && !sign.endsWith("$") ? `${n} ${sign}` : `${sign}${n}`}${per}`;
}
