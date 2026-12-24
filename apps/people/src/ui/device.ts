// The ways a card can leave the app: the clipboard, a file the person saves, and a link to the device's own mail, phone and messages apps.
import { plainDigits } from "../core/keys";

/** Hands the person a file to save, as Mini's apps do: a link to it, pressed for them. False when this frame cannot. */
export function saveFile(name: string, parts: BlobPart[], type: string): boolean {
  try {
    const url = URL.createObjectURL(new Blob(parts, { type }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.rel = "noopener";
    a.hidden = true;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}

/** A web link that may be opened from a card: http(s), nothing else. A bare "site.org" is taken as https. */
export function safeLink(value: string): string | null {
  const v = value.trim();
  const url = /^https?:\/\//i.test(v) ? v : /^[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)+([/?#]\S*)?$/u.test(v) ? `https://${v}` : "";
  if (!url || /\s/.test(url)) return null;
  try { return new URL(url).href; } catch { return null; }
}
export const mailLink = (value: string): string | null => (/^[^\s@<>"?&]+@[^\s@<>"?&]+$/.test(value.trim()) ? `mailto:${value.trim()}` : null);

/**
 * A number as the phone app takes it: its digits, with the "+" it was written with. "+44 (0)20 7946 0958" loses the 0 that is
 * only dialled at home, and an extension is left for the person to key in. Null for letters, for a code such as "*123#", and for
 * what is too short or too long to be a number.
 */
export function dialled(value: string): string | null {
  const text = plainDigits(value).replace(/\p{Cf}/gu, "").trim().replace(/\s*(?:ext(?:ension|n)?|[x;,])[\s:=.]*\d{1,6}$/i, "");
  if (!/^\+?[\d\s().\-/\u2010-\u2015]+$/.test(text)) return null;
  const digits = (text.startsWith("+") ? text.replace(/\(\s*0\s*\)/, "") : text).replace(/\D/g, "");
  return digits.length >= 3 && digits.length <= 15 ? `${text.startsWith("+") ? "+" : ""}${digits}` : null;
}
