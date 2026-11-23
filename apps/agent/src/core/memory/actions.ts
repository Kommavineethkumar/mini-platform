// The memory actions' logic (remember, forget, recall), kept apart from the worker so tests can run it on a fake store.
import { ABOUT_KINDS, MEMORY_TYPES, SCOPE_KINDS, type About, type MemoryContext, type MemoryType, type SaveRequest, type ScopeKind, type Who } from "./types";
import { MemoryEngine } from "./engine";
import { publicItem } from "./inject";

export interface Caller {
  who: Who;
  ctx: MemoryContext;
}

export class InputError extends Error {
  code = "invalid_input";
  detail?: unknown;
}

const bad = (message: string, detail?: unknown): never => {
  const e = new InputError(message);
  e.detail = detail;
  throw e;
};

const oneOf = <T extends string>(v: unknown, list: readonly T[]): T | undefined => (typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : undefined);
const str = (v: unknown) => (typeof v === "string" ? v : undefined);

export interface RememberInput {
  text?: string;
  detail?: string;
  /** "task" keeps a finished task 90 days (the wave 6 way); otherwise fact, preference, procedure or episode. */
  kind?: string;
  type?: string;
  scope?: string;
  replaces?: string;
  importance?: number;
  aboutMe?: boolean;
  /** Other words someone might ask for this by ("pasta" for a note about carbonara). */
  aliases?: unknown;
  /** The person, organisation or decision the note is about: `{ kind, name }`. */
  about?: unknown;
}

function aboutOf(v: unknown): About | undefined {
  if (v === undefined || v === null) return undefined;
  const o = v as { kind?: unknown; name?: unknown };
  const kind = typeof v === "object" ? oneOf(o.kind, ABOUT_KINDS) : undefined;
  const name = str(o.name)?.trim();
  if (!kind || !name) bad(`about must be { kind: one of ${ABOUT_KINDS.join(", ")}, name }`);
  return { kind: kind!, name: name! };
}

function aliasesOf(v: unknown): string[] | undefined {
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v) || v.some((a) => typeof a !== "string")) bad("aliases must be a list of short words or phrases");
  return v as string[];
}

export async function remember(engine: MemoryEngine, input: RememberInput | undefined, c: Caller) {
  const text = str(input?.text);
  if (!text || !text.trim()) bad("text is required");
  if (input?.type !== undefined && !oneOf(input.type, MEMORY_TYPES)) bad(`type must be one of ${MEMORY_TYPES.join(", ")}`);
  if (input?.scope !== undefined && !oneOf(input.scope, SCOPE_KINDS)) bad(`scope must be one of ${SCOPE_KINDS.join(", ")}`);
  const task = input?.kind === "task";
  const req: SaveRequest = {
    text: text!,
    detail: str(input?.detail),
    type: task ? "episode" : (oneOf(input?.type, MEMORY_TYPES) as MemoryType | undefined) ?? (input?.kind === "episode" ? "episode" : undefined),
    scope: oneOf(input?.scope, SCOPE_KINDS) as ScopeKind | undefined,
    replaces: str(input?.replaces),
    importance: typeof input?.importance === "number" ? input.importance : undefined,
    aboutMe: input?.aboutMe === true,
    kept: task ? true : undefined,
    aliases: aliasesOf(input?.aliases),
    about: aboutOf(input?.about),
  };
  const r = await engine.save(req, c.ctx, c.who);
  if (r.status === "refused") bad(r.reason ?? "That was not saved.", { reason: r.code });
  const item = r.item!;
  const replaced = (r.superseded ?? []).map((i) => i.text);
  const conflicts = (r.conflicts ?? []).map((i) => i.text);
  const remembered = r.status === "duplicate" ? "already known" : task ? "task" : r.status === "proposed" ? "suggestion" : "note";
  const note =
    r.status === "proposed"
      ? `Not saved yet: ${item.why ?? "the person has to confirm it."} It is in the Memory sheet under Suggested.`
      : r.status === "duplicate"
        ? "Already in memory."
        : replaced.length
          ? `Saved. It replaced: ${replaced.map((t) => `"${t}"`).join(", ")}.`
          : conflicts.length
            ? `Saved, but it may disagree with: ${conflicts.map((t) => `"${t}"`).join(", ")}. Tell the person, who can decide in the Memory sheet.`
            : "Saved.";
  return {
    status: r.status,
    remembered,
    id: item.id,
    entry: item.text,
    ...(task ? { keptUntil: new Date(item.expiresAt ?? 0).toISOString().slice(0, 10) } : {}),
    scope: item.scope,
    type: item.type,
    ...(replaced.length ? { replaced } : {}),
    ...(conflicts.length ? { conflicts } : {}),
    ...(r.undo ? { undo: r.undo } : {}),
    ...(r.reason ? { note: r.reason } : { note }),
  };
}

export async function forget(engine: MemoryEngine, input: { text?: string; id?: string } | undefined, c: Caller) {
  const ref = str(input?.id) || str(input?.text);
  if (!ref || !ref.trim()) bad("text is required");
  const r = await engine.forget(ref!, c.ctx);
  return { removed: r.removed.map((i) => i.text), ...(r.candidates ? { candidates: r.candidates } : {}) };
}

export interface RecallInput {
  query?: string;
  limit?: number;
  types?: string[];
  scopes?: string[];
  includeDormant?: boolean;
}

export async function recall(engine: MemoryEngine, input: RecallInput | undefined, c: Caller) {
  const limit = Math.max(1, Math.min(50, typeof input?.limit === "number" && Number.isFinite(input.limit) ? Math.floor(input.limit) : 10));
  const types = Array.isArray(input?.types) ? (input!.types.filter((t) => oneOf(t, MEMORY_TYPES)) as MemoryType[]) : undefined;
  const scopes = Array.isArray(input?.scopes) ? (input!.scopes.filter((t) => oneOf(t, SCOPE_KINDS)) as ScopeKind[]) : undefined;
  const query = typeof input?.query === "string" ? input.query : "";
  let hits = await engine.recall(query, c.ctx, { limit: query.trim() ? limit : 50, types, scopes, includeDormant: input?.includeDormant === true });
  if (!query.trim()) hits = [...hits].sort((a, b) => b.item.updatedAt - a.item.updatedAt).slice(0, limit); // no query: the newest
  const items = hits.map((h) => publicItem(h.item, c.ctx));
  return {
    items,
    // The wave 6 shape, so callers that read `notes` and `tasks` keep working.
    notes: hits.filter((h) => h.item.type !== "episode").map((h) => h.item.text),
    tasks: hits
      .filter((h) => h.item.type === "episode")
      .map((h) => ({ when: new Date(h.item.createdAt).toISOString().slice(0, 10), prompt: h.item.text, outcome: h.item.detail ?? "", kept: h.item.kept === true })),
  };
}
