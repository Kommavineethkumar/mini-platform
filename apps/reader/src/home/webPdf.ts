// A PDF from the web, straight into the Reader: the rules. The host does the getting (`web.pdf`, HOST_API): it saves one PDF into
// the workspace's PDFs folder and says how far it is, so the Reader needs neither the network nor a way to write files. This file
// says what counts as a web address where a path is typed, reads what the host answers, and words what went wrong.
// Pure but for `getPdf`, which takes the call it makes.
import { webHome } from "./home";

/** What `web.pdf` answers for a PDF that is in the workspace now. */
export interface KeptPdf { path: string; name: string; /** The very same file was there already. */ reused: boolean }
/** What the person sees of one PDF on its way here. */
export type WebPdf =
  | { at: "asked" | "getting"; url: string; received: number; total?: number }
  | { at: "failed"; url: string; text: string; /** What helps: the page in the Browser, another try, or neither. */ next: "browser" | "again" | null };

const SITES = /^(www\.[a-z0-9-]+\.[a-z.]{2,}|([a-z0-9-]+\.)+(org|com|net|edu|gov|int|io|dev|eu|uk|de|fr|nl|ch))$/i;

/** The web address someone typed or pasted, whole, or null: anything else is a path in the workspace, as before. */
export function webAddress(text: string): string | null {
  const t = text.trim();
  if (!t || t.length > 4000 || /\s/.test(t)) return null;
  // "arxiv.org/pdf/2301.00001" as copied from an address bar; "papers.old/a.pdf" stays a path.
  const whole = /^https?:\/\//i.test(t) ? t : t.includes("/") && SITES.test(t.split("/")[0] ?? "") ? `https://${t}` : null;
  if (!whole) return null;
  try { const u = new URL(whole); return u.hostname && !u.username && !u.password ? u.href : null; } catch { return null; }
}

/** How long params that name an address mean "get it now": a view keeps its params, and one started again later must not ask the site again. */
export const ASK_FRESH_MS = 60_000;
/**
 * The address a hand-off asks the Reader to get a PDF from (`{ web: { url, at } }`, docs/design/cross-app-flow.md), or null. `now`:
 * the Browser sent it (`from`, the sender the shell stamped) for a press just made there. Any other asks the person first.
 */
export function askedFromWeb(raw: unknown, from: string | undefined, time = Date.now()): { url: string; now: boolean } | null {
  const web = (raw && typeof raw === "object" ? (raw as { web?: unknown }).web : null) as { url?: unknown; at?: unknown } | null | undefined;
  if (!web || typeof web !== "object" || typeof web.url !== "string" || !/^https?:\/\//i.test(web.url)) return null;
  if (typeof web.at !== "number" || Math.abs(time - web.at) > ASK_FRESH_MS) return null;
  const url = webAddress(web.url);
  return url ? { url, now: from === "dev.mini.browser" } : null;
}

const reasonOf = (e: unknown): string => {
  const d = (e as { detail?: { reason?: unknown; detail?: { reason?: unknown } } } | null)?.detail;
  const r = d?.reason ?? d?.detail?.reason;
  return typeof r === "string" ? r : "";
};
/** The host's own refusals carry a reason and a sentence for a person; anything else gets one here. */
export function whyNot(e: unknown): { text: string; next: "browser" | "again" | null } {
  const code = (e as { code?: unknown } | null)?.code, message = (e as { message?: unknown } | null)?.message, reason = reasonOf(e);
  if (code === "capability_not_granted" || code === "capability_not_declared") return { text: "Reader isn’t allowed to save PDFs from the web. You can allow it on Reader’s page in the Library.", next: null };
  if (code === "unsupported_role" || (code === "not_found" && !reason)) return { text: "This Mini can’t get PDFs from the web yet. Update Mini, then try again.", next: null };
  if (!reason || typeof message !== "string") return { text: "The PDF did not arrive. Check that you are online, then try again.", next: "again" };
  if (reason === "not_pdf") return { text: "This address leads to a page, not a PDF.", next: "browser" };
  if (reason === "sign_in" || reason === "local") return { text: message, next: "browser" };
  return { text: message, next: ["offline", "timeout", "busy", "refused", "disk_full"].includes(reason) ? "again" : null };
}

const kept = (v: unknown): KeptPdf | null => {
  const r = v as { path?: unknown; name?: unknown; reused?: unknown } | null;
  return r && typeof r.path === "string" && typeof r.name === "string" ? { path: r.path, name: r.name, reused: r.reused === true } : null;
};

export type CapStream = (capability: string, op: string, args: unknown, options: { signal: AbortSignal }) => AsyncIterable<unknown>;

/** Get the PDF at `url`. Rejects with the host's error, or an AbortError when `signal` stopped it (nothing is kept then). */
export async function getPdf(stream: CapStream, url: string, signal: AbortSignal, progress: (received: number, total?: number) => void): Promise<KeptPdf> {
  for await (const raw of stream("web.pdf", "get", { url }, { signal })) {
    const v = raw as { type?: unknown; received?: unknown; total?: unknown; error?: unknown } | null;
    if (v?.type === "progress" && typeof v.received === "number") progress(v.received, typeof v.total === "number" && v.total > 0 ? v.total : undefined);
    else if (v?.type === "error") throw v.error;
    else { const pdf = kept(v); if (pdf) return pdf; }
  }
  if (signal.aborted) throw Object.assign(new Error("Stopped."), { name: "AbortError" });
  throw new Error("The answer ended early.");
}

/** Copy a PDF that lies in Downloads into the workspace (`web.pdf/keep`). */
export async function keepPdf(cap: (capability: string, op: string, args: unknown) => Promise<unknown>, path: string): Promise<KeptPdf> {
  const pdf = kept(await cap("web.pdf", "keep", { path }));
  if (!pdf) throw new Error("No answer.");
  return pdf;
}

/** Where a PDF got from `url` is from, as it is kept (home.ts): without a session or campaign field. */
export const homeFrom = (url: string) => webHome({ kind: "page", url });

/** "2.4 MB of 11 MB", or "2.4 MB so far" while the site does not say how much there is. */
export function howFar(received: number, total?: number): string {
  const mb = (n: number) => { const v = n / (1024 * 1024); return v >= 10 ? `${Math.round(v)}` : v.toFixed(1); };
  return total ? `${mb(received)} MB of ${mb(total)} MB` : `${mb(received)} MB so far`;
}
