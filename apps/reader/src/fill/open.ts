// Fill in and sign: what connects a PDF open in the Reader to a desk to fill it in on, and the filled copy to the disk.
import { base64, keepBeside, keepProblem, MOST } from "../keepBeside";
import type { ReaderSession } from "../session";
import { copyName, saveCopy } from "../view/save";
import { looksLikeForm } from "./blanks";
import { drawing, measure } from "./canvas";
import { FillDesk } from "./desk";
import { pageRead } from "./read";
import { allFields, filledCopy, filledName, lookOver, permitsOf } from "./save";
import { FillStore, documentKey, type Draft } from "./store";
import type { SaveTo } from "./SaveDialog";

export interface Found { why: "form" | "draft"; when?: string }
const keyOf = (s: ReaderSession): string => documentKey(s.state.path, s.state.name, s.doc?.fingerprints[0] ?? "", s.size() ?? 0);
/** "today", "yesterday", or the day. */
function day(at: number): string {
  if (!at) return "";
  const then = new Date(at), now = new Date(), gap = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(then).setHours(0, 0, 0, 0)) / 864e5);
  return gap <= 0 ? "today" : gap === 1 ? "yesterday" : `on ${then.toLocaleDateString(undefined, { day: "numeric", month: "long" })}`;
}

/** Whether this PDF is worth offering to fill in: one being filled in already, one with boxes, or one that asks for answers. */
export async function lookFor(session: ReaderSession, stop: () => boolean): Promise<Found | null> {
  const { doc } = session, store = FillStore.here(), key = keyOf(session);
  if (!doc) return null;
  const draft = await store.draft(key, await store.signatures());
  if (draft) return { why: "draft", when: day(draft.at) };
  if (stop() || / \(filled in\)( \d+)?\.pdf$/i.test(session.state.name) || await store.quiet(key)) return null;
  const permits = await permitsOf(doc);
  if (!permits.fields && !permits.place) return null;
  const objects = await (doc as unknown as { getFieldObjects?(): Promise<Record<string, { type?: string; editable?: boolean }[]> | null> }).getFieldObjects?.().catch(() => null);
  if (stop()) return null;
  if (objects && Object.values(objects).some((l) => Array.isArray(l) && l.some((o) => o?.type && !["button", "signature"].includes(o.type) && o.editable !== false))) return { why: "form" };
  if (!permits.place) return null;
  // The first pages, and the last, where contracts are signed.
  const pages: Awaited<ReturnType<typeof pageRead>>[] = [];
  for (const n of [...new Set([1, 2, doc.numPages])].filter((n) => n >= 1 && n <= doc.numPages)) { if (stop()) return null; const p = await pageRead(doc, n).catch(() => null); if (p) pages.push(p); }
  return looksLikeForm(pages.map((p) => p.blanks)) ? { why: "form" } : null;
}
export { keepProblem };
export const hush = (session: ReaderSession): Promise<void> => FillStore.here().hush(keyOf(session));

/** A desk with everything this PDF asks for on it; or, in words, why it cannot be filled in. */
export async function openDesk(session: ReaderSession, to: { say(t: string): void; show(page: number, y: number, x: number): void }): Promise<{ desk: FillDesk; note: string } | string> {
  const { doc } = session;
  if (!doc) return "Open a PDF first.";
  const store = FillStore.here(), key = keyOf(session), whole = session.wholeBytes();
  const [permits, fields, signatures, details, standing] = await Promise.all([permitsOf(doc), allFields(doc), store.signatures(), store.details(), whole ? lookOver(whole, session.password) : null]);
  if (!permits.fields && !permits.place) return "Whoever made this PDF does not allow it to be filled in. You can still print it.";
  if (standing?.sealed) return "This PDF is certified and allows no changes, so it cannot be filled in here.";
  if (standing?.problem === "locked") return "This PDF is locked in a way Mini cannot add to, so a filled copy could not be saved.";
  if (standing?.problem) return "This PDF is damaged in a way that would stop a filled copy from being saved.";
  if (!permits.place && !fields.some((f) => !f.locked)) return "Whoever made this PDF allows only its own boxes to be filled in, and it has none.";
  const draft: Draft | null = await store.draft(key, signatures);
  const desk = new FillDesk({ doc, store, key, measure, read: (n) => pageRead(doc, n), say: to.say, show: (page, y, x) => { const p = desk.pages.get(page); to.show(page, Math.max(0, (y - 90) / (p?.height ?? 842)), Math.max(0, (x - 70) / (p?.width ?? 595))); } },
    { fields, filled: draft?.filled, signatures, details, permits, signed: !!standing?.signed });
  const note = draft?.unsigned ? "Your signature was not kept, so put it on the page again." : !permits.place ? "This PDF only allows its own boxes to be filled in." : "";
  return { desk, note };
}

