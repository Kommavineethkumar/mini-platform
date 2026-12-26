// What the person types in Add, as an address: "example.org" is enough. Null while it is not one yet.
export function asAddress(typed: string): string | null {
  const text = typed.trim();
  if (!text || /\s/.test(text)) return null;
  const scheme = /^([a-z][a-z0-9+.-]*):(?!\d+(\/|$))/i.exec(text)?.[1]?.toLowerCase();
  if (scheme === "feed") return asAddress(text.replace(/^feed:(\/\/)?/i, ""));
  if (scheme && scheme !== "http" && scheme !== "https") return null;
  try {
    const u = new URL(scheme ? text : `https://${text}`);
    return /^[^.]+(\.[^.]+)+$/.test(u.hostname) ? u.href : null;
  } catch { return null; }
}
