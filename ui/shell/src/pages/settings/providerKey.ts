// Settings › Models › Change key: checking a new key with the provider and putting it where the old one was. The key passes through and
// is kept nowhere here; nothing below puts it in a message.
import { HostError, api, type ModelProvider, type VaultItemMeta } from "../../api/client";
import { humanError } from "../common/errors";
import { KEY_PAGES, kindLabel } from "./modelsLogic";

/** Ollama has no key; every other provider can have one. */
export const takesKey = (p: Pick<ModelProvider, "kind">): boolean => p.kind !== "ollama";

/** The page where the service makes keys. Undefined for a server of the person's own, whose page nobody here knows. */
export const keyPage = (kind: ModelProvider["kind"]): string | undefined => (kind in KEY_PAGES ? KEY_PAGES[kind as keyof typeof KEY_PAGES] : undefined);

/** When a provider's key was put in the vault or last changed there, in a few words. Undefined while the vault does not say (locked). */
export function keyWhen(p: Pick<ModelProvider, "apiKeyItem">, items: readonly VaultItemMeta[] | undefined, now = Date.now()): string | undefined {
  const item = p.apiKeyItem ? items?.find((i) => i.id === p.apiKeyItem) : undefined;
  if (!item?.updatedAt) return undefined;
  const at = new Date(item.updatedAt), today = new Date(now);
  const day = at.toDateString() === today.toDateString() ? "today"
    : at.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(at.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }) });
  return `${item.updatedAt > item.createdAt ? "Changed" : "Added"} ${day}`;
}

/**
 * What the provider said to a key. "refused": it does not take it, so it must not replace one that works. "unknown": it could not be
 * asked (offline, or a server that lists no models), which says nothing about the key, so the person may still use it.
 */
export type KeyCheck = { kind: "ok" } | { kind: "refused" | "unknown"; why: string };

export async function checkKey(p: Pick<ModelProvider, "kind" | "baseUrl">, apiKey: string): Promise<KeyCheck> {
  try {
    await api.fetchProviderCatalog({ kind: p.kind, ...(p.baseUrl ? { baseUrl: p.baseUrl } : {}), apiKey });
    return { kind: "ok" };
  } catch (e) {
    if (e instanceof HostError && /rejected this account's credentials/i.test(e.message)) return { kind: "refused", why: `${kindLabel(p.kind)} did not accept this key.` };
    const said = humanError(e), name = kindLabel(p.kind);
    return { kind: "unknown", why: /could not reach|cannot reach|too long/i.test(said) ? `Mini could not reach ${name} to check this key.`
      : /rate-limited/i.test(said) ? `${name} is busy, so this key is not checked yet. Wait a moment, then check again.` : `${name} did not say whether this key works.` };
  }
}

/** Puts `apiKey` in the vault item the provider reads, so nothing else about the provider changes; one with no key yet gets its first. */
export async function saveKey(p: ModelProvider, apiKey: string): Promise<void> {
  if (p.apiKeyItem) {
    try { await api.vaultUpdate(p.apiKeyItem, { kind: "api_key", secret: apiKey }); return; } catch (e) {
      // Deleted in the Vault meanwhile: the provider gets a new item below.
      if (!(e instanceof HostError && e.code === "not_found")) throw e;
    }
  }
  // Saved under its own id, the provider keeps what is not named here; `default` is named, since left out it would be given up.
  const { apiKeyItem: _old, default: d, ...rest } = p;
  await api.addProvider({ ...rest, default: d === undefined ? false : d, apiKey } as unknown as Parameters<typeof api.addProvider>[0]);
}