// ---------------------------------------------------------------- the copy

type Answer = { status: "ok"; output: unknown } | { status: "pending"; request?: string } | { status: "denied"; error?: Failure };
interface Failure { code?: string; message?: string; detail?: { reason?: string; detail?: { reason?: string } } }
export const FILES_KEEP = "files.pdf.keep.v1";
const MOST = 10 * 1024 * 1024;

/** Why Files did not keep the copy. Never the host's own words for a program. */
export function keepProblem(e: unknown): string {
  const { code, message = "", detail } = (e ?? {}) as Failure, start = "The copy could not be saved beside the original.";
  if (code === "capability_not_granted" || code === "capability_not_declared") return `${start} Reader needs permission to hand it to Files. Review its access in app settings.`;
  if (code === "not_found") return /installed app|no action/i.test(message) ? `${start} The Files app is not installed, is switched off or needs an update.` : `${start} The original is not there any more.`;
  if ((detail?.reason ?? detail?.detail?.reason) === "no_workspace_folder") return `${start} This workspace has no folder on this computer.`;
  if (code === "denied_by_rule") return `${start} One of your rules blocks it. You can change it in Settings, under Trust.`;
  if (code === "request_denied") return `${start} You said no to it.`;
  if (code === "request_expired" || code === "timeout") return `${start} Nobody answered in time.`;
  return start;
}
/** Asks Files, which alone writes to the workspace, and waits for the person's OK where their own rules ask for one. */
async function keepBeside(input: { beside: string; name: string; data: string }): Promise<{ path: string; name: string }> {
  const r = await mini.cap<Answer>("actions.invoke", "invoke", { action: FILES_KEEP, input, waitMs: 0 });
  if (r.status === "ok") return r.output as { path: string; name: string };
  if (r.status === "denied") throw r.error ?? { code: "request_denied" };
  if (!r.request) throw { code: "timeout" };
  let state = "pending";
  while (state === "pending") state = (await mini.cap<{ status: string }>("actions.invoke", "wait", { request: r.request, timeoutMs: 25_000 })).status;
  if (state !== "allowed") throw { code: state === "denied" ? "request_denied" : "request_expired" };
  return keepBeside(input);
}
function base64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

export function saveTo(session: ReaderSession, desk: FillDesk): SaveTo {
  const { path, name } = session.state, inFolder = !!path && session.inThisWorkspace(), store = FillStore.here();
  return {
    folder: inFolder ? (path.includes("/") ? path.slice(0, path.lastIndexOf("/")).split("/").at(-1) ?? "" : "") : null,
    name: filledName(name),
    learns: () => store.learns(),
    setLearns: (on) => { void store.setLearns(on); },
    open: (p) => { void session.openPath(p).catch(() => {}); },
    async save({ name: as, fixed, download }) {
      const { doc } = session;
      if (!doc) throw new Error("This PDF is not open any more.");
      let out: Uint8Array;
      try { out = await filledCopy({ doc, bytes: await session.bytes(), password: session.password, filled: desk.filled, fields: desk.fields, page: (n) => pageRead(doc, n), draw: drawing, fixed }); }
      catch (e) { console.warn("reader: a filled copy could not be made", e); throw new Error("The copy could not be made from this PDF. What you filled in is still here."); }
      if (inFolder && !download) {
        if (out.length > MOST) throw new Error("This PDF is too large to be saved beside the original. You can download the copy instead.");
        try { return await keepBeside({ beside: path, name: as, data: base64(out) }); } catch (e) { throw new Error(keepProblem(e)); }
      }
      const file = copyName(as);
      if (!saveCopy(out, file)) throw new Error("The copy could not be downloaded. What you filled in is still here.");
      return { name: file, path: null };
    },
  };
}
