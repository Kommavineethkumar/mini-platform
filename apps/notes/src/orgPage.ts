// "Publish to your organisation…" (D93): the note as a page everyone in the team workspace's organisation can read. The Portal
// app does the publishing (`portal.page.publish.v1`, `portal.page.takeDown.v1`): it answers only Notes acting for the person,
// so no agent can publish through here. Only the title and the text are sent (never where a PDF it quotes is on this computer), and only on the person's press.
//
// Which page a note became is kept beside the note, in Notes' own storage on this device (`page:<note id>`): the note itself
// is not changed by publishing it, so a team's note says nothing of it to others and a copy of a note is not the same page.
import type { InvokeResponse } from "@mini/sdk";

export const PUBLISH = "portal.page.publish.v1";
export const TAKE_DOWN = "portal.page.takeDown.v1";
const PORTAL_APP = "dev.mini.portal";

/** The page a note became: which one, at which revision, in which organisation, when, and what the text was then. */
export interface PageRecord { pageId: string; revision: number; org: string; at: number; text: string; /** How its sources were written, for a note that has any (leave/). */ sources?: string }

export interface PageDeps {
  kv: { get<T>(key: string): Promise<T | undefined>; set(key: string, value: unknown): Promise<unknown>; delete(key: string): Promise<unknown> };
  /** One call through Mini's dispatcher as Notes. It may wait for the person's OK, as their own rules say (`waiting`). */
  call(action: string, input: unknown, waiting?: (now: boolean) => void): Promise<InvokeResponse>;
  now?: () => number;
}

export const pageRecordKey = (noteId: string) => `page:${noteId}`;

/** A short mark of a text, to tell whether the note reads differently from what was published. Not a secret and not proof of anything. */
export function textMark(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return `${text.length.toString(36)}-${h.toString(36)}`;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function pageRecordOf(raw: unknown, org: string | undefined): PageRecord | null {
  if (!isRecord(raw) || typeof raw.pageId !== "string" || typeof raw.revision !== "number" || typeof raw.at !== "number" || typeof raw.text !== "string") return null;
  // Published to another organisation: not this one's page.
  return raw.org === org && typeof raw.org === "string" ? { pageId: raw.pageId, revision: raw.revision, org: raw.org, at: raw.at, text: raw.text, ...(typeof raw.sources === "string" ? { sources: raw.sources } : {}) } : null;
}

export async function readPageRecord(deps: PageDeps, noteId: string, org: string | undefined): Promise<PageRecord | null> {
  return pageRecordOf(await deps.kv.get<unknown>(pageRecordKey(noteId)), org);
}

const wrong = (r: InvokeResponse): string => {
  if (r.status === "pending") return "It is still waiting for your OK in Requests.";
  const said = r.status === "denied" ? r.error?.message ?? "" : "";
  return said.replace(/^(Error|worker_error):\s*/i, "").slice(0, 300) || "The Portal could not do that. Try again.";
};
/** A thrown call, in words: the Portal app missing or off is the one worth its own. */
const thrown = (e: unknown): Error => {
  const code = isRecord(e) ? e.code : undefined;
  if (code === "not_found") return new Error("The Portal app is not installed or is switched off here.");
  return new Error((e instanceof Error ? e.message : String(e)).replace(/^(Error|worker_error):\s*/i, "").slice(0, 300));
};

/** Publish the note, or bring its page up to date. `as`: its words with the sources written another way, and which way. Resolves what is kept; throws in plain words, and then nothing kept has changed. */
export async function publishNote(deps: PageDeps, note: { id: string; title: string; text: string }, org: string, was: PageRecord | null, waiting?: (now: boolean) => void, as?: { content: string; how?: string }): Promise<PageRecord> {
  const r = await deps.call(PUBLISH, { title: note.title, content: as?.content ?? note.text, ...(was ? { pageId: was.pageId, revision: was.revision } : {}) }, waiting).catch((e) => { throw thrown(e); });
  const out = r.status === "ok" && isRecord(r.output) ? r.output : null;
  if (!out) throw new Error(wrong(r));
  if (typeof out.pageId !== "string" || typeof out.revision !== "number") throw new Error("The Portal answered something Notes cannot read.");
  const record: PageRecord = { pageId: out.pageId, revision: out.revision, org, at: (deps.now ?? Date.now)(), text: textMark(note.text), ...(as?.how ? { sources: as.how } : {}) };
  await deps.kv.set(pageRecordKey(note.id), record).catch(() => { throw new Error("The page is published, but Notes could not keep which one it is. You can change or take it down in the Portal, under Shared."); });
  return record;
}

export async function takeDownNote(deps: PageDeps, noteId: string, was: PageRecord, waiting?: (now: boolean) => void): Promise<void> {
  const r = await deps.call(TAKE_DOWN, { pageId: was.pageId }, waiting).catch((e) => { throw thrown(e); });
  if (r.status !== "ok") throw new Error(wrong(r));
  await deps.kv.delete(pageRecordKey(noteId)).catch(() => undefined);
}

/** Where a page opens: the Portal's Shared section, on it. */
export const pageView = (pageId: string) => ({ app: PORTAL_APP, view: "main", params: { section: "shared", page: pageId } });
