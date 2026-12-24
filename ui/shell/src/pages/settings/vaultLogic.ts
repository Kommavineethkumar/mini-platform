// Vault item forms (V1): validation and masking (pure, unit tested).
import type { VaultItemMeta } from "../../api/client";

export type VaultKind = "login" | "api_key" | "note";
export const KINDS: { value: VaultKind; label: string; plural: string }[] = [
  { value: "login", label: "Login", plural: "Logins" },
  { value: "api_key", label: "API key", plural: "API keys" },
  { value: "note", label: "Secure note", plural: "Notes" },
];

export interface ItemForm { kind: VaultKind; title: string; site: string; username: string; provider: string; secret: string }
export const emptyItem = (kind: VaultKind = "login"): ItemForm => ({ kind, title: "", site: "", username: "", provider: "", secret: "" });

export function validateItem(f: ItemForm, editing: boolean): Partial<Record<keyof ItemForm, string>> {
  const e: Partial<Record<keyof ItemForm, string>> = {};
  if (!f.title.trim()) e.title = "Give it a name.";
  else if (f.title.length > 120) e.title = "That name is too long.";
  if (f.kind === "login") {
    if (f.site.trim() && /\s/.test(f.site.trim())) e.site = "A site has no spaces, like github.com.";
    if (!editing && !f.secret) e.secret = "Enter the password.";
  }
  if (f.kind === "api_key") {
    if (!editing && !f.secret) e.secret = "Paste the key.";
  }
  if (f.kind === "note" && !editing && !f.secret.trim()) e.secret = "Write the note.";
  return e;
}

/** Body for create / update. Empty secret on edit means "keep the current one". */
export function itemBody(f: ItemForm, editing: boolean): Record<string, unknown> {
  const b: Record<string, unknown> = { kind: f.kind, title: f.title.trim() };
  if (f.kind === "login") { b.site = f.site.trim() || undefined; b.username = f.username.trim() || undefined; }
  if (f.kind === "api_key") b.provider = f.provider.trim() || undefined;
  if (f.secret || !editing) b.secret = f.secret;
  return b;
}

const META_KEYS = new Set(["id", "kind", "title", "site", "username", "provider", "createdAt", "updatedAt"]);
/** Secret fields from a reveal response (anything that is not metadata), shown only after an explicit reveal. The host also
 *  answers the item's name, and one value under both its own name and "secret": each is shown once. */
export function revealedFields(r: Record<string, unknown>): [string, string][] {
  const twice = Object.entries(r).some(([k, v]) => k !== "secret" && !META_KEYS.has(k) && k !== "name" && v === r.secret);
  return Object.entries(r).filter(([k, v]) => !META_KEYS.has(k) && typeof v === "string" && v && !(k === "name" && v === r.title) && !(k === "secret" && twice)).map(([k, v]) => [k === "secret" ? "Secret" : k.replace(/^./, (c) => c.toUpperCase()), v as string]);
}

export const mask = (n = 12) => "•".repeat(n);

export function filterItems(items: VaultItemMeta[], kind: VaultKind, q: string): VaultItemMeta[] {
  const s = q.trim().toLowerCase();
  return items.filter((i) => i.kind === kind && (!s || [i.title, i.site, i.username, i.provider].some((x) => x?.toLowerCase().includes(s))));
}

/** When a search finds nothing in the kind on screen: the other kinds it does find something in, with how many, most first. */
export function matchesElsewhere(items: VaultItemMeta[], kind: VaultKind, q: string): { kind: VaultKind; plural: string; count: number }[] {
  if (!q.trim()) return [];
  return KINDS.filter((k) => k.value !== kind).map((k) => ({ kind: k.value, plural: k.plural, count: filterItems(items, k.value, q).length }))
    .filter((k) => k.count > 0).sort((a, b) => b.count - a.count);
}
