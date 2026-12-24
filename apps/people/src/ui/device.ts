// The two things a card can leave the app by: the clipboard, and a file the person saves.

/** Copies plain text. A frame that may not use the Clipboard API can still copy a selection. */
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* not allowed in this frame: the older way below */ }
  const before = document.activeElement;
  const area = document.createElement("textarea");
  area.value = text;
  area.className = "sr-only";
  document.body.append(area);
  try { area.select(); return document.execCommand("copy"); }
  catch { return false; }
  finally { area.remove(); if (before instanceof HTMLElement) before.focus({ preventScroll: true }); }
}

/** Hands the person a file to save, as Mini's apps do: a link to the text, pressed for them. False when this frame cannot. */
export function saveFile(name: string, text: string, type: string): boolean {
  try {
    const url = URL.createObjectURL(new Blob([text], { type }));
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

/** A link that may be opened from a card: http(s) or mailto, nothing else. A bare "site.org" is taken as https. */
export function safeLink(value: string): string | null {
  const v = value.trim();
  const url = /^https?:\/\//i.test(v) ? v : /^[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)+([/?#]\S*)?$/u.test(v) ? `https://${v}` : "";
  if (!url || /\s/.test(url)) return null;
  try { return new URL(url).href; } catch { return null; }
}
export const mailLink = (value: string): string | null => (/^[^\s@<>"?&]+@[^\s@<>"?&]+$/.test(value.trim()) ? `mailto:${value.trim()}` : null);
