// Handing the person a file, and asking another app to keep something: what "Export…" and the tables and charts of an answer both do.
import type { Controller } from "./controller";

/** Hands the person a file. False when this frame cannot. */
export function saveBlob(name: string, data: BlobPart, type: string): boolean {
  let url = "";
  try {
    url = URL.createObjectURL(new Blob([data], { type }));
    const a = document.createElement("a");
    a.href = url; a.download = name; a.rel = "noopener"; a.style.display = "none";
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return true;
  } catch {
    if (url) URL.revokeObjectURL(url);
    return false;
  }
}

type Answer = { status: "ok"; output: unknown } | { status: "pending"; request?: string } | { status: "denied"; error?: { code?: string; message?: string } };
export type Taken = { action: string; input: unknown };
/** One call to another app's action, waiting for the person's OK where their rules ask for one. By the capability, since a picture may be over what a plain call takes. */
export async function callApp<T>(c: Pick<Controller, "mini">, action: string, input: unknown): Promise<T> {
  for (;;) {
    const r = await c.mini.cap<Answer>("actions.invoke", "invoke", { action, input, waitMs: 0 });
    if (r.status === "ok") return r.output as T;
    if (r.status === "denied" || !r.request) throw Object.assign(new Error((r.status === "denied" && r.error?.message) || ""), { code: r.status === "denied" ? r.error?.code : "timeout" });
    let state = "pending";
    while (state === "pending") state = (await c.mini.cap<{ status: string }>("actions.invoke", "wait", { request: r.request, timeoutMs: 25_000 })).status;
    if (state !== "allowed") throw Object.assign(new Error(""), { code: "request_denied" });
  }
}
export const codeOf = (e: unknown): string => String((e as { code?: unknown })?.code ?? "");
export const base64Of = async (b: Blob): Promise<string> => { const bytes = new Uint8Array(await b.arrayBuffer()); let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
