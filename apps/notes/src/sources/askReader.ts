// What the Reader knows of the PDFs a note quotes (its authors, year, DOI), for the note's reference list: one question to the
// Reader's own action, as Notes, under its rules, never waiting for a person and never for long. Without the Reader, or for a
// PDF it has not opened, there is no answer and the source line has to do.
import { mini } from "@mini/sdk";
import { parseCiteDetails, type CiteDetails } from "@mini/sdk/cite";

export const CITE_ACTION = "reader.cite.details.v1";
const WAIT_MS = 2_500, MAX_PATHS = 100;

type Invoke = (action: string, input: unknown) => Promise<unknown>;
const viaMini: Invoke = (action, input) => mini.invoke(action, input, { waitMs: 0 });

/** The details by path, each checked here. Never rejects. */
export async function askReader(paths: readonly string[], invoke: Invoke = viaMini, waitMs = WAIT_MS): Promise<ReadonlyMap<string, CiteDetails>> {
  const out = new Map<string, CiteDetails>(), asked = [...new Set(paths)].slice(0, MAX_PATHS);
  if (!asked.length) return out;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const answer = await Promise.race([invoke(CITE_ACTION, { paths: asked }), new Promise<null>((done) => { timer = setTimeout(() => done(null), waitMs); })]);
    const r = answer as { status?: unknown; output?: { documents?: unknown } } | null;
    if (r?.status !== "ok" || !Array.isArray(r.output?.documents)) return out;
    for (const d of r.output.documents as ({ path?: unknown; details?: unknown } | null)[]) {
      const details = parseCiteDetails(d?.details);
      if (typeof d?.path === "string" && asked.includes(d.path) && Object.keys(details).length) out.set(d.path, details);
    }
  } catch { /* no Reader here, or it would not say */ }
  finally { clearTimeout(timer); }
  return out;
}
