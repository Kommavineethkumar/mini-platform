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

/** The passwords a login had before, the last one first, each named by the day it was replaced. */
export function earlierPasswords(r: Record<string, unknown>): [string, string][] {
  const list = Array.isArray(r.earlier) ? r.earlier as { password?: unknown; until?: unknown }[] : [];
  return list.flatMap((e): [string, string][] => typeof e?.password === "string" && typeof e.until === "number" ? [[`Until ${new Date(e.until).toLocaleDateString(undefined, { dateStyle: "medium" })}`, e.password]] : []).reverse();
}

/** How long a value stays on screen after Show, and for how many of its last seconds the page counts down. */
export const SHOWN_MS = 30_000;
const COUNTED_S = 10;
/** The whole seconds left before a shown value hides itself, once there are few of them; undefined before that. */
export function hidesIn(at: number, now: number): number | undefined {
  const left = Math.max(1, Math.ceil((at - now) / 1000));
  return left <= COUNTED_S ? left : undefined;
}

export const mask = (n = 12) => "•".repeat(n);

/** The words that name how many of a kind there are, inside a sentence. */
const COUNTED: Record<VaultKind, [one: string, many: string]> = { login: ["login", "logins"], api_key: ["API key", "API keys"], note: ["note", "notes"] };

const matches = (i: VaultItemMeta, s: string) => [i.title, i.site, i.username, i.provider].some((x) => x?.toLowerCase().includes(s));

export function filterItems(items: VaultItemMeta[], kind: VaultKind, q: string): VaultItemMeta[] {
  const s = q.trim().toLowerCase();
  return items.filter((i) => i.kind === kind && (!s || matches(i, s)));
}

/** What a search finds: items of every kind, in the order of the switch. Nothing for an empty search. */
export function searchItems(items: VaultItemMeta[], q: string): VaultItemMeta[] {
  return q.trim() ? KINDS.flatMap((k) => filterItems(items, k.value, q)) : [];
}

/** The line over a search's results: "Found 1 login and 2 notes." Empty when there are none (the empty list says so itself). */
export function foundLine(found: VaultItemMeta[]): string {
  const parts = KINDS.flatMap(({ value }) => {
    const n = found.filter((i) => i.kind === value).length;
    return n ? [`${n} ${COUNTED[value][n === 1 ? 0 : 1]}`] : [];
  });
  const last = parts.pop();
  return last ? `Found ${parts.length ? `${parts.join(", ")} and ${last}` : last}.` : "";
}

export const kindOf = (value: string) => KINDS.find((k) => k.value === value);
export const countedPlural = (kind: VaultKind): string => COUNTED[kind][1];
