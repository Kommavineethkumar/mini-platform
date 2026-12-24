// Web addresses Voice is handed: only http(s) counts as one, and the site is what a person hears or reads of it.

/** The address when it is a plain web one, else undefined. */
export function webUrl(v: unknown): string | undefined {
  if (typeof v !== "string" || v.length > 8192) return undefined;
  try { const u = new URL(v.trim()); return (u.protocol === "https:" || u.protocol === "http:") && u.hostname ? u.href : undefined; } catch { return undefined; }
}

/** "example.com" for "https://www.example.com/a?b", or "" when it is no address. */
export function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; }
}
