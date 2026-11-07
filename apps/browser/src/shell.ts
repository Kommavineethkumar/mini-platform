// Things the Browser asks of the shell that the SDK does not wrap yet. When the SDK grows `mini.ui.occlude` and
// `mini.sidebar.*` these two helpers can call them; until then they speak the documented wire format directly.
import { mini, standalone } from "./mini";

const post = (msg: Record<string, unknown>) => {
  if (standalone || typeof window === "undefined" || window.parent === window) return;
  try { window.parent.postMessage({ mini: 1, ...msg }, "*"); } catch { /* the shell is gone */ }
};

// ---------------------------------------------------------------- occlusion (CONTRACT § 5, "Pop-ups over native pages")

const holders = new Map<symbol, string>();
let sent = false;

function syncOcclusion() {
  const on = holders.size > 0;
  if (on === sent) return;
  sent = on;
  post({ type: "occlude", on });
}

/** Hold the native pages behind snapshots while something of the Browser's own UI drops over them. Returns the release function. */
export function occlude(reason: string): () => void {
  const key = Symbol(reason);
  holders.set(key, reason);
  syncOcclusion();
  let done = false;
  return () => { if (done) return; done = true; holders.delete(key); syncOcclusion(); };
}
export const occlusionHolders = () => [...holders.values()];

if (typeof window !== "undefined") window.addEventListener("pagehide", () => { holders.clear(); syncOcclusion(); });

// ---------------------------------------------------------------- shell.sidebar (CONTRACT § 3.4)

export const sidebarCap = <T = any>(op: "set" | "upsert" | "remove" | "list", args: Record<string, unknown> = {}) => mini.cap<T>("shell.sidebar", op, args);
