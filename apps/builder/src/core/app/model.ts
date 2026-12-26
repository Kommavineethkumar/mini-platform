// Builder's door to the person's model (build plan M1). `complete` turns the engine's request into one
// `mini.model.complete` call; `catalog` says whether there is a model Builder may use and how much it
// can hold. A refusal from the host (no grant, not declared, an organisation rule) is reported as
// "denied" with the host's own message, so the Start screen can offer "Open permissions".
import type { ModelChunk, ModelRequest } from "@mini/sdk";
import { ACCESS_CODES, type EngineModel } from "./engine";

/** Whether Builder can write apps now: a model is there, none is set up, or the host refuses. */
export type ModelAccess = "ready" | "none" | "denied";

export interface ModelStatus {
  access: ModelAccess;
  /** The model Builder will use (the person's default), when `ready`. */
  model?: string;
  /** Its context window, when the host knows it (§1.4 small-memory cap). */
  contextWindow?: number;
  /** The host's own words, when `denied` or the catalog could not be read. */
  message?: string;
}

export interface HostModel {
  complete: EngineModel;
  catalog: () => Promise<ModelStatus>;
}

interface CatalogEntry {
  id: string;
  name?: string;
  default?: boolean;
  contextWindow?: number;
}

/** The part of `mini.model` Builder uses. */
export interface SdkModel {
  complete(req: ModelRequest, opts: { signal?: AbortSignal }): AsyncIterable<ModelChunk>;
  catalog(): Promise<{ models: CatalogEntry[] }>;
}

/** `ModelRequest` plus the options the host takes (CONTRACT § 3) that the SDK type does not list yet. */
type HostRequest = ModelRequest & { temperature: number; thinking: "off" | "on" };

export function hostModel(sdk: SdkModel): HostModel {
  return {
    complete(messages, options) {
      const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
      const request: HostRequest = {
        ...(system ? { system } : {}),
        messages: messages.filter((m) => m.role !== "system").map((m) => ({ role: m.role, content: m.content })),
        maxTokens: options.maxTokens,
        temperature: options.temperature,
        thinking: options.thinking,
      };
      return sdk.complete(request, { signal: options.signal });
    },
    async catalog() {
      try {
        const { models } = await sdk.catalog();
        const chosen = models.find((m) => m.default) ?? models[0];
        if (!chosen) return { access: "none" };
        const window = chosen.contextWindow;
        return {
          access: "ready",
          model: chosen.name || chosen.id,
          ...(typeof window === "number" && window > 0 ? { contextWindow: window } : {}),
        };
      } catch (e) {
        const code = (e as { code?: unknown } | null)?.code;
        const message = (e as Error | null)?.message?.trim() || undefined;
        const access: ModelAccess = typeof code === "string" && ACCESS_CODES.has(code) ? "denied" : "none";
        return message ? { access, message } : { access };
      }
    },
  };
}
