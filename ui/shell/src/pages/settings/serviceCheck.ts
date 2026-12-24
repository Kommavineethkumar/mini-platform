// Settings › Models › Connect an AI service: the service is asked before anything is kept, so what is said afterwards is true. The key
// passes through and is kept nowhere here; nothing below puts it in a message.
import { HostError, api, type ModelProvider } from "../../api/client";
import { modelsFor } from "../../frame/connectModelLogic";
import { humanError } from "../common/errors";
import { PROVIDER_KINDS, formSpeech, kindLabel, parseModels, providerBody, type ProviderForm } from "./modelsLogic";

/** "refused": it will not work as it is, so there is nothing to keep. "unsure": it could not be asked, or gave no list, so the person may
 *  still connect it. `field` is the one to look at. */
export type ServiceCheck = { kind: "ok"; models: string[] } | { kind: "refused" | "unsure"; why: string; field?: "apiKey" | "baseUrl" | "models" };

const MODELS_KEPT = 20;

/** The models to save, the default first: the ones the person named, else the ones the service listed that suit it. */
export function pickModels(f: ProviderForm, listed: readonly string[]): string[] {
  const named = parseModels(f.models);
  if (named.length) return named;
  if (f.kind === "anthropic" || f.kind === "openai") return modelsFor(f.kind, PROVIDER_KINDS.find((p) => p.value === f.kind)?.sample ?? "", listed);
  // A model that only turns speech into text, or back, cannot answer.
  const speech = formSpeech(f);
  return listed.filter((m) => m !== speech?.transcribe && m !== speech?.speak).slice(0, MODELS_KEPT);
}

/** Ask the service what it offers, and say in plain words what to do when it does not answer. */
export async function checkService(f: ProviderForm): Promise<ServiceCheck> {
  const { kind, baseUrl, apiKey } = providerBody(f), name = kindLabel(kind);
  try {
    return { kind: "ok", models: await api.fetchProviderCatalog({ kind, ...(baseUrl ? { baseUrl } : {}), ...(apiKey ? { apiKey } : {}) }) };
  } catch (e) {
    const said = humanError(e);
    if (e instanceof HostError && /rejected this account's credentials/i.test(said))
      return { kind: "refused", field: "apiKey", why: !apiKey ? "This server asks for a key. Paste it here." : `${kind === "openai_compatible" ? "The server" : name} did not accept this key. Copy it again and paste it here.` };
    if (/returned no models/i.test(said))
      return kind === "ollama" ? { kind: "refused", field: "baseUrl", why: "Ollama is running and has no model yet. Download one in Ollama, then try again." }
        : { kind: "unsure", why: `${kind === "openai_compatible" ? "The server" : name} answered, and lists no models.` };
    if (/could not reach|cannot reach|too long/i.test(said))
      return kind === "ollama" ? { kind: "unsure", field: "baseUrl", why: "Ollama is not answering. Open it on this computer, then try again." }
        : kind === "openai_compatible" ? { kind: "unsure", field: "baseUrl", why: "Nothing answers at this address. Check it, then try again." }
        : { kind: "unsure", why: `Mini could not reach ${name}. Check your internet connection, then try again.` };
    if (/rate-limited/i.test(said)) return { kind: "unsure", why: `${name} is busy. Wait a moment, then try again.` };
    return { kind: "unsure", why: `${kind === "openai_compatible" ? "The server" : name} did not say whether this works.` };
  }
}

/** That it works, and how many models it brings. */
export const worksText = (name: string, models: number): string => models ? `${name} works. You can use ${models} ${models === 1 ? "model" : "models"} from it.` : `${name} works.`;

/** What is said once it is connected: that it works, or that nobody could tell yet. */
export const connectedText = (kind: ProviderForm["kind"], models: readonly string[], checked: boolean): string => {
  const name = kind === "openai_compatible" ? "Your server" : kindLabel(kind);
  return checked ? worksText(name, models.length) : `${name} is connected, and not checked yet.`;
};

/** Whether a connected service can be asked from here. A key that is kept in the vault stays there: only the host may use it, and it has no
 *  way yet to be asked for this, so a service with a stored key is checked when its key is changed. */
export const canCheck = (p: Pick<ModelProvider, "kind" | "apiKeyItem">): boolean => !p.apiKeyItem && (p.kind === "ollama" || p.kind === "openai_compatible");

/** Ollama lists "llama3.3" as "llama3.3:latest". */
const plain = (m: string) => m.replace(/:latest$/, "");

/** Ask a connected service whether it still works, in the words that connecting it uses, and say which of its models are gone. */
export async function checkConnected(p: Pick<ModelProvider, "kind" | "baseUrl" | "models">): Promise<{ ok: boolean; say: string }> {
  const said = await checkService({ kind: p.kind, baseUrl: p.baseUrl ?? "", apiKey: "", models: "" });
  if (said.kind !== "ok") return { ok: false, say: said.field === "apiKey" ? "This server asks for a key. Press Add key beside it." : said.why };
  const has = new Set(said.models.map(plain)), gone = p.models.filter((m) => !has.has(plain(m)));
  if (!gone.length) return { ok: true, say: connectedText(p.kind, p.models, true) };
  const name = p.kind === "openai_compatible" ? "Your server" : kindLabel(p.kind);
  return { ok: false, say: `${name} works, and no longer has ${gone.length > 3 ? `${gone.length} of its models` : gone.join(", ")}. Choose others with Edit models in its menu.` };
}
