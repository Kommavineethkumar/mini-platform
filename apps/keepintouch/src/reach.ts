// Ways to reach somebody from their page: links the device hands to its own phone, messages and mail apps, which ask before they
// do anything. Null for what is not a number or an address. Pure.

/** A number as the phone app takes it: its digits, with the "+" it was written with, without the 0 that is only dialled at home and without an extension. */
export function dialled(value: string): string | null {
  const text = value.replace(/\p{Cf}/gu, "").trim().replace(/\s*(?:ext(?:ension|n)?|[x;,])[\s:=.]*\d{1,6}$/i, "");
  if (!/^\+?[\d\s().\-/\u2010-\u2015]+$/.test(text)) return null;
  const digits = (text.startsWith("+") ? text.replace(/\(\s*0\s*\)/, "") : text).replace(/\D/g, "");
  return digits.length >= 3 && digits.length <= 15 ? `${text.startsWith("+") ? "+" : ""}${digits}` : null;
}
export interface Way { icon: "chat" | "phone" | "mail"; /** "Call", before a name. */ does: string; href: string }
export function waysTo(what: "Phone" | "Email" | "Address", value: string): Way[] {
  if (what === "Phone") { const to = dialled(value); return to ? [{ icon: "chat", does: "Text", href: `sms:${to}` }, { icon: "phone", does: "Call", href: `tel:${to}` }] : []; }
  return what === "Email" && /^[^\s@<>"?&]+@[^\s@<>"?&]+$/.test(value.trim()) ? [{ icon: "mail", does: "Write to", href: `mailto:${value.trim()}` }] : [];
}
