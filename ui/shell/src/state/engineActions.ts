import type { EngineActionRequest, EngineActionResult } from "@mini/types";
import { cancelEngineDownload, explain, req } from "../api/client";

const actions = new Set(["download", "cancel", "switch", "warm", "repair", "remove", "check"]);
export function parseEngineAction(value: unknown): EngineActionRequest | null {
  if (!value || typeof value !== "object") return null;
  const r = value as Record<string, unknown>;
  if (typeof r.action !== "string" || !actions.has(r.action) || typeof r.engineId !== "string" || !r.engineId.trim() || r.engineId.length > 200) return null;
  if (r.copyCookies !== undefined && typeof r.copyCookies !== "boolean") return null;
  return { action: r.action as EngineActionRequest["action"], engineId: r.engineId, ...(r.copyCookies !== undefined ? { copyCookies: r.copyCookies } : {}) };
}

type Request = (method: string, path: string, body?: unknown) => Promise<unknown>;
/** The registered frame supplies callerAppId; never trust an identity inside the message. */
export async function engineAction(callerAppId: string, request: EngineActionRequest, send: Request = req): Promise<EngineActionResult> {
  try {
    const r = parseEngineAction(request);
    if (!r) return { ok: false, error: "Invalid engine action." };
    if (callerAppId !== "dev.mini.browser" && callerAppId !== r.engineId) return { ok: false, error: "This app cannot manage another engine." };
    const base = `/api/v1/engines/${encodeURIComponent(r.engineId)}`;
    let result: unknown;
    if (r.action === "switch") result = await send("POST", "/api/v1/engines/switch", { engine: r.engineId, copyCookies: r.copyCookies !== false });
    else if (r.action === "remove") result = await send("DELETE", `${base}/download`);
    else if (r.action === "cancel") result = await cancelEngineDownload(r.engineId, send);
    else result = await send("POST", `${base}/${r.action}`);
    return { ok: true, result };
  } catch (e) { return { ok: false, error: explain(e) }; }
}
