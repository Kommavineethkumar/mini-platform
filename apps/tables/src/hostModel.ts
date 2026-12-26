// The person's model through Mini (`model` capability): one plain completion with no tools, dropped at the host when it is stopped.
// Which model it is, and its key, are Mini's business: Tables never learns either.
import { mini } from "@mini/sdk";
import type { Door } from "./asker";

/** A question is a few lines. More than this is something else. */
const MOST_TOKENS = 600, MOST_CHARS = 20_000;
/** A model set up in Settings while Tables is open is found within this time. */
const FRESH_MS = 30_000;

/** On unless the person switched it off. */
export const modelWanted = (settings: unknown): boolean => (settings as { askModel?: unknown } | null | undefined)?.askModel !== false;

export function hostModel(): Door {
  let known: { at: number; ready: boolean } | undefined;
  return {
    on: () => { try { return modelWanted(mini.settings); } catch { return false; } },
    async ready() {
      if (known?.ready && Date.now() - known.at < FRESH_MS) return true;
      // Not allowed, or an older host: the same as no model.
      const ready = await mini.model.catalog().then((c) => c.models.length > 0, () => false);
      known = { at: Date.now(), ready };
      return ready;
    },
    async ask({ system, user }, signal) {
      let out = "";
      for await (const part of mini.model.complete({ system, messages: [{ role: "user", content: user }], maxTokens: MOST_TOKENS }, { signal })) {
        if (part.type === "text") out += part.text;
        else if (part.type === "error") throw new Error(part.error?.message ?? part.message ?? "The model could not answer.");
        if (out.length > MOST_CHARS) break;
      }
      return out;
    },
  };
}
