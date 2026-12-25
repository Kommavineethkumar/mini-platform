// The passages of the person's PDFs, for "Find support for this" (support/): asked of the Reader's own action, as Notes, under its rules
// and never waiting for a person. The Reader answers from text it kept, a part at a time, so the first passages show at once. What it
// answers is checked here, and lives in the view's memory only.
import { mini } from "@mini/sdk";
import type { KeptReason } from "../kept/client";

export const PASSAGES_ACTION = "reader.passages.find.v1";
/** One part takes about half a second to look for. */
const WAIT_MS = 4_000;
/** Parts asked for one question, minutes of them: an answer that never ends does. */
const PARTS = 300;

export interface PdfPassage { path: string; title: string; page: number; text: string; before?: true; after?: true; at: number }
/** `pdfs`: how many the Reader could look in. `absent`: no Reader here, or one that does not answer this yet. */
export type PdfsLooked = { ok: true; pdfs: number } | { ok: false; reason: KeptReason };

type Invoke = (action: string, input: unknown) => Promise<unknown>;
const viaMini: Invoke = (action, input) => mini.invoke(action, input, { waitMs: 0 });

function passageOf(raw: unknown): PdfPassage | null {
  const p = raw as Partial<PdfPassage> | null;
  if (!p || typeof p.path !== "string" || typeof p.text !== "string" || !p.text.trim() || !Number.isSafeInteger(p.page) || (p.page ?? 0) < 1) return null;
  return { path: p.path, title: typeof p.title === "string" ? p.title.slice(0, 200) : "", page: p.page as number, text: p.text.slice(0, 2000), ...(p.before === true ? { before: true as const } : {}), ...(p.after === true ? { after: true as const } : {}), at: Number.isFinite(p.at) ? Number(p.at) : 0 };
}

/** Ask for `words`; `tell` hears each part as it comes, with how many PDFs there are to look in. Ends when `live` says so. Never rejects. */
export async function askPassages(words: string, tell: (passages: PdfPassage[], pdfs: number) => void, live: () => boolean, invoke: Invoke = viaMini, waitMs = WAIT_MS): Promise<PdfsLooked> {
  let cursor: string | undefined, pdfs = 0;
  for (let n = 0; n < PARTS; n++) {
    let timer: ReturnType<typeof setTimeout> | undefined, answer: unknown;
    try { answer = await Promise.race([invoke(PASSAGES_ACTION, { words, ...(cursor ? { cursor } : {}) }), new Promise<"late">((done) => { timer = setTimeout(() => done("late"), waitMs); })]); }
    catch (e) { const code = (e as { code?: unknown } | null)?.code; return { ok: false, reason: code === "not_found" || code === "action_not_declared" ? "absent" : "error" }; }
    finally { clearTimeout(timer); }
    if (answer === "late") return { ok: false, reason: "timeout" };
    const r = answer as { status?: unknown; output?: { passages?: unknown; pdfs?: unknown; next?: unknown }; error?: { code?: unknown } } | null;
    if (r?.status === "pending") return { ok: false, reason: "held" };
    if (r?.status === "denied") return { ok: false, reason: r.error?.code === "not_found" ? "absent" : "refused" };
    if (r?.status !== "ok" || !Array.isArray(r.output?.passages)) return { ok: false, reason: "malformed" };
    pdfs = Number.isSafeInteger(r.output.pdfs) && Number(r.output.pdfs) >= 0 ? Number(r.output.pdfs) : 0;
    if (!live()) return { ok: true, pdfs };
    tell(r.output.passages.flatMap((p) => passageOf(p) ?? []), pdfs);
    if (typeof r.output.next !== "string" || r.output.next === cursor) return { ok: true, pdfs };
    cursor = r.output.next;
  }
  return { ok: false, reason: "timeout" };
}
